export type PageNavigationEvent = {
  tabId: number;
  previousUrl: string;
  currentUrl: string;
  timestamp: number;
};

export type PageNavigationMessage = {
  type: "SPA_NAVIGATION_DETECTED";
  payload: {
    url: string;
    timestamp: number;
  };
};
