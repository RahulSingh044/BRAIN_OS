import { activityDb as db } from "../../lib/activityDb.js";
import path from "path";
import fs from "fs";
import crypto from "crypto";
import { loadSQLiteVec } from "../../lib/sqlite/loadSQLiteVec.js";

loadSQLiteVec(db);

db.exec(`
CREATE TABLE IF NOT EXISTS fs_nodes (
    id              TEXT PRIMARY KEY,

    -- identity
    path            TEXT NOT NULL UNIQUE,
    name            TEXT NOT NULL,      -- basename
    extension       TEXT,               -- lowercased, e.g. ".pdf" ".py" ""
    node_type       TEXT NOT NULL,      -- 'file'
    parent_path     TEXT,               -- parent dir path (for tree traversal)

    -- disk metadata
    size_bytes      INTEGER,
    created_ts      INTEGER,            -- epoch ms from fs.stat
    modified_ts     INTEGER,            -- epoch ms from fs.stat
    last_accessed_ts INTEGER,

    -- indexing state
    index_status    TEXT DEFAULT 'pending',
    -- 'pending'   → not yet processed
    -- 'indexed'   → summary + embedding written
    -- 'skipped'   → binary/too large/unsupported type
    -- 'failed'    → indexing attempted but errored
    indexed_at      INTEGER,            -- epoch ms of last successful index
    chunk_count     INTEGER DEFAULT 0,

    -- soft delete — never remove from index
    is_deleted      INTEGER DEFAULT 0,  -- 0 | 1
    deleted_ts      INTEGER,

    -- failed reason
    failed_reason   TEXT,

    -- housekeeping
    recorded_at     INTEGER DEFAULT (unixepoch('now') * 1000)
);

CREATE INDEX IF NOT EXISTS idx_fs_nodes_path        ON fs_nodes(path);
CREATE INDEX IF NOT EXISTS idx_fs_nodes_parent      ON fs_nodes(parent_path);
CREATE INDEX IF NOT EXISTS idx_fs_nodes_extension   ON fs_nodes(extension);
CREATE INDEX IF NOT EXISTS idx_fs_nodes_modified    ON fs_nodes(modified_ts DESC);
CREATE INDEX IF NOT EXISTS idx_fs_nodes_status      ON fs_nodes(index_status) WHERE is_deleted = 0;
CREATE INDEX IF NOT EXISTS idx_fs_nodes_deleted     ON fs_nodes(is_deleted, deleted_ts);

CREATE TABLE IF NOT EXISTS fs_metadata (
    id              TEXT PRIMARY KEY,
    node_id         TEXT NOT NULL REFERENCES fs_nodes(id) ON DELETE CASCADE,

    -- content fingerprint
    summary         TEXT,               -- LLM or heuristic summary, max ~300 chars

    -- file-level embedding (of the summary — NOT an average of chunks)
    embedding       BLOB,

    updated_at      INTEGER DEFAULT (unixepoch('now') * 1000)
);

CREATE INDEX IF NOT EXISTS idx_fs_metadata_node     ON fs_metadata(node_id);

CREATE TABLE IF NOT EXISTS fs_chunks (
    id              TEXT PRIMARY KEY,
    node_id         TEXT NOT NULL REFERENCES fs_nodes(id) ON DELETE CASCADE,

    chunk_index     INTEGER NOT NULL,   -- position in file (0-based)
    chunk_text      TEXT NOT NULL,      -- capped at 500 chars for storage
    char_offset     INTEGER,            -- byte offset in original file
    importance_score REAL DEFAULT 0.5, -- score used to select this chunk

    -- which tier selected this chunk
    selection_reason TEXT,
    -- 'structural_start' | 'structural_end'
    -- | 'importance_top' | 'coverage_middle'

    embedding       BLOB,

    created_at      INTEGER DEFAULT (unixepoch('now') * 1000)
);

CREATE INDEX IF NOT EXISTS idx_fs_chunks_node       ON fs_chunks(node_id);
CREATE INDEX IF NOT EXISTS idx_fs_chunks_node_order ON fs_chunks(node_id, chunk_index);

-- ── History: one row per significant content change ───────────
-- Stores what the file WAS before the update — not the new version.
-- Enables queries like "I had JWT notes somewhere" even after the
-- file was refactored into something else entirely.
CREATE TABLE IF NOT EXISTS fs_node_history (
    id                  TEXT PRIMARY KEY,
    node_id             TEXT NOT NULL REFERENCES fs_nodes(id) ON DELETE CASCADE,

    -- snapshot of the OLD state (before the change that triggered this record)
    prev_summary        TEXT,
    prev_embedding      BLOB,

    -- what the file structure looked like before
    -- JSON array of structural unit names: ["encrypt_packet", "hkdf_expand"]
    -- built from chunk selection_reason + chunk_text first lines
    structural_fingerprint TEXT,

    -- how much the content changed: cosine distance between old and new embedding
    -- 0.0 = identical, 1.0 = completely different
    -- only written after the new embedding is generated
    change_magnitude    REAL,

    -- context: which session was active during this change
    session_uuid        TEXT,

    -- why was this snapshot triggered
    change_trigger      TEXT,
    -- 'semantic_drift'      → embedding distance exceeded threshold
    -- 'size_threshold'      → file size changed > 20%
    -- 'structural_change'   → structural fingerprint changed
    -- 'session_boundary'    → session closed while file had pending changes

    captured_at         INTEGER DEFAULT (unixepoch('now') * 1000),
    event_type          TEXT,
    processed_at        INTEGER
);

CREATE INDEX IF NOT EXISTS idx_fs_history_node    ON fs_node_history(node_id);
CREATE INDEX IF NOT EXISTS idx_fs_history_ts      ON fs_node_history(captured_at DESC);
CREATE INDEX IF NOT EXISTS idx_fs_history_session ON fs_node_history(session_uuid) WHERE session_uuid IS NOT NULL;

`);

