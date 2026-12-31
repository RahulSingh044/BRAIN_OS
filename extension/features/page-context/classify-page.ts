import type { PageContentType } from "@/types/page-context";

export function classifyPage(): PageContentType {
  const hostname = location.hostname.toLowerCase();
  const pathname = location.pathname.toLowerCase();

  if (hostname.includes("youtube.com")) {
    return "video";
  }

  if (hostname.includes("github.com")) {
    return pathname.includes("/search") ? "search" : "repository";
  }

  if (
    hostname.includes("stackoverflow.com") ||
    hostname.includes("reddit.com")
  ) {
    return "forum";
  }

  if (
    hostname.includes("linkedin.com") ||
    hostname.includes("x.com") ||
    hostname.includes("twitter.com")
  ) {
    return "social";
  }

  if (
    hostname.includes("mail.google.com") ||
    hostname.includes("outlook.live.com")
  ) {
    return "email";
  }

  if (
    pathname.includes("/docs/") ||
    hostname.includes("developer.mozilla.org") ||
    hostname.includes("docs.")
  ) {
    return "documentation";
  }

  if (
    document.querySelector(
      'meta[property="og:type"][content="article"]'
    )
  ) {
    return "article";
  }

  if (
    document.querySelector('meta[name="product"]') ||
    pathname.includes("/product/")
  ) {
    return "product";
  }

  if (
    document.querySelector('input[type="search"]') ||
    pathname.includes("/search")
  ) {
    return "search";
  }

  return "other";
}