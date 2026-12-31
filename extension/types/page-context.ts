export type PageContentType =
  | "article"
  | "documentation"
  | "video"
  | "repository"
  | "social"
  | "forum"
  | "search"
  | "product"
  | "email"
  | "dashboard"
  | "other";

export type ContentChunkType =
  | "heading"
  | "paragraph"
  | "list_item"
  | "code"
  | "quote"
  | "table"
  | "other";

export type PageContentChunk = {
  id: string;
  index: number;

  type: ContentChunkType;

  heading?: string;
  text: string;

  startOffset: number;
  endOffset: number;
};

export type PageLink = {
  text: string;
  url: string;
  domain: string;
};

export type PageContext = {
  url: string;
  canonicalUrl?: string;
  title: string;
  description?: string;
  domain: string;

  pageType: PageContentType;

  headings: string[];

  content: {
    totalCharacters: number;
    totalChunks: number;
    chunks: PageContentChunk[];
  };

  links: PageLink[];

  metadata: {
    language?: string;
    author?: string;
    publishedAt?: string;
    siteName?: string;
  };

  collectedAt: number;
};