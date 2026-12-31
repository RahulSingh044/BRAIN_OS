
import { browser } from "wxt/browser";
import { extractPageContext } from "./extract-page";
import type { PageContext } from "@/types/page-context";

let currentPageContext: PageContext | null = null;
let currentUrl = location.href;
let navigationTimeout: ReturnType<typeof setTimeout> | undefined;

function sendMessage(message: object) {
  return browser.runtime.sendMessage(message).catch((error) => {
    console.error("[BrainOS] Navigation message failed:", error);
  });
}

function collectCurrentPage() {
  currentPageContext = extractPageContext();
  currentUrl = location.href;

  return currentPageContext;
}

function handleNavigation(url: string) {
  if (!url || url === currentUrl) return;

  const previousContext = currentPageContext;

  // Cancel a pending extraction if another navigation happens quickly.
  if (navigationTimeout) {
    clearTimeout(navigationTimeout);
  }

  // Preserve the previous page before collecting the new one.
  if (previousContext) {
    void sendMessage({
      type: "PAGE_CONTEXT_EXITED",
      payload: {
        context: previousContext,
        exitedAt: Date.now()
      }
    });
  }

  currentUrl = url;

  // Give the SPA time to update its DOM.
  navigationTimeout = setTimeout(() => {
    if (location.href !== url) return;

    const newContext = collectCurrentPage();

    void sendMessage({
      type: "PAGE_CONTEXT_COLLECTED",
      payload: newContext
    });

    navigationTimeout = undefined;
  }, 700);
}

export function initializeNavigationTracker() {

  browser.runtime.onMessage.addListener((message) => {
    if (message.type !== "SPA_NAVIGATION_DETECTED") return;

    handleNavigation(message.payload.url);
  });
}
