import { timelinePrompt } from "../ai/prompts/timeline.js";
import path from "path";
import fs from "fs";
import { getFile, getLastHistory } from "../../services/file_system/file.js";
import { backgroundEnabled, infer } from "../ai/index.js";
import { embedSummary } from "../ai/summary.js";
import { TRASH } from "../paths.js";
import { updateSessionSummary, updateSessionChunk } from "./sessionStore.js";

async function summarizeActivity(kind, payload, fallback) {
    if (!backgroundEnabled("timeline")) return { ...fallback, importance: 0.5, embedding: null };
    const { json } = await infer("timeline", timelinePrompt(kind, payload));
    if (typeof json.summary !== "string" || !json.summary.trim()) throw new Error("Missing activity summary.");
    const summary = json.summary.trim();
    return {
        title: typeof json.title === "string" && json.title.trim() ? json.title.slice(0, 120) : fallback.title,
        summary,
        chunkType: ["coding", "browsing", "writing"].includes(json.chunkType) ? json.chunkType : "mixed",
        importance: Number.isFinite(json.importance) ? Math.max(0, Math.min(1, json.importance)) : 0.5,
        embedding: await embedSummary(summary),
    };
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
    payload.session = { ...payload.session, chunks };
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

    // Derive dominantApp: pick the app with the highest focusTime that was
    // active at or before this chunk ended (uses the now-serialized apps array).
    const sessionObj = filePath ? getSessionPayload(filePath) : null;
    const dominantApp = Array.isArray(sessionObj?.apps) && sessionObj.apps.length > 0
        ? (sessionObj.apps
            .filter(a => a.startedAt <= (chunk.endedAt ?? Date.now()))
            .sort((a, b) => (b.focusTime ?? 0) - (a.focusTime ?? 0))[0]?.appName ?? null)
        : null;

    markSessionFile(filePath, { status: "processing", processingStartedAt: Date.now() });

    try {
        const { title, chunkType, summary, importance, embedding } = await summarizeActivity("chunk", {
            started_at: chunk.startedAt, ended_at: chunk.endedAt, dominantApp, events,
        }, {
            title: dominantApp || "Desktop activity", chunkType: "mixed",
            summary: `${events.length} recorded events${dominantApp ? " in " + dominantApp : ""}.`,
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
    let sessionObj = getSessionPayload(sessionFilePath);

    // Process any chunks that lack a summary (e.g. from shutdown or failed processing)
    if (sessionObj.chunks && sessionObj.chunks.length > 0) {
        let needsRefresh = false;
        for (let i = 0; i < sessionObj.chunks.length; i++) {
            const chunk = sessionObj.chunks[i];
            if (!chunk.summary && chunk.events && chunk.events.length > 0) {
                console.log(`[Memory] Processing missing chunk ${i} before session post`);
                try {
                    await chunkSession(sessionFilePath, i);
                    needsRefresh = true;
                } catch (err) {
                    console.error(`[Memory] Failed to process chunk ${i}:`, err.message);
                }
            }
        }
        if (needsRefresh) {
            sessionObj = getSessionPayload(sessionFilePath);
        }
    }

    const chunksPayload = (sessionObj.chunks || []).map((chunk) => ({
        title: chunk.title || "Untitled activity",
        chunkType: chunk.chunkType || "mixed",
        importance: typeof chunk.importance === "number" ? chunk.importance : 0.5,
        summary: chunk.summary || "No summary available.",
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

        if (!sessionObj.id) {
            console.warn("[Session] Skipping summary update: session ID is missing.");
            return;
        }

        updateSessionSummary(sessionObj.id, {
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