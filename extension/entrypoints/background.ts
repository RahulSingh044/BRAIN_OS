
import { browser } from "wxt/browser";

import { initializeActivityTracker } from "@/features/activity/activity-tracker";
import {
  initializeBrowserSessions,
  sessionManager,
} from "@/features/sessions/session.manager";
import { initializeSessionUpload } from "@/features/sessions/session-upload";

import type { PageContext } from "@/types/page-context";
import type { PageSelectionEvent } from "@/types/page-selection";
import type {
  PageVisibilityMessage,
  UserActivityMessage,
} from "@/types/attention";

const CONSENT_KEY = "brainos-privacy-consent";
const PRIVACY_POLICY_VERSION = "1.0";

type PrivacyConsent = {
  accepted: boolean;
  policyVersion: string;
  acceptedAt: string;
};

type TabSnapshot = {
  url: string;
  title: string;
};

const lastTabSnapshots = new Map<number, TabSnapshot>();

let trackingInitialized = false;
let initializationPromise: Promise<void> | null = null;

async function hasAcceptedPrivacyPolicy(): Promise<boolean> {
  const result = await browser.storage.local.get(CONSENT_KEY);

  const consent = result[CONSENT_KEY] as PrivacyConsent | undefined;

  return (
    consent?.accepted === true &&
    consent.policyVersion === PRIVACY_POLICY_VERSION
  );
}

