import { filePrompt, visionPrompt } from "../../lib/ai/prompts/files.js";
import { extractChunks } from "../../lib/file_event/chunking.js";
import {
    findNodeByPath,
    completeFileChanges,
    getPendingFileChanges,
    recordFileChange,
    insertNode,
    replaceChunks,
    saveFile,
    softDeleteNode,
    snapshotIfSignificant,
    updateNode,
    updateNodeStatus,
} from "./file.js";
import { nativeImage } from "electron";
import { backgroundEnabled, embedOptional, infer } from "../../lib/ai/index.js";
import { embedSummary } from "../../lib/ai/summary.js";
import path from "path";
import fs from "fs";

const TEXT_EXTENSIONS = new Set([
    ".txt", ".md", ".py", ".js", ".ts", ".tsx", ".jsx",
    ".java", ".c", ".cpp", ".h", ".hpp", ".html", ".css",
    ".json", ".xml", ".yml", ".yaml", ".sh", ".bat",
    ".go", ".rs", ".kt", ".swift", ".rb", ".php",
    ".sql", ".toml", ".ini", ".cfg",
]);
 
const IMAGE_EXTENSIONS = new Set([
    ".png", ".jpg", ".jpeg", ".gif", ".tif", ".tiff", ".bmp", ".pdf",
    ".webp", ".svg",
]);
 
const EXT_TO_LANGUAGE = {
    ".py": "python",   ".js": "javascript", ".ts": "typescript",
    ".tsx": "typescript", ".jsx": "javascript", ".java": "java",
    ".cpp": "cpp",     ".c": "c",           ".h": "c",
    ".hpp": "cpp",     ".html": "html",     ".css": "css",
    ".json": "json",   ".xml": "xml",       ".yml": "yaml",
    ".yaml": "yaml",   ".sh": "shell",      ".bat": "shell",
    ".md": "markdown", ".txt": "text",      ".go": "go",
    ".rs": "rust",     ".kt": "kotlin",     ".sql": "sql",
    ".toml": "toml",   ".rb": "ruby",       ".php": "php",
};

const SETTLE_DELAY_MS     = 45_000;   // 45 seconds quiet = file has settled
const AUTOSAVE_SETTLE_MS  = 60_000;   // 60 seconds for rapid autosave patterns
const MANUAL_SAVE_SETTLE_MS = 15_000; // 15 seconds for deliberate slow saves
 
function normalizePath(inputPath) {
    const resolved = path.resolve(inputPath);
    return process.platform === "win32" ? resolved.toLowerCase() : resolved;
}

/**
 * Compute settle delay based on recent event frequency for this node.
 * Rapid autosave (< 5s intervals) → longer wait.
 * Slow manual saves (> 15s intervals) → shorter wait.
 */
function computeSettleDelay(times) {
    if (times.length < 3) return SETTLE_DELAY_MS;
    const intervals = [];
    for (let i = 1; i < times.length; i++) {
        intervals.push(times[i] - times[i - 1]);
    }
    const avg = intervals.reduce((a, b) => a + b, 0) / intervals.length;
 
    if (avg < 5_000)  return AUTOSAVE_SETTLE_MS;    // rapid autosave
    if (avg < 15_000) return SETTLE_DELAY_MS;        // normal autosave
    return MANUAL_SAVE_SETTLE_MS;                    // slow/manual saves
}

async function _reindexFile(filePath, nodeId, options = {}) {
    const oldNode = findNodeByPath(filePath);

    // Update disk metadata on the node
    const updatedId = updateNode(filePath);
    if (!updatedId) {
        console.warn(`[scanner] File disappeared before re-index: ${filePath}`);
        softDeleteNode(filePath);
        return { path: filePath, nodeId, deleted: true };
    }
 
    const ext = path.extname(filePath).toLowerCase();
 
    if (IMAGE_EXTENSIONS.has(ext)) {
        return scanImage(filePath, options);
    }
 
    if (!TEXT_EXTENSIONS.has(ext)) {
        updateNodeStatus(nodeId, "skipped");
        return { path: filePath, nodeId, skipped: true };
    }
 
    // ── Extract new chunks ────────────────────────────────────
    const chunks = extractChunks(filePath, { maxChunks: 10, charLimit: 500 });
    if (!chunks || chunks.length === 0) {
        const emptySummary = `${path.basename(filePath)}: empty or unreadable file.`;
        saveFile({ nodeId, summary: emptySummary, embedding: null });
        updateNodeStatus(nodeId, "indexed");
        return { path: filePath, nodeId, chunkCount: 0, summary: emptySummary };
    }
 
    const newFileSummary = await analyzeFile(filePath, chunks);
    if (options.isCurrent?.() === false) return;
    const { chunkEmbeddings, embedding: newEmbedding } = newFileSummary;
    const newSizeBytes = fs.statSync(filePath).size;
 
    // ── Snapshot BEFORE overwriting if change is significant ──
    snapshotIfSignificant(nodeId, newEmbedding, chunks, {
        oldNode,
        newSizeBytes,
        historyId: options.eventId,
    });
 
    // ── Overwrite chunks and metadata with new versions ───────
    replaceChunks(nodeId, chunks, chunkEmbeddings);
    saveFile({ nodeId, summary: newFileSummary.summary, embedding: newEmbedding });
    updateNodeStatus(nodeId, "indexed");
 
    console.log(`[scanner] Re-indexed: ${filePath}`);
    return { path: filePath, nodeId, chunkCount: chunks.length, summary: newFileSummary.summary };
}

