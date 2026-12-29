import fs from "fs";
import path from "path";
import { closeSession } from "./sessionStore.js";
import { postSession as defaultPostSession } from "./postSession.js";
import { MEMORY_SESSION, TRASH } from "../paths.js";

export function listPendingSessionFiles() {
    fs.mkdirSync(MEMORY_SESSION, { recursive: true });
    return fs.readdirSync(MEMORY_SESSION)
        .filter((name) => name.endsWith(".json"))
        .map((name) => path.join(MEMORY_SESSION, name));
}

function readPayload(filePath) {
    const raw = fs.readFileSync(filePath, "utf8");
    const payload = JSON.parse(raw);
    return { ...payload, session: payload.session ?? payload };
}

function writePayload(filePath, payload) {
    fs.writeFileSync(filePath, JSON.stringify(payload, null, 2), "utf8");
}

function normalizeSession(session, filePath) {
    return {
        ...session,
        dirs: Array.isArray(session.dirs) ? session.dirs : [...(session.dirs ?? [])],
        files: Array.isArray(session.files) ? session.files : [...(session.files ?? [])],
        chunks: Array.isArray(session.chunks) ? session.chunks : [],
        sessionFilePath: filePath,
    };
}

function eventTimestamp(event) {
    const timestamp = Number(event?.timestamp_ms ?? event?.timestamp);
    return Number.isFinite(timestamp) ? timestamp : 0;
}

function prepareRecoveredSession(filePath, payload, session) {
    const chunks = session.chunks.map(chunk => {
        if (chunk.endedAt) return chunk;

        const endedAt = (chunk.events ?? []).reduce(
            (latest, event) => Math.max(latest, eventTimestamp(event) + 1),
            chunk.startedAt
        );
        return { ...chunk, endedAt, reason: chunk.reason || "recovered" };
    });
    const endedAt = chunks.reduce(
        (latest, chunk) => Math.max(latest, chunk.endedAt),
        Math.max(session.startedAt, session.endedAt ?? 0)
    );
    const recovered = {
        ...session,
        chunks,
        endedAt,
        reason: session.reason ?? "recovered",
        dominantDir: session.dominantDir ?? session.dirs[0] ?? null,
    };

    // Save the recovered boundaries for retries. SQLite is finalized after summaries are stored.
    writePayload(filePath, {
        ...payload,
        status: "closed",
        closedAt: endedAt,
        recoveredAt: Date.now(),
        session: recovered,
    });
    return recovered;
}

function trashEmptySessionFile(filePath, sessionId) {
    fs.mkdirSync(TRASH, { recursive: true });
    const trashPath = path.join(TRASH, `${sessionId || path.basename(filePath, ".json")}.json`);
    fs.renameSync(filePath, trashPath);
}

export async function recoverMemorySessions(files, { postSession = defaultPostSession, signal } = {}) {
    let recovered = 0;
    let posted = 0;
    let trashed = 0;

    for (const filePath of files) {
        if (signal?.aborted) break;
        try {
            const payload = readPayload(filePath);
            let session = normalizeSession(payload.session, filePath);
            if (!session.id) continue;

            if (payload.status === "open" || !session.endedAt || session.chunks.some(chunk => !chunk.endedAt)) {
                session = prepareRecoveredSession(filePath, payload, session);
                recovered += 1;
            }

            if (!session.chunks.some(chunk => chunk.events?.length)) {
                closeSession(session);
                trashEmptySessionFile(filePath, session.id);
                trashed += 1;
                continue;
            }

            await postSession(filePath);
            posted += 1;
        } catch (error) {
            // A prior pass may already have archived this file.
            if (error.code === "ENOENT" && !fs.existsSync(filePath)) continue;
            console.error("[MemoryRecovery] Failed to recover session:", path.basename(filePath), error.message);
        }
    }

    return { recovered, posted, trashed };
}