export default defineBackground(() => {
  console.log("[BrainOS] Background started");

  /**
   * Initialize tracking only after the user accepts
   * the current privacy policy.
   */
  async function initializeBrainOSTracking(): Promise<void> {
    if (trackingInitialized) return;

    if (initializationPromise) {
      return initializationPromise;
    }

    initializationPromise = (async () => {
      try {
        const hasConsent = await hasAcceptedPrivacyPolicy();

        if (!hasConsent) {
          console.log("[BrainOS] Waiting for privacy consent.");
          return;
        }

        console.log("[BrainOS] Privacy consent verified.");

        // Initialize activity and attention tracking.
        initializeActivityTracker();

        // Initialize the completed-session upload worker.
        initializeSessionUpload();

        // Restore existing sessions and create sessions for open tabs.
        await initializeBrowserSessions();

        // Initialize snapshots for currently open tabs.
        const tabs = await browser.tabs.query({});

        for (const tab of tabs) {
          if (tab.id === undefined) continue;

          lastTabSnapshots.set(tab.id, {
            url: tab.url ?? "",
            title: tab.title ?? "",
          });
        }

        trackingInitialized = true;

        console.log("[BrainOS] Activity tracking initialized.");

        // Create sessions for newly opened tabs.
        browser.tabs.onCreated.addListener((tab) => {
          if (tab.id === undefined) return;

          void sessionManager.create({
            id: tab.id,
            windowId: tab.windowId,
            url: tab.url,
            title: tab.title,
          });
        });

        // Ensure activated tabs have a session.
        browser.tabs.onActivated.addListener(({ tabId }) => {
          void (async () => {
            try {
              const tab = await browser.tabs.get(tabId);

              await sessionManager.create({
                id: tabId,
                windowId: tab.windowId,
                url: tab.url,
                title: tab.title,
              });

              await sessionManager.addEvent(tabId, "tab_activated", {
                timestamp: Date.now(),
              });
            } catch (error) {
              console.debug(
                "[BrainOS] Could not initialize activated tab session:",
                error,
              );
            }
          })();
        });

        // Track meaningful tab URL/title changes without duplicate logs.
        browser.tabs.onUpdated.addListener((tabId, changeInfo, tab) => {
          if (!changeInfo.url && !changeInfo.title) return;

          const url = tab.url ?? "";
          const title = tab.title ?? "";

          const previous = lastTabSnapshots.get(tabId);

          if (previous?.url === url && previous?.title === title) {
            return;
          }

          lastTabSnapshots.set(tabId, { url, title });

          // Keep the current page visit's title up to date.
          if (changeInfo.title && title) {
            void sessionManager.updatePageTitle(tabId, title);
          }

          console.log("[BrainOS Activity]", {
            id: crypto.randomUUID(),
            type: "tab_updated",
            tabId,
            windowId: tab.windowId,
            timestamp: Date.now(),
            url,
            title,
          });
        });

        // Clean up snapshots when a tab is removed.
        browser.tabs.onRemoved.addListener((tabId) => {
          lastTabSnapshots.delete(tabId);
        });

        // Handle messages from content scripts.
        browser.runtime.onMessage.addListener((message, sender) => {
          const tabId = sender.tab?.id;

          switch (message.type) {
            case "PAGE_CONTEXT_COLLECTED": {
              const pageContext = message.payload as PageContext;

              console.log("[BrainOS Page Context]", {
                title: pageContext.title,
                url: pageContext.url,
                pageType: pageContext.pageType,
                totalChunks: pageContext.content.totalChunks,
                totalCharacters: pageContext.content.totalCharacters,
                links: pageContext.links.length,
              });

              console.log(
                "[BrainOS Content Chunks]",
                pageContext.content.chunks,
              );

              if (tabId !== undefined) {
                void sessionManager.updatePageContext(tabId, pageContext);
              }

              break;
            }

            case "PAGE_CONTEXT_EXITED": {
              console.log("[BrainOS] Previous page context:", message.payload);
              break;
            }

            case "PAGE_SELECTION_CAPTURED": {
              const selection = message.payload as PageSelectionEvent;

              console.log("[BrainOS Selection]", selection);

              if (tabId !== undefined) {
                void sessionManager.addEvent(
                  tabId,
                  "page_selection",
                  selection as unknown as Record<string, unknown>,
                  selection.selectedAt,
                );
              }

              break;
            }

            case "PAGE_VISIBILITY_CHANGED": {
              const visibility = message as PageVisibilityMessage;

              console.log("[BrainOS Visibility]", visibility.payload);

              if (tabId !== undefined) {
                void sessionManager.addEvent(
                  tabId,
                  "visibility_changed",
                  visibility.payload as unknown as Record<string, unknown>,
                  visibility.payload.timestamp,
                );
              }

              break;
            }

            case "USER_ACTIVITY_DETECTED": {
              const activity = message as UserActivityMessage;

              console.log("[BrainOS User Activity]", activity.payload);

              if (tabId !== undefined) {
                void sessionManager.addEvent(
                  tabId,
                  "user_interaction",
                  activity.payload as unknown as Record<string, unknown>,
                  activity.payload.timestamp,
                );
              }

              break;
            }

            default:
              break;
          }
        });

        // Detect full-page navigation.
        browser.webNavigation.onCommitted.addListener((details) => {
          if (details.frameId !== 0) return;

          const { tabId, url } = details;
          const timestamp = Date.now();

          void (async () => {
            try {
              const tab = await browser.tabs.get(tabId);
              const existingSession = await sessionManager.get(tabId);

              if (!existingSession) {
                await sessionManager.create({
                  id: tabId,
                  windowId: tab.windowId,
                  url: "about:blank",
                  title: "",
                });
              }

              await sessionManager.navigate(
                tabId,
                url,
                tab.title ?? "",
                timestamp,
              );
            } catch (error) {
              console.debug(
                "[BrainOS] Could not record full-page navigation:",
                error,
              );
            }
          })();
        });

        // Detect SPA History API navigation.
        browser.webNavigation.onHistoryStateUpdated.addListener((details) => {
          if (details.frameId !== 0) return;

          const timestamp = Date.now();

          void sessionManager.navigate(
            details.tabId,
            details.url,
            "",
            timestamp,
          );

          void browser.tabs
            .sendMessage(details.tabId, {
              type: "SPA_NAVIGATION_DETECTED",
              payload: {
                url: details.url,
                timestamp,
              },
            })
            .catch((error) => {
              console.debug(
                "[BrainOS] Could not notify tab about SPA navigation:",
                error,
              );
            });
        });
      } catch (error) {
        console.error(
          "[BrainOS] Tracking initialization failed:",
          error,
        );
      } finally {
        initializationPromise = null;
      }
    })();

    return initializationPromise;
  }

  /**
   * Listen for consent acceptance from the popup.
   */
  browser.runtime.onMessage.addListener((message) => {
    if (message.type === "BRAINOS_PRIVACY_CONSENT_UPDATED") {
      void initializeBrainOSTracking();
    }
  });

  // Check existing consent when the background starts.
  void initializeBrainOSTracking();
});
