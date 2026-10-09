import fs from "fs";
import path from "path";
import os from "os";
import { fileURLToPath } from "url";

function resolveBrainOsDir() {
    if (process.env.BRAINOS_USER_DATA) return process.env.BRAINOS_USER_DATA;
    if (process.platform === "win32") {
        const appData = process.env.APPDATA || path.join(os.homedir(), "AppData", "Roaming");
        return path.join(appData, "brain-os");
    }
    if (process.platform === "darwin") {
        return path.join(os.homedir(), "Library", "Application Support", "brain-os");
    }
    return path.join(os.homedir(), ".config", "brain-os");
}

export const BRAINOS_DIR = resolveBrainOsDir();
export const EVENTS_LOG = path.join(BRAINOS_DIR, "Logs", "events.log");
export const LAST_SEEN_FILE = path.join(BRAINOS_DIR, "Logs", "last_seen.json");
export const INITIAL_FS_SYNC_FILE = path.join(BRAINOS_DIR, "Logs", "initial_fs_sync.json");
export const SCAN_QUEUE_FILE = path.join(BRAINOS_DIR, "Logs", "scan_queue.json");
export const FILE_WATCHER_LOG = path.join(BRAINOS_DIR, "Logs", "file_watcher.log");
export const PID_FILE = path.join(BRAINOS_DIR, "Logs", "agent.pid");
export const READY_FILE = path.join(BRAINOS_DIR, "Logs", "agent.ready");
export const LOG_FILE = path.join(BRAINOS_DIR, "Logs", "agent.log");
export const DATABASE = path.join(BRAINOS_DIR, "Database", "brainos.db");
export const RAG_DB = path.join(BRAINOS_DIR, "Database", "brainos_rag_chats.sqlite");
export const MEMORY_SESSION = path.join(BRAINOS_DIR, "Memory");
export const TRASH = path.join(BRAINOS_DIR, "Trash");

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const exeExt = process.platform === "win32" ? ".exe" : "";
export const SUMMARY_BINARY = path.join(__dirname, "..", "services", "memory", "dist", `session_summary${exeExt}`);
export const SUMMARY_SCRIPT = path.join(__dirname, "..", "services", "memory", "summary.py");

export function ensureBrainOsDir() {
    fs.mkdirSync(BRAINOS_DIR, { recursive: true });
    fs.mkdirSync(MEMORY_SESSION, { recursive: true });
    fs.mkdirSync(TRASH, { recursive: true });
}



