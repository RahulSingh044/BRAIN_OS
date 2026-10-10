import Database from "better-sqlite3";
import path from "path";
import fs from "fs";
import { DATABASE } from "../paths.js";
import { backendRequest } from "../BackendRequest.js";
import { loadSQLiteVec } from "../sqlite/loadSQLiteVec.js";
import { planQuery, fallbackPlan } from "./planner.js";
import { execute } from "./executor.js";
import Store from "electron-store";
import crypto from "crypto";
import {
    getRecentTranscript,
    retrieveContext,
    persistMemory,
    updateChatTitle,
} from "../chats/dbclient.js";

// ---------------------------------------------------------------------------
// Session State
// ---------------------------------------------------------------------------
const store = new Store();
let _currentChatId = null;

export function resetChatSession() {
    _currentChatId = null;
    console.log("[BrainOS] Chat session reset. A new chat_id will be generated on the next query.");
}

/**
 * Format locally-retrieved memories into the text block the answer LLM expects.
 * Mirrors the string the backend used to build in retrieve_context.
 */
function buildMemoryBlock(m) {
    if (!m) return "";
    let block = "--- USER PERMANENT MEMORIES ---\n";
    let has = false;
    if (m.global_facts?.length) {
        block += "Global Facts:\n" + m.global_facts.map((f) => `- ${f.content}`).join("\n") + "\n";
        has = true;
    }
    if (m.chat_facts?.length) {
        block += "Chat-Specific Facts:\n" + m.chat_facts.map((f) => `- ${f.content}`).join("\n") + "\n";
        has = true;
    }
    if (m.episodes?.length) {
        block += "Timeline Events:\n" + m.episodes.map((f) => `- ${f.content}`).join("\n") + "\n";
        has = true;
    }
    if (m.working_memory) {
        block += `Current Task: ${m.working_memory.active_task || "None"}\n`;
        has = true;
    }
    return has ? block : "";
}

/** Flatten the structured answer payload into plain text for the stored transcript. */
function flattenAnswer(answer) {
    if (!answer) return "";
    if (Array.isArray(answer.paragraphs)) {
        return answer.paragraphs.map((p) => p.text).join("\n");
    }
    return typeof answer === "string" ? answer : "";
}

/**
 * Background memory sync: send the latest exchange to /brain/update, then save
 * the returned title + memory into the local store. Fire-and-forget — never
 * blocks the answer shown to the user.
 *
 * Message persistence is owned by the renderer (useSearch.ts), which has already
 * saved the user's message before answerQuery runs. The assistant's reply isn't
 * saved yet at this point, so we append it to the transcript in-memory rather
 * than reading it back from the DB.
 */
function syncMemory(userId, chatId, message, answerText) {
    const recent_transcript = getRecentTranscript(chatId, 5);
    // Only the current user message exists on the first turn => brand-new chat.
    const newChat = recent_transcript.length <= 1;
    recent_transcript.push({ role: "assistant", content: answerText });

    backendRequest("/brain/update", "POST", {
        user_id: userId,
        chat_id: chatId,
        message,
        recent_transcript,
        is_new_chat: newChat,
    })
        .then(async (res) => {
            if (!res.ok) return;
            const data = await res.json();
            if (data.title) updateChatTitle(chatId, data.title);
            if (data.memory) persistMemory(userId, chatId, data.memory);
        })
        .catch((err) => console.error("[BrainOS] Failed to update memory:", err));
}

// Constants
// ---------------------------------------------------------------------------
const ANSWER_TOP_FILES = 5;        // Max files sent to the answer LLM
const ANSWER_TOP_SESSIONS = 5;     // Max sessions sent to the answer LLM
const ANSWER_TOP_TERMINAL = 10;    // Max terminal events sent
const ANSWER_TOP_BROWSER = 8;      // Max browser events sent

// ---------------------------------------------------------------------------
// DB bootstrap
// ---------------------------------------------------------------------------

function openDb() {
    const dbDir = path.dirname(DATABASE);
    if (!fs.existsSync(dbDir)) fs.mkdirSync(dbDir, { recursive: true });
    const db = new Database(DATABASE);
    db.pragma("journal_mode = WAL");
    db.pragma("synchronous = NORMAL");
    try {
        loadSQLiteVec(db);
        db.vec_loaded = true;
    } catch {
        db.vec_loaded = false;
    }
    return db;
}

