import Database from "better-sqlite3";
import { DATABASE } from "../paths.js";
import { loadSQLiteVec } from "../sqlite/loadSQLiteVec.js";
import path from "path";
import fs from "fs";
import crypto from "crypto";

// Ensure the db directory exists.
const dbDir = path.dirname(DATABASE);
if (!fs.existsSync(dbDir)) {
    fs.mkdirSync(dbDir, { recursive: true });
}

// Initialize db connection
const db = new Database(DATABASE);
db.pragma("journal_mode = WAL");
loadSQLiteVec(db);

db.exec(`
    CREATE TABLE IF NOT EXISTS sessions (
        id          TEXT PRIMARY KEY,          -- uuid
        started_at  INTEGER NOT NULL,          -- epoch ms
        ended_at    INTEGER,                   -- null = still open
        duration_ms INTEGER,                   -- computed on close
        
        session_type    TEXT,                  -- 'coding' | 'browsing' | 'writing' | 'mixed'
        dominant_app    TEXT,                  -- most-used app name
        dominant_dir    TEXT,                  -- most-active directory / git root
        title           TEXT,                  -- LLM-generated: "Debugging sqlite-vec integration"
        summary         TEXT,                  -- LLM-generated: 2-3 sentence description
        embedding       BLOB,         -- sqlite-vec float32 vector
        importance      REAL DEFAULT 0.5,      -- 0-1, used for retention decisions
        
        status      TEXT DEFAULT 'open'        -- 'open' | 'closed' | 'processed' | 'failed'
    );

    CREATE TABLE IF NOT EXISTS session_chunks (
        id          INTEGER PRIMARY KEY AUTOINCREMENT,
        session_id   TEXT NOT NULL,
        chunk_index  INTEGER NOT NULL,         -- 0 for first chunk, increments with each chunk
        started_at  INTEGER NOT NULL,          -- epoch ms of first event in chunk
        ended_at    INTEGER,                   -- epoch ms of last event in chunk
        duration_ms INTEGER,                   -- computed on chunk close

        type    TEXT,                  -- 'coding' | 'browsing' | 'writing' | 'mixed'
        dominant_app    TEXT,                  -- most-used app name
        dominant_dir    TEXT,                  -- most-active directory / git root
        title           TEXT,                  -- LLM-generated: "Debugging sqlite-vec integration"
        summary         TEXT,                  -- LLM-generated: 2-3 sentence description
        embedding       BLOB,         -- sqlite-vec float32 vector

        importance      REAL DEFAULT 0.5,      -- 0-1, used for retention decisions

        FOREIGN KEY (session_id) REFERENCES sessions(id)
    );
`);

export const openSession = () => {
    const id = crypto.randomUUID();
    const stmt = db.prepare(`INSERT INTO sessions (id, started_at) VALUES (?, ?)`);
    stmt.run(id, Date.now());
    return id;
};

export const closeSession = (session) => {
    if (!session || !session.id || !session.endedAt) return;
    const duration_ms = session.endedAt - session.startedAt;
    const stmt = db.prepare(`
        UPDATE sessions
        SET ended_at = @ended_at,
            duration_ms = @duration_ms,
            status = 'closed'
        WHERE id = @id
    `);
    stmt.run({
        id: session.id,
        ended_at: session.endedAt,
        duration_ms: duration_ms > 0 ? duration_ms : 0
    });
};

export const updateSessionSummary = (sessionId, data) => {
    const stmt = db.prepare(`
        UPDATE sessions
        SET ended_at = COALESCE(@ended_at, ended_at),
            duration_ms = COALESCE(@duration_ms, duration_ms),
            session_type = @session_type,
            dominant_app = @dominant_app,
            dominant_dir = @dominant_dir,
            title = @title,
            summary = @summary,
            embedding = @embedding,
            importance = @importance,
            status = 'processed'
        WHERE id = @id
    `);
    stmt.run({
        id: sessionId,
        ended_at: data.endedAt ?? null,
        duration_ms: data.endedAt && data.startedAt != null ? Math.max(0, data.endedAt - data.startedAt) : null,
        session_type: data.sessionType ?? null,
        dominant_app: data.dominantApp ?? null,
        dominant_dir: data.dominantDir ?? null,
        title: data.title ?? null,
        summary: data.summary ?? null,
        embedding: data.embedding ?? null,
        importance: data.importance ?? 0.5,
    });
}

