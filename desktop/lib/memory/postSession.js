import { timelinePrompt } from "../ai/prompts/timeline.js";
import { backgroundEnabled, infer } from "../ai/index.js";
import { embedSummary } from "../ai/summary.js";
import path from "node:path";
import {
    getReadyChunks,
    getReadySessions,
    getChunkActivity,
    getSessionChunks,
    updateSessionChunk,
    updateSessionSummary,
} from "./sessionStore.js";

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

function summaryFields(result, dominantApp) {
    return {
        type: result.chunkType ?? "mixed",
        dominantApp,
        title: result.title,
        summary: result.summary,
        embedding: result.embedding ? new Float32Array(result.embedding) : null,
        importance: result.importance,
    };
}

async function summarizeChunk(chunk, isStopped) {
    const { events, apps } = getChunkActivity(chunk.id);
    const dominantApp = apps[0]?.app_name ?? chunk.dominant_app;
    const filePath = events.find(event => event.path)?.path;
    const dominantDir = events.find(event => event.cwd)?.cwd ?? (filePath ? path.dirname(filePath) : chunk.dominant_dir);
    const result = await summarizeActivity("chunk", {
        started_at: chunk.started_at,
        ended_at: chunk.ended_at,
        apps,
        events,
    }, {
        title: dominantApp || "Desktop activity",
        summary: `${events.length} recorded events${dominantApp ? " in " + dominantApp : ""}.`,
    });
    if (!isStopped()) updateSessionChunk(chunk.id, { ...summaryFields(result, dominantApp), dominantDir });
}

async function summarizeSession(session, isStopped) {
    const chunks = getSessionChunks(session.id);
    const dominantApp = chunks.find(chunk => chunk.dominant_app)?.dominant_app ?? session.dominant_app;
    const result = await summarizeActivity("session", chunks, {
        title: session.title || dominantApp || "Desktop session",
        summary: chunks.map(chunk => chunk.summary).join(" ").slice(0, 600) || "No recorded activity.",
    });
    if (!isStopped()) updateSessionSummary(session.id, summaryFields(result, dominantApp));
}

export function startSessionSummaryWorker() {
    let stopped = false;
    let running = false;
    const isStopped = () => stopped;

    async function processReady(getReady, summarize) {
        for (const record of getReady()) {
            if (stopped) return;
            try {
                await summarize(record, isStopped);
            } catch (error) {
                console.warn("[Memory] Could not save activity summary:", error.message);
            }
        }
    }

    async function poll() {
        if (stopped || running) return;
        running = true;
        try {
            await processReady(getReadyChunks, summarizeChunk);
            if (!stopped) await processReady(getReadySessions, summarizeSession);
        } catch (error) {
            console.warn("[Memory] Could not read ready activity summaries:", error.message);
        } finally {
            running = false;
        }
    }

    const timer = setInterval(poll, 2_000);
    timer.unref();
    void poll();
    return {
        stop() {
            stopped = true;
            clearInterval(timer);
        },
    };
}
