
import { browser } from "wxt/browser";

import { createSelectionTracker } from "@/features/activity/selection-tracker";
import { createPageAttentionTracker } from "@/features/activity/page-attention-tracker";
import { initializeNavigationTracker } from "@/features/page-context/navigation-tracker";
import { extractPageContext } from "@/features/page-context/extract-page";

const CONSENT_KEY = "brainos-privacy-consent";
const PRIVACY_POLICY_VERSION = "1.0";

type PrivacyConsent = {
  accepted: boolean;
  policyVersion: string;
  acceptedAt: string;
};

let trackersInitialized = false;

let selectionTracker: ReturnType<typeof createSelectionTracker> | null = null;
let attentionTracker: ReturnType<typeof createPageAttentionTracker> | null = null;

async function hasAcceptedPrivacyPolicy(): Promise<boolean> {
  try {
    const result = await browser.storage.local.get(CONSENT_KEY);

    const consent = result[CONSENT_KEY] as PrivacyConsent | undefined;

    return (
      consent?.accepted === true &&
      consent.policyVersion === PRIVACY_POLICY_VERSION
    );
  } catch (error) {
    console.error("[BrainOS] Could not verify privacy consent:", error);
    return false;
  }
}

async function initializeBrainOSContent(): Promise<void> {
  if (trackersInitialized) return;

  const hasConsent = await hasAcceptedPrivacyPolicy();

  if (!hasConsent) {
    console.log("[BrainOS Content] Waiting for privacy consent.");
    return;
  }

  if (trackersInitialized) return;

  trackersInitialized = true;

  console.log("[BrainOS Content] Privacy consent verified.");
  console.log("[BrainOS Content] Tracking page:", location.href);

  // 1. Collect initial page context.
  const pageContext = extractPageContext();

  console.log("[BrainOS Content] Page context:", pageContext);

  void browser.runtime
    .sendMessage({
      type: "PAGE_CONTEXT_COLLECTED",
      payload: pageContext,
    })
    .catch((error) => {
      console.error("[BrainOS] Failed to send page context:", error);
    });

  // 2. Initialize selection tracking.
  selectionTracker = createSelectionTracker({
    onSelection(event) {
      console.log("[BrainOS Content] Selection:", event);

      void browser.runtime
        .sendMessage({
          type: "PAGE_SELECTION_CAPTURED",
          payload: event,
        })
        .catch((error) => {
          console.error("[BrainOS] Failed to send selection event:", error);
        });
    },
  });

  selectionTracker.start();

  // 3. Initialize page attention tracking.
  attentionTracker = createPageAttentionTracker();
  attentionTracker.start();

  // 4. Initialize SPA navigation tracking.
  initializeNavigationTracker();

  console.log("[BrainOS Content] All trackers initialized.");
}

export default defineContentScript({
  matches: ["<all_urls>"],
  runAt: "document_idle",

  main() {
    console.log("[BrainOS Content] Injected:", location.href);

    // Check consent when the content script loads.
    void initializeBrainOSContent();

    // Start tracking immediately if consent is accepted later.
    browser.storage.onChanged.addListener((changes, areaName) => {
      if (areaName !== "local") return;
      if (!changes[CONSENT_KEY]) return;

      void initializeBrainOSContent();
    });
  },
});
