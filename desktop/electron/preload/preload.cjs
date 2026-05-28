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

  // Oauth: {
  //   google: () => ipcRenderer.invoke("auth:google"),
  //   onGoogleSuccess: (callback) =>
  //     ipcRenderer.on("auth:google-success", (_, data) => callback(data))
  // },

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
    getIndexedFilesCount: () => ipcRenderer.invoke("get-indexed-files-count"),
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
    getAll: () => ipcRenderer.invoke("session:get-all")
  },

  spotlight: {
    searchApps: (query) => ipcRenderer.invoke("spotlight:search-apps", query),
    executeApp: (app) => ipcRenderer.invoke("spotlight:execute-app", app),
  },

  search: {
    query: (query) => ipcRenderer.invoke("search:query", { query }),
  },

  shell: {
    openExternal: (url) => ipcRenderer.invoke("shell:openExternal", url),
  },

});
