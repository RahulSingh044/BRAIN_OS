import Database from "better-sqlite3";
import { DATABASE } from "../paths.js";
import path from "path";
import fs from "fs";
import crypto from "crypto";

// Ensure the db directory exists.
const dbDir = path.dirname(DATABASE);
if (!fs.existsSync(dbDir)) {
    fs.mkdirSync(dbDir, { recursive: true });
}

// Initialize db connection
const db = new Database(DATABASE);
db.pragma("journal_mode = WAL");

// Initialize the table
db.exec(`
    CREATE TABLE IF NOT EXISTS browser_events (
        id TEXT PRIMARY KEY,
        title TEXT,
        url TEXT,
        description TEXT,
        text TEXT,
        duration INTEGER,
        selected TEXT,
        timestamp_ms INTEGER NOT NULL,
        recorded_at DATETIME DEFAULT CURRENT_TIMESTAMP
    )
`);

function normalizeStringArray(value, fieldName) {
    if (value == null) return [];
    if (Array.isArray(value)) {
        return value.map((item) => String(item));
    }
    throw new Error(`browser event ${fieldName} must be an array`);
}

function parseStringArray(value) {
    if (!value) return [];
    try {
        const parsed = JSON.parse(value);
        return Array.isArray(parsed) ? parsed.map((item) => String(item)) : [];
    } catch {
        return [];
    }
}

function rowToBrowserEvent(row) {
    if (!row) return row;
    return {
        ...row,
        selected: parseStringArray(row.selected),
    };
}

/**
 * Insert a browser event into the database.
 * Mirrors the backend BrowserContext shape, with arrays stored as JSON in SQLite.
 * @param {Object} event - The browser event
 * @param {string} [event.id] - Optional UUID
 * @param {string} [event.url] - Page URL
 * @param {string} [event.title] - Page title
 * @param {string} [event.text] - Extracted page text
 * @param {string[]} [event.headings] - Extracted page headings
 * @param {string[]} [event.code] - Extracted code blocks or snippets
 * @param {string} [event.user_id] - The user ID
 * @param {number} [event.timestamp_ms] - Epoch timestamp in milliseconds
 * @returns {Object} The inserted event with its ID
 */
export function insertBrowserEvent(event) {
    const { url, title, text, description, duration, selected } = event;
    const timestamp_ms = event.timestamp_ms ?? event.timestamp ?? Date.now();
    if (!Number.isFinite(Number(timestamp_ms)) || Number(timestamp_ms) <= 0) {
        throw new Error("browser event requires a valid timestamp_ms");
    }

    const eventId = event.id ?? crypto.randomUUID();

    const stmt = db.prepare(`
        INSERT OR IGNORE INTO browser_events (
            id,
            url,
            title,
            description,
            text,
            selected,
            duration,
            timestamp_ms
        )
        VALUES (
            @id,
            @url,
            @title,
            @description,
            @text,
            @selected,
            @duration,
            @timestamp_ms
        )
    `);

    // Convert undefined to null to avoid errors in better-sqlite3.
    const result = stmt.run({
        id: eventId,
        url: url ?? null,
        title: title ?? null,
        text: text ?? null,
        description: description ?? null,
        duration: duration ?? null,
        selected: JSON.stringify(selected) ?? null,
        timestamp_ms: Number(timestamp_ms)
    });

    return {
        ...event,
        id: eventId,
        description,
        text,
        selected,
        duration,
        timestamp_ms: Number(timestamp_ms),
        lastInsertRowid: result.lastInsertRowid,
        changes: result.changes,
    };
}

/**
 * Read browser events from the database.
 * @param {number} limit - Number of events to fetch (default: 100)
 * @param {number} offset - Offset for pagination (default: 0)
 * @returns {Array} Array of browser events
 */
export function readBrowserEvents(limit = 100, offset = 0) {
    const stmt = db.prepare(`
        SELECT
            id,
            url,
            title,
            text,
            description,
            selected,
            duration,
            timestamp_ms,
            datetime(timestamp_ms / 1000, 'unixepoch') AS created_at,
            recorded_at
        FROM browser_events
        ORDER BY timestamp_ms DESC
        LIMIT ? OFFSET ?
    `);

    return stmt.all(limit, offset).map(rowToBrowserEvent);
}

export function lastBrowserEvent() {
    const stmt = db.prepare(`
        SELECT
            id,
            url,
            title,
            text,
            description,
            selected,
            duration,
            timestamp_ms,
            datetime(timestamp_ms / 1000, 'unixepoch') AS created_at,
            recorded_at
        FROM browser_events
        ORDER BY timestamp_ms DESC
        LIMIT 1
    `);

    return rowToBrowserEvent(stmt.get());
}

// Ensure clean shutdown
process.on("exit", () => db.close());
process.on("SIGHUP", () => process.exit(128 + 1));
process.on("SIGINT", () => process.exit(128 + 2));
process.on("SIGTERM", () => process.exit(128 + 15));
