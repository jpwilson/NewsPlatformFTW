/**
 * Filter and sort state for a feed, kept in the page URL so a view can be shared and
 * Back restores it: `?sort=views&dir=asc&topics=a,b&channel=4,9&location=Paris`.
 * Pure (no React, no DOM): tested in client/tests/feed.test.ts.
 */

export type FeedSort = "newest" | "views" | "comments" | "likes" | "dislikes" | "title" | "category";
export type FeedDir = "asc" | "desc";

export interface FeedParams {
  sort: FeedSort;
  dir: FeedDir;
  topics: string[];
  channels: number[];
  location: string;
}

export const DEFAULT_PARAMS: FeedParams = {
  sort: "newest",
  dir: "desc",
  topics: [],
  channels: [],
  location: "",
};

/** The reader-facing sort options (title and category are for the owner's table). */
export const SORT_OPTIONS: { value: FeedSort; label: string; asc: string; desc: string }[] = [
  { value: "newest", label: "Published date", desc: "Newest first", asc: "Oldest first" },
  { value: "views", label: "Most read", desc: "Most read first", asc: "Least read first" },
  { value: "comments", label: "Comments", desc: "Most comments first", asc: "Fewest comments first" },
  { value: "likes", label: "Likes", desc: "Most liked first", asc: "Least liked first" },
  { value: "dislikes", label: "Dislikes", desc: "Most disliked first", asc: "Least disliked first" },
];

const SORTS: FeedSort[] = ["newest", "views", "comments", "likes", "dislikes", "title", "category"];
const SLUG_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

const list = (v: string | null) =>
  (v || "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);

/** Reads the state from a query string (with or without the leading "?"); bad values are dropped. */
export function parseFeedSearch(search: string): FeedParams {
  const q = new URLSearchParams(search.startsWith("?") ? search.slice(1) : search);
  const sort = q.get("sort") as FeedSort | null;
  const dir = q.get("dir");
  return {
    sort: sort && SORTS.includes(sort) ? sort : "newest",
    dir: dir === "asc" ? "asc" : "desc",
    topics: Array.from(new Set(list(q.get("topics")).map((s) => s.toLowerCase()).filter((s) => SLUG_RE.test(s)))).slice(0, 20),
    channels: Array.from(new Set(list(q.get("channel")).map(Number).filter((n) => Number.isInteger(n) && n > 0))).slice(0, 50),
    location: (q.get("location") || "").trim().slice(0, 80),
  };
}

/**
 * The query string for a state, defaults left out and keys in a fixed order, so equal
 * views give equal URLs. Other keys of `keep` (unrelated to the feed) are preserved.
 */
export function toFeedSearch(p: FeedParams, keep = ""): string {
  const q = new URLSearchParams(keep.startsWith("?") ? keep.slice(1) : keep);
  for (const k of ["sort", "dir", "topics", "channel", "location"]) q.delete(k);
  const out: string[] = [];
  if (p.sort !== "newest") out.push(`sort=${p.sort}`);
  if (p.dir !== "desc") out.push(`dir=${p.dir}`);
  if (p.topics.length) out.push(`topics=${p.topics.map(encodeURIComponent).join(",")}`);
  if (p.channels.length) out.push(`channel=${p.channels.join(",")}`);
  if (p.location) out.push(`location=${encodeURIComponent(p.location)}`);
  const rest = q.toString();
  if (rest) out.push(rest);
  return out.length ? `?${out.join("&")}` : "";
}

/** Parameters for GET /api/feed (docs/feed-api.md); defaults omitted for stable cache keys. */
export function feedApiParams(p: FeedParams): Record<string, string | undefined> {
  return {
    sort: p.sort !== "newest" ? p.sort : undefined,
    dir: p.dir !== "desc" ? p.dir : undefined,
    topic: p.topics.length ? [...p.topics].sort().join(",") : undefined,
    channel: p.channels.length ? [...p.channels].sort((a, b) => a - b).join(",") : undefined,
    location: p.location || undefined,
    // The edited front page lists only the accounts an admin approved for it.
    front: isDefaultView(p) ? "1" : undefined,
  };
}

/** True when nothing is filtered and the order is the default one (the edited front page). */
export function isDefaultView(p: FeedParams): boolean {
  return p.sort === "newest" && p.dir === "desc" && !p.topics.length && !p.channels.length && !p.location;
}

export function activeFilterCount(p: FeedParams): number {
  return p.topics.length + p.channels.length + (p.location ? 1 : 0);
}

export function sortLabel(p: Pick<FeedParams, "sort" | "dir">): string {
  const o = SORT_OPTIONS.find((s) => s.value === p.sort) ?? SORT_OPTIONS[0];
  return p.dir === "asc" ? o.asc : o.desc;
}

/** Cards from all loaded pages, each story once (a page boundary can repeat a story). */
export function dedupeById<T extends { id: number }>(pages: { items: T[] }[] | undefined, skip?: number | null): T[] {
  const seen = new Set<number>();
  if (skip != null) seen.add(skip);
  const out: T[] = [];
  for (const p of pages ?? []) {
    for (const c of p.items) {
      if (seen.has(c.id)) continue;
      seen.add(c.id);
      out.push(c);
    }
  }
  return out;
}