async function analyzeFile(filePath, chunks) {
    const name = path.basename(filePath);
    const language = EXT_TO_LANGUAGE[path.extname(name).toLowerCase()] ?? "text";
    const excerpts = chunks.map(chunk => chunk.text);
    let summary = name;
    if (backgroundEnabled("file_summary")) {
        try {
            const { json } = await infer("file_summary", filePrompt(name, language, excerpts));
            if (typeof json.summary === "string" && json.summary.trim()) summary = json.summary.trim();
        } catch (error) {
            console.warn("[scanner] Using filename for summary:", error.code ?? "unavailable");
        }
    }
    const [embedding = null, ...chunkEmbeddings] = await embedOptional([
        summary === name ? name + "\n" + excerpts[0] : summary,
        ...excerpts,
    ]);
    return { summary, embedding, chunkEmbeddings };
}

export const scanFile = async (filePath, options = {}) => {
    let node = findNodeByPath(filePath);
    if (!node) {
        try {
            insertNode(filePath);
            node = findNodeByPath(filePath);
            if (!node) throw new Error("Insert failed");
        } catch (e) {
            console.log(`[scanner] Node not found and could not be inserted, skipping: ${filePath}`, e.message);
            return null;
        }
    }
 
    // ── Extract chunks ────────────────────────────────────────
    const chunks = extractChunks(filePath, { maxChunks: 10, charLimit: 500 });
    if (!chunks || chunks.length === 0) {
        // Empty or unreadable file — record a placeholder summary
        const emptySummary = `${path.basename(filePath)}: empty or unreadable file.`;
        // No embedding for empty files — save metadata only
        saveFile({ id: options.eventId, nodeId: node.id, summary: emptySummary, embedding: null });
        updateNodeStatus(node.id, "indexed");
        return { path: filePath, nodeId: node.id, chunkCount: 0, summary: emptySummary };
    }
 
    const fileSummary = await analyzeFile(filePath, chunks);
    if (options.isCurrent?.() === false) return;
    replaceChunks(node.id, chunks, fileSummary.chunkEmbeddings);
    saveFile({ id: options.eventId, nodeId: node.id, summary: fileSummary.summary, embedding: fileSummary.embedding });
    updateNodeStatus(node.id, "indexed");
 
    return {
        path:       filePath,
        nodeId:     node.id,
        chunkCount: chunks.length,
        summary:    fileSummary.summary,
    };
};
 
