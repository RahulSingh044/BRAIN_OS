import type { PageContext } from "@/types/page-context";
import { enqueueCompletedSession } from "@/services/completed-session-storage";

import {
  getActiveSessions,
  getActiveSession,
  saveActiveSession,
  removeActiveSession,
} from "@/services/session-storage";

import {
  createEmptySummary,
  createPageVisit,
  createEventId,
  createSessionId,
  getDomain,
} from "./session.utils";

import type {
  BrowserTabSession,
  BrowserSessionEvent,
  BrowserSessionEventType,
  BrowserPageVisit,
} from "./session.types";

type BrowserTabInfo = {
  id: number;
  windowId: number;
  url?: string;
  title?: string;
};

let operationQueue = Promise.resolve();

function serialize<T>(operation: () => Promise<T>): Promise<T> {
  const result = operationQueue.then(operation);

  operationQueue = result.then(
    () => undefined,
    () => undefined,
  );

  return result;
}

function createSession(tab: BrowserTabInfo): BrowserTabSession {
  const now = Date.now();

  const url = tab.url || "about:blank";
  const title = tab.title || "";

  const initialPage = createPageVisit(url, title, "other", now);

  return {
    sessionId: createSessionId(),

    tabId: tab.id,
    windowId: tab.windowId,

    startedAt: now,
    endedAt: null,

    status: "active",

    pages: [initialPage],
    events: [],

    summary: {
      ...createEmptySummary(),
      totalPages: 1,
    },
  };
}

function appendEvent(
  session: BrowserTabSession,
  type: BrowserSessionEventType,
  data: Record<string, unknown>,
  timestamp = Date.now(),
  pageVisitId?: string,
): BrowserSessionEvent {
  const event: BrowserSessionEvent = {
    eventId: createEventId(),
    type,
    timestamp,
    pageVisitId,
    data,
  };

  session.events.push(event);

  return event;
}

function getCurrentPage(
  session: BrowserTabSession,
): BrowserPageVisit | undefined {
  return session.pages.at(-1);
}

function getPageVisitForEvent(
  session: BrowserTabSession,
  data: Record<string, unknown>,
  timestamp: number,
): BrowserPageVisit | undefined {
  const eventUrl = typeof data.url === "string" ? data.url : undefined;

  // Prefer the page visit matching the event's URL and timestamp.
  if (eventUrl) {
    const matchingPage = [...session.pages]
      .reverse()
      .find(
        (page) =>
          page.url === eventUrl &&
          page.startedAt <= timestamp &&
          (page.endedAt === null || timestamp <= page.endedAt),
      );

    if (matchingPage) return matchingPage;
  }

  // Fallback to the current page visit.
  return getCurrentPage(session);
}

