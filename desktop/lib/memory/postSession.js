import { timelinePrompt } from "../ai/prompts/timeline.js";
import path from "path";
import fs from "fs";
import { getFile, getLastHistory } from "../../services/file_system/file.js";
import { backgroundEnabled, infer } from "../ai/index.js";
import { embedSummary } from "../ai/summary.js";
import { TRASH } from "../paths.js";
import { updateSessionSummary, updateSessionChunk } from "./sessionStore.js";

async function summarizeActivity(kind, payload, fallback) {
    const local = { ...fallback, importance: 0.5, embedding: null };
    try {
        if (!backgroundEnabled("timeline")) return local;
        const { json } = await infer("timeline", timelinePrompt(kind, payload));
        if (typeof json.summary !== "string" || !json.summary.trim()) throw new Error("Missing activity summary.");
        const summary = json.summary.trim();
        return {
            title: typeof json.title === "string" && json.title.trim() ? json.title.trim().slice(0, 120) : fallback.title,
            summary,
            chunkType: ["coding", "browsing", "writing"].includes(json.chunkType) ? json.chunkType : "mixed",
            importance: Number.isFinite(json.importance) ? Math.max(0, Math.min(1, json.importance)) : 0.5,
            embedding: await embedSummary(summary),
        };
    } catch (error) {
        console.warn("[Memory] Using local activity summary:", error.code ?? "unavailable");
        return local;
    }
}

function readChunk(sessionOrPath, chunkIndex) {
    if (typeof sessionOrPath !== "string") return { chunk: sessionOrPath, filePath: null };

    const raw = fs.readFileSync(sessionOrPath, "utf8");
    const payload = JSON.parse(raw);
    const chunks = payload.session ? payload.session.chunks : payload.chunks;

    return { chunk: chunks[chunkIndex], filePath: sessionOrPath };
}

function getSessionPayload(sessionFilePath) {
    const raw = fs.readFileSync(sessionFilePath, "utf8");
    const payload = JSON.parse(raw);
    return payload.session ? payload.session : payload;
}

function markSessionFile(filePath, patch) {
    if (!filePath || !fs.existsSync(filePath)) return;

    const raw = fs.readFileSync(filePath, "utf8");
    const payload = JSON.parse(raw);
    fs.writeFileSync(filePath, JSON.stringify({ ...payload, ...patch }, null, 2), "utf8");
}

function writeChunkResultToFile(filePath, chunkIndex, result) {
    if (!filePath || !fs.existsSync(filePath)) return;

    const raw = fs.readFileSync(filePath, "utf8");
    const payload = JSON.parse(raw);
    const chunks = payload.session ? payload.session.chunks : payload.chunks;
    if (!chunks || !chunks[chunkIndex]) return;

    chunks[chunkIndex] = { ...chunks[chunkIndex], ...result };
    payload.session = { ...(payload.session ?? payload), chunks };
    fs.writeFileSync(filePath, JSON.stringify(payload, null, 2), "utf8");
}

function trashSessionFile(filePath, sessionId) {
    if (!filePath || !fs.existsSync(filePath)) return null;

    fs.mkdirSync(TRASH, { recursive: true });
    const trashPath = path.join(TRASH, `${sessionId || path.basename(filePath, ".json")}.json`);
    fs.renameSync(filePath, trashPath);
    return trashPath;
}

function processEvents(events) {
    const processedEvents = [];
    for (const event of events) {
        if (event.entryType === "file") {
            if (event.type === "CREATED") {
                const metadata = getFile(event.id);
                if (!metadata || !metadata.summary) continue;

                event.fileSummary = metadata.summary;
            } else if (event.type === "MODIFIED") {
                const history = getLastHistory(event.id);
                if (!history || !history.summary) continue;

                const metadata = getFile(event.id);
                if (!metadata || !metadata.summary) continue;

                event.currentSummary = metadata.summary;
                event.previousSummary = history.summary;
            }
        }
        processedEvents.push(event);
    }
    return processedEvents;
}

