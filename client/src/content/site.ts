/**
 * Site-wide constants that the app needs on every page (footer, canonical URLs).
 * Kept apart from ./marketing.ts (about 70 KB of page copy) so that copy is not part of
 * the main bundle. Like marketing.ts, this file has no imports, so `tsx` can run the
 * prerender and shell scripts directly. marketing.ts re-exports these for its callers.
 */

export const SITE_URL = "https://www.newsplatform.org";

export const FOOTER_LINKS: { label: string; path: string }[] = [
  { label: "Home", path: "/" },
  { label: "About", path: "/about" },
  { label: "How it works", path: "/how-it-works" },
  { label: "For writers", path: "/for-writers" },
  { label: "FAQ", path: "/faq" },
  { label: "Compare", path: "/compare" },
  { label: "vs Substack", path: "/compare/substack" },
  { label: "vs Medium", path: "/compare/medium" },
  { label: "vs Ghost", path: "/compare/ghost" },
  { label: "Alternatives", path: "/alternatives" },
  { label: "Channels", path: "/channels" },
  { label: "Topics", path: "/topics" },
  { label: "Latest stories", path: "/latest" },
  { label: "Pricing", path: "/pricing" },
  { label: "Content API", path: "/api-docs" },
  { label: "Advertise", path: "/advertise" },
  { label: "Privacy", path: "/privacy" },
  { label: "Terms", path: "/terms" },
];

/** The one-sentence definition reused across pages, llms.txt and JSON-LD. */
export const ONE_LINER =
  "NewsPlatform is an independent news publishing platform, free to read and free to start, where writers, newsrooms and organisations run their own channels, publish articles, and readers follow the channels they trust.";

/** Head tags of the home page in the app (the prerendered file carries the full set). */
export const HOME_TITLE = "NewsPlatform — Independent news publishing platform";
export const HOME_DESCRIPTION =
  "NewsPlatform is an independent news publishing platform, free to start. Writers and newsrooms run their own channels, readers follow the channels they trust and get the day's top stories.";
