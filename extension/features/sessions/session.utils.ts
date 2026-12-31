
import type {
  BrowserSessionSummary,
  BrowserPageVisit,
} from "./session.types";

export function createSessionId() {
  return crypto.randomUUID();
}

export function createPageVisitId() {
  return crypto.randomUUID();
}

export function createEventId() {
  return crypto.randomUUID();
}

export function getDomain(url: string): string {
  try {
    return new URL(url).hostname;
  } catch {
    return "";
  }
}

export function createEmptySummary(): BrowserSessionSummary {
  return {
    totalPages: 0,
    totalNavigations: 0,
    totalSelections: 0,
    totalOpenDurationMs: 0,
    totalVisibleDurationMs: 0,
    totalEngagedDurationMs: 0,
  };
}

export function createPageVisit(
  url: string,
  title: string,
  pageType: BrowserPageVisit["pageType"],
  timestamp = Date.now(),
): BrowserPageVisit {
  return {
    pageVisitId: createPageVisitId(),

    url,
    title,
    domain: getDomain(url),
    pageType,

    startedAt: timestamp,
    endedAt: null,

    attention: {
      openDurationMs: 0,
      visibleDurationMs: 0,
      engagedDurationMs: 0,
    },
  };
}
