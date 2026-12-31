export type PageAttentionSession = {
  id: string;

  tabId: number;
  windowId: number;

  url: string;
  title: string;

  startedAt: number;
  lastCheckpointAt: number;

  openDurationMs: number;
  visibleDurationMs: number;
  engagedDurationMs: number;

  isSelected: boolean;
  isWindowFocused: boolean;
  isPageVisible: boolean;

  lastInteractionAt: number | null;
};

export type CompletedAttentionSession = PageAttentionSession & {
  endedAt: number;
  openDurationMs: number;
  visibleDurationMs: number;
  engagedDurationMs: number;
};
