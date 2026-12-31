export type BrowserActivityEventType =
  | "tab_activated"
  | "tab_updated"
  | "tab_created"
  | "tab_removed"
  | "window_focus_changed";

export type BrowserActivityEvent = {
  id: string;
  type: BrowserActivityEventType;
  timestamp: number;
  tabId?: number;
  windowId?: number;
  url?: string;
  title?: string;
};

export type TabAttentionEvent = {
  id: string;
  type: "tab_attention";

  tabId: number;
  windowId: number;

  url?: string;
  title?: string;

  startedAt: number;
  endedAt: number;

  durationMs: number;
};

export type ActiveTabState = {
  tabId: number;
  windowId: number;

  url?: string;
  title?: string;

  startedAt: number;
  windowFocused: boolean;
};