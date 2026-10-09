import Database from "better-sqlite3";
import path from "path";
import fs from "fs";
import crypto from "crypto";
import Store from "electron-store";

const store = new Store();

function getUserId() {
  let userId = store.get("user")?.id;
  if (!userId) {
    userId = crypto.randomUUID();
    store.set("user", { id: userId, name: "Guest" });
  }
  return userId;
}

import { RAG_DB } from "../paths.js";

const dbDir = path.dirname(RAG_DB);
if (!fs.existsSync(dbDir)) {
  fs.mkdirSync(dbDir, { recursive: true });
}

export const db = new Database(RAG_DB);
db.pragma("journal_mode = WAL");

db.exec(`
  CREATE TABLE IF NOT EXISTS chats (
    id TEXT PRIMARY KEY,
    user_id TEXT,
    title TEXT,
    created_at TEXT DEFAULT CURRENT_TIMESTAMP
  );

  CREATE TABLE IF NOT EXISTS messages (
    id TEXT PRIMARY KEY,
    chat_id TEXT NOT NULL,
    role TEXT NOT NULL,
    content TEXT NOT NULL,
    created_at TEXT DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY(chat_id) REFERENCES chats(id)
  );

  CREATE TABLE IF NOT EXISTS working_memory (
    id TEXT PRIMARY KEY,
    chat_id TEXT UNIQUE,
    active_task TEXT,
    entities_in_focus TEXT,
    open_questions TEXT,
    updated_at TEXT DEFAULT CURRENT_TIMESTAMP,
    expires_at TEXT,
    FOREIGN KEY(chat_id) REFERENCES chats(id)
  );

  CREATE TABLE IF NOT EXISTS semantic_memories (
    id TEXT PRIMARY KEY,
    user_id TEXT,
    scope TEXT,
    content TEXT,
    importance REAL,
    embedding BLOB
  );

  CREATE TABLE IF NOT EXISTS episodic_memories (
    id TEXT PRIMARY KEY,
    user_id TEXT,
    event TEXT,
    importance REAL,
    embedding BLOB
  );
`);

export const createChatUUID = () => crypto.randomUUID();

export function createChat({ userId = getUserId(), title = "New chat" } = {}) {
  const chatId = createChatUUID();
  // Skipped inserting into chats - Backend handles this
  return chatId;
}


export function createChatWithFirstMessage({ userId = getUserId(), content }) {
  const normalizedContent = String(content ?? "").trim().replace(/\s+/g, " ");
  if (!normalizedContent) {
    throw new Error("A non-empty first message is required");
  }

  const title = normalizedContent.length > 60
    ? `${normalizedContent.slice(0, 57).trimEnd()}...`
    : normalizedContent;

  return db.transaction(() => {
    const chatId = createChat({ userId, title });
    // Skipped updating title - Backend generates LLM title

    const messageId = saveMessageToChat({ chatId, role: "user", content: normalizedContent });
    return { chatId, messageId };
  })();
}

export function saveMessageToChat({ chatId, role, content }) {
  if (!chatId) {
    throw new Error("chatId is required to save a message");
  }

  const messageId = crypto.randomUUID();
  // Skipped inserting into messages - Backend handles this
  return messageId;
}

export function getChatMessages(chatId) {
  return db.prepare(
    `SELECT id, chat_id, role, content, created_at
     FROM messages
     WHERE chat_id = ?
     ORDER BY created_at ASC`
  ).all(chatId);
}

export function getRecentChats(userId = getUserId()) {
  return db.prepare(
    `SELECT id, title, created_at
     FROM chats
     WHERE user_id = ?
     and exists (select 1 from messages where messages.chat_id = chats.id)
     ORDER BY created_at DESC
     LIMIT 8`
  ).all(userId);
}

export function getAllChats(userId = getUserId(), cursor = null, limit = 20) {
  const query = cursor
    ? `
      SELECT *
      FROM chats
      WHERE user_id = ?
      and exists (select 1 from messages where messages.chat_id = chats.id)
        AND created_at < (
          SELECT created_at
          FROM chats
          WHERE id = ? AND user_id = ?
        )
      ORDER BY created_at DESC
      LIMIT ?
    `
    : `
      SELECT *
      FROM chats
      WHERE user_id = ?
      and exists (select 1 from messages where messages.chat_id = chats.id)
      ORDER BY created_at DESC
      LIMIT ?
    `;

  const stmt = db.prepare(query);
  const chats = cursor
    ? stmt.all(userId, cursor, userId, limit)
    : stmt.all(userId, limit);

  return {
    chats,
    nextCursor: chats.length === limit ? chats[chats.length - 1].id : null,
  };
}

export function getChatById(chatId) {
  const chat = db.prepare(`SELECT * FROM chats WHERE id = ?`).get(chatId);
  if (!chat) return null;

  const messages = getChatMessages(chatId);
  return {
    ...chat,
    messages,
  };
}
