import Database from "better-sqlite3";
import path from "path";
import fs from "fs";
import crypto from "crypto";
import Store from "electron-store";
import { RAG_DB } from "../paths.js";
import { loadSQLiteVec } from "../sqlite/loadSQLiteVec.js";
import { backendRequest } from "../BackendRequest.js";

const store = new Store();

// Retrieval / dedup thresholds — mirror the backend's config defaults so the
// client behaves identically now that it owns memory retrieval.
const CONFIDENCE_THRESHOLD = 0.75; // min cosine score for a memory to be recalled
const CONFLICT_THRESHOLD = 0.85;   // >= this similarity => update existing instead of inserting

function getUserId() {
  let userId = store.get("user")?.id;
  if (!userId) {
    userId = crypto.randomUUID();
    store.set("user", { id: userId, name: "Guest" });
  }
  return userId;
}

const dbDir = path.dirname(RAG_DB);
if (!fs.existsSync(dbDir)) {
  fs.mkdirSync(dbDir, { recursive: true });
}

export const db = new Database(RAG_DB);
db.pragma("journal_mode = WAL");

// sqlite-vec powers local cosine search for memory retrieval/dedup.
// Fall back to in-JS cosine if the extension can't load.
try {
  db.vec_loaded = loadSQLiteVec(db);
} catch {
  db.vec_loaded = false;
}

db.exec(`
  CREATE TABLE IF NOT EXISTS chats (
    id TEXT PRIMARY KEY,
    user_id TEXT,
    title TEXT,
    created_at TEXT DEFAULT CURRENT_TIMESTAMP
  );

  CREATE TABLE IF NOT EXISTS messages (
    id TEXT PRIMARY KEY,
    chat_id TEXT NOT NULL,
    role TEXT NOT NULL,
    content TEXT NOT NULL,
    created_at TEXT DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY(chat_id) REFERENCES chats(id)
  );

  CREATE TABLE IF NOT EXISTS working_memory (
    id TEXT PRIMARY KEY,
    chat_id TEXT UNIQUE,
    active_task TEXT,
    entities_in_focus TEXT,
    open_questions TEXT,
    updated_at TEXT DEFAULT CURRENT_TIMESTAMP,
    expires_at TEXT,
    FOREIGN KEY(chat_id) REFERENCES chats(id)
  );

  CREATE TABLE IF NOT EXISTS semantic_memories (
    id TEXT PRIMARY KEY,
    user_id TEXT,
    scope TEXT,
    content TEXT,
    importance REAL,
    embedding BLOB
  );

  CREATE TABLE IF NOT EXISTS episodic_memories (
    id TEXT PRIMARY KEY,
    user_id TEXT,
    event TEXT,
    importance REAL,
    embedding BLOB
  );
`);

// ---------------------------------------------------------------------------
// One-time migrations (gated by PRAGMA user_version so each runs exactly once)
// ---------------------------------------------------------------------------
try {
  let version = db.pragma("user_version", { simple: true }) ?? 0;

  // v1 — earlier builds created chats under a hardcoded "guest" user_id while
  // the sidebar lists chats under the logged-in id, so existing chats never
  // appeared. Reassign any leftover guest-owned rows to the current user.
  if (version < 1) {
    const uid = getUserId();
    if (uid && uid !== "guest") {
      db.transaction(() => {
        db.prepare("UPDATE chats SET user_id = ? WHERE user_id = 'guest'").run(uid);
        db.prepare("UPDATE semantic_memories SET user_id = ? WHERE user_id = 'guest'").run(uid);
        db.prepare("UPDATE episodic_memories SET user_id = ? WHERE user_id = 'guest'").run(uid);
      })();
      console.log(`[BrainOS] Migration v1: reassigned guest-owned rows to ${uid}`);
    }
    db.pragma("user_version = 1");
    version = 1;
  }

  // v2 — a transient double-save bug wrote every message twice: identical user
  // rows, and assistant rows as BOTH plaintext (pipeline) and JSON (renderer).
  // Collapse them. The renderer always saves assistant content as JSON, so any
  // non-JSON assistant row is a pipeline-bug artifact and is safe to drop.
  if (version < 2) {
    db.transaction(() => {
      const delUsers = db.prepare(`
        DELETE FROM messages
        WHERE role = 'user' AND rowid NOT IN (
          SELECT MIN(rowid) FROM messages WHERE role = 'user'
          GROUP BY chat_id, content, created_at
        )
      `).run();
      const delAssistants = db.prepare(`
        DELETE FROM messages
        WHERE role = 'assistant' AND substr(ltrim(content), 1, 1) <> '{'
      `).run();
      console.log(`[BrainOS] Migration v2: removed ${delUsers.changes} dup user + ${delAssistants.changes} plaintext assistant rows`);
    })();
    db.pragma("user_version = 2");
    version = 2;
  }
} catch (e) {
  console.error("[BrainOS] migration failed:", e);
}

