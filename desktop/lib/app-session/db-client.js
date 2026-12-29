import { activityDb as db } from "../activityDb.js";
export { db };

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