// ── Schema migrations ────────────────────────────────────────────────────────
// ALTER TABLE only runs when the column is missing (safe for existing DBs).
{
    const columns = db.pragma("table_info(fs_nodes)").map((c) => c.name);
    if (!columns.includes("failed_reason")) {
        db.exec("ALTER TABLE fs_nodes ADD COLUMN failed_reason TEXT;");
        console.log("[DB] Migration: added 'failed_reason' column to fs_nodes");
    }
}
// ─────────────────────────────────────────────────────────────────────────────

function buildNodeId(filePath) {
    return crypto.createHash("sha1").update(filePath).digest("hex");
}

// Convert a JS float array → binary Buffer for sqlite-vec F32_BLOB columns.
// better-sqlite3 cannot bind a plain array to a single ? placeholder.
function toF32Blob(floatArray) {
    if (!floatArray || floatArray.length === 0) return null;
    return Buffer.from(new Float32Array(floatArray).buffer);
}

function fromF32Blob(buffer) {
    if (!buffer) return null;
    return Array.from(new Float32Array(buffer.buffer, buffer.byteOffset, buffer.byteLength / 4));
}

function cosineDistance(a, b) {
    if (!a || !b || a.length !== b.length) return null;

    let dot = 0;
    let magA = 0;
    let magB = 0;

    for (let i = 0; i < a.length; i++) {
        dot += a[i] * b[i];
        magA += a[i] * a[i];
        magB += b[i] * b[i];
    }

    return magA && magB ? 1 - (dot / (Math.sqrt(magA) * Math.sqrt(magB))) : null;
}

function chunkText(chunk) {
    return chunk.chunk_text ?? chunk.text ?? "";
}

function buildStructuralFingerprint(chunks) {
    if (!chunks?.length) return null;

    const names = chunks
        .map(chunkText)
        .map((text) => text.split("\n").find((line) => line.trim().length > 3) ?? "")
        .map((line) => line.trim().slice(0, 80))
        .filter(Boolean);

    return names.length ? JSON.stringify(names) : null;
}

const SEMANTIC_DRIFT_THRESHOLD = 0.15;
const SIZE_CHANGE_THRESHOLD = 0.20;

