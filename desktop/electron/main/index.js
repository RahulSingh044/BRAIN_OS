import dotenv from "dotenv";
import { app, ipcMain, Menu, Tray, nativeImage } from "electron";
import path from "path";
import { fileURLToPath } from "url";
import {
  createWindow,
  createSpotlightWindow,
  toggleSpotlightWindow,
  showMainWindow,
  allowAppQuit,
} from "./window.js";
import { registerAuthIPC } from "../ipc/auth.ipc.js";
import { registerSemanticIPC } from "../ipc/semantic.ipc.js";
import { registerFileIPC } from "../ipc/file.ipc.js";
import { handleDeepLink } from "../Oauth/deepLinkHandler.js";
import { registerAgentIPC } from "../ipc/agent.js";
import { registerSpotlightIPC } from "../ipc/spotlight.ipc.js";
import { registerStartup } from "./startup.js";
import { installHook } from "../../lib/terminal/installShellHook.js";
import { syncFileSystem } from "../../lib/file_event/fs_node.js";
import { registerSessionIPC } from "../ipc/sessions.js";
import { registerChatsIPC } from "../ipc/chats.js";
import {
  registerSpotlightShortcut,
  unregisterShortcuts,
} from "../shortcut/spotlight.shortcut.js";
import { startAgent, stopAgent } from "../daemon/agent.js";
import { startNextServer, stopNextServer } from "./start-production.js";
import { runtimePort } from "../runtime.js";

// Spotlight
import { getInstalledApps } from "../../services/spotlight/app-indexer.js";
import { setApps } from "../../lib/spotlight/app.cache.js";
import { initializeSearch } from "../../lib/spotlight/fuse.js";
import { resolveLinuxIcon } from "../../lib/spotlight/spotlight-icon-resolver.js";
import { registerIconProtocol } from "../protocols/icon.protocol.js";
import { generateAliases } from "../../lib/spotlight/spotlight-alias.js";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Explicitly load .env from the packaged resources directory
dotenv.config({ path: path.join(__dirname, "../../.env") });

// Disable GPU hardware acceleration to prevent GPU process crashes (SIGSEGV / exit_code=139)
app.disableHardwareAcceleration();
app.commandLine.appendSwitch("disable-gpu");
app.commandLine.appendSwitch("disable-software-rasterizer");


// Ignore EPIPE errors on stdout/stderr in packaged apps on Windows
process.on("uncaughtException", (err) => {
  if (err.code === "EPIPE") return;
  console.error("Uncaught Exception:", err);
});

// ── Prevent multiple instances from running simultaneously ──
// Without this, every re-launch (OS startup, crash, tray click, startup
// registration) would spawn a new Electron process — leading to 80+
// concurrent BrainOS processes accumulating in Task Manager.
const gotTheLock = app.requestSingleInstanceLock();
if (!gotTheLock) {
  // Another instance is already running — quit immediately.
  app.quit();
}

let tray;
let canQuit = false;
let isStoppingAgent = false;

// app.setAsDefaultProtocolClient("BRAINOS")

// NOTE: Do NOT enable GlobalShortcutsPortal on Wayland — it routes shortcut
// registration through the XDG portal which silently fails in most GNOME setups,
// causing every globalShortcut.register() call to return false.
// Electron's XWayland fallback handles global shortcuts reliably instead.

app.on("open-url", (event, url) => {
  event.preventDefault();
  handleDeepLink(url);
});

// When a second launch attempt arrives, bring the existing window to focus.
app.on("second-instance", () => {
  showMainWindow();
});

function quitApp() {
  allowAppQuit();
  app.quit();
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

app.whenReady().then(async () => {
  try {
    const isBackgroundStartup = process.argv.includes("--background-startup");

    // Register IPC before any window can receive user input.
    registerIconProtocol();
    registerAppIPC();
    registerAuthIPC();
    registerSemanticIPC();
    registerFileIPC();
    registerAgentIPC();
    registerSessionIPC();
    registerChatsIPC();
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
      const agentStatus = await startAgent();
      console.log("[BrainOS] agent status:", agentStatus);
    } catch (err) {
      console.warn("[BrainOS] agent failed to start:", err.message);
    }

    // startGoogleAuth();

    if (app.isPackaged) {
      const port = await startNextServer();

      const startTime = Date.now();
      while (Date.now() - startTime < 30000) {
        try {
          const res = await fetch(`http://127.0.0.1:${port}`);
          if (res.ok) break;
        } catch (err) {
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
    if (!isBackgroundStartup) {
      createWindow();
    }
  } catch (err) {
    console.warn("[BrainOS] App ready failed:", err.message);
  }
});

// On macOS, clicking the dock icon re-creates or shows the main window.
app.on("activate", () => {
  showMainWindow();
});

app.on("window-all-closed", (e) => {
  // Keep the main process alive so global Spotlight remains available.
  e.preventDefault();
});

app.on("before-quit", (event) => {
  if (canQuit || isStoppingAgent) return;

  event.preventDefault();
  isStoppingAgent = true;
  allowAppQuit();
  unregisterShortcuts();

  withTimeout(stopAgent("app-quit"), 5000)
    .catch((err) => {
      console.warn("[BrainOS] agent stop failed:", err.message);
    })
    .finally(() => {
      stopNextServer();
      canQuit = true;
      app.quit();
    });
});
