
import type { PageContext } from "@/types/page-context";
import type { SelectionSource } from "@/types/page-selection";
import type { UserInteractionType } from "@/types/attention";

export type BrowserSessionStatus = "active" | "completed";

export type BrowserSessionEventType =
  | "navigation"
  | "page_context_collected"
  | "page_selection"
  | "user_interaction"
  | "visibility_changed"
  | "tab_activated"
  | "window_focus_changed";

export type BrowserSessionEvent = {
  eventId: string;
  type: BrowserSessionEventType;
  timestamp: number;
  pageVisitId?: string;
  data: Record<string, unknown>;
};

export type PageVisitAttention = {
  openDurationMs: number;
  visibleDurationMs: number;
  engagedDurationMs: number;
};

export type BrowserPageVisit = {
  pageVisitId: string;

  url: string;
  canonicalUrl?: string;
  title: string;
  domain: string;
  pageType: PageContext["pageType"];

  startedAt: number;
  endedAt: number | null;

  attention: PageVisitAttention;

  context?: PageContext;
};

export type BrowserSessionSummary = {
  totalPages: number;
  totalNavigations: number;
  totalSelections: number;

  totalOpenDurationMs: number;
  totalVisibleDurationMs: number;
  totalEngagedDurationMs: number;
};

export type BrowserTabSession = {
  sessionId: string;

  tabId: number;
  windowId: number;

  startedAt: number;
  endedAt: number | null;

  status: BrowserSessionStatus;

  pages: BrowserPageVisit[];
  events: BrowserSessionEvent[];

  summary: BrowserSessionSummary;
};
