import express from "express";
import { withActivityTransaction } from "../activityDb.js";
import { insertBrowserEvent } from "./browser.js";

const DEFAULT_PORT = 3456;
const DEFAULT_HOST = "127.0.0.1";

function setCorsHeaders(req, res, next) {
    res.setHeader("Access-Control-Allow-Origin", "*");
    res.setHeader("Access-Control-Allow-Methods", "GET,POST,OPTIONS");
    res.setHeader("Access-Control-Allow-Headers", "Content-Type");

    if (req.method === "OPTIONS") {
        res.sendStatus(204);
        return;
    }

    next();
}

function buildBrowserSessionEvent(event) {
    const timestamp_ms = new Date().getTime();

    return {
        ...event,
        entryType: "browser",
        type: "BROWSER_CONTEXT",
        timestamp_ms,
        app: "browser",
    };
}

/**
 * Starts the local browser event server used by the extension.
 *
 * @param {Object} options
 * @param {number} [options.port]
 * @param {string} [options.host]
 * @param {(event: object) => void} [options.onEvent]
 * @returns {Promise<{port: number, host: string, stop: () => Promise<void>}>}
 */
export function startBrowserServer({ port = DEFAULT_PORT, host = DEFAULT_HOST, onEvent } = {}) {
    const app = express();

    app.use(setCorsHeaders);
    app.use(express.json({ limit: "2mb" }));

    app.get("/health", (_req, res) => {
        res.json({ ok: true, service: "browser-events" });
    });

    app.post("/api/browser/events", (req, res) => {
        try {
            const browserEvent = buildBrowserSessionEvent(req.body ?? {});
            const inserted = withActivityTransaction(() => {
                const saved = insertBrowserEvent(browserEvent);
                if (saved.changes > 0) onEvent?.(saved);
                return saved;
            });

            res.status(201).json({
                ok: true,
                id: inserted.id,
                changes: inserted.changes,
            });
        } catch (err) {
            console.error("[Browser Server] event insert failed:", err.message);
            res.status(400).json({ ok: false, error: err.message });
        }
    });

    return new Promise((resolve, reject) => {
        const server = app.listen(port, host, () => {
            console.log(`[Browser Server] listening on http://${host}:${port}`);

            resolve({
                port,
                host,
                stop: () => new Promise((stopResolve, stopReject) => {
                    server.close((err) => {
                        if (err) {
                            stopReject(err);
                            return;
                        }

                        console.log("[Browser Server] stopped");
                        stopResolve();
                    });
                }),
            });
        });

        server.on("error", reject);
    });
}
