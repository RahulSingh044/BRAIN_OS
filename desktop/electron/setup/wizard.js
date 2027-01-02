import { BrowserWindow, ipcMain, shell } from "electron";
import path from "node:path";
import { fileURLToPath } from "node:url";

const directory = path.dirname(fileURLToPath(import.meta.url));

export function showSetupWizard({ screenAccessGranted = false } = {}) {
  return new Promise((resolve) => {
    const window = new BrowserWindow({
      width: 760,
      height: 590,
      minWidth: 620,
      minHeight: 480,
      title: "Set up BrainOS",
      backgroundColor: "#101820",
      show: false,
      webPreferences: {
        preload: path.join(directory, "wizard-preload.cjs"),
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
      },
    });
    let completed = false;
    function onDecision(event, decision) {
      if (event.sender !== window.webContents || !["finish", "cancel"].includes(decision)) return;
      completed = decision === "finish";
      window.close();
    }
    ipcMain.on("setup-wizard:decision", onDecision);
    function onExtensionDownload(event) {
      if (event.sender !== window.webContents) return;
      shell.openExternal("https://brainos-plum.vercel.app/browser-extension").catch(error => {
        console.warn("[BrainOS] Could not open extension download page:", error.message);
      });
    }
    ipcMain.on("setup-wizard:extension-download", onExtensionDownload);
    window.once("ready-to-show", () => window.show());
    window.once("closed", () => {
      ipcMain.removeListener("setup-wizard:decision", onDecision);
      ipcMain.removeListener("setup-wizard:extension-download", onExtensionDownload);
      resolve(completed);
    });
    window.loadFile(path.join(directory, "wizard.html"), {
      query: { screenAccess: screenAccessGranted ? "granted" : "unavailable" },
    }).catch(() => {
      if (!window.isDestroyed()) window.close();
    });
  });
}