function migrateSchema(db) {
    // Safely add columns that may be missing from tables created by earlier versions.
    const addColumnIfMissing = (table, column, type) => {
        const cols = db.prepare(`PRAGMA table_info(${table})`).all();
        if (!cols.some(c => c.name === column)) {
            db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${type}`);
        }
    };

    try {
        addColumnIfMissing("browser_events", "duration", "INTEGER");
        addColumnIfMissing("browser_events", "selected", "TEXT");
        addColumnIfMissing("browser_events", "description", "TEXT");
    } catch (_) { /* table may not exist yet — ensureTables will create it */ }
}

function ensureTables(db) {
    db.exec(`
        CREATE TABLE IF NOT EXISTS fs_nodes (
            id               TEXT PRIMARY KEY,
            path             TEXT NOT NULL UNIQUE,
            name             TEXT NOT NULL,
            extension        TEXT,
            node_type        TEXT NOT NULL,
            parent_path      TEXT,
            size_bytes       INTEGER,
            created_ts       INTEGER,
            modified_ts      INTEGER,
            last_accessed_ts INTEGER,
            index_status     TEXT DEFAULT 'pending',
            indexed_at       INTEGER,
            chunk_count      INTEGER DEFAULT 0,
            is_deleted       INTEGER DEFAULT 0,
            failed_reason    TEXT,
            deleted_ts       INTEGER,
            recorded_at      INTEGER DEFAULT (unixepoch('now') * 1000)
        );
        CREATE TABLE IF NOT EXISTS fs_metadata (
            id         TEXT PRIMARY KEY,
            node_id    TEXT NOT NULL,
            summary    TEXT,
            embedding  BLOB,
            updated_at INTEGER DEFAULT (unixepoch('now') * 1000)
        );
        CREATE TABLE IF NOT EXISTS fs_chunks (
            id               TEXT PRIMARY KEY,
            node_id          TEXT NOT NULL,
            chunk_index      INTEGER NOT NULL,
            chunk_text       TEXT NOT NULL,
            char_offset      INTEGER,
            importance_score REAL DEFAULT 0.5,
            selection_reason TEXT,
            embedding        BLOB,
            created_at       INTEGER DEFAULT (unixepoch('now') * 1000)
        );
        CREATE TABLE IF NOT EXISTS fs_node_history (
            id                   TEXT PRIMARY KEY,
            node_id              TEXT NOT NULL,
            prev_summary         TEXT,
            prev_embedding       BLOB,
            structural_fingerprint TEXT,
            change_magnitude     REAL,
            session_uuid         TEXT,
            change_trigger       TEXT,
            captured_at          INTEGER DEFAULT (unixepoch('now') * 1000)
        );
        CREATE TABLE IF NOT EXISTS sessions (
            id             TEXT PRIMARY KEY,
            started_at     INTEGER NOT NULL,
            ended_at       INTEGER,
            duration_ms    INTEGER,
            session_type   TEXT,
            dominant_app   TEXT,
            dominant_dir   TEXT,
            title          TEXT,
            summary        TEXT,
            embedding      BLOB,
            importance     REAL DEFAULT 0.5,
            status         TEXT DEFAULT 'open',
            prev_session_id TEXT
        );
        CREATE TABLE IF NOT EXISTS terminal_events (
            id           TEXT PRIMARY KEY,
            command      TEXT,
            exit_code    TEXT,
            cwd          TEXT,
            timestamp_ms INTEGER NOT NULL,
            recorded_at  DATETIME DEFAULT CURRENT_TIMESTAMP,
            user_id      TEXT
        );
        CREATE TABLE IF NOT EXISTS browser_events (
            id           TEXT PRIMARY KEY,
            title        TEXT,
            url          TEXT,
            description  TEXT,
            text         TEXT,
            duration     INTEGER,
            selected     TEXT,
            timestamp_ms INTEGER NOT NULL,
            recorded_at  DATETIME DEFAULT CURRENT_TIMESTAMP
        );
        CREATE TABLE IF NOT EXISTS pipeline_meta (
            key   TEXT PRIMARY KEY,
            value TEXT
        );
        CREATE VIRTUAL TABLE IF NOT EXISTS fs_nodes_fts USING fts5(
            node_id UNINDEXED, path, name, extension, summary
        );
        CREATE VIRTUAL TABLE IF NOT EXISTS fs_content_fts USING fts5(
            node_id UNINDEXED, chunk_id UNINDEXED, path, name, chunk_text
        );
    `);
}

function refreshFts(db) {
    const lastSync = db.prepare("SELECT value FROM pipeline_meta WHERE key = 'last_fts_sync'").get()?.value;
    const lastUpdate = db.prepare("SELECT MAX(recorded_at) AS t FROM fs_nodes").get()?.t;

    if (lastSync && lastUpdate && Number(lastSync) >= Number(lastUpdate)) return;

    db.transaction(() => {
        db.prepare("DELETE FROM fs_nodes_fts").run();
        db.prepare("DELETE FROM fs_content_fts").run();

        db.prepare(`
            INSERT INTO fs_nodes_fts (node_id, path, name, extension, summary)
            SELECT n.id, n.path, n.name, COALESCE(n.extension,''), COALESCE(m.summary,'')
            FROM fs_nodes n
            LEFT JOIN fs_metadata m ON m.node_id = n.id
            WHERE n.is_deleted = 0
        `).run();

        db.prepare(`
            INSERT INTO fs_content_fts (node_id, chunk_id, path, name, chunk_text)
            SELECT n.id, c.id, n.path, n.name, c.chunk_text
            FROM fs_chunks c
            JOIN fs_nodes n ON n.id = c.node_id
            WHERE n.is_deleted = 0
        `).run();

        db.prepare("INSERT OR REPLACE INTO pipeline_meta (key,value) VALUES ('last_fts_sync',?)").run(String(Date.now()));
    })();
}

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

/**
 * Main entry point. Accepts a raw user query and returns a structured response.
 *
 * @param {string} query
 * @returns {Promise<PipelineResponse>}
 */
export async function answerQuery(query, passedChatId, options = {}) {
    if (passedChatId) { _currentChatId = passedChatId; } else if (!_currentChatId) { _currentChatId = crypto.randomUUID(); }
    const chatId = _currentChatId;
    // Surfaces like Spotlight force short answers regardless of query wording.
    const forceBrief = options.brief === true;

    // Ensure we have a persistent user_id. If not logged in, generate a permanent guest one.
    let userId = store.get('user')?.id;
    if (!userId) {
        userId = crypto.randomUUID();
        store.set('user', { id: userId, name: "Guest" });
    }

    // NOTE: chat + message persistence is owned by the renderer (useSearch.ts),
    // which has already created the chat and saved the user's message before this
    // runs. We must NOT save messages here or they'd be duplicated.

    const db = openDb();

    try {
        ensureTables(db);
        migrateSchema(db);
        refreshFts(db);

        // Retrieve memory context locally (replaces the server's retrieve_context).
        let memoryBlock = "";
        try {
            const memories = await retrieveContext(userId, chatId, query);
            memoryBlock = buildMemoryBlock(memories);
        } catch (e) {
            console.error("[BrainOS] retrieveContext failed:", e);
        }

        // Phase 1 — LLM query planner
        const plan = await planQuery(query);

        // Phase 2 — Executor (retrieval + fusion + hydration)
        const { candidates, confidence } = await execute(plan, db);

        // Phase 3 — Answer LLM (with locally-retrieved memory context)
        const answer = await generateAnswer(plan, confidence, candidates, memoryBlock, forceBrief);

        // Background: extract memory from the latest exchange and save what comes back.
        // The renderer persists the assistant message after we return; we pass the
        // answer text so /update sees the complete transcript.
        syncMemory(userId, chatId, query, flattenAnswer(answer));

        return {
            success: true,
            answer,
            confidence: confidence.level,
            intent: plan.intent,
            strategy: plan.strategy,
            time_range: plan.time_range,
            plan_source: plan._source,
        };
    } catch (err) {
        return {
            success: false,
            error: err.message,
            answer: buildEmptyAnswer("Sorry, an internal error occurred while searching your BrainOS index."),
            confidence: "low",
            intent: "topic_search",
        };
    } finally {
        db.close();
    }
}

// ---------------------------------------------------------------------------
// Answer generation
// ---------------------------------------------------------------------------

/**
 * Detect if the user wants a brief response.
 * Brief mode = shorter paragraphs, fewer references, no deep elaboration.
 */
function isBriefQuery(query) {
    return /\b(brief|briefly|quick|quickly|short|just|summary|summarise|summarize|tldr|tl;dr|in short|in brief)\b/i.test(query);
}

/**
 * Build the numbered reference index from hydrated candidates.
 * Keys are "ref:1", "ref:2", ... in priority order:
 *   sessions first (highest context value), then files, terminal, browser.
 * Returns { refIndex, refMap } where:
 *   refIndex = { "ref:1": ReferenceObject, ... }  — sent to the LLM
 *   refMap   = same object                         — attached to the response
 */
function buildReferenceIndex(candidates) {
    const refIndex = {};
    let counter = 1;

    for (const s of candidates.sessions.slice(0, ANSWER_TOP_SESSIONS)) {
        refIndex[`ref:${counter++}`] = {
            type: "session",
            session_id: s.id ?? null,
            title: s.title ?? "",
            summary: s.summary ?? "",
            session_type: s.session_type ?? "mixed",
            dominant_app: s.dominant_app ?? "",
            started_at: s.started_at ?? null,
            ended_at: s.ended_at ?? null,
            duration_ms: s.duration_ms ?? null,
        };
    }

    for (const f of candidates.files.slice(0, ANSWER_TOP_FILES)) {
        refIndex[`ref:${counter++}`] = {
            type: "file",
            node_id: f.node_id,
            path: f.path,
            name: f.name,
            summary: f.summary ?? "",
            modified_ts: f.modified_ts ?? null,
        };
    }

    for (const e of candidates.terminalEvents.slice(0, ANSWER_TOP_TERMINAL)) {
        refIndex[`ref:${counter++}`] = {
            type: "terminal",
            id: e.id ?? null,
            command: e.command ?? "",
            cwd: e.cwd ?? "",
            exit_code: e.exit_code ?? "0",
            timestamp_ms: e.timestamp_ms ?? null,
        };
    }

    for (const b of candidates.browserEvents.slice(0, ANSWER_TOP_BROWSER)) {
        refIndex[`ref:${counter++}`] = {
            type: "browser",
            id: b.id ?? null,
            title: b.title ?? "",
            url: b.url ?? "",
            duration: b.duration ?? null,
            timestamp_ms: b.timestamp_ms ?? null,
        };
    }

    return refIndex;
}

/**
 * Calls the answer LLM with the retrieved candidates.
 * Returns a structured AnswerPayload with cited prose paragraphs.
 * Falls back to a local deterministic payload on failure.
 */
async function generateAnswer(plan, confidence, candidates, memoryBlock = "", forceBrief = false) {
    const hasAnything =
        candidates.files.length > 0 ||
        candidates.sessions.length > 0 ||
        candidates.terminalEvents.length > 0 ||
        candidates.browserEvents.length > 0;

    if (!hasAnything) {
        return buildEmptyAnswer(`I couldn't find anything matching "${plan.original}" in your BrainOS index.`);
    }

    const brief = forceBrief || isBriefQuery(plan.original);
    const refIndex = buildReferenceIndex(candidates);
    const fsContext = buildAnswerContext(plan, confidence, candidates, refIndex, brief);

    try {
        const res = await backendRequest("/brain/answer", "POST", {
            prompt: plan.original,
            data: fsContext,        // file-system candidates retrieved client-side
            context: memoryBlock,   // memory block retrieved from the local RAG store
        });

        if (res.ok) {
            const raw = await res.json();
            const text = raw.response ?? "";
            const parsed = parseAnswerJson(text);
            if (parsed) {
                // Attach the full reference index built here — LLM only writes ref keys,
                // not the full objects, so we merge the two.
                parsed.references = refIndex;
                return parsed;
            }
        }
    } catch {
        // Fall through to local answer
    }

    return buildLocalAnswer(plan, confidence, candidates, refIndex, brief);
}

/**
 * Serialise context for the answer LLM.
 * The LLM receives the reference index so it knows what ref keys exist
 * and what each one contains (for writing natural prose about them).
 */
function buildAnswerContext(plan, confidence, candidates, refIndex, brief) {
    return JSON.stringify({
        query: plan.original,
        intent: plan.intent,
        response_mode: brief ? "brief" : "detailed",
        time_range: plan.time_range,
        confidence: confidence.level,
        references: refIndex,
        // Also pass file passages separately so the LLM can write about content
        file_passages: candidates.files.slice(0, ANSWER_TOP_FILES).map((f) => ({
            name: f.name,
            passages: f.chunks.slice(0, 2),
        })),
    });
}

/**
 * Strip markdown fences and parse the answer JSON.
 */
function parseAnswerJson(text) {
    try {
        const cleaned = String(text || "")
            .replace(/^```(?:json)?\s*/i, "")
            .replace(/\s*```$/i, "")
            .trim();
        const parsed = JSON.parse(cleaned);
        if (!Array.isArray(parsed.paragraphs) || parsed.paragraphs.length === 0) return null;
        return parsed;
    } catch {
        return null;
    }
}

/**
 * Local deterministic fallback — used when the LLM answer call fails.
 * Produces the same JSON shape so the UI never needs to special-case it.
 */
function buildLocalAnswer(plan, confidence, candidates, refIndex, brief) {
    const topFile = candidates.files[0];
    const topSession = candidates.sessions[0];
    const paragraphs = [];

    // Find ref keys for the most important items
    const sessionRef = Object.entries(refIndex).find(([, v]) => v.type === "session")?.[0];
    const fileRef = Object.entries(refIndex).find(([, v]) => v.type === "file")?.[0];
    const terminalRef = Object.entries(refIndex).find(([, v]) => v.type === "terminal")?.[0];

    if (plan.intent === "recall_activity" && topSession) {
        const when = plan.time_range?.label ?? "recently";
        const sessionCite = sessionRef ? ` ${sessionRef}` : "";
        let text = `${when}, you had a ${topSession.session_type || "work"} session titled "${topSession.title || "untitled"}"${sessionCite}.`;
        if (topSession.dominant_app) text += ` You were primarily working in ${topSession.dominant_app}.`;
        const refs = sessionRef ? [sessionRef] : [];

        if (!brief && candidates.terminalEvents.length > 0 && terminalRef) {
            text += ` There were ${candidates.terminalEvents.length} terminal commands recorded during that window ${terminalRef}.`;
            refs.push(terminalRef);
        }

        paragraphs.push({ text, refs });

        if (!brief && topFile && fileRef) {
            paragraphs.push({
                text: `The most relevant file from that session appears to be ${topFile.name} ${fileRef}.${topFile.summary ? " " + topFile.summary : ""}`,
                refs: [fileRef],
            });
        }
    } else if (topFile) {
        const cite = fileRef ? ` ${fileRef}` : "";
        const verb = confidence.level === "low" ? "The closest match I found is" : "The most relevant file is";
        let text = `${verb} ${topFile.name}${cite}.`;
        if (topFile.summary) text += ` ${topFile.summary}`;
        const refs = fileRef ? [fileRef] : [];
        paragraphs.push({ text, refs });
    } else {
        paragraphs.push({
            text: `I searched your BrainOS index but couldn't find a confident match for "${plan.original}". Try rephrasing or broadening the query.`,
            refs: [],
        });
    }

    return {
        response_type: brief ? "brief" : "detailed",
        paragraphs,
        references: refIndex,
        confidence: confidence.level,
        empty: false,
    };
}

function buildEmptyAnswer(message) {
    return {
        response_type: "brief",
        paragraphs: [{ text: message, refs: [] }],
        references: {},
        confidence: "low",
        empty: true,
    };
}

/**
 * @typedef {Object} PipelineResponse
 * @property {boolean} success
 * @property {AnswerPayload} answer
 * @property {'high'|'medium'|'low'} confidence
 * @property {string} intent
 * @property {string} strategy
 * @property {{ from_ms: number, to_ms: number, label: string }|null} time_range
 * @property {'llm'|'fallback'} plan_source
 * @property {string} [error]
 */

/**
 * @typedef {Object} AnswerPayload
 * @property {'detailed'|'brief'} response_type
 * @property {{ text: string, refs: string[] }[]} paragraphs
 *   Each paragraph's text contains inline [ref:N] tokens.
 *   The refs array lists every ref used in that paragraph (for footer chips).
 * @property {Object.<string, ReferenceObject>} references
 *   Flat map of all cited sources, keyed by "ref:N".
 * @property {'high'|'medium'|'low'} confidence
 * @property {boolean} empty
 */

/**
 * @typedef {Object} ReferenceObject
 * @property {'file'|'session'|'terminal'|'browser'} type
 * — file:    { node_id, path, name, summary, modified_ts }
 * — session: { session_id, title, summary, session_type, dominant_app, started_at, ended_at, duration_ms }
 * — terminal:{ id, command, cwd, exit_code, timestamp_ms }
 * — browser: { id, title, url, duration, timestamp_ms }
 */


