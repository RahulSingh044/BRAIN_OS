import { browser } from "wxt/browser";

import { ATTENTION_CONFIG } from "./attention-config";
import { sessionManager } from "@/features/sessions/session.manager";
import {
  getAttentionSessions,
  saveAttentionSessions,
  removeAttentionSession,
} from "@/services/activity-storage";
import { flushCompletedSessionQueue } from "@/features/sessions/session-upload";
import type {
  PageAttentionSession,
  CompletedAttentionSession,
} from "@/types/attention-session";

const ENGAGEMENT_TIMEOUT_MS = ATTENTION_CONFIG.engagementTimeoutMs;

let operationQueue = Promise.resolve();

function serialize<T>(operation: () => Promise<T>): Promise<T> {
  const result = operationQueue.then(operation);

  operationQueue = result.then(
    () => undefined,
    (error) => {
      console.error("[BrainOS Attention] Operation failed:", error);
    },
  );

  return result;
}

function isVisible(session: PageAttentionSession) {
  return session.isSelected && session.isWindowFocused && session.isPageVisible;
}

async function handlePageContextCollected(
  tabId: number,
  payload: {
    url: string;
    title: string;
  },
) {
  const sessions = await getAttentionSessions();
  const current = sessions[String(tabId)];

  if (!current || !payload.url) return;

  if (current.url === payload.url) {
    current.title = payload.title || current.title;
    await saveAttentionSessions(sessions);
    return;
  }

  const now = Date.now();

  await finalizeSession(current, now);

  sessions[String(tabId)] = {
    ...createSession(
      await browser.tabs.get(tabId),
      current.isSelected,
      current.isWindowFocused,
      now,
    ),
    isPageVisible: current.isPageVisible,
  };

  sessions[String(tabId)]!.url = payload.url;
  sessions[String(tabId)]!.title = payload.title;

  await saveAttentionSessions(sessions);
}

/**
 * Accumulates elapsed time since the previous checkpoint.
 *
 * Engaged time is limited to the portion of the interval
 * that falls within the interaction timeout.
 */
function checkpoint(
  session: PageAttentionSession,
  now: number,
): PageAttentionSession {
  const elapsed = Math.max(0, now - session.lastCheckpointAt);

  session.openDurationMs += elapsed;

  if (isVisible(session)) {
    session.visibleDurationMs += elapsed;

    if (session.lastInteractionAt !== null) {
      const engagementEndsAt =
        session.lastInteractionAt + ENGAGEMENT_TIMEOUT_MS;

      const engagedStart = Math.max(
        session.lastCheckpointAt,
        session.lastInteractionAt,
      );

      const engagedEnd = Math.min(now, engagementEndsAt);

      session.engagedDurationMs += Math.max(0, engagedEnd - engagedStart);
    }
  }

  session.lastCheckpointAt = now;

  // Enforce duration invariants.
  session.engagedDurationMs = Math.min(
    session.engagedDurationMs,
    session.visibleDurationMs,
  );

  session.visibleDurationMs = Math.min(
    session.visibleDurationMs,
    session.openDurationMs,
  );

  return session;
}

function createSession(
  tab: Browser.tabs.Tab,
  selected: boolean,
  windowFocused: boolean,
  now = Date.now(),
): PageAttentionSession {
  return {
    id: crypto.randomUUID(),

    tabId: tab.id!,
    windowId: tab.windowId,

    url: tab.url ?? "",
    title: tab.title ?? "",

    startedAt: now,
    lastCheckpointAt: now,

    openDurationMs: 0,
    visibleDurationMs: 0,
    engagedDurationMs: 0,

    isSelected: selected,
    isWindowFocused: windowFocused,
    isPageVisible: selected,

    lastInteractionAt: null,
  };
}

async function persist(session: PageAttentionSession) {
  const sessions = await getAttentionSessions();

  sessions[String(session.tabId)] = session;

  await saveAttentionSessions(sessions);
}