function assessSignificance(oldNode, oldMeta, newSizeBytes, newEmbedding) {
    if (oldNode?.size_bytes && newSizeBytes) {
        const sizeRatio = Math.abs(newSizeBytes - oldNode.size_bytes) / oldNode.size_bytes;
        if (sizeRatio >= SIZE_CHANGE_THRESHOLD) {
            return { significant: true, trigger: "size_threshold", distance: null };
        }
    }

    if (!oldMeta?.embedding || !newEmbedding) {
        return { significant: false, trigger: null, distance: null };
    }

    const distance = cosineDistance(fromF32Blob(oldMeta.embedding), newEmbedding);
    return distance !== null && distance >= SEMANTIC_DRIFT_THRESHOLD
        ? { significant: true, trigger: "semantic_drift", distance }
        : { significant: false, trigger: null, distance };
}

export const insertNode = (filePath) => {
    const nodeId = buildNodeId(filePath);
    const now = Date.now();
    let stat;
    try {
        stat = fs.statSync(filePath);
        if (!stat.isFile()) return null;
    } catch {
        return null;
    }

    const insert = db.prepare(`
        INSERT OR IGNORE INTO fs_nodes (id, path, name, extension, node_type, parent_path, size_bytes, created_ts, modified_ts, last_accessed_ts, index_status, indexed_at, chunk_count, is_deleted, deleted_ts, recorded_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    insert.run(
        nodeId,
        filePath,
        path.basename(filePath),
        path.extname(filePath).toLowerCase(),
        "file",
        path.dirname(filePath),
        stat.size,
        stat.birthtimeMs,
        stat.mtimeMs,
        stat.atimeMs,
        "pending",
        null,
        0,
        0,
        null,
        now,
    );

    return nodeId;
}

export const updateNode = (filePath) => {
    const nodeId = buildNodeId(filePath);
    let stat;

    try {
        stat = fs.statSync(filePath);
        if (!stat.isFile()) return null;
    } catch {
        return null;
    }

    db.prepare(`
        UPDATE fs_nodes SET
            name = ?,
            extension = ?,
            parent_path = ?,
            size_bytes = ?,
            modified_ts = ?,
            last_accessed_ts = ?,
            index_status = CASE WHEN modified_ts != ? THEN 'pending' ELSE index_status END,
            is_deleted = 0,
            deleted_ts = NULL
        WHERE id = ?
    `).run(
        path.basename(filePath),
        path.extname(filePath).toLowerCase(),
        path.dirname(filePath),
        stat.size,
        stat.mtimeMs,
        stat.atimeMs,
        stat.mtimeMs,
        nodeId,
    );

    return nodeId;
}

// Watcher events start without a snapshot. A scan can attach one to the same row.
const insertFileChange = db.prepare(`
    INSERT INTO fs_node_history (id, node_id, event_type, captured_at)
    VALUES (?, ?, ?, ?)
    ON CONFLICT(id) DO NOTHING
`);
const selectPendingFileChanges = db.prepare(`
    SELECT h.id, h.event_type AS type, h.captured_at AS timestamp_ms, n.path
    FROM fs_node_history h
    JOIN fs_nodes n ON n.id = h.node_id
    WHERE h.event_type IS NOT NULL AND h.processed_at IS NULL
    ORDER BY h.captured_at, h.rowid
`);
const markFileChangeProcessed = db.prepare(`
    UPDATE fs_node_history SET processed_at = ?
    WHERE id = ? AND event_type IS NOT NULL AND processed_at IS NULL
`);

export const recordFileChange = db.transaction(event => {
    const nodeId = findNodeByPath(event.path)?.id ??
        (event.type === "DELETED" ? null : insertNode(event.path));
    if (!nodeId) return false;
    return insertFileChange.run(event.id, nodeId, event.type, event.timestamp_ms).changes > 0;
});

export function getPendingFileChanges() {
    return selectPendingFileChanges.all();
}

export const completeFileChanges = db.transaction(eventIds => {
    const processedAt = Date.now();
    for (const id of eventIds) markFileChangeProcessed.run(processedAt, id);
});

export const softDeleteNode = (filePath) => {
    const nodeId = buildNodeId(filePath);
    db.prepare(`
        UPDATE fs_nodes
        SET is_deleted = 1, deleted_ts = ?, index_status = 'indexed', chunk_count = 0
        WHERE id = ?
    `).run(Date.now(), nodeId);
    return nodeId;
}

export const findNodeByPath = (filePath) => {
    const select = db.prepare("SELECT * FROM fs_nodes WHERE path = ?");
    return select.get(filePath);
}

export const updateNodeStatus = (nodeId, status, failedReason = null) => {
    const update = db.prepare("UPDATE fs_nodes SET index_status = ?, indexed_at = ?, failed_reason = ? WHERE id = ?");
    update.run(status, Date.now(), failedReason, nodeId);
};

export const saveFile = (file) => {
    const fileId = file.id || crypto.randomUUID();

    const update = db.prepare(`
        UPDATE fs_metadata
        SET summary = ?, embedding = ?, updated_at = ?
        WHERE node_id = ?
    `);
    const updated = update.run(
        file.summary,
        toF32Blob(file.embedding),
        Date.now(),
        file.nodeId,
    );

    if (updated.changes) return fileId;

    db.prepare(`
        INSERT INTO fs_metadata (id, node_id, summary, embedding)
        VALUES (?, ?, ?, ?)
    `).run(
        fileId,
        file.nodeId,
        file.summary,
        toF32Blob(file.embedding)
    );

    return fileId;
}

export const replaceChunks = db.transaction((nodeId, chunks, embeddings = []) => {
    db.prepare("DELETE FROM fs_chunks WHERE node_id = ?").run(nodeId);

    const insert = db.prepare(`
        INSERT INTO fs_chunks (id, node_id, chunk_index, chunk_text, char_offset, importance_score, selection_reason, embedding)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `);

    chunks.forEach((chunk, index) => {
        insert.run(
            crypto.randomUUID(),
            nodeId,
            chunk.index,
            chunk.text,
            chunk.charOffset ?? null,
            chunk.importanceScore ?? chunk.importance_score ?? 0.5,
            chunk.selection_reason ?? null,
            toF32Blob(embeddings[index])
        );
    });

    db.prepare("UPDATE fs_nodes SET chunk_count = ? WHERE id = ?").run(chunks.length, nodeId);
});

export const snapshotIfSignificant = (nodeId, newEmbedding, newChunks, opts = {}) => {
    const node = opts.oldNode ?? db.prepare("SELECT * FROM fs_nodes WHERE id = ?").get(nodeId);
    const oldMeta = db.prepare(`
        SELECT * FROM fs_metadata
        WHERE node_id = ?
        ORDER BY updated_at DESC
        LIMIT 1
    `).get(nodeId);

    if (!node || !oldMeta) return { snapshotted: false, trigger: null, distance: null };

    const newSizeBytes = opts.newSizeBytes ?? db.prepare(
        "SELECT size_bytes FROM fs_nodes WHERE id = ?"
    ).get(nodeId)?.size_bytes;

    const { significant, trigger, distance } = opts.forceTrigger
        ? { significant: true, trigger: opts.forceTrigger, distance: null }
        : assessSignificance(node, oldMeta, newSizeBytes, newEmbedding);

    const oldChunks = db.prepare(`
        SELECT * FROM fs_chunks
        WHERE node_id = ?
        ORDER BY chunk_index ASC
    `).all(nodeId);
    const oldFingerprint = buildStructuralFingerprint(oldChunks);
    const newFingerprint = buildStructuralFingerprint(newChunks);
    const structureChanged = oldFingerprint !== newFingerprint;

    if (!significant && !structureChanged) {
        return { snapshotted: false, trigger, distance: distance ?? null };
    }

    const finalTrigger = structureChanged ? "structural_change" : trigger;
    const finalDistance = distance ?? (
        oldMeta.embedding && newEmbedding
            ? cosineDistance(fromF32Blob(oldMeta.embedding), newEmbedding)
            : null
    );

    db.prepare(`
        INSERT INTO fs_node_history
            (id, node_id, prev_summary, prev_embedding, structural_fingerprint,
             change_magnitude, session_uuid, change_trigger, captured_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET
            prev_summary = excluded.prev_summary,
            prev_embedding = excluded.prev_embedding,
            structural_fingerprint = excluded.structural_fingerprint,
            change_magnitude = excluded.change_magnitude,
            session_uuid = COALESCE(fs_node_history.session_uuid, excluded.session_uuid),
            change_trigger = excluded.change_trigger
        WHERE fs_node_history.node_id = excluded.node_id
          AND fs_node_history.event_type IS NOT NULL
          AND fs_node_history.change_trigger IS NULL
    `).run(
        opts.historyId || crypto.randomUUID(),
        nodeId,
        oldMeta.summary ?? null,
        oldMeta.embedding ?? null,
        oldFingerprint,
        finalDistance,
        opts.sessionUuid ?? null,
        finalTrigger,
        Date.now(),
    );

    return { snapshotted: true, trigger: finalTrigger, distance: finalDistance };
};

export const saveChunk = (nodeId, chunk, embedding) => {
    const chunkId = crypto.randomUUID();

    const insert = db.prepare(`
        INSERT INTO fs_chunks (id, node_id, chunk_index, chunk_text, char_offset, importance_score, selection_reason, embedding)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `);

    insert.run(
        chunkId,
        nodeId,
        chunk.index,
        chunk.text,
        chunk.charOffset,
        chunk.importanceScore,
        chunk.selection_reason,
        toF32Blob(embedding)
    );

    db.prepare(`UPDATE fs_nodes SET chunk_count = chunk_count + 1 WHERE id = ?`).run(nodeId);

    return chunkId;
}

export const getFile = (fileId) => {
    const select = db.prepare(`SELECT * FROM fs_metadata WHERE id = ?`);
    return select.get(fileId);
}

export const getLastHistory = (nodeId) => {
    const select = db.prepare(`
        SELECT * FROM fs_node_history
        WHERE node_id = ? AND change_trigger IS NOT NULL
          AND (event_type IS NULL OR processed_at IS NOT NULL)
        ORDER BY captured_at DESC
        LIMIT 1
    `);
    return select.get(nodeId);
}

export const getChunks = (fileId) => {
    const select = db.prepare(`SELECT * FROM fs_chunks WHERE node_id = ? ORDER BY chunk_index ASC`);
    return select.all(fileId);
}

export const getAllNodes = () => {
    const select = db.prepare(`
        SELECT
            n.id, n.path, n.name, n.extension, n.parent_path, n.size_bytes,
            n.created_ts, n.modified_ts, n.index_status, n.chunk_count, n.failed_reason,
            m.summary
        FROM fs_nodes n
        LEFT JOIN fs_metadata m ON n.id = m.node_id
        WHERE n.is_deleted = 0
    `);
    return select.all();
}

export const getNodeDetails = (nodeId) => {
    const node = db.prepare(`SELECT * FROM fs_nodes WHERE id = ?`).get(nodeId);
    if (!node) return null;
    const metadata = db.prepare(`SELECT summary, updated_at FROM fs_metadata WHERE node_id = ?`).get(nodeId);
    const chunks = getChunks(nodeId);
    return { ...node, metadata, chunks };
}

export const getFilesCount = () => {
    const row = db.prepare(`
        SELECT COUNT(*) as count
        FROM fs_nodes
        WHERE is_deleted = 0
    `).get();
    return row ? row.count : 0;
}

export const getImages = () => {
    const select = db.prepare(`
        SELECT *
        FROM fs_nodes
        WHERE extension IN ('.png', '.jpg', '.jpeg') AND is_deleted = 0
        ORDER BY created_ts DESC
    `);
    return select.all();
}

export const getImagesCount = () => {
    const row = db.prepare(`
        SELECT COUNT(*) as count
        FROM fs_nodes
        WHERE extension IN ('.png', '.jpg', '.jpeg') AND is_deleted = 0
    `).get();
    return row ? row.count : 0;
}