export async function chunkSession(sessionOrPath, chunkIndex) {
    const { chunk, filePath } = readChunk(sessionOrPath, chunkIndex);
    if (!chunk) return;
    const sessionId = chunk.id;
    const events = processEvents(chunk.events ?? []);

    const apps = Array.isArray(chunk.apps) ? chunk.apps : Array.from(chunk.apps?.values() ?? []);
    const dominantApp = apps
        .filter(app => app.appName)
        .sort((a, b) => (b.focusTime ?? 0) - (a.focusTime ?? 0))[0]?.appName ?? null;

    markSessionFile(filePath, { status: "processing", processingStartedAt: Date.now() });

    try {
        const { title, chunkType, summary, importance, embedding } = await summarizeActivity("chunk", {
            started_at: chunk.startedAt, ended_at: chunk.endedAt, dominantApp, events,
        }, {
            title: dominantApp || "Desktop activity", chunkType: "mixed",
            summary: `${chunk.events?.length ?? 0} recorded events${dominantApp ? " in " + dominantApp : ""}.`,
        });

        let embeddingVec = null;
        if (Array.isArray(embedding) && embedding.length > 0) {
            embeddingVec = new Float32Array(embedding);
        }

        const importanceValue = typeof importance === "number" ? importance : parseFloat(importance) || 0.5;

        updateSessionChunk(sessionId, {
            chunkIndex,
            startedAt: chunk.startedAt,
            endedAt: chunk.endedAt,
            type: chunkType ?? null,
            dominantApp: dominantApp,
            dominantDir: chunk.dominantDir ?? null,
            title: title ?? null,
            summary: summary ?? null,
            importance: importanceValue,
            embedding: embeddingVec
        });

        writeChunkResultToFile(filePath, chunkIndex, {
            title: title ?? null,
            chunkType: chunkType ?? null,
            importance: importanceValue,
            summary: summary ?? null,
            embedding: Array.isArray(embedding) ? embedding : null,
        });

    } catch (error) {
        markSessionFile(filePath, { status: "closed", processingError: error.message });
        console.error("[Memory] Summary failed:", error);
        throw error;
    }
}

export const postSession = async (sessionFilePath) => {
    const pending = getSessionPayload(sessionFilePath);
    if (!pending.id) throw new Error("Session ID is missing.");

    // Keep the file available for retry if a chunk cannot be saved.
    for (const [index, chunk] of (pending.chunks ?? []).entries()) {
        if (!chunk.summary && chunk.events?.length) {
            await chunkSession(sessionFilePath, index);
        }
    }

    const sessionObj = getSessionPayload(sessionFilePath);
    const chunksPayload = (sessionObj.chunks ?? []).filter(chunk => chunk.summary).map(chunk => ({
        title: chunk.title || "Desktop activity",
        chunkType: chunk.chunkType || "mixed",
        importance: typeof chunk.importance === "number" ? chunk.importance : 0.5,
        summary: chunk.summary,
    }));

    markSessionFile(sessionFilePath, { status: "processing", processingStartedAt: Date.now() });

    try {
        const { title, summary, importance, embedding } = await summarizeActivity("session", chunksPayload, {
            title: sessionObj.title || sessionObj.dominantApp || "Desktop session",
            summary: chunksPayload.map(c => c.summary).join(" ").slice(0, 600) || "No recorded activity.",
        });

        let embeddingVec = null;
        if (Array.isArray(embedding) && embedding.length > 0) {
            embeddingVec = new Float32Array(embedding);
        }

        updateSessionSummary(sessionObj.id, {
            startedAt: sessionObj.startedAt,
            endedAt: sessionObj.endedAt,
            sessionType: sessionObj.sessionType || null,
            dominantApp: sessionObj.dominantApp || null,
            dominantDir: sessionObj.dominantDir || null,
            title: title || sessionObj.title || null,
            summary: summary ?? null,
            embedding: embeddingVec,
            importance: typeof importance === "number" ? importance : 0.5
        });

        markSessionFile(sessionFilePath, { status: "closed", summary: summary ?? null });

        trashSessionFile(sessionFilePath);
    } catch (error) {
        markSessionFile(sessionFilePath, { status: "closed", processingError: error.message });
        console.error("[Memory] Session summary failed:", error);
        throw error;
    }
}