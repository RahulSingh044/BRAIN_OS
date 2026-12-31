import { app, dialog, ipcMain, Menu, Tray, nativeImage, safeStorage, shell, systemPreferences } from "electron";
import fs from "node:fs";
import { BRAINOS_DIR } from "../../lib/paths.js";
import { initializeDatabaseEncryption } from "../../lib/sqlite/encryptedDatabase.js";
import path from "path";
import { fileURLToPath } from "url";
import {
  createWindow,
  createSpotlightWindow,
  toggleSpotlightWindow,
  showMainWindow,
  allowAppQuit,
} from "./window.js";
import { registerAgentIPC } from "../ipc/agent.js";
import { registerSpotlightIPC } from "../ipc/spotlight.ipc.js";
import { registerStartup } from "./startup.js";
import { installHook } from "../../lib/terminal/installShellHook.js";
import {
  registerSpotlightShortcut,
  unregisterShortcuts,
} from "../shortcut/spotlight.shortcut.js";
import { startNextServer, stopNextServer } from "./start-production.js";

// Spotlight
import { setApps } from "../../lib/spotlight/app.cache.js";
import { initializeSearch } from "../../lib/spotlight/fuse.js";
import { resolveLinuxIcon } from "../../lib/spotlight/spotlight-icon-resolver.js";
import { registerIconProtocol } from "../protocols/icon.protocol.js";
import { generateAliases } from "../../lib/spotlight/spotlight-alias.js";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);


// Disable GPU hardware acceleration to prevent GPU process crashes (SIGSEGV / exit_code=139)
app.disableHardwareAcceleration();
app.commandLine.appendSwitch("disable-gpu");
app.commandLine.appendSwitch("disable-software-rasterizer");

// Ignore EPIPE errors on stdout/stderr in packaged apps on Windows
process.on("uncaughtException", (err) => {
  if (err.code === "EPIPE") return;
  console.error("Uncaught Exception:", err);
});

fs.mkdirSync(BRAINOS_DIR, { recursive: true });
app.setPath("userData", BRAINOS_DIR);
const gotTheLock = app.requestSingleInstanceLock();
if (!gotTheLock) app.quit();

let stopAgent;
let startupComplete = false;
let showOnStartup = false;
let tray;
let canQuit = false;
let isStoppingAgent = false;

// NOTE: Do NOT enable GlobalShortcutsPortal on Wayland — it routes shortcut
// registration through the XDG portal which silently fails in most GNOME setups,
// causing every globalShortcut.register() call to return false.
// Electron's XWayland fallback handles global shortcuts reliably instead.

// When a second launch attempt arrives, bring the existing window to focus.
function showWhenReady() {
  if (startupComplete) showMainWindow();
  else showOnStartup = true;
}

app.on("second-instance", showWhenReady);

function quitApp() {
  allowAppQuit();
  app.quit();
}

async function requestScreenRecordingPermission(forcePrompt = false) {
  if (process.platform !== "darwin") return true;

  const status = systemPreferences.getMediaAccessStatus("screen");
  if (status === "granted" && !forcePrompt) return true;

  const { response } = await dialog.showMessageBox({
    type: "info",
    title: "Screen Recording Access",
    message: "BrainOS needs Screen Recording access to identify the apps and windows you use.",
    detail: "macOS requires you to enable this in System Settings. BrainOS cannot grant this permission automatically. After enabling BrainOS under Privacy & Security > Screen Recording, quit and reopen the app.",
    buttons: ["Open System Settings", "Continue without access"],
    defaultId: 0,
    cancelId: 1,
    noLink: true,
  });

  if (response !== 0) return false;

  await shell.openExternal("x-apple.systempreferences:com.apple.preference.security?Privacy_ScreenCapture");
  return false;
}

function createTray() {
  if (tray) return tray;

  const iconPath = path.join(__dirname, "../../public/window.svg");
  const icon = nativeImage.createFromPath(iconPath);
  const fallbackIcon = nativeImage.createFromDataURL(
    "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAABAAAAAQCAYAAAAf8/9hAAAAIklEQVR4nGNgGAWjYBSMglEwCkbBKBgFo2AUjIIRMAoGAAQQAAH4aey7AAAAAElFTkSuQmCC",
  );
  tray = new Tray(icon.isEmpty() ? fallbackIcon : icon);

  tray.setToolTip("Brain OS");
  tray.setContextMenu(
    Menu.buildFromTemplate([
      {
        label: "Open Brain OS",
        click: () => showMainWindow(),
      },
      {
        label: "Toggle Spotlight",
        click: () => toggleSpotlightWindow(),
      },
      { type: "separator" },
      {
        label: "Quit Brain OS",
        click: () => quitApp(),
      },
    ]),
  );
  tray.on("click", () => showMainWindow());

  return tray;
}

function registerAppIPC() {
  ipcMain.handle("app:show-main-window", () => {
    showMainWindow();
    return { success: true };
  });
}

function withTimeout(promise, ms) {
  return Promise.race([
    promise,
    new Promise((resolve) => setTimeout(resolve, ms)),
  ]);
}

app.commandLine.appendSwitch("ozone-platform", "x11");

if (gotTheLock) app.whenReady().then(async () => {
  // These modules open SQLite during import. Unseal the key first.
  initializeDatabaseEncryption(safeStorage);
  const [
    { registerProviderIPC },
    { registerSemanticIPC },
    { registerFileIPC },
    { syncFileSystem },
    { registerSessionIPC },
    { registerChatsIPC },
    agent,
    { getInstalledApps },
  ] = await Promise.all([
    import("../ipc/providers.js"),
    import("../ipc/semantic.ipc.js"),
    import("../ipc/file.ipc.js"),
    import("../../lib/file_event/fs_node.js"),
    import("../ipc/sessions.js"),
    import("../ipc/chats.js"),
    import("../daemon/agent.js"),
    import("../../services/spotlight/app-indexer.js"),
  ]);
  stopAgent = agent.stopAgent;

  try {
    const isBackgroundStartup = process.argv.includes("--background-startup");

    // Register IPC before any window can receive user input.
    registerIconProtocol();
    registerAppIPC();
    registerSemanticIPC();
    registerFileIPC();
    registerAgentIPC();
    registerSessionIPC();
    registerChatsIPC();
    registerProviderIPC();
    registerSpotlightIPC();

    // 1. Install terminal hook
    await installHook();

    // 4. Sync all local files to the database
    await syncFileSystem();

    createTray();

    // 2. Register startup with OS (idempotent — safe every run)
    registerStartup();

    // 3. One-time agent health check — launch or fix if broken
    // No need to spawn a separate node process now; the agent runs inside Electron.
    try {
      const trackAppWindows = await requestScreenRecordingPermission();
      const agentStatus = await agent.startAgent({
        trackAppWindows,
        onScreenRecordingDenied: () => {
          void requestScreenRecordingPermission(true).catch((error) => {
            console.warn("[BrainOS] Could not open Screen Recording settings:", error.message);
          });
        },
      });
      console.log("[BrainOS] agent status:", agentStatus);
    } catch (err) {
      console.warn("[BrainOS] agent failed to start:", err.message);
    }

    if (app.isPackaged) {
      const port = await startNextServer();

      const startTime = Date.now();
      while (Date.now() - startTime < 30000) {
        try {
          const res = await fetch(`http://127.0.0.1:${port}`);
          if (res.ok) break;
        } catch {
          // ignore and retry
        }
        await new Promise((resolve) => setTimeout(resolve, 500));
      }
    }

    // Spotlight window — global shortcut toggle
    registerSpotlightShortcut(toggleSpotlightWindow);
    // Pre-create the window so first trigger is instant
    createSpotlightWindow();

    const apps = (await getInstalledApps()).map((app) => ({
      ...app,
      icon: resolveLinuxIcon(app.icon),
      aliases: generateAliases(app.name),
    }));

    initializeSearch(apps);

    setApps(apps);

    // 6. Create main window
    startupComplete = true;
    if (!isBackgroundStartup || showOnStartup) {
      createWindow();
    }
  } catch (err) {
    console.warn("[BrainOS] App ready failed:", err.message);
  }
}).catch(error => {
  dialog.showErrorBox("BrainOS could not start", error.message);
  app.exit(1);
});

// On macOS, clicking the dock icon re-creates or shows the main window.
app.on("activate", showWhenReady);

app.on("window-all-closed", (e) => {
  // Keep the main process alive so global Spotlight remains available.
  e.preventDefault();
});

app.on("before-quit", (event) => {
  if (!gotTheLock || canQuit || isStoppingAgent) return;

  event.preventDefault();
  isStoppingAgent = true;
  allowAppQuit();
  unregisterShortcuts();

  withTimeout(Promise.resolve(stopAgent?.("app-quit")), 5000)
    .catch((err) => {
      console.warn("[BrainOS] agent stop failed:", err.message);
    })
    .finally(() => {
      stopNextServer();
      canQuit = true;
      app.quit();
    });
});
