import type { PageLink } from "@/types/page-context";

const MAX_LINKS = 100;

export function extractPageLinks(): PageLink[] {
  const links = document.querySelectorAll<HTMLAnchorElement>(
    "a[href]"
  );

  const results: PageLink[] = [];
  const seen = new Set<string>();

  for (const link of links) {
    const url = new URL(link.href);

    if (!["http:", "https:"].includes(url.protocol)) {
      continue;
    }

    if (seen.has(url.href)) {
      continue;
    }

    seen.add(url.href);

    results.push({
      text: link.innerText.trim().slice(0, 300),
      url: url.href,
      domain: url.hostname,
    });

    if (results.length >= MAX_LINKS) {
      break;
    }
  }

  return results;
}