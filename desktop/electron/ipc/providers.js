import { ipcMain } from "electron";
import { getAppURL, getMainWindow } from "../main/window.js";
import { ConnectionError, getProviderService } from "../../lib/ai/index.js";

export function registerProviderIPC() {
  const service = getProviderService();

  // Keep arbitrary prompt execution private to main-process feature code.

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
