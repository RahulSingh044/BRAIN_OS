import { ipcMain } from "electron";
import {
  getRecentChats,
  getAllChats,
  getChatById,
  createChat,
  createChatWithFirstMessage,
  saveMessageToChat,
} from "../../lib/chats/dbclient.js";

export function registerChatsIPC() {
  // User identity is owned by the main process (dbclient.getUserId() reads the
  // logged-in user from electron-store). We deliberately ignore any userId the
  // renderer passes so that chat *creation* and chat *retrieval* always agree —
  // otherwise chats get created under one id (e.g. "guest") and listed under
  // another, and the history list comes back empty.
  ipcMain.handle("chats:new-chat", (_, { title } = {}) => {
    try {
      const chatUUID = createChat({ title });
      return { success: true, chatUUID };
    } catch (error) {
      return { success: false, error: error.message };
    }
  });

  ipcMain.handle("chats:create-with-first-message", (_, { content } = {}) => {
    try {
      const { chatId, messageId } = createChatWithFirstMessage({ content });
      return { success: true, chatUUID: chatId, messageId };
    } catch (error) {
      return { success: false, error: error.message };
    }
  });

  ipcMain.handle("chats:save-message", async (_, { chatId, role, content }) => {
    try {
      const messageId = saveMessageToChat({ chatId, role, content });
      return { success: true, messageId };
    } catch (error) {
      return { success: false, error: error.message };
    }
  });

  ipcMain.handle("chats:get-recent-chats", async (_, userId) => {
    try {
      const recentChats = getRecentChats(userId);
      return { success: true, chats: recentChats };
    } catch (error) {
      return { success: false, error: error.message };
    }
  });

  ipcMain.handle("chats:get-all-chats", async (_, userId, cursor, limit) => {
    try {
      const allChats = getAllChats(userId, cursor, limit);
      return { success: true, chats: allChats };
    } catch (error) {
      return { success: false, error: error.message };
    }
  });

  ipcMain.handle("chats:get-chat-by-id", async (_, chatId) => {
    try {
      const chat = getChatById(chatId);
      if (chat) {
        return { success: true, chat };
      }
      return { success: false, error: "Chat not found" };
    } catch (error) {
      return { success: false, error: error.message };
    }
  });
}
