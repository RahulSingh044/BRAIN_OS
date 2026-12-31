
import type {
  PageSelectionEvent,
  SelectionSource
} from "@/types/page-selection";

type SelectionTrackerOptions = {
  onSelection: (event: PageSelectionEvent) => void;
};

export function createSelectionTracker({
  onSelection
}: SelectionTrackerOptions) {
  // Avoid repeatedly collecting the same selection on a page.
  const capturedSelections = new Set<string>();

  let lastSelection = "";

  function captureSelection(source: SelectionSource) {
    const selection = window.getSelection();
    const text = selection?.toString().trim();

    if (!text || text.length < 3) return;

    // Ignore selections inside editable elements.
    const anchorNode = selection?.anchorNode;
    const element =
      anchorNode?.nodeType === Node.ELEMENT_NODE
        ? (anchorNode as Element)
        : anchorNode?.parentElement;

    if (
      element?.closest(
        'input, textarea, select, [contenteditable="true"], [contenteditable=""]'
      )
    ) {
      return;
    }

    if (capturedSelections.has(text)) return;
    if (lastSelection === text) return;

    capturedSelections.add(text);
    lastSelection = text;

    const event: PageSelectionEvent = {
      id: crypto.randomUUID(),
      type: "page_selection",
      text,
      url: location.href,
      title: document.title,
      selectedAt: Date.now(),
      source
    };

    onSelection(event);
  }

  function handleMouseUp() {
    captureSelection("mouse");
  }

  function handleKeyUp(event: KeyboardEvent) {
    if (
      event.shiftKey ||
      event.key === "End" ||
      event.key === "Home"
    ) {
      captureSelection("keyboard");
    }
  }

  function handleSelectionChange() {
    const text = window.getSelection()?.toString().trim() ?? "";

    if (!text) {
      lastSelection = "";
    }
  }

  function start() {
    document.addEventListener("mouseup", handleMouseUp);
    document.addEventListener("keyup", handleKeyUp);
    document.addEventListener(
      "selectionchange",
      handleSelectionChange
    );
  }

  function stop() {
    document.removeEventListener("mouseup", handleMouseUp);
    document.removeEventListener("keyup", handleKeyUp);
    document.removeEventListener(
      "selectionchange",
      handleSelectionChange
    );

    capturedSelections.clear();
    lastSelection = "";
  }

  return { start, stop };
}
