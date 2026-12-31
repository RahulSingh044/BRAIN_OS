
import { browser } from "wxt/browser";

import type {
  UserInteractionType,
} from "@/types/attention";

const INTERACTION_THROTTLE_MS = 5_000;

type AttentionTrackerOptions = {
  onVisibilityChange?: (visible: boolean) => void;
};

export function createPageAttentionTracker(
  options: AttentionTrackerOptions = {},
) {
  let lastInteractionSentAt = 0;

  function sendMessage(type: string, payload: object) {
    void browser.runtime.sendMessage({
      type,
      payload,
    }).catch((error) => {
      console.debug(
        "[BrainOS] Attention message failed:",
        error,
      );
    });
  }

  function reportVisibility() {
    const visible = !document.hidden;

    options.onVisibilityChange?.(visible);

    sendMessage("PAGE_VISIBILITY_CHANGED", {
      visible,
      url: location.href,
      timestamp: Date.now(),
    });
  }

  function reportInteraction(
    interaction: UserInteractionType,
  ) {
    if (document.hidden) return;

    const now = Date.now();

    if (
      now - lastInteractionSentAt <
      INTERACTION_THROTTLE_MS
    ) {
      return;
    }

    lastInteractionSentAt = now;

    sendMessage("USER_ACTIVITY_DETECTED", {
      interaction,
      url: location.href,
      timestamp: now,
    });
  }

  function handleMouse() {
    reportInteraction("mouse");
  }

  function handleKeyboard(event: KeyboardEvent) {
    const target = event.target as HTMLElement | null;

    // Don't collect activity from editable fields as content.
    // We still register that the user is interacting.
    if (target?.isContentEditable) {
      reportInteraction("keyboard");
      return;
    }

    reportInteraction("keyboard");
  }

  function handleScroll() {
    reportInteraction("scroll");
  }

  function handleTouch() {
    reportInteraction("touch");
  }

  function start() {
    reportVisibility();

    document.addEventListener(
      "visibilitychange",
      reportVisibility,
    );

    document.addEventListener(
      "pointerdown",
      handleMouse,
      { passive: true },
    );

    document.addEventListener(
      "keydown",
      handleKeyboard,
    );

    document.addEventListener(
      "scroll",
      handleScroll,
      { passive: true, capture: true },
    );

    document.addEventListener(
      "touchstart",
      handleTouch,
      { passive: true },
    );
  }

  function stop() {
    document.removeEventListener(
      "visibilitychange",
      reportVisibility,
    );

    document.removeEventListener(
      "pointerdown",
      handleMouse,
    );

    document.removeEventListener(
      "keydown",
      handleKeyboard,
    );

    document.removeEventListener(
      "scroll",
      handleScroll,
      true,
    );

    document.removeEventListener(
      "touchstart",
      handleTouch,
    );
  }

  return {
    start,
    stop,
  };
}
