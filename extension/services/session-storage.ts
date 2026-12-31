
import { browser } from "wxt/browser";

import type { BrowserTabSession } from "@/features/sessions/session.types";

const ACTIVE_SESSIONS_KEY = "active-browser-sessions";

type ActiveSessionMap = Record<string, BrowserTabSession>;

function getLocalStorage() {
  if (!browser.storage?.local) {
    throw new Error(
      "Browser storage unavailable. Check the storage permission.",
    );
  }

  return browser.storage.local;
}

export async function getActiveSessions(): Promise<ActiveSessionMap> {
  const result = await getLocalStorage().get(ACTIVE_SESSIONS_KEY);

  return (
    (result[ACTIVE_SESSIONS_KEY] as ActiveSessionMap | undefined) ?? {}
  );
}

export async function getActiveSession(
  tabId: number,
): Promise<BrowserTabSession | null> {
  const sessions = await getActiveSessions();

  return sessions[String(tabId)] ?? null;
}

export async function saveActiveSession(
  session: BrowserTabSession,
): Promise<void> {
  const sessions = await getActiveSessions();

  sessions[String(session.tabId)] = session;

  await getLocalStorage().set({
    [ACTIVE_SESSIONS_KEY]: sessions,
  });
}

export async function removeActiveSession(
  tabId: number,
): Promise<void> {
  const sessions = await getActiveSessions();

  delete sessions[String(tabId)];

  await getLocalStorage().set({
    [ACTIVE_SESSIONS_KEY]: sessions,
  });
}

export async function saveAllActiveSessions(
  sessions: ActiveSessionMap,
): Promise<void> {
  await getLocalStorage().set({
    [ACTIVE_SESSIONS_KEY]: sessions,
  });
}
