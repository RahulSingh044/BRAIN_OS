import Database from "better-sqlite3-multiple-ciphers";
import { randomBytes } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { BRAINOS_DIR, DATABASE, RAG_DB } from "../paths.js";

const keyFile = path.join(BRAINOS_DIR, "database-key.bin");
const plaintextHeader = Buffer.from("SQLite format 3\0");
let databaseKey;

function rejectPlaintext(file) {
    let fd;
    try {
        fd = fs.openSync(file, "r");
    } catch (error) {
        if (error.code === "ENOENT") return;
        throw error;
    }
    try {
        const header = Buffer.alloc(plaintextHeader.length);
        fs.readSync(fd, header, 0, header.length, 0);
        if (header.equals(plaintextHeader)) {
            throw new Error("An existing BrainOS database is plaintext and needs to be converted before startup.");
        }
    } finally {
        fs.closeSync(fd);
    }
}

export function initializeDatabaseEncryption(storage) {
    if (databaseKey) return;
    for (const file of [DATABASE, RAG_DB]) rejectPlaintext(file);
    if (!storage.isEncryptionAvailable() ||
        (process.platform === "linux" && storage.getSelectedStorageBackend() === "basic_text")) {
        throw new Error("Unlock your system keyring and restart BrainOS to open the encrypted databases.");
    }

    let key;
    if (fs.existsSync(keyFile)) {
        try {
            key = storage.decryptString(fs.readFileSync(keyFile));
        } catch {
            throw new Error("The saved BrainOS database key could not be unlocked.");
        }
    } else {
        if ([DATABASE, RAG_DB].some(file => fs.existsSync(file))) {
            throw new Error("The BrainOS database key is missing. Restore it before opening these databases.");
        }
        key = randomBytes(32).toString("hex");
        fs.mkdirSync(BRAINOS_DIR, { recursive: true });
        fs.writeFileSync(keyFile, storage.encryptString(key), { flag: "wx", mode: 0o600, flush: true });
    }
    if (!/^[0-9a-f]{64}$/.test(key)) throw new Error("The saved BrainOS database key is invalid.");
    databaseKey = Buffer.from(key, "utf8");
}

export function openEncryptedDatabase(file) {
    if (!databaseKey) throw new Error("Database encryption has not been initialized.");
    rejectPlaintext(file);
    fs.mkdirSync(path.dirname(file), { recursive: true });

    const db = new Database(file);
    try {
        db.pragma("cipher = 'chacha20'");
        db.key(databaseKey);
        // Verify the key before callers can execute queries.
        db.prepare("SELECT count(*) FROM sqlite_schema").get();
        db.pragma("temp_store = MEMORY");
        if (db.pragma("journal_mode = WAL", { simple: true }) !== "wal") {
            throw new Error("Could not enable WAL on the encrypted database.");
        }
        return db;
    } catch (error) {
        db.close();
        if (error.code === "SQLITE_NOTADB") {
            throw new Error("The encrypted BrainOS database could not be opened with its saved key.");
        }
        throw error;
    }
}