async function syncAttentionCheckpoints() {
  const sessions = await getAttentionSessions();
  const now = Date.now();

  for (const session of Object.values(sessions)) {
    checkpoint(session, now);
  }

  // Persist the attention tracker's updated checkpoints.
  await saveAttentionSessions(sessions);

  // Sync the current metrics into the BrainOS tab sessions.
  for (const session of Object.values(sessions)) {
    await sessionManager.updatePageAttention(
      session.tabId,
      session.url,
      {
        openDurationMs: session.openDurationMs,
        visibleDurationMs: session.visibleDurationMs,
        engagedDurationMs: session.engagedDurationMs,
      },
      now,
    );
  }
}

async function finalizeSession(session: PageAttentionSession, now: number) {
  const completed = checkpoint(session, now);

  const event: CompletedAttentionSession = {
    ...completed,
    endedAt: now,
  };

  await sessionManager.updatePageAttention(
    completed.tabId,
    completed.url,
    {
      openDurationMs: completed.openDurationMs,
      visibleDurationMs: completed.visibleDurationMs,
      engagedDurationMs: completed.engagedDurationMs,
    },
    now,
  );

  console.log("[BrainOS Attention Completed]", event);

  return event;
}

async function updateSession(
  tabId: number,
  update: (session: PageAttentionSession) => void,
) {
  const sessions = await getAttentionSessions();
  const session = sessions[String(tabId)];

  if (!session) return;

  const now = Date.now();

  checkpoint(session, now);
  update(session);

  await saveAttentionSessions(sessions);
}

async function syncTabs() {
  const now = Date.now();

  const tabs = await browser.tabs.query({});
  const focusedWindow = await browser.windows.getLastFocused();

  const sessions = await getAttentionSessions();

  for (const tab of tabs) {
    if (tab.id === undefined) continue;

    const existing = sessions[String(tab.id)];

    const selected = tab.active;
    const focused = tab.windowId === focusedWindow.id && focusedWindow.focused;

    if (existing) {
      checkpoint(existing, now);

      existing.isSelected = selected;
      existing.isWindowFocused = focused;

      // Preserve page visibility until the content script reports
      // its actual document visibility.
      existing.url = tab.url ?? existing.url;
      existing.title = tab.title ?? existing.title;

      continue;
    }

    sessions[String(tab.id)] = createSession(tab, selected, focused, now);
  }

  // Remove sessions belonging to tabs that no longer exist.
  const existingTabIds = new Set(
    tabs
      .map((tab) => tab.id)
      .filter((id): id is number => id !== undefined)
      .map(String),
  );

  for (const tabId of Object.keys(sessions)) {
    if (!existingTabIds.has(tabId)) {
      delete sessions[tabId];
    }
  }

  await saveAttentionSessions(sessions);
}

async function handleTabActivated(tabId: number, windowId: number) {
  const now = Date.now();

  const sessions = await getAttentionSessions();

  for (const session of Object.values(sessions)) {
    checkpoint(session, now);

    session.isSelected = session.tabId === tabId;
    session.isWindowFocused = session.windowId === windowId;
  }

  const target = sessions[String(tabId)];

  if (target) {
    target.isSelected = true;
    target.isWindowFocused = true;
  } else {
    const tab = await browser.tabs.get(tabId);
    const window = await browser.windows.get(windowId);

    sessions[String(tabId)] = createSession(tab, true, window.focused, now);
  }

  await saveAttentionSessions(sessions);
  await syncAttentionCheckpoints();
}

async function handleWindowFocus(windowId: number) {
  const now = Date.now();
  const sessions = await getAttentionSessions();

  for (const session of Object.values(sessions)) {
    checkpoint(session, now);

    session.isWindowFocused =
      windowId !== browser.windows.WINDOW_ID_NONE &&
      session.windowId === windowId;
  }

  if (windowId !== browser.windows.WINDOW_ID_NONE) {
    const [tab] = await browser.tabs.query({
      active: true,
      windowId,
    });

    if (tab?.id !== undefined) {
      const session = sessions[String(tab.id)];

      if (session) {
        session.isSelected = true;
        session.isWindowFocused = true;
      } else {
        sessions[String(tab.id)] = createSession(tab, true, true, now);
      }
    }
  }

  await saveAttentionSessions(sessions);
}

