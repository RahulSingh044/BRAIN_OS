
import { browser } from "wxt/browser";

import type { BrowserTabSession } from "@/features/sessions/session.types";

const COMPLETED_SESSIONS_KEY = "completed-browser-sessions";

export type CompletedSessionQueue = Record<
  string,
  BrowserTabSession
>;

function getLocalStorage() {
  if (!browser.storage?.local) {
    throw new Error(
      "Browser storage unavailable. Check the storage permission.",
    );
  }

  return browser.storage.local;
}

export async function getCompletedSessions(): Promise<CompletedSessionQueue> {
  const result = await getLocalStorage().get(COMPLETED_SESSIONS_KEY);

  return (
    (result[COMPLETED_SESSIONS_KEY] as CompletedSessionQueue | undefined) ??
    {}
  );
}

export async function enqueueCompletedSession(
  session: BrowserTabSession,
): Promise<void> {
  const queue = await getCompletedSessions();

  queue[session.sessionId] = session;

  await getLocalStorage().set({
    [COMPLETED_SESSIONS_KEY]: queue,
  });
}

export async function removeCompletedSession(
  sessionId: string,
): Promise<void> {
  const queue = await getCompletedSessions();

  delete queue[sessionId];

  await getLocalStorage().set({
    [COMPLETED_SESSIONS_KEY]: queue,
  });
}
