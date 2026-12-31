
export type SelectionSource = "mouse" | "keyboard";

export type PageSelectionEvent = {
  id: string;
  type: "page_selection";
  text: string;

  url: string;
  title: string;

  selectedAt: number;
  source: SelectionSource;
};