export const scanImage = async (filePath, options = {}) => {
    let node = findNodeByPath(filePath);
    if (!node) {
        try {
            insertNode(filePath);
            node = findNodeByPath(filePath);
            if (!node) throw new Error("Insert failed");
        } catch (e) {
            console.log(`[scanner] Node not found and could not be inserted for image, skipping: ${filePath}`, e.message);
            return null;
        }
    }
 
    try {
        // No OCR service or implicit cloud fallback. PDFs require a separate page renderer.
        if (!backgroundEnabled("image_understanding") || path.extname(filePath).toLowerCase() === ".pdf") {
            updateNodeStatus(node.id, "skipped");
            return { path: filePath, nodeId: node.id, skipped: true };
        }
        let image = nativeImage.createFromBuffer(await fs.promises.readFile(filePath));
        if (image.isEmpty()) throw new Error("Unsupported image format.");
        const { width, height } = image.getSize();
        if (Math.max(width, height) > 1600) {
            image = image.resize(width >= height ? { width: 1600 } : { height: 1600 });
        }
        const { json } = await infer("image_understanding", visionPrompt(image.toJPEG(90).toString("base64")));
        if (typeof json.summary !== "string" || !json.summary.trim()) throw new Error("Missing image summary.");
        const summary = json.summary.trim();
        const text = typeof json.extracted_text === "string" ? json.extracted_text.trim() : "";
        const chunks = (text.match(/[\s\S]{1,500}/gu) ?? []).map((part, index) => ({
            index, text: part, selection_reason: "vision",
        }));
        const embedding = await embedSummary(summary);
        if (options.isCurrent?.() === false) return;
        saveFile({ id: options.eventId, nodeId: node.id, summary, embedding });
        replaceChunks(node.id, chunks);
        updateNodeStatus(node.id, "indexed");
        return { path: filePath, nodeId: node.id, chunkCount: chunks.length, summary };

    } catch (err) {
        if (options.isCurrent?.() === false) return;
        console.warn(`[scanner] Image scan error for ${filePath}:`, err.message);
        updateNodeStatus(node.id, "failed", err.message);
        return { path: filePath, nodeId: node.id, chunkCount: 0, summary: null, failed: true };
    }
};

const getScanner = (filePath) => {
    const ext = path.extname(filePath).toLowerCase();
    return {
        [IMAGE_EXTENSIONS.has(ext)]: scanImage,
        [TEXT_EXTENSIONS.has(ext)]: scanFile,
    }.true ?? null;
};

const QUEUE_POLL_MS = 1_000;
const QUEUE_RETRY_MS = 30_000;
const MAX_CONCURRENT_SCANS = 4;

async function processQueuedFile(job, isCurrent) {
    const latest = job.events.at(-1);
    const filePath = latest.path;
    if (latest.type === "DELETED") {
        softDeleteNode(filePath);
        return;
    }
    try {
        if (!fs.statSync(filePath).isFile()) {
            softDeleteNode(filePath);
            return;
        }
    } catch (error) {
        if (error.code !== "ENOENT" && error.code !== "ENOTDIR") throw error;
        softDeleteNode(filePath);
        return;
    }

    const node = findNodeByPath(filePath);
    if (!node) return;

    const scanner = getScanner(filePath);
    if (!scanner) {
        updateNodeStatus(node.id, "skipped");
        return;
    }

    const lastDeletion = job.events.findLastIndex(event => event.type === "DELETED");
    const creation = job.events.slice(lastDeletion + 1).findLast(event => event.type === "CREATED");
    if (creation || node.indexed_at == null) {
        updateNode(filePath);
        await scanner(filePath, { eventId: creation?.id ?? latest.id, isCurrent });
    } else {
        await _reindexFile(filePath, node.id, { eventId: latest.id, isCurrent });
    }
}

export function startFileEventQueue() {
    const pending = new Map();
    const active = new Set();
    let stopped = false;

    function addPending(event) {
        const key = normalizePath(event.path);
        const events = [...(pending.get(key)?.events ?? []), event];
        const recent = events.slice(-5).map(change => change.timestamp_ms);
        const delay = event.type === "DELETED" ? 0 : computeSettleDelay(recent);
        pending.set(key, { events, dueAt: event.timestamp_ms + delay });
    }

    for (const event of getPendingFileChanges()) addPending(event);

    async function processJob(key, job) {
        active.add(key);
        const isCurrent = () => !stopped && pending.get(key) === job;
        try {
            await processQueuedFile(job, isCurrent);
            if (isCurrent()) {
                completeFileChanges(job.events.map(event => event.id));
                pending.delete(key);
            }
        } catch (error) {
            console.warn("[file queue] File processing will retry:", error.code ?? error.message);
            if (isCurrent()) job.dueAt = Date.now() + QUEUE_RETRY_MS;
        } finally {
            active.delete(key);
        }
    }

    function poll() {
        const now = Date.now();
        for (const [key, job] of pending) {
            if (active.size >= MAX_CONCURRENT_SCANS) break;
            if (!active.has(key) && now >= job.dueAt) void processJob(key, job);
        }
    }

    poll();
    const timer = setInterval(poll, QUEUE_POLL_MS);
    timer.unref();
    return {
        enqueue(event) {
            if (stopped) return;
            if (!["CREATED", "MODIFIED", "DELETED"].includes(event.type)) return;
            if (event.type !== "DELETED" && !getScanner(event.path)) return;
            if (!recordFileChange(event)) return false;
            addPending(event);
            return true;
        },
        stop() {
            stopped = true;
            clearInterval(timer);
        }
    };
}