async function handleTabUpdated(
  tabId: number,
  changeInfo: Browser.tabs.OnUpdatedInfo,
  tab: Browser.tabs.Tab,
) {
  const sessions = await getAttentionSessions();
  const session = sessions[String(tabId)];

  if (!session) return;

  const now = Date.now();

  // Update metadata even when only the title changes.
  const nextUrl = changeInfo.url ?? tab.url ?? session.url;
  const nextTitle = changeInfo.title ?? tab.title ?? session.title;

  // The initial about:blank is a temporary tab state.
  // Preserve the session instead of finalizing it.
  if (session.url === "about:blank" && nextUrl !== "about:blank") {
    checkpoint(session, now);

    session.url = nextUrl;
    session.title = nextTitle;
    session.lastCheckpointAt = now;

    await saveAttentionSessions(sessions);
    return;
  }

  // A real URL change means a new page session.
  if (nextUrl && nextUrl !== session.url) {
    await finalizeSession(session, now);

    const nextSession = createSession(
      tab,
      session.isSelected,
      session.isWindowFocused,
      now,
    );

    nextSession.url = nextUrl;
    nextSession.title = nextTitle;

    sessions[String(tabId)] = nextSession;
    await saveAttentionSessions(sessions);
    return;
  }

  checkpoint(session, now);

  session.url = nextUrl;
  session.title = nextTitle;
  session.lastCheckpointAt = now;

  await saveAttentionSessions(sessions);
}

async function handleTabRemoved(tabId: number) {
  const sessions = await getAttentionSessions();
  const session = sessions[String(tabId)];

  if (!session) return;

  await finalizeSession(session, Date.now());
  await removeAttentionSession(tabId);
}

async function handleVisibilityChanged(tabId: number, visible: boolean) {
  await updateSession(tabId, (session) => {
    session.isPageVisible = visible;
  });
}

async function handleUserActivity(tabId: number, timestamp: number) {
  await updateSession(tabId, (session) => {
    session.lastInteractionAt = Math.min(timestamp, Date.now());
  });
}

export function initializeActivityTracker() {
  // Tab switching.
  browser.tabs.onActivated.addListener(({ tabId, windowId }) => {
    void serialize(() => handleTabActivated(tabId, windowId));
  });

  // Browser window focus changes.
  browser.windows.onFocusChanged.addListener((windowId) => {
    void serialize(() => handleWindowFocus(windowId));
  });

  // Page URL and title changes.
  browser.tabs.onUpdated.addListener((tabId, changeInfo, tab) => {
    void serialize(() => handleTabUpdated(tabId, changeInfo, tab));
  });

  // Tab closure.
  browser.tabs.onRemoved.addListener((tabId) => {
    void serialize(async () => {
      await handleTabRemoved(tabId);

      const completedSession = await sessionManager.finalize(tabId);

      if (completedSession) {
        await flushCompletedSessionQueue();
      }
    });
  });

  // Page visibility messages from content scripts.
  browser.runtime.onMessage.addListener((message, sender) => {
    const tabId = sender.tab?.id;

    if (tabId === undefined) return;

    if (message.type === "PAGE_VISIBILITY_CHANGED") {
      const visible = Boolean(message.payload?.visible);

      void serialize(() => handleVisibilityChanged(tabId, visible));
    }

    if (message.type === "USER_ACTIVITY_DETECTED") {
      const timestamp = Number(message.payload?.timestamp);

      if (!Number.isFinite(timestamp)) return;

      void serialize(() => handleUserActivity(tabId, timestamp));
    }

    if (message.type === "PAGE_CONTEXT_COLLECTED") {
      const payload = message.payload;

      if (payload?.url) {
        void serialize(() => handlePageContextCollected(tabId, payload));
      }
    }
  });

  const ATTENTION_CHECKPOINT_ALARM = "brainos-attention-checkpoint";

  browser.alarms.create(ATTENTION_CHECKPOINT_ALARM, {
    periodInMinutes: 1,
  });

  browser.alarms.onAlarm.addListener((alarm) => {
    if (alarm.name !== ATTENTION_CHECKPOINT_ALARM) return;

    void serialize(async () => {
      await syncAttentionCheckpoints();
    });
  });

  // Recover persisted sessions after service-worker restart.
  void serialize(async () => {
    await syncTabs();
  });
}
