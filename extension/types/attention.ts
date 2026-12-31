
export type UserInteractionType =
  | "mouse"
  | "keyboard"
  | "scroll"
  | "touch";

export type AttentionLevel =
  | "background"
  | "visible"
  | "engaged";

export type PageVisibilityMessage = {
  type: "PAGE_VISIBILITY_CHANGED";
  payload: {
    visible: boolean;
    url: string;
    timestamp: number;
  };
};

export type UserActivityMessage = {
  type: "USER_ACTIVITY_DETECTED";
  payload: {
    interaction: UserInteractionType;
    url: string;
    timestamp: number;
  };
};

export type AttentionSnapshot = {
  tabId: number;
  windowId: number;
  url: string;
  title: string;

  isSelected: boolean;
  isWindowFocused: boolean;
  isPageVisible: boolean;

  lastInteractionAt: number | null;

  visibleDurationMs: number;
  engagedDurationMs: number;

  attentionLevel: AttentionLevel;
};
