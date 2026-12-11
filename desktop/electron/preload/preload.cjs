const { contextBridge, ipcRenderer } = require("electron");

console.log("✅ preload loaded");

contextBridge.exposeInMainWorld("electronAPI", {
  app: {
    showMainWindow: () => ipcRenderer.invoke("app:show-main-window"),
  },

  auth: {
    login: (user) => ipcRenderer.invoke("user:login", user),
    register: (user) => ipcRenderer.invoke("user:register", user),
    me: () => ipcRenderer.invoke("auth:me"),
    logout: () => ipcRenderer.invoke("auth:clear"),
  },

  user: {
    save: (user) => ipcRenderer.invoke("user:save", user),
    get: () => ipcRenderer.invoke("user:get"),
  },

  files: {
    getDesktopFiles: () => ipcRenderer.invoke("get-desktop-files"),
    open: (filePath) => ipcRenderer.invoke("open-file", filePath),
    cancelScan: () => ipcRenderer.invoke("cancel-scan"),
    onScanProgress: (callback) => {
      const handler = (_, data) => callback(data);
      ipcRenderer.on("scan-progress", handler);
      return handler;
    },
    removeScanProgress: (handler) => {
      if (handler) {
        ipcRenderer.removeListener("scan-progress", handler);
      } else {
        ipcRenderer.removeAllListeners("scan-progress");
      }
    },
    getAllNodes: () => ipcRenderer.invoke("get-all-nodes"),
    getNodeDetails: (nodeId) => ipcRenderer.invoke("get-node-details", nodeId),
    getFilesCount: () => ipcRenderer.invoke("get-files-count"),
    getImages: () => ipcRenderer.invoke("get-images"),
    getImagesCount: () => ipcRenderer.invoke("get-images-count"),
  },

  notes: {
    semanticInsert: (files) =>
      ipcRenderer.invoke("backend:semantic-insert", files),

    search: (query) => ipcRenderer.invoke("backend:semantic-search", query),
  },

  watcher: {
    startWatch: (path) => ipcRenderer.invoke("watch:start", path),
    stopWatch: () => ipcRenderer.invoke("watch:stop"),
    getStatus: () => ipcRenderer.invoke("watch:status"),
    getLogs: () => ipcRenderer.invoke("watch:get-logs"),
    clearLogs: () => ipcRenderer.invoke("watch:clear-logs"),
    enableAudit: () => ipcRenderer.invoke("enable-audit"),
    onFileEvent: (cb) => ipcRenderer.on("watch:event", (_, data) => cb(data)),
  },

  sessions: {
    memoryTimeline: () => ipcRenderer.invoke("session:memory-timeline")
  },

  spotlight: {
    searchApps: (query) => ipcRenderer.invoke("spotlight:search-apps", query),
    executeApp: (app) => ipcRenderer.invoke("spotlight:execute-app", app),
    // Fired by the main process each time the spotlight window is shown, so the
    // renderer can start a fresh chat on every visit.
    onReset: (cb) => {
      const handler = () => cb();
      ipcRenderer.on("spotlight:reset", handler);
      return handler;
    },
    offReset: (handler) => {
      if (handler) ipcRenderer.removeListener("spotlight:reset", handler);
      else ipcRenderer.removeAllListeners("spotlight:reset");
    },
  },

  search: {
    query: (query, chatId, brief) => ipcRenderer.invoke("search:query", { query, chatId, brief }),
    newChat: () => ipcRenderer.invoke("search:new-chat"),
  },

  shell: {
    openExternal: (url) => ipcRenderer.invoke("shell:openExternal", url),
  },

  chats: {
    newChat: (userId, title) => ipcRenderer.invoke("chats:new-chat", { userId, title }),
    createWithFirstMessage: (userId, content) => ipcRenderer.invoke("chats:create-with-first-message", { userId, content }),
    saveMessage: (chatId, role, content) => ipcRenderer.invoke("chats:save-message", { chatId, role, content }),
    getRecentChats: (userId) => ipcRenderer.invoke("chats:get-recent-chats", userId),
    getAllChats: (userId, cursor, limit) => ipcRenderer.invoke("chats:get-all-chats", userId, cursor, limit),
    getChatById: (chatId) => ipcRenderer.invoke("chats:get-chat-by-id", chatId),
  }

});
