import Database from "better-sqlite3";
import { DATABASE } from "../paths.js";
import path from "path";
import fs from "fs";

// Ensure the db directory exists.
const dbDir = path.dirname(DATABASE);
if (!fs.existsSync(dbDir)) {
  fs.mkdirSync(dbDir, { recursive: true });
}

// Initialize db connection
export const db = new Database(DATABASE);
db.pragma("journal_mode = WAL");

// Initialize the table
db.exec(`
    CREATE TABLE IF NOT EXISTS app_sessions (
      id TEXT PRIMARY KEY,

      app_name TEXT NOT NULL,
      window_title TEXT NOT NULL,
      executable_path TEXT NOT NULL,

      started_at INTEGER NOT NULL,
      ended_at INTEGER,

      duration_seconds INTEGER,

      was_idle INTEGER DEFAULT 0
    )
  `);

