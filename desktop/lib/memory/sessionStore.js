import crypto from "node:crypto";
import "../app-session/db-client.js";
import { activityDb as db } from "../activityDb.js";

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

    CREATE TABLE IF NOT EXISTS chunk_events (
        chunk_id INTEGER NOT NULL REFERENCES session_chunks(id) ON DELETE CASCADE,
        source TEXT NOT NULL CHECK (source IN ('terminal', 'browser', 'file')),
        event_id TEXT NOT NULL,
        timestamp_ms INTEGER NOT NULL,
        PRIMARY KEY (chunk_id, source, event_id),
        UNIQUE (source, event_id)
    );

    CREATE TABLE IF NOT EXISTS chunk_app_activity (
        chunk_id INTEGER NOT NULL REFERENCES session_chunks(id) ON DELETE CASCADE,
        app_session_id TEXT NOT NULL REFERENCES app_sessions(id) ON DELETE CASCADE,
        first_seen_at INTEGER NOT NULL,
        last_seen_at INTEGER NOT NULL,
        window_title TEXT NOT NULL DEFAULT '',
        is_focused INTEGER NOT NULL DEFAULT 0,
        focused_ms INTEGER NOT NULL DEFAULT 0,
        PRIMARY KEY (chunk_id, app_session_id)
    );
    CREATE INDEX IF NOT EXISTS idx_chunk_app_session ON chunk_app_activity(app_session_id);
`);

export function openSession(startedAt) {
    const id = crypto.randomUUID();
    db.prepare("INSERT INTO sessions (id, started_at) VALUES (?, ?)").run(id, startedAt);
    return id;
}

export function openSessionChunk(sessionId, chunkIndex, startedAt) {
    const { lastInsertRowid } = db.prepare(`
        INSERT INTO session_chunks (session_id, chunk_index, started_at) VALUES (?, ?, ?)
    `).run(sessionId, chunkIndex, startedAt);
    return Number(lastInsertRowid);
}

const linkEvent = db.prepare(`
    INSERT INTO chunk_events (chunk_id, source, event_id, timestamp_ms)
    VALUES (?, ?, ?, ?) ON CONFLICT(source, event_id) DO NOTHING
`);

export function linkChunkEvent(chunkId, event, timestamp) {
    linkEvent.run(chunkId, event.entryType, event.id, timestamp);
}

const observeApp = db.prepare(`
    INSERT INTO chunk_app_activity
        (chunk_id, app_session_id, first_seen_at, last_seen_at, window_title, is_focused)
    VALUES (@chunkId, @id, @at, @at, @title, @focused)
    ON CONFLICT(chunk_id, app_session_id) DO UPDATE SET
        focused_ms = focused_ms + CASE WHEN is_focused = 1 THEN max(0, excluded.last_seen_at - last_seen_at) ELSE 0 END,
        last_seen_at = max(last_seen_at, excluded.last_seen_at),
        window_title = excluded.window_title,
        is_focused = excluded.is_focused
