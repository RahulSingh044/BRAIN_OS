import fs from "fs";
import path from "path";
import readline from "readline";

import { withActivityTransaction } from "../activityDb.js";
import { EVENTS_LOG } from "../paths.js";
import { insertTerminalEvent } from "./terminal.js";
import { saveLastSeenTimestamp } from "./lastSeen.js";

// How many bytes we have already consumed from the log file.
let _cursor = 0;
let _lastProcessedTimestamp = 0;

// Reference to the fs.watch watcher so we can stop it on app quit.
let _watcher = null;

function ensureEventsLogFile() {
    try {
        const stat = fs.statSync(EVENTS_LOG);
        if (stat.isDirectory()) {
            fs.rmSync(EVENTS_LOG, { recursive: true, force: true });
        }
    } catch {}
    if (!fs.existsSync(EVENTS_LOG)) {
        try {
            fs.mkdirSync(path.dirname(EVENTS_LOG), { recursive: true });
            fs.writeFileSync(EVENTS_LOG, "", "utf8");
        } catch (err) {
            // File may be locked by a PowerShell Add-Content call — non-fatal.
            console.warn("[BrainOS] Could not create events.log (may be locked):", err.message);
        }
    }
}

/**
 * Parse a single raw log line into a structured event object.
 *
 * Line format written by every shell hook:
 *   TIMESTAMP_MS|EXIT_CODE|CWD|COMMAND
 *
 * The COMMAND field may itself contain pipe characters (e.g. `ls | grep foo`).
 * We split on the first three `|` only, so the rest is treated as the command.
 */
function parseLine(line) {
    line = line.trim();
    if (!line) return null;

    // Split on first 3 pipes only
    const parts = line.split("|");
    if (parts.length < 4) return null;

    const [ts, exitCode, cwd, ...cmdParts] = parts;

    const timestamp = Number(ts);
    if (!Number.isFinite(timestamp) || timestamp <= 0) return null;

    return {
        entryType: "terminal",
        timestamp,
        exitCode: exitCode.trim(),
        cwd: cwd.trim(),
        command: cmdParts.join("|").replace(/\\\|/g, "|").trim(),
    };
}

function markProcessed(timestampMs) {
    const numericTs = Number(timestampMs);
    if (!Number.isFinite(numericTs) || numericTs <= _lastProcessedTimestamp) return;

    _lastProcessedTimestamp = numericTs;
    void saveLastSeenTimestamp(numericTs);
}

function processTerminalEvent(event, source, onEvent) {
    try {
        const inserted = withActivityTransaction(() => {
            const saved = insertTerminalEvent(event);
            if (saved.changes > 0) onEvent?.({ ...event, id: saved.id });
            return saved;
        });
        if (inserted.changes > 0) markProcessed(event.timestamp);
    } catch (err) {
        console.error(`[BrainOS] ${source} callback threw:`, err.message);
    }
}

/**
 * Read every new line that was appended to the log file since we last checked.
 * Fires  for each valid parsed line.
 */
function drainNewLines(onEvent) {
    let stat;
    try {
        stat = fs.statSync(EVENTS_LOG);
    } catch {
        return; // file not yet created
    }

    if (stat.size <= _cursor) {
        // File was truncated / rotated — reset cursor
        if (stat.size < _cursor) _cursor = 0;
        return;
    }

    const stream = fs.createReadStream(EVENTS_LOG, {
        start: _cursor,
        end: stat.size - 1,
        encoding: "utf8",
    });

    _cursor = stat.size;

    const rl = readline.createInterface({ input: stream, crlfDelay: Infinity });
    rl.on("line", (line) => {
        const event = parseLine(line);
        if (event) processTerminalEvent(event, "drainNewLines", onEvent);
    });
}

/**
 * Drain events that were written while the app was closed.
 * Call once at startup before starting the watcher.
 *
 * @param {(event: object) => void} 
 * @param {number} [sinceMs]  Only replay events newer than this epoch-ms.
 *                            Pass 0 / omit to replay everything.
 */
export function replayMissedEvents(options = {}) {
    const { lastSeen: sinceMs = 0, onEvent } =
        typeof options === "number" ? { lastSeen: options } : options;

    return new Promise((resolve) => {
        ensureEventsLogFile();
        if (!fs.existsSync(EVENTS_LOG)) {
            resolve();
            return;
        }

        const stream = fs.createReadStream(EVENTS_LOG, { encoding: "utf8" });
        const rl = readline.createInterface({ input: stream, crlfDelay: Infinity });

        rl.on("line", (line) => {
            const event = parseLine(line);
            if (!event) return;
            if (sinceMs && event.timestamp <= sinceMs) return;
            processTerminalEvent(event, "replayMissedEvents", onEvent);
        });

        rl.on("close", () => {
            // After replay, set the cursor to the end of the file so the live
            // watcher only picks up genuinely new lines.
            try {
                _cursor = fs.statSync(EVENTS_LOG).size;
            } catch {
                _cursor = 0;
            }
            resolve();
        });
    });
}

/**
 * Start watching the events log for new terminal commands.
 *
 * @param {(event: object) => void}    Called for every new command.
 * @returns {{ stop: () => void }}             Call stop() when the app quits.
 */
export function startCommandWatcher({ onEvent } = {}) {
    ensureEventsLogFile();

    // Set cursor to end so we only process lines written after this call
    // (replayMissedEvents should have been called before this)
    try {
        _cursor = fs.statSync(EVENTS_LOG).size;
    } catch {
        _cursor = 0;
    }

    const eventsDir = path.dirname(EVENTS_LOG);
    const eventsFile = path.basename(EVENTS_LOG);

    // Watch the directory so log rotation or file recreation doesn't detach us.
    _watcher = fs.watch(eventsDir, { persistent: false }, (eventType, filename) => {
        if (filename && filename.toString() !== eventsFile) return;
        if (eventType === "change" || eventType === "rename") {
            ensureEventsLogFile();
            drainNewLines(onEvent);
        }
    });

    _watcher.on("error", (err) => {
        console.error("[BrainOS] fs.watch error:", err.message);
        // Attempt to re-attach after a short delay
        setTimeout(() => {
            stop();
            startCommandWatcher({ onEvent });
        }, 2000);
    });

    console.log("[BrainOS] Command watcher started →", EVENTS_LOG);

    return { stop };
}

function stop() {
    if (_watcher) {
        _watcher.close();
        _watcher = null;
        console.log("[BrainOS] Command watcher stopped.");
    }
}

/**
 * Rotate the log file: archive the current log with a timestamp suffix
 * and start fresh. Call this periodically (e.g. once a day) to prevent
 * unbounded growth.
 */
export function rotateLog() {
    if (!fs.existsSync(EVENTS_LOG)) return;

    const stat = fs.statSync(EVENTS_LOG);
    if (stat.size === 0) return;

    const ts = new Date().toISOString().replace(/[:.]/g, "-");
    const archive = path.join(path.dirname(EVENTS_LOG), `events-${ts}.log`);
    try {
        fs.renameSync(EVENTS_LOG, archive);
        fs.writeFileSync(EVENTS_LOG, "", "utf8");
    } catch (err) {
        console.warn("[BrainOS] Log rotation failed (file may be locked):", err.message);
        return;
    }
    _cursor = 0;

    console.log(`[BrainOS] Log rotated to ${archive}`);
}

export function getLastProcessedTimestamp() {
    return _lastProcessedTimestamp;
}
