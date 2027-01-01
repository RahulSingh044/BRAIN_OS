const { contextBridge, ipcRenderer } = require("electron");

console.log("✅ preload loaded");

contextBridge.exposeInMainWorld("electronAPI", {
  app: {
    showMainWindow: () => ipcRenderer.invoke("app:show-main-window"),
  },

  providers: {
    state: () => ipcRenderer.invoke("providers:state"),
    saveModels: (assignments, background) => ipcRenderer.invoke("providers:saveModels", { assignments, background }),
    finish: () => ipcRenderer.invoke("providers:finish"),
    openKeys: (provider) => ipcRenderer.invoke("providers:openKeys", provider),
    save: (input) => ipcRenderer.invoke("providers:save", input),
    test: (id) => ipcRenderer.invoke("providers:test", id),
    remove: (id) => ipcRenderer.invoke("providers:remove", id),
    onKeyIssues: (callback) => {
      const listener = (_, issues) => callback(issues);
      ipcRenderer.on("providers:key-issues", listener);
      return () => { ipcRenderer.removeListener("providers:key-issues", listener); };
    },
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
    query: (query, chatId, brief, modelChoice) => ipcRenderer.invoke("search:query", { query, chatId, brief, modelChoice }),
    newChat: () => ipcRenderer.invoke("search:new-chat"),
  },

  shell: {
    openExternal: (url) => ipcRenderer.invoke("shell:openExternal", url),
  },

  chats: {
    rename: (chatId, title) => ipcRenderer.invoke("chats:rename", chatId, title),
    newChat: (title) => ipcRenderer.invoke("chats:new-chat", { title }),
    createWithFirstMessage: (content) => ipcRenderer.invoke("chats:create-with-first-message", { content }),
    saveMessage: (chatId, role, content) => ipcRenderer.invoke("chats:save-message", { chatId, role, content }),
    getRecentChats: () => ipcRenderer.invoke("chats:get-recent-chats"),
    getAllChats: (cursor, limit) => ipcRenderer.invoke("chats:get-all-chats", cursor, limit),
    getChatById: (chatId) => ipcRenderer.invoke("chats:get-chat-by-id", chatId),
  }

});
