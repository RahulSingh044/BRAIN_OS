import { app } from "electron";
import fs from "fs";
import os from "os";
import path from "path";

const APP_NAME = "BrainOS";
const BACKGROUND_ARG = "--background-startup";
const LINUX_STARTUP_FILE = path.join(os.homedir(), ".config", "autostart", "brainos.desktop");

function getStartupTarget() {
  return {
    path: process.platform === "linux" ? process.env.APPIMAGE || process.execPath : process.execPath,
    args: [BACKGROUND_ARG],
  };
}

function quoteDesktopExecArg(arg) {
  if (!arg) return '""';
  if (!/[\s"\\$`]/u.test(arg)) return arg;
  return `"${arg.replace(/(["\\$`])/g, "\\$1")}"`;
}

function escapeDesktopValue(value) {
  return String(value).replace(/\\/g, "\\\\").replace(/\n/g, "\\n");
}

export function registerStartup() {
  if (!app.isPackaged) {
    console.log("[BrainOS] startup registration skipped in development");
    return;
  }

  const startupTarget = getStartupTarget();

  if (process.platform === "win32") {
    registerWindows(startupTarget);
  } else if (process.platform === "darwin") {
    registerMac(startupTarget);
  } else {
    registerLinux(startupTarget);
  }
}

export function unregisterStartup() {
  if (process.platform === "darwin") {
    app.setLoginItemSettings({ openAtLogin: false });
  } else if (fs.existsSync(LINUX_STARTUP_FILE)) {
    const entry = fs.readFileSync(LINUX_STARTUP_FILE, "utf8");
    if (/^Name=BrainOS$/m.test(entry) && /^Exec=.* --background-startup$/m.test(entry)) {
      fs.unlinkSync(LINUX_STARTUP_FILE);
    }
  }
}

function registerWindows(startupTarget) {
  const settings = app.getLoginItemSettings({
    path: startupTarget.path,
    args: startupTarget.args,
  });

  if (settings.openAtLogin && settings.executableWillLaunchAtLogin) {
    console.log("[BrainOS] startup already registered (Windows)");
    return;
  }

  app.setLoginItemSettings({
    openAtLogin: true,
    openAsHidden: true,
    name: APP_NAME,
    path: startupTarget.path,
    args: startupTarget.args,
  });

  console.log("[BrainOS] startup registered (Windows)");
}

function registerMac(startupTarget) {
  const settings = app.getLoginItemSettings({
    path: startupTarget.path,
    args: startupTarget.args,
  });

  if (settings.openAtLogin) {
    console.log("[BrainOS] startup already registered (macOS)");
    return;
  }

  app.setLoginItemSettings({
    openAtLogin: true,
    openAsHidden: true,
    path: startupTarget.path,
    args: startupTarget.args,
  });

  console.log("[BrainOS] startup registered (macOS)");
}

function registerLinux(startupTarget) {
  const desktopPath = LINUX_STARTUP_FILE;
  const execLine = [startupTarget.path, ...startupTarget.args]
    .map(quoteDesktopExecArg)
    .join(" ");

  const desktopEntry = [
    "[Desktop Entry]",
    "Type=Application",
    `Name=${APP_NAME}`,
    `Exec=${escapeDesktopValue(execLine)}`,
    "Terminal=false",
    "Hidden=false",
    "X-GNOME-Autostart-enabled=true",
    "X-KDE-autostart-after=panel",
    "StartupNotify=false",
    "",
  ].join("\n");

  try {
    if (fs.existsSync(desktopPath)) {
      const existing = fs.readFileSync(desktopPath, "utf8");
      if (existing === desktopEntry) {
        console.log("[BrainOS] startup already registered (Linux)");
        return;
      }
    }

    fs.mkdirSync(path.dirname(desktopPath), { recursive: true });
    fs.writeFileSync(desktopPath, desktopEntry, "utf8");
    console.log("[BrainOS] startup registered (Linux)");
  } catch (err) {
    console.warn("[BrainOS] Linux startup registration failed:", err.message);
  }
}