export const updateSessionChunk = (sessionId, chunk) => {
    let stmt = db.prepare(`
        UPDATE session_chunks
        SET ended_at = @ended_at,
            duration_ms = @duration_ms,
            type = @type,
            dominant_app = @dominant_app,
            dominant_dir = @dominant_dir,
            title = @title,
            summary = @summary,
            embedding = @embedding,
            importance = @importance
        WHERE session_id = @session_id AND chunk_index = @chunk_index
    `);
    
    const info = stmt.run({
        session_id: sessionId,
        chunk_index: chunk.chunkIndex,
        ended_at: chunk.endedAt,
        duration_ms: chunk.endedAt - chunk.startedAt,
        type: chunk.type ?? null,
        dominant_app: chunk.dominantApp ?? null,
        dominant_dir: chunk.dominantDir ?? null,
        title: chunk.title ?? null,
        summary: chunk.summary ?? null,
        embedding: chunk.embedding ?? null,
        importance: chunk.importance ?? 0.5
    });

    if (info.changes === 0) {
        stmt = db.prepare(`
            INSERT INTO session_chunks (session_id, chunk_index, started_at, ended_at, duration_ms, type, dominant_app, dominant_dir, title, summary, embedding, importance)
            VALUES (@session_id, @chunk_index, @started_at, @ended_at, @duration_ms, @type, @dominant_app, @dominant_dir, @title, @summary, @embedding, @importance)
        `);
        stmt.run({
            session_id: sessionId,
            chunk_index: chunk.chunkIndex,
            started_at: chunk.startedAt,
            ended_at: chunk.endedAt,
            duration_ms: chunk.endedAt - chunk.startedAt,
            type: chunk.type ?? null,
            dominant_app: chunk.dominantApp ?? null,
            dominant_dir: chunk.dominantDir ?? null,
            title: chunk.title ?? null,
            summary: chunk.summary ?? null,
            embedding: chunk.embedding ?? null,
            importance: chunk.importance ?? 0.5
        });
    }
}

export const getAllSessions = () => {
    const stmt = db.prepare(`SELECT * FROM sessions ORDER BY started_at DESC`);
    return stmt.all();
}

export const getMemoryTimelineEntries = () => {
    const stmt = db.prepare(`
        SELECT
            'chunk' AS source,
            c.session_id || ':' || c.chunk_index AS id,
            c.session_id,
            c.chunk_index,
            c.started_at,
            c.ended_at,
            c.duration_ms,
            c.type,
            c.dominant_app,
            c.dominant_dir,
            c.title,
            c.summary,
            c.importance,
            CASE WHEN c.summary IS NULL THEN 'closed' ELSE 'processed' END AS status
        FROM session_chunks c
        JOIN sessions s ON s.id = c.session_id
        WHERE s.status = 'open' AND c.ended_at IS NOT NULL

        UNION ALL

        SELECT
            'session' AS source,
            s.id AS id,
            s.id AS session_id,
            NULL AS chunk_index,
            s.started_at,
            s.ended_at,
            s.duration_ms,
            s.session_type AS type,
            s.dominant_app,
            s.dominant_dir,
            s.title,
            s.summary,
            s.importance,
            s.status
        FROM sessions s
        WHERE s.status IS NOT 'open' OR NOT EXISTS (
            SELECT 1
            FROM session_chunks sc
            WHERE sc.session_id = s.id AND sc.ended_at IS NOT NULL
        )

        ORDER BY started_at DESC
    `);
    return stmt.all();
}


// Ensure clean shutdown
process.on("exit", () => db.close());
process.on("SIGHUP", () => process.exit(128 + 1));
process.on("SIGINT", () => process.exit(128 + 2));
process.on("SIGTERM", () => process.exit(128 + 15));
