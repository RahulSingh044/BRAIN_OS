
import { browser } from "wxt/browser";

import { getCompletedSessions, removeCompletedSession } from "@/services/completed-session-storage";

const BRAINOS_BROWSER_EVENT_URL =
  "http://127.0.0.1:3456/api/browser/events";

const UPLOAD_ALARM = "brainos-session-upload";

let isUploading = false;

export async function flushCompletedSessionQueue(): Promise<void> {
  // Prevent two upload workers from processing the same queue simultaneously.
  if (isUploading) return;

  isUploading = true;

  try {
    const queue = await getCompletedSessions();
    const sessions = Object.values(queue);

    for (const session of sessions) {
      try {
        const response = await fetch(BRAINOS_BROWSER_EVENT_URL, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "Idempotency-Key": session.sessionId,
          },
          body: JSON.stringify(session),
        });

        if (!response.ok) {
          console.warn(
            "[BrainOS Upload] Backend rejected session:",
            session.sessionId,
            response.status,
          );
          continue;
        }

        // A successful HTTP response is treated as acknowledgement.
        await removeCompletedSession(session.sessionId);

        console.log(
          "[BrainOS Upload] Session delivered:",
          session.sessionId,
        );
      } catch (error) {
        // Keep the session in storage. The next alarm will retry it.
        console.warn(
          "[BrainOS Upload] Delivery failed; session retained:",
          session.sessionId,
          error,
        );
      }
    }
  } catch (error) {
    console.error("[BrainOS Upload] Could not process upload queue:", error);
  } finally {
    isUploading = false;
  }
}

export function initializeSessionUpload(): void {
  // Retry pending sessions periodically.
  browser.alarms.create(UPLOAD_ALARM, {
    periodInMinutes: 1,
  });

  browser.alarms.onAlarm.addListener((alarm) => {
    if (alarm.name !== UPLOAD_ALARM) return;

    void flushCompletedSessionQueue();
  });

  // Recover pending uploads after background worker startup.
  void flushCompletedSessionQueue();
}