// ---------------------------------------------------------------------------
// Embedding helpers
// ---------------------------------------------------------------------------

function toBlob(embedding) {
  return Buffer.from(new Float32Array(embedding).buffer);
}

function blobToFloatArray(blob) {
  if (!blob) return new Float32Array(0);
  const buffer = Buffer.isBuffer(blob) ? blob : Buffer.from(blob);
  return new Float32Array(buffer.buffer, buffer.byteOffset, Math.floor(buffer.byteLength / 4));
}

function cosineSimilarity(a, b) {
  const length = Math.min(a.length, b.length);
  if (!length) return 0;
  let dot = 0, aNorm = 0, bNorm = 0;
  for (let i = 0; i < length; i++) {
    dot += a[i] * b[i];
    aNorm += a[i] * a[i];
    bNorm += b[i] * b[i];
  }
  if (!aNorm || !bNorm) return 0;
  return dot / (Math.sqrt(aNorm) * Math.sqrt(bNorm));
}

/** Fetch an embedding for arbitrary text from the backend (server owns the model). */
async function embedText(text) {
  const res = await backendRequest("/file-system/chunks-embed", "POST", { chunks: [text] });
  if (!res.ok) return null;
  const raw = await res.json();
  const embeddings = raw.embeddings ?? raw;
  const embedding = Array.isArray(embeddings?.[0]) ? embeddings[0] : embeddings;
  if (!Array.isArray(embedding) || embedding.length === 0) return null;
  return embedding;
}

// ---------------------------------------------------------------------------
// Chats & messages (local-owned)
// ---------------------------------------------------------------------------

export const createChatUUID = () => crypto.randomUUID();

/** Ensure a chat row exists. Idempotent. */
export function ensureChat({ chatId, userId = getUserId(), title = "New chat" }) {
  if (!chatId) throw new Error("chatId is required");
  db.prepare(
    `INSERT OR IGNORE INTO chats (id, user_id, title) VALUES (?, ?, ?)`
  ).run(chatId, userId, title);
  return chatId;
}

export function createChat({ userId = getUserId(), title = "New chat" } = {}) {
  const chatId = createChatUUID();
  ensureChat({ chatId, userId, title });
  return chatId;
}

export function createChatWithFirstMessage({ userId = getUserId(), content }) {
  const normalizedContent = String(content ?? "").trim().replace(/\s+/g, " ");
  if (!normalizedContent) {
    throw new Error("A non-empty first message is required");
  }

  const title = normalizedContent.length > 60
    ? `${normalizedContent.slice(0, 57).trimEnd()}...`
    : normalizedContent;

  return db.transaction(() => {
    const chatId = createChat({ userId, title });
    const messageId = saveMessageToChat({ chatId, role: "user", content: normalizedContent });
    return { chatId, messageId };
  })();
}

export function saveMessageToChat({ chatId, role, content }) {
  if (!chatId) {
    throw new Error("chatId is required to save a message");
  }
  const messageId = crypto.randomUUID();
  db.prepare(
    `INSERT INTO messages (id, chat_id, role, content) VALUES (?, ?, ?, ?)`
  ).run(messageId, chatId, role, String(content ?? ""));
  return messageId;
}

export function updateChatTitle(chatId, title) {
  if (!chatId || !title) return;
  db.prepare(`UPDATE chats SET title = ? WHERE id = ?`).run(title, chatId);
}

/** True when a chat has no messages yet (used to flag is_new_chat for the backend). */
export function isNewChat(chatId) {
  const row = db.prepare(`SELECT COUNT(*) AS c FROM messages WHERE chat_id = ?`).get(chatId);
  return (row?.c ?? 0) === 0;
}

