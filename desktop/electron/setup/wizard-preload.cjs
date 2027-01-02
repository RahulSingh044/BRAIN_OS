const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("setupWizard", {
  openExtensionPage: () => ipcRenderer.send("setup-wizard:extension-download"),
  finish: () => ipcRenderer.send("setup-wizard:decision", "finish"),
  cancel: () => ipcRenderer.send("setup-wizard:decision", "cancel"),
});
