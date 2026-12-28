import { localTitle } from "./title.js";
import Database from "better-sqlite3";
import path from "path";
import fs from "fs";
import crypto from "crypto";
import Store from "electron-store";
import { RAG_DB } from "../paths.js";
import { loadSQLiteVec } from "../sqlite/loadSQLiteVec.js";

import { initializeLocalProfile } from "./localProfile.js";

export const localProfileId = initializeLocalProfile(new Store());

const CONFIDENCE_THRESHOLD = 0.75; // min cosine score for a memory to be recalled
const CONFLICT_THRESHOLD = 0.85;   // >= this similarity => update existing instead of inserting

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
    connection_id TEXT,
    model_id TEXT,
    is_renamed INTEGER NOT NULL DEFAULT 0,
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
  if (a.length !== b.length) return 0;
  const length = a.length;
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

// ---------------------------------------------------------------------------
// Chats & messages (local-owned)
// ---------------------------------------------------------------------------

export const createChatUUID = () => crypto.randomUUID();

/** Ensure a chat row exists. Idempotent. */
export function ensureChat({ chatId, userId = localProfileId, title = "New chat" }) {
  if (!chatId) throw new Error("chatId is required");
  db.prepare(
    `INSERT OR IGNORE INTO chats (id, user_id, title) VALUES (?, ?, ?)`
  ).run(chatId, userId, title);
  return chatId;
}

export function createChat({ userId = localProfileId, title = "New chat" } = {}) {
  const chatId = createChatUUID();
  ensureChat({ chatId, userId, title });
  return chatId;
}

