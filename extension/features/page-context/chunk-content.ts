import type { ContentChunkType, PageContentChunk } from "@/types/page-context";

const MAX_CHUNK_SIZE = 1200;
const MIN_CHUNK_SIZE = 40;
const MAX_CHUNKS = 150;

type ExtractedBlock = {
  type: ContentChunkType;
  text: string;
  heading?: string;
};

function getHeadingContext(element: Element): string {
  const headings = Array.from(document.querySelectorAll("h1, h2, h3"));

  const currentIndex = headings.reduce((lastIndex, heading, index) => {
    return heading.compareDocumentPosition(element) &
      Node.DOCUMENT_POSITION_FOLLOWING
      ? lastIndex
      : index;
  }, -1);

  return headings
    .slice(0, currentIndex + 1)
    .map((heading) => heading.textContent?.trim())
    .filter(Boolean)
    .join(" > ");
}

function getBlockType(element: Element): ContentChunkType {
  const tag = element.tagName.toLowerCase();

  const types: Record<string, ContentChunkType> = {
    h1: "heading",
    h2: "heading",
    h3: "heading",
    p: "paragraph",
    li: "list_item",
    pre: "code",
    blockquote: "quote",
    td: "table",
    th: "table",
  };

  return types[tag] ?? "other";
}

function splitText(text: string): string[] {
  const chunks: string[] = [];
  let remaining = text.trim();

  while (remaining.length > MAX_CHUNK_SIZE) {
    let splitIndex = remaining.lastIndexOf(" ", MAX_CHUNK_SIZE);

    if (splitIndex < MAX_CHUNK_SIZE * 0.5) {
      splitIndex = MAX_CHUNK_SIZE;
    }

    chunks.push(remaining.slice(0, splitIndex).trim());

    remaining = remaining.slice(splitIndex).trim();
  }

  if (remaining.length > 0) {
    chunks.push(remaining);
  }

  return chunks;
}

export function chunkPageContent(): PageContentChunk[] {
  const selectors = [
    "h1",
    "h2",
    "h3",
    "p",
    "li",
    "pre",
    "blockquote",
    "td",
    "th",
  ].join(",");

  const elements = Array.from(document.querySelectorAll(selectors));

  const blocks: ExtractedBlock[] = [];

  for (const element of elements) {
    if (
      element.closest("nav, header, footer, aside, script, style, noscript")
    ) {
      continue;
    }

    if (
      (element instanceof HTMLElement && element.isContentEditable) ||
      element.closest("[contenteditable='true']")
    ) {
      continue;
    }

    const text = element.textContent?.trim() ?? "";

    if (text.length < MIN_CHUNK_SIZE) {
      continue;
    }

    const type = getBlockType(element);

    blocks.push({
      type,
      text,
      heading: getHeadingContext(element),
    });
  }

  const chunks: PageContentChunk[] = [];
  let offset = 0;

  for (const block of blocks) {
    const parts = splitText(block.text);

    for (const part of parts) {
      if (chunks.length >= MAX_CHUNKS) {
        return chunks;
      }

      const startOffset = offset;
      const endOffset = startOffset + part.length;

      chunks.push({
        id: crypto.randomUUID(),
        index: chunks.length,
        type: block.type,
        heading: block.heading || undefined,
        text: part,
        startOffset,
        endOffset,
      });

      offset = endOffset + 1;
    }
  }

  return chunks;
}
