import { isSearchSender } from "../main/window.js";
import { notifyChatReady } from "../main/notifications.js";
import { ipcMain } from "electron";
import {
  updateChatTitle,
  getRecentChats,
  getAllChats,
  getChatById,
  createChat,
  createChatWithFirstMessage,
  saveMessageToChat,
} from "../../lib/chats/dbclient.js";

export function registerChatsIPC() {
  ipcMain.handle("chats:rename", (event, chatId, title) => {
    if (!isSearchSender(event)) return { success: false, error: "Invalid chat window." };
    try {
      return { success: updateChatTitle(chatId, title, true) };
    } catch (error) {
      return { success: false, error: error.message };
    }
  });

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

  ipcMain.handle("chats:save-message", async (event, { chatId, role, content }) => {
    if (!isSearchSender(event)) return { success: false, error: "Invalid chat window." };
    let messageId;
    try {
      messageId = saveMessageToChat({ chatId, role, content });
    } catch (error) {
      return { success: false, error: error.message };
    }
    if (role === "assistant") {
      try {
        notifyChatReady(chatId);
      } catch {
        console.warn("[BrainOS] Could not show the chat notification.");
      }
    }
    return { success: true, messageId };
  });

  ipcMain.handle("chats:get-recent-chats", async () => {
    try {
      const recentChats = getRecentChats();
      return { success: true, chats: recentChats };
    } catch (error) {
      return { success: false, error: error.message };
    }
  });

  ipcMain.handle("chats:get-all-chats", async (_, cursor, limit) => {
    try {
      const allChats = getAllChats(cursor, limit);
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