/** Most recent messages for a chat, oldest-first — the transcript sent to /brain/update. */
export function getRecentTranscript(chatId, limit = 6) {
  const rows = db.prepare(
    `SELECT role, content FROM messages WHERE chat_id = ? ORDER BY created_at DESC LIMIT ?`
  ).all(chatId, limit);
  return rows.reverse();
}

export function getChatMessages(chatId) {
  return db.prepare(
    `SELECT id, chat_id, role, content, created_at
     FROM messages
     WHERE chat_id = ?
     ORDER BY created_at ASC`
  ).all(chatId);
}

export function getRecentChats(userId = getUserId()) {
  return db.prepare(
    `SELECT id, title, created_at
     FROM chats
     WHERE user_id = ?
     and exists (select 1 from messages where messages.chat_id = chats.id)
     ORDER BY created_at DESC
     LIMIT 8`
  ).all(userId);
}

export function getAllChats(userId = getUserId(), cursor = null, limit = 20) {
  const query = cursor
    ? `
      SELECT *
      FROM chats
      WHERE user_id = ?
      and exists (select 1 from messages where messages.chat_id = chats.id)
        AND created_at < (
          SELECT created_at
          FROM chats
          WHERE id = ? AND user_id = ?
        )
      ORDER BY created_at DESC
      LIMIT ?
    `
    : `
      SELECT *
      FROM chats
      WHERE user_id = ?
      and exists (select 1 from messages where messages.chat_id = chats.id)
      ORDER BY created_at DESC
      LIMIT ?
    `;

  const stmt = db.prepare(query);
  const chats = cursor
    ? stmt.all(userId, cursor, userId, limit)
    : stmt.all(userId, limit);

  return {
    chats,
    nextCursor: chats.length === limit ? chats[chats.length - 1].id : null,
  };
}

export function getChatById(chatId) {
  const chat = db.prepare(`SELECT * FROM chats WHERE id = ?`).get(chatId);
  if (!chat) return null;

  const messages = getChatMessages(chatId);
  return {
    ...chat,
    messages,
  };
}

// ---------------------------------------------------------------------------
// Memory persistence (what /brain/update returns, saved locally)
// ---------------------------------------------------------------------------

/** Nearest existing semantic memory in a scope → { id, distance } | null. */
function nearestSemantic(userId, scope, embedding, embBlob) {
  if (db.vec_loaded) {
    try {
      const row = db.prepare(`
        SELECT id, vec_distance_cosine(embedding, ?) AS dist
        FROM semantic_memories
        WHERE user_id = ? AND scope = ?
        ORDER BY dist ASC LIMIT 1
      `).get(embBlob, userId, scope);
      if (row) return { id: row.id, distance: row.dist };
      return null;
    } catch {
      // fall through to JS
    }
  }
  const rows = db.prepare(
    `SELECT id, embedding FROM semantic_memories WHERE user_id = ? AND scope = ?`
  ).all(userId, scope);
  let best = null;
  for (const r of rows) {
    const dist = 1 - cosineSimilarity(embedding, blobToFloatArray(r.embedding));
    if (!best || dist < best.distance) best = { id: r.id, distance: dist };
  }
  return best;
}

/**
 * Persist the memory payload returned by POST /brain/update.
 * Does the conflict-dedup (update-vs-insert) locally — the logic that used to
 * live in the backend orchestrator.
 */
export function persistMemory(userId, chatId, memory) {
  if (!memory) return;

  const wm = memory.working_memory;
  const semantics = memory.semantic_memories ?? [];
  const episodes = memory.episodic_memories ?? [];

  db.transaction(() => {
    if (wm) {
      db.prepare(`
        INSERT INTO working_memory (id, chat_id, active_task, entities_in_focus, open_questions)
        VALUES (?, ?, ?, ?, ?)
        ON CONFLICT(chat_id) DO UPDATE SET
          active_task = excluded.active_task,
          entities_in_focus = excluded.entities_in_focus,
          open_questions = excluded.open_questions,
          updated_at = CURRENT_TIMESTAMP
      `).run(
        crypto.randomUUID(),
        chatId,
        wm.active_task ?? "",
        JSON.stringify(wm.entities_in_focus ?? []),
        JSON.stringify(wm.open_questions ?? [])
      );
    }

    for (const s of semantics) {
      if (!Array.isArray(s.embedding) || s.embedding.length === 0) continue;
      const scope = s.scope ?? "global";
      const embBlob = toBlob(s.embedding);
      const near = nearestSemantic(userId, scope, s.embedding, embBlob);

      if (near && near.distance <= (1 - CONFLICT_THRESHOLD)) {
        db.prepare(
          `UPDATE semantic_memories SET embedding = ?, content = ?, importance = ? WHERE id = ?`
        ).run(embBlob, s.content, Number(s.importance ?? 0), near.id);
      } else {
        db.prepare(
          `INSERT INTO semantic_memories (id, user_id, scope, content, importance, embedding)
           VALUES (?, ?, ?, ?, ?, ?)`
        ).run(crypto.randomUUID(), userId, scope, s.content, Number(s.importance ?? 0), embBlob);
      }
    }

    for (const e of episodes) {
      if (!Array.isArray(e.embedding) || e.embedding.length === 0) continue;
      db.prepare(
        `INSERT INTO episodic_memories (id, user_id, event, importance, embedding)
         VALUES (?, ?, ?, ?, ?)`
      ).run(crypto.randomUUID(), userId, e.event, Number(e.importance ?? 0), toBlob(e.embedding));
    }
  })();
}

