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
  ipcMain.handle("chats:new-chat", (_, { userId, title } = {}) => {
    try {
      const chatUUID = createChat({ userId, title });
      return { success: true, chatUUID };
    } catch (error) {
      return { success: false, error: error.message };
    }
  });

  ipcMain.handle("chats:create-with-first-message", (_, { userId, content } = {}) => {
    try {
      const { chatId, messageId } = createChatWithFirstMessage({ userId, content });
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
