import { browser } from "wxt/browser";

export async function getActiveTab() {
  const [tab] = await browser.tabs.query({
    active: true,
    lastFocusedWindow: true,
  });

  return tab;
}

export async function getTabById(tabId: number) {
  return browser.tabs.get(tabId);
}

export async function getAllTabs() {
  return browser.tabs.query({});
}