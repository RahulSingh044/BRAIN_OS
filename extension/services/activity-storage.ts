
import { browser } from "wxt/browser";

import type {
  PageAttentionSession,
} from "@/types/attention-session";

const ATTENTION_SESSIONS_KEY = "attention-sessions";

export type AttentionSessionMap = Record<
  string,
  PageAttentionSession
>;

function getLocalStorage() {
  if (!browser.storage?.local) {
    throw new Error(
      "Browser storage unavailable. Check the storage permission."
    );
  }

  return browser.storage.local;
}

export async function getAttentionSessions(): Promise<AttentionSessionMap> {
  const result = await getLocalStorage().get(
    ATTENTION_SESSIONS_KEY
  );

  return (
    (result[ATTENTION_SESSIONS_KEY] as AttentionSessionMap) ??
    {}
  );
}

export async function saveAttentionSessions(
  sessions: AttentionSessionMap
) {
  await getLocalStorage().set({
    [ATTENTION_SESSIONS_KEY]: sessions,
  });
}

export async function getAttentionSession(tabId: number) {
  const sessions = await getAttentionSessions();

  return sessions[String(tabId)] ?? null;
}

export async function saveAttentionSession(
  session: PageAttentionSession
) {
  const sessions = await getAttentionSessions();

  sessions[String(session.tabId)] = session;

  await saveAttentionSessions(sessions);
}

export async function removeAttentionSession(tabId: number) {
  const sessions = await getAttentionSessions();

  delete sessions[String(tabId)];

  await saveAttentionSessions(sessions);
}