`);

export function observeChunkApps(chunkId, apps, at) {
    for (const app of apps) {
        observeApp.run({
            chunkId, id: app.id, at, title: app.title ?? "", focused: app.state === "FOCUSED" ? 1 : 0,
        });
    }
}

export function closeSessionChunk(chunkId, endedAt) {
    db.prepare(`
        UPDATE session_chunks
        SET ended_at = max(started_at, ?), duration_ms = max(0, ? - started_at)
        WHERE id = ? AND ended_at IS NULL
    `).run(endedAt, endedAt, chunkId);
}

export function closeSession(sessionId, endedAt) {
    db.prepare(`
        UPDATE sessions
        SET ended_at = max(started_at, ?), duration_ms = max(0, ? - started_at), status = 'closed'
        WHERE id = ? AND ended_at IS NULL
    `).run(endedAt, endedAt, sessionId);
}

// Run before capture starts. Existing closed records are left ready for the summary worker.
export const sealInterruptedSessions = db.transaction(() => {
    const openChunks = db.prepare(`
        SELECT c.id, max(c.started_at,
            coalesce((SELECT max(e.timestamp_ms) FROM chunk_events e WHERE e.chunk_id = c.id), 0),
            coalesce((SELECT max(a.last_seen_at) FROM chunk_app_activity a WHERE a.chunk_id = c.id), 0)
        ) AS ended_at FROM session_chunks c WHERE c.ended_at IS NULL
    `).all();
    for (const chunk of openChunks) closeSessionChunk(chunk.id, chunk.ended_at);

    const openSessions = db.prepare(`
        SELECT s.id, max(s.started_at, coalesce(max(c.ended_at), 0)) AS ended_at
        FROM sessions s LEFT JOIN session_chunks c ON c.session_id = s.id
        WHERE s.ended_at IS NULL GROUP BY s.id
    `).all();
    for (const session of openSessions) closeSession(session.id, session.ended_at);

    db.prepare(`
        UPDATE app_sessions
        SET ended_at = max(started_at, coalesce((
            SELECT max(a.last_seen_at) FROM chunk_app_activity a WHERE a.app_session_id = app_sessions.id
        ), 0)),
        duration_seconds = round((max(started_at, coalesce((
            SELECT max(a.last_seen_at) FROM chunk_app_activity a WHERE a.app_session_id = app_sessions.id
        ), 0)) - started_at) / 1000.0)
        WHERE ended_at IS NULL
    `).run();
});

export function getReadyChunks() {
    return db.prepare(`
        SELECT c.* FROM session_chunks c
        WHERE c.ended_at IS NOT NULL AND c.summary IS NULL
          AND NOT EXISTS (
              SELECT 1 FROM chunk_events e
              LEFT JOIN fs_node_history h ON h.id = e.event_id
              WHERE e.chunk_id = c.id AND e.source = 'file' AND h.processed_at IS NULL
          )
        ORDER BY c.ended_at, c.id LIMIT 16
    `).all();
}

export function getReadySessions() {
    return db.prepare(`
        SELECT s.* FROM sessions s
        WHERE s.ended_at IS NOT NULL AND s.status = 'closed'
          AND NOT EXISTS (
              SELECT 1 FROM session_chunks c WHERE c.session_id = s.id AND c.summary IS NULL
          )
        ORDER BY s.ended_at, s.id LIMIT 16
    `).all();
}

export function getChunkActivity(chunkId) {
    const events = db.prepare(`
        SELECT e.source AS entryType, e.timestamp_ms,
               t.command, t.cwd, t.exit_code,
               b.url, b.title, b.description, b.text, b.duration, b.selected,
               h.event_type AS type, n.path, m.summary AS fileSummary, h.prev_summary AS previousSummary
        FROM chunk_events e
        LEFT JOIN terminal_events t ON e.source = 'terminal' AND e.event_id = t.id
        LEFT JOIN browser_events b ON e.source = 'browser' AND e.event_id = b.id
        LEFT JOIN fs_node_history h ON e.source = 'file' AND e.event_id = h.id
        LEFT JOIN fs_nodes n ON n.id = h.node_id
        LEFT JOIN fs_metadata m ON m.node_id = h.node_id
        WHERE e.chunk_id = ? ORDER BY e.timestamp_ms
    `).all(chunkId).map(row => Object.fromEntries(Object.entries(row).filter(([, value]) => value !== null)));
    const apps = db.prepare(`
        SELECT s.app_name, a.window_title, a.focused_ms
        FROM chunk_app_activity a JOIN app_sessions s ON s.id = a.app_session_id
        WHERE a.chunk_id = ? ORDER BY a.focused_ms DESC, a.first_seen_at
    `).all(chunkId);
    return { events, apps };
}

export function getSessionChunks(sessionId) {
    return db.prepare("SELECT title, type, summary, importance, dominant_app FROM session_chunks WHERE session_id = ? ORDER BY chunk_index").all(sessionId);
}

export function updateSessionSummary(sessionId, data) {
    db.prepare(`
        UPDATE sessions SET session_type = @type, dominant_app = @dominantApp,
            title = @title, summary = @summary, embedding = @embedding, importance = @importance,
            status = 'processed'
        WHERE id = @id AND status = 'closed'
    `).run({ id: sessionId, ...data });
}

export function updateSessionChunk(chunkId, data) {
    db.prepare(`
        UPDATE session_chunks SET type = @type, dominant_app = @dominantApp, dominant_dir = @dominantDir,
            title = @title, summary = @summary, embedding = @embedding, importance = @importance
        WHERE id = @id AND ended_at IS NOT NULL AND summary IS NULL
    `).run({ id: chunkId, ...data });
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
