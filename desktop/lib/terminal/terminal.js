import { activityDb as db } from "../activityDb.js";
import crypto from "crypto";

db.exec(`
    CREATE TABLE IF NOT EXISTS terminal_events (
        id TEXT PRIMARY KEY,
        command TEXT,
        exit_code TEXT,
        cwd TEXT,
        timestamp_ms INTEGER NOT NULL,
        recorded_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        user_id TEXT
    )
`);

function buildTerminalEventId(event) {
    if (event.id) return event.id;

    const raw = [
        event.timestamp_ms ?? event.timestamp ?? "",
        event.exit_code ?? event.exitCode ?? "",
        event.cwd ?? "",
        event.command ?? "",
    ].join("|");

    return crypto.createHash("sha1").update(raw).digest("hex");
}

/**
 * Insert a terminal event into the database.
 * @param {Object} event - The terminal event
 * @param {string} [event.id] - Optional UUID
 * @param {string} [event.command] - The command executed
 * @param {string} [event.exit_code] - The exit code resulting from the command
 * @param {string} [event.cwd] - The current working directory
 * @param {string} [event.user_id] - The user ID
 * @returns {Object} The inserted event with its ID
 */
export function insertTerminalEvent(event) {
    const { command, cwd, user_id } = event;
    const exit_code = event.exit_code ?? event.exitCode;
    const timestamp_ms = event.timestamp_ms ?? event.timestamp;
    if (!Number.isFinite(Number(timestamp_ms)) || Number(timestamp_ms) <= 0) {
        throw new Error("terminal event requires a valid timestamp_ms");
    }

    const eventId = buildTerminalEventId(event);

    const stmt = db.prepare(`
        INSERT OR IGNORE INTO terminal_events (id, command, exit_code, cwd, timestamp_ms, user_id)
        VALUES (@id, @command, @exit_code, @cwd, @timestamp_ms, @user_id)
    `);

    // Convert undefined to null to avoid errors in better-sqlite3.
    const result = stmt.run({
        id: eventId,
        command: command ?? null,
        exit_code: exit_code ?? null,
        cwd: cwd ?? null,
        timestamp_ms: Number(timestamp_ms),
        user_id: user_id ?? null,
    });

    return {
        id: eventId,
        ...event,
        timestamp_ms: Number(timestamp_ms),
        lastInsertRowid: result.lastInsertRowid,
        changes: result.changes,
    };
}

/**
 * Read terminal events from the database.
 * @param {number} limit - Number of events to fetch (default: 100)
 * @param {number} offset - Offset for pagination (default: 0)
 * @returns {Array} Array of terminal events
 */
export function readTerminalEvents(limit = 100, offset = 0) {
    const stmt = db.prepare(`
        SELECT
            id,
            command,
            exit_code,
            cwd,
            timestamp_ms,
            datetime(timestamp_ms / 1000, 'unixepoch') AS timestamp,
            recorded_at,
            user_id
        FROM terminal_events
        ORDER BY timestamp_ms DESC
        LIMIT ? OFFSET ?
    `);

    return stmt.all(limit, offset);
}
