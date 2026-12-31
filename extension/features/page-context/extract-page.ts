import type { PageContext } from "@/types/page-context";

import { classifyPage } from "./classify-page";
import { chunkPageContent } from "./chunk-content";
import { extractPageLinks } from "./extract-links";

export function extractPageContext(): PageContext {
  const chunks = chunkPageContent();

  const meta = (name: string) =>
    document.querySelector<HTMLMetaElement>(
      `meta[name="${name}"]`
    )?.content;

  const property = (name: string) =>
    document.querySelector<HTMLMetaElement>(
      `meta[property="${name}"]`
    )?.content;

  const headings = Array.from(
    document.querySelectorAll("h1, h2, h3")
  )
    .map((element) => element.textContent?.trim() ?? "")
    .filter(Boolean);

  return {
    url: location.href,

    canonicalUrl:
      document.querySelector<HTMLLinkElement>(
        'link[rel="canonical"]'
      )?.href,

    title: document.title,

    description:
      meta("description") ||
      property("og:description"),

    domain: location.hostname,

    pageType: classifyPage(),

    headings,

    content: {
      totalCharacters: chunks.reduce(
        (total, chunk) => total + chunk.text.length,
        0
      ),
      totalChunks: chunks.length,
      chunks,
    },

    links: extractPageLinks(),

    metadata: {
      language: document.documentElement.lang || undefined,
      author: meta("author"),
      publishedAt:
        meta("article:published_time") ||
        property("article:published_time"),
      siteName: property("og:site_name"),
    },

    collectedAt: Date.now(),
  };
}