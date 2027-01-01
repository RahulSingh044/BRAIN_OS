import { BrowserWindow, Notification } from "electron";
import { fileURLToPath } from "node:url";
import { getAppURL, getMainWindow, showMainWindow } from "./window.js";

const icon = fileURLToPath(new URL("../../public/icons/png/64x64.png", import.meta.url));
const visibleNotifications = new Set();
let ready = false;
let pendingKeyIssues = [];

function showNotification(title, body, onClick) {
  if (!Notification.isSupported()) {
    console.warn("[BrainOS] Desktop notifications are unavailable in this session.");
    return;
  }
  const notification = new Notification({ title, body, icon });
  visibleNotifications.add(notification);
  const expire = setTimeout(() => visibleNotifications.delete(notification), 10 * 60 * 1000);
  expire.unref();
  const release = () => {
    clearTimeout(expire);
    visibleNotifications.delete(notification);
  };
  notification.once("close", release);
  notification.once("failed", () => {
    release();
    console.warn("[BrainOS] The operating system could not deliver a desktop notification.");
  });
  notification.once("click", () => {
    release();
    onClick();
  });
  notification.show();
}

export function notifyChatReady(chatId) {
  const focused = BrowserWindow.getFocusedWindow();
  if (focused?.isVisible() && !focused.isMinimized()) return;
  showNotification("Your BrainOS response is ready", "Open BrainOS to read it.", () => {
    showMainWindow("/chat/" + encodeURIComponent(chatId));
  });
}

function notifyKeyIssue(issue) {
  try {
    const billing = issue.kind === "insufficient_credits";
    const title = billing ? "BrainOS provider is out of credits" : "BrainOS couldn’t use an API key";
    const body = billing
      ? `${issue.providerName} blocked an AI request. Check the provider’s balance or spending limit.`
      : `${issue.providerName} rejected the key. Open AI providers to test or replace it.`;
    showNotification(title, body, () => showMainWindow("/providers"));
  } catch {
    console.warn("[BrainOS] Could not show the provider notification.");
  }
}

export function enableNotifications() {
  ready = true;
  for (const issue of pendingKeyIssues) notifyKeyIssue(issue);
  pendingKeyIssues = [];
}

export function publishKeyIssues(issues, newIssue) {
  if (!ready) {
    pendingKeyIssues = issues;
    return;
  }
  if (newIssue) notifyKeyIssue(newIssue);
  const window = getMainWindow();
  const page = window?.webContents.getURL();
  if (page && new URL(page).origin === getAppURL()) {
    window.webContents.send("providers:key-issues", issues);
  }
}
