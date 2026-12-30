import { openEncryptedDatabase } from "../sqlite/encryptedDatabase.js";
import { DATABASE } from "../paths.js";
import path from "path";
import fs from "fs";
import crypto from "crypto";
import { loadSQLiteVec } from "../sqlite/loadSQLiteVec.js";

const dbDir = path.dirname(DATABASE);
if (!fs.existsSync(dbDir)) {
    fs.mkdirSync(dbDir, { recursive: true });
}

const db = openEncryptedDatabase(DATABASE);
db.pragma("foreign_keys = ON");
loadSQLiteVec(db);

db.exec(`
CREATE TABLE IF NOT EXISTS fs_nodes (
    id              TEXT PRIMARY KEY,

    -- identity
    path            TEXT NOT NULL UNIQUE,
    name            TEXT NOT NULL,      -- basename
    extension       TEXT,               -- lowercased, e.g. ".pdf" ".py" ""
    node_type       TEXT NOT NULL,      -- 'file' | 'dir'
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
`);

export function buildNodeId(filePath) {
    return crypto.createHash("sha1").update(filePath).digest("hex");
}

// Convert a JS float array → binary Buffer for sqlite-vec F32_BLOB columns.
// better-sqlite3 cannot bind a plain array to a single ? placeholder.
function toF32Blob(floatArray) {
    return Buffer.from(new Float32Array(floatArray).buffer);
}

export const insertNode = (filePath) => {
    const nodeId = buildNodeId(filePath);
    const now = Date.now();

    const insert = db.prepare(`
        INSERT INTO fs_nodes (id, path, name, extension, node_type, parent_path, size_bytes, created_ts, modified_ts, last_accessed_ts, index_status, indexed_at, chunk_count, is_deleted, deleted_ts, recorded_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    insert.run(
        nodeId,
        filePath,
        path.basename(filePath),
        path.extname(filePath),
        fs.statSync(filePath).isDirectory() ? "dir" : "file",
        path.dirname(filePath),
        fs.statSync(filePath).size,
        fs.statSync(filePath).birthtimeMs,
        fs.statSync(filePath).mtimeMs,
        fs.statSync(filePath).atimeMs,
        "pending",
        null,
        0,
        0,
        null,
        now,
    );

    return nodeId;
}

export const findNodeByPath = (filePath) => {
    const select = db.prepare("SELECT * FROM fs_nodes WHERE path = ?");
    return select.get(filePath);
}

export const saveFile = (file) => {
    const fileId = crypto.randomUUID();

    const insert = db.prepare(`
        INSERT INTO fs_metadata (id, node_id, summary, embedding)
        VALUES (?, ?, ?, ?)
    `);

    insert.run(
        fileId,
        file.nodeId,
        file.summary,
        toF32Blob(file.embedding)
    );

    return fileId;
}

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

export const updateNodeStatus = (nodeId, status, failedReason = null) => {
    const update = db.prepare("UPDATE fs_nodes SET index_status = ?, indexed_at = ?, failed_reason = ? WHERE id = ?");
    update.run(status, Date.now(), failedReason, nodeId);
}

export const getFile = (fileId) => {
    const select = db.prepare(`SELECT * FROM fs_metadata WHERE id = ?`);
    return select.get(fileId);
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
    const row = db.prepare(`SELECT COUNT(*) as count FROM fs_nodes WHERE is_deleted = 0`).get();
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