// ---------------------------------------------------------------------------
// Memory retrieval (replaces the backend's retrieve_context)
// ---------------------------------------------------------------------------

function semanticByScope(userId, scope, embedding, embBlob, limit = 5) {
  let rows;
  if (db.vec_loaded) {
    try {
      rows = db.prepare(`
        SELECT content, importance, (1 - vec_distance_cosine(embedding, ?)) AS score
        FROM semantic_memories
        WHERE user_id = ? AND scope = ?
        ORDER BY score DESC LIMIT ?
      `).all(embBlob, userId, scope, limit);
    } catch {
      rows = null;
    }
  }
  if (!rows) {
    rows = db.prepare(
      `SELECT content, importance, embedding FROM semantic_memories WHERE user_id = ? AND scope = ?`
    ).all(userId, scope)
      .map((r) => ({ content: r.content, importance: r.importance, score: cosineSimilarity(embedding, blobToFloatArray(r.embedding)) }))
      .sort((a, b) => b.score - a.score)
      .slice(0, limit);
  }
  return rows.filter((r) => r.score >= CONFIDENCE_THRESHOLD).map((r) => ({ content: r.content, score: r.score }));
}

function episodicForUser(userId, embedding, embBlob, limit = 5) {
  let rows;
  if (db.vec_loaded) {
    try {
      rows = db.prepare(`
        SELECT event AS content, importance, (1 - vec_distance_cosine(embedding, ?)) AS score
        FROM episodic_memories
        WHERE user_id = ?
        ORDER BY score DESC LIMIT ?
      `).all(embBlob, userId, limit);
    } catch {
      rows = null;
    }
  }
  if (!rows) {
    rows = db.prepare(
      `SELECT event AS content, importance, embedding FROM episodic_memories WHERE user_id = ?`
    ).all(userId)
      .map((r) => ({ content: r.content, importance: r.importance, score: cosineSimilarity(embedding, blobToFloatArray(r.embedding)) }))
      .sort((a, b) => b.score - a.score)
      .slice(0, limit);
  }
  return rows.filter((r) => r.score >= CONFIDENCE_THRESHOLD).map((r) => ({ content: r.content, score: r.score }));
}

/**
 * Local equivalent of the old backend retrieve_context. Returns the structured
 * memory the /brain/answer call needs as `context`.
 */
export async function retrieveContext(userId, chatId, query) {
  const empty = { global_facts: [], chat_facts: [], episodes: [], working_memory: null };
  let embedding;
  try {
    embedding = await embedText(query);
  } catch {
    return empty;
  }
  if (!embedding) return empty;
  const embBlob = toBlob(embedding);

  const global_facts = semanticByScope(userId, "global", embedding, embBlob);
  const chat_facts = chatId ? semanticByScope(userId, chatId, embedding, embBlob) : [];
  const episodes = episodicForUser(userId, embedding, embBlob);

  let working_memory = null;
  if (chatId) {
    const row = db.prepare(`SELECT * FROM working_memory WHERE chat_id = ?`).get(chatId);
    if (row) {
      working_memory = { ...row };
      try { working_memory.entities_in_focus = JSON.parse(row.entities_in_focus || "[]"); } catch {}
      try { working_memory.open_questions = JSON.parse(row.open_questions || "[]"); } catch {}
    }
  }

  return { global_facts, chat_facts, episodes, working_memory };
}