export const sessionManager = {
  async create(tab: BrowserTabInfo): Promise<BrowserTabSession> {
    return serialize(async () => {
      const existing = await getActiveSession(tab.id);

      if (existing) {
        return existing;
      }

      const session = createSession(tab);

      await saveActiveSession(session);

      return session;
    });
  },

  async get(tabId: number): Promise<BrowserTabSession | null> {
    return getActiveSession(tabId);
  },

  async getAll(): Promise<BrowserTabSession[]> {
    const sessions = await getActiveSessions();

    return Object.values(sessions);
  },

  async addEvent(
    tabId: number,
    type: BrowserSessionEventType,
    data: Record<string, unknown>,
    timestamp = Date.now(),
    pageVisitId?: string,
  ): Promise<void> {
    return serialize(async () => {
      const session = await getActiveSession(tabId);

      if (!session || session.status !== "active") return;

      const page = pageVisitId
        ? session.pages.find((item) => item.pageVisitId === pageVisitId)
        : getPageVisitForEvent(session, data, timestamp);

      appendEvent(session, type, data, timestamp, page?.pageVisitId);

      await saveActiveSession(session);
    });
  },

  async updatePageContext(tabId: number, context: PageContext): Promise<void> {
    return serialize(async () => {
      const session = await getActiveSession(tabId);

      if (!session || session.status !== "active") return;

      // Find the page visit matching the context URL.
      // This prevents delayed messages from modifying the wrong page.
      const currentPage = [...session.pages]
        .reverse()
        .find((page) => page.url === context.url);

      if (!currentPage) {
        console.debug(
          "[BrainOS] No matching page visit for context:",
          context.url,
        );
        return;
      }

      currentPage.url = context.url;
      currentPage.canonicalUrl = context.canonicalUrl;
      currentPage.title = context.title;
      currentPage.domain = context.domain;
      currentPage.pageType = context.pageType;
      currentPage.context = context;

      appendEvent(
        session,
        "page_context_collected",
        {
          url: context.url,
          title: context.title,
          pageType: context.pageType,
        },
        context.collectedAt,
        currentPage.pageVisitId,
      );

      await saveActiveSession(session);
    });
  },

  async navigate(
    tabId: number,
    url: string,
    title = "",
    timestamp = Date.now(),
  ): Promise<void> {
    return serialize(async () => {
      const session = await getActiveSession(tabId);

      if (!session || session.status !== "active") return;

      const currentPage = getCurrentPage(session);

      if (!currentPage) return;

      // Ignore duplicate navigation notifications.
      if (currentPage.url === url) {
        if (title) currentPage.title = title;
        await saveActiveSession(session);
        return;
      }

      // Replace the initial about:blank placeholder.
      if (currentPage.url === "about:blank" && session.pages.length === 1) {
        currentPage.url = url;
        currentPage.title = title;
        currentPage.domain = getDomain(url);
        currentPage.startedAt = timestamp;

        appendEvent(
          session,
          "navigation",
          { url, title, navigationType: "initial" },
          timestamp,
          currentPage.pageVisitId,
        );

        session.summary.totalPages = session.pages.length;
        session.summary.totalNavigations += 1;

        await saveActiveSession(session);
        return;
      }

      // Finish the previous page visit.
      currentPage.endedAt = timestamp;

      // Start a new page visit in the same tab session.
      const nextPage = createPageVisit(url, title, "other", timestamp);

      session.pages.push(nextPage);

      appendEvent(
        session,
        "navigation",
        { url, title, navigationType: "page" },
        timestamp,
        nextPage.pageVisitId,
      );

      session.summary.totalPages = session.pages.length;
      session.summary.totalNavigations += 1;

      await saveActiveSession(session);
    });
  },

  async updatePageTitle(tabId: number, title: string): Promise<void> {
    return serialize(async () => {
      const session = await getActiveSession(tabId);

      if (!session || session.status !== "active" || !title) return;

      const currentPage = getCurrentPage(session);

      if (!currentPage) return;

      currentPage.title = title;

      await saveActiveSession(session);
    });
  },

  async updatePageAttention(
    tabId: number,
    url: string,
    attention: {
      openDurationMs: number;
      visibleDurationMs: number;
      engagedDurationMs: number;
    },
    timestamp = Date.now(),
  ): Promise<void> {
    return serialize(async () => {
      const session = await getActiveSession(tabId);

      if (!session || session.status !== "active") return;

      const page = [...session.pages]
        .reverse()
        .find(
          (item) =>
            item.url === url &&
            item.startedAt <= timestamp &&
            (item.endedAt === null || timestamp <= item.endedAt),
        );

      if (!page) {
        console.debug(
          "[BrainOS] Could not find page visit for attention update:",
          url,
        );
        return;
      }

      page.attention = {
        openDurationMs: attention.openDurationMs,
        visibleDurationMs: attention.visibleDurationMs,
        engagedDurationMs: attention.engagedDurationMs,
      };

      session.summary.totalOpenDurationMs = session.pages.reduce(
        (total, item) => total + item.attention.openDurationMs,
        0,
      );

      session.summary.totalVisibleDurationMs = session.pages.reduce(
        (total, item) => total + item.attention.visibleDurationMs,
        0,
      );

      session.summary.totalEngagedDurationMs = session.pages.reduce(
        (total, item) => total + item.attention.engagedDurationMs,
        0,
      );

      await saveActiveSession(session);
    });
  },

  async finalize(tabId: number): Promise<BrowserTabSession | null> {
    return serialize(async () => {
      const session = await getActiveSession(tabId);

      if (!session || session.status !== "active") {
        return null;
      }

      const now = Date.now();

      // Finalize the current page visit.
      const currentPage = getCurrentPage(session);

      if (currentPage && currentPage.endedAt === null) {
        currentPage.endedAt = now;
      }

      // Finalize the complete tab session.
      session.endedAt = now;
      session.status = "completed";

      // Recalculate final summary values.
      session.summary.totalPages = session.pages.length;

      session.summary.totalOpenDurationMs = session.pages.reduce(
        (total, page) => total + page.attention.openDurationMs,
        0,
      );

      session.summary.totalVisibleDurationMs = session.pages.reduce(
        (total, page) => total + page.attention.visibleDurationMs,
        0,
      );

      session.summary.totalEngagedDurationMs = session.pages.reduce(
        (total, page) => total + page.attention.engagedDurationMs,
        0,
      );

      // Queue first, then remove the active session.
      // If removal fails, the completed session remains safely queued.
      await enqueueCompletedSession(session);

      await removeActiveSession(tabId);

      console.log(
        "[BrainOS] Tab session finalized and queued:",
        session.sessionId,
      );

      return session;
    });
  },
};

export async function initializeBrowserSessions(): Promise<void> {
  const tabs = await browser.tabs.query({});

  const existingSessions = await sessionManager.getAll();

  const existingTabIds = new Set(
    existingSessions.map((session) => session.tabId),
  );

  for (const tab of tabs) {
    if (tab.id === undefined) continue;

    if (existingTabIds.has(tab.id)) continue;

    await sessionManager.create({
      id: tab.id,
      windowId: tab.windowId,
      url: tab.url,
      title: tab.title,
    });
  }

  const openTabIds = new Set(
    tabs.map((tab) => tab.id).filter((id): id is number => id !== undefined),
  );

  for (const session of existingSessions) {
    if (!openTabIds.has(session.tabId)) {
      // Do not silently delete this session.
      // We will implement recovery/finalization in Step 7.
      console.warn(
        "[BrainOS] Found a session for a tab that is no longer open:",
        session.sessionId,
      );
    }
  }
}
