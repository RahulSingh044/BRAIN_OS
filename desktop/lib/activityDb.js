import Database from "better-sqlite3";
import fs from "node:fs";
import path from "node:path";
import { DATABASE } from "./paths.js";

fs.mkdirSync(path.dirname(DATABASE), { recursive: true });
export const activityDb = new Database(DATABASE);
activityDb.pragma("journal_mode = WAL");
activityDb.pragma("foreign_keys = ON");

export const withActivityTransaction = callback => activityDb.transaction(callback)();