export function createChatWithFirstMessage({ userId = localProfileId, content }) {
  const normalizedContent = String(content ?? "").trim().replace(/\s+/g, " ");
  if (!normalizedContent) {
    throw new Error("A non-empty first message is required");
  }

  const title = localTitle(normalizedContent);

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

export function saveChatModel(chatId, choice) {
  db.prepare(`UPDATE chats SET connection_id = ?, model_id = ? WHERE id = ? AND user_id = ?`)
    .run(choice?.connectionId ?? null, choice?.model ?? null, chatId, localProfileId);
}

export function updateChatTitle(chatId, title, manual = false) {
  const clean = typeof title === "string" ? title.replace(/\s+/g, " ").trim() : "";
  if (!clean || clean.length > 100) throw new Error("Enter a title of up to 100 characters.");
  const result = db.prepare(`
    UPDATE chats SET title = @title, is_renamed = @manual
    WHERE id = @chatId AND user_id = @userId AND (@manual = 1 OR is_renamed = 0)
  `).run({ title: clean, manual: Number(manual), chatId, userId: localProfileId });
  return Boolean(result.changes);
}

/** Most recent messages for a chat, oldest-first. */
export function getRecentTranscript(chatId, limit = 6) {
  const rows = db.prepare(
    `SELECT role, content FROM messages WHERE chat_id = ? ORDER BY created_at DESC, rowid DESC LIMIT ?`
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

export function getRecentChats() {
  const userId = localProfileId;
  return db.prepare(
    `SELECT id, title, created_at
     FROM chats
     WHERE user_id = ?
     and exists (select 1 from messages where messages.chat_id = chats.id)
     ORDER BY created_at DESC
     LIMIT 8`
  ).all(userId);
}

export function getAllChats(cursor = null, limit = 20) {
  const userId = localProfileId;
  const query = cursor
    ? `
      SELECT id, user_id, title, created_at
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
      SELECT id, user_id, title, created_at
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
  const chat = db.prepare(`
    SELECT id, user_id, title, created_at, connection_id, model_id
    FROM chats WHERE id = ? AND user_id = ?
  `).get(chatId, localProfileId);
  if (!chat) return null;

  const { connection_id, model_id, ...details } = chat;
  return {
    ...details,
    modelChoice: connection_id && model_id ? { connectionId: connection_id, model: model_id } : null,
    messages: getChatMessages(chatId),
  };
}

// ---------------------------------------------------------------------------
// Memory persistence
// ---------------------------------------------------------------------------

/** Nearest existing semantic memory in a scope → { id, distance } | null. */
function nearestSemantic(userId, scope, embedding, embBlob) {
  if (db.vec_loaded) {
    try {
      const row = db.prepare(`
        SELECT id, vec_distance_cosine(embedding, ?) AS dist
        FROM semantic_memories
        WHERE user_id = ? AND scope = ? AND length(embedding) = ?
        ORDER BY dist ASC LIMIT 1
      `).get(embBlob, userId, scope, embBlob.length);
      if (Number.isFinite(row?.dist)) return { id: row.id, distance: row.dist };
      return null;
    } catch {
      // fall through to JS
    }
  }
  const rows = db.prepare(
    `SELECT id, embedding FROM semantic_memories WHERE user_id = ? AND scope = ? AND length(embedding) = ?`
  ).all(userId, scope, embBlob.length);
  let best = null;
  for (const r of rows) {
    const dist = 1 - cosineSimilarity(embedding, blobToFloatArray(r.embedding));
    if (!best || dist < best.distance) best = { id: r.id, distance: dist };
  }
  return best;
}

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
      const scope = s.scope ?? "global";
      const embBlob = s.embedding ? toBlob(s.embedding) : null;
      const exact = db.prepare(
        "SELECT id FROM semantic_memories WHERE user_id = ? AND scope = ? AND content = ?"
      ).get(userId, scope, s.content);
      const near = exact ? { id: exact.id, distance: 0 }
        : embBlob && nearestSemantic(userId, scope, s.embedding, embBlob);

      if (near && near.distance <= (1 - CONFLICT_THRESHOLD)) {
        db.prepare(
          `UPDATE semantic_memories SET embedding = COALESCE(?, embedding), content = ?, importance = ? WHERE id = ?`
        ).run(embBlob, s.content, Number(s.importance ?? 0), near.id);
      } else {
        db.prepare(
          `INSERT INTO semantic_memories (id, user_id, scope, content, importance, embedding)
           VALUES (?, ?, ?, ?, ?, ?)`
        ).run(crypto.randomUUID(), userId, scope, s.content, Number(s.importance ?? 0), embBlob);
      }
    }

    for (const e of episodes) {
      if (db.prepare("SELECT 1 FROM episodic_memories WHERE user_id = ? AND event = ?").get(userId, e.event)) continue;
      db.prepare(
        `INSERT INTO episodic_memories (id, user_id, event, importance, embedding)
         VALUES (?, ?, ?, ?, ?)`
      ).run(crypto.randomUUID(), userId, e.event, Number(e.importance ?? 0), e.embedding ? toBlob(e.embedding) : null);
    }
  })();
}

// ---------------------------------------------------------------------------
// Score only compatible vectors. Use word overlap for rows without a usable vector.
function recall(userId, scope, terms, vector, limit = 5) {
  const source = scope === null
    ? "event AS content, importance, embedding FROM episodic_memories WHERE user_id = ?"
    : "content, importance, embedding FROM semantic_memories WHERE user_id = ? AND scope = ?";
  const args = scope === null ? [userId] : [userId, scope];
  const ranked = [];
  for (const row of db.prepare("SELECT " + source).iterate(...args)) {
    if (vector && row.embedding?.length === vector.length * Float32Array.BYTES_PER_ELEMENT) {
      const score = cosineSimilarity(vector, blobToFloatArray(row.embedding));
      if (score >= CONFIDENCE_THRESHOLD) ranked.push({ content: row.content, score });
    } else {
      const words = new Set(tokenize(row.content));
      const hits = terms.filter(term => words.has(term)).length;
      if (hits) ranked.push({ content: row.content, score: hits / terms.length });
    }
  }
  return ranked.sort((a, b) => b.score - a.score).slice(0, limit);
}

function tokenize(text) {
  return text.toLowerCase().match(/[\p{L}\p{M}\p{N}]{3,}/gu) ?? [];
}

export function retrieveContext(userId, chatId, query, vector) {
  const terms = [...new Set(tokenize(query))];
  const global_facts = recall(userId, "global", terms, vector);
  const chat_facts = chatId ? recall(userId, chatId, terms, vector) : [];
  const episodes = recall(userId, null, terms, vector);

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
