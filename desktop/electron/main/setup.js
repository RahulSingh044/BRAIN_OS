import { app, dialog, shell, systemPreferences } from "electron";
import { spawn } from "node:child_process";
import { once } from "node:events";
import fs from "node:fs";
import path from "node:path";
import { BRAINOS_DIR } from "../../lib/paths.js";
import { uninstallHooks } from "../../lib/terminal/installShellHook.js";
import { unregisterStartup } from "./startup.js";
import { showSetupWizard } from "../setup/wizard.js";

const setupMarker = path.join(BRAINOS_DIR, ".setup-confirmed");
const macGuideMarker = path.join(BRAINOS_DIR, ".mac-setup-guide-v1");

export function usesAppSetup() {
  return app.isPackaged && ["darwin", "linux"].includes(process.platform);
}

export function canTrackAppWindows() {
  if (process.platform !== "darwin") return true;
  try {
    return systemPreferences.getMediaAccessStatus("screen") === "granted";
  } catch (error) {
    console.warn("[BrainOS] Could not check Screen Recording access:", error.message);
    return false;
  }
}

export async function requestScreenRecordingPermission() {
  if (process.platform !== "darwin") return;
  try {
    const { response } = await dialog.showMessageBox({
      type: "info",
      title: "Screen Recording Access",
      message: "Allow BrainOS to identify the apps and window titles you use?",
      detail: "You can continue without app and window tracking. To enable it, allow BrainOS in System Settings under Privacy & Security, then quit and reopen BrainOS.",
      buttons: ["Open System Settings", "Continue without access"],
      defaultId: 0,
      cancelId: 1,
      noLink: true,
    });
    if (response === 0) {
      await shell.openExternal("x-apple.systempreferences:com.apple.preference.security?Privacy_ScreenCapture");
    }
  } catch (error) {
    console.warn("[BrainOS] Could not open Screen Recording settings:", error.message);
  }
}

export async function confirmSetup({ isBackgroundStartup = false } = {}) {
  if (!usesAppSetup()) return true;

  if (process.platform === "darwin") {
    const setupConfirmed = fs.existsSync(setupMarker);
    if (setupConfirmed && fs.existsSync(macGuideMarker)) return true;
    if (!(await showSetupWizard({ screenAccessGranted: canTrackAppWindows() }))) return false;
    fs.writeFileSync(macGuideMarker, "");
    if (setupConfirmed) return true;
  } else {
    if (fs.existsSync(setupMarker)) return true;
    const { response } = await dialog.showMessageBox({
      type: "question",
      title: "BrainOS Setup",
      message: "Set up BrainOS on this computer?",
      detail: "Continuing enables local activity monitoring, terminal command capture, and launch at login. You can remove these integrations from the BrainOS menu.",
      buttons: ["Set up BrainOS", "Cancel"],
      defaultId: 0,
      cancelId: 1,
    });
    if (response !== 0) return false;
  }

  fs.writeFileSync(setupMarker, "");
  if (!isBackgroundStartup && !canTrackAppWindows()) await requestScreenRecordingPermission();
  return true;
}

async function scheduleDataDeletion() {
  const data = fs.lstatSync(BRAINOS_DIR);
  if (data.isSymbolicLink()) {
    throw new Error("Your BrainOS data folder is a link. Delete its contents from the storage location after quitting.");
  }

  // The helper waits until Electron and Chromium have closed their data files.
  const script = `
    const fs = require("node:fs");
    const [parent, directory, device, inode] = process.argv.slice(1);
    const timer = setInterval(() => {
      try {
        process.kill(Number(parent), 0);
        return;
      } catch (error) {
        if (error.code !== "ESRCH") throw error;
      }
      clearInterval(timer);
      const data = fs.lstatSync(directory, { throwIfNoEntry: false });
      if (data && !data.isSymbolicLink() && data.dev === Number(device) && data.ino === Number(inode)) {
        fs.rmSync(directory, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
      }
    }, 100);
  `;
  const child = spawn(process.execPath, [
    "-e", script, String(process.pid), BRAINOS_DIR, String(data.dev), String(data.ino),
  ], {
    detached: true,
    stdio: "ignore",
    env: { ...process.env, ELECTRON_RUN_AS_NODE: "1" },
  });
  await once(child, "spawn");
  child.unref();
}

export async function prepareUninstall() {
  const customDirectory = Boolean(process.env.BRAINOS_USER_DATA);
  const buttons = customDirectory ? ["Keep data", "Cancel"] : ["Keep data", "Delete data", "Cancel"];
  const cancelId = buttons.length - 1;
  const { response } = await dialog.showMessageBox({
    type: "question",
    title: "Uninstall BrainOS",
    message: "Keep your local BrainOS data?",
    detail: customDirectory
      ? `BrainOS will remove its terminal hooks and login startup entry. To erase data from your custom folder, remove it manually after quitting.\n\n${BRAINOS_DIR}`
      : "BrainOS will remove its terminal hooks and login startup entry either way. Delete data permanently removes your activity history, settings, and provider credentials from this computer.",
    buttons,
    defaultId: 0,
    cancelId,
  });
  if (response === cancelId) return false;

  const packageToRemove = process.platform === "darwin"
    ? "Move BrainOS from Applications to the Trash."
    : "Delete the BrainOS AppImage you downloaded.";
  const confirmation = await dialog.showMessageBox({
    type: "info",
    title: "Finish uninstalling BrainOS",
    message: packageToRemove,
    detail: "BrainOS will remove its integrations and quit. Restart any terminal windows that already loaded a BrainOS hook.",
    buttons: ["Remove integrations and quit", "Cancel"],
    cancelId: 1,
  });
  if (confirmation.response === 1) return false;

  await uninstallHooks();
  unregisterStartup();
  if (buttons[response] === "Delete data") await scheduleDataDeletion();
  fs.rmSync(setupMarker, { force: true });
  fs.rmSync(macGuideMarker, { force: true });
  return true;
}
