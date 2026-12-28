import { ipcMain, safeStorage, shell } from "electron";
import Store from "electron-store";
import { getAppURL, getMainWindow } from "../main/window.js";
import { ConnectionError, createConnections } from "../../lib/ai/connections.js";

export function registerProviderIPC() {
  const service = createConnections(new Store({ name: "ai-providers" }), safeStorage,
    url => shell.openExternal(url));

  for (const action of ["state", "saveModels", "save", "test", "remove", "openKeys", "finish"]) {
    ipcMain.handle("providers:" + action, async (event, input) => {
      try {
        const frame = event.senderFrame;
        if (!frame || event.sender !== getMainWindow()?.webContents ||
            frame !== event.sender.mainFrame || new URL(frame.url).origin !== getAppURL()) {
          return { error: "Open provider settings in the main BrainOS window." };
        }
        return { data: await service[action](input) };
      } catch (error) {
        return { error: error instanceof ConnectionError ? error.message :
          "Could not complete this action. Check system storage and retry." };
      }
    });
  }
}
