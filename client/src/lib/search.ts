import { useEffect, useState } from "react";
import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
import { create } from "zustand";
import { publicFetch, publicUrl } from "@/lib/public-api";
import type { FeedCard } from "@/lib/feed";

/* ------------------------------------------------------------------ types (docs/feed-api.md, GET /api/search) */

export interface SearchCard extends FeedCard {
  /** Plain text, never HTML. */
  snippet: string;
  /** [start, end) ranges inside `snippet` to highlight. */
  marks: [number, number][];
}

export interface SearchChannel {
  id: number;
  name: string;
  slug: string | null;
  profileImage: string | null;
  subscribers: number;
  articleCount: number;
}

export interface SearchResponse {
  q: string;
  engine: "basic" | "fts";
  articles: { items: SearchCard[]; nextCursor: string | null; total: number; capped?: boolean };
  channels: SearchChannel[];
  topics: { slug: string; name: string; count: number }[];
}

/** The query as the server will use it: trimmed, inner spaces collapsed, at most 80 chars. */
export function normaliseQuery(q: string): string {
  return q.replace(/\s+/g, " ").trim().slice(0, 80);
}

/** A query the server accepts (2 characters or more after trimming). */
export function isSearchable(q: string): boolean {
  return normaliseQuery(q).length >= 2;
}

export function searchUrl(q: string, limit: number, cursor?: string | null) {
  return publicUrl("/api/search", { q: normaliseQuery(q), limit, cursor });
}

/* ------------------------------------------------------------------ queries */

/** Results page: paged with the server's cursor. */
export function useSearchResults(q: string, limit = 20) {
  const term = normaliseQuery(q);
  return useInfiniteQuery<SearchResponse>({
    queryKey: ["search", term.toLowerCase(), limit],
    enabled: isSearchable(term),
    initialPageParam: null as string | null,
    queryFn: ({ pageParam, signal }) => publicFetch<SearchResponse>(searchUrl(term, limit, pageParam as string | null), { signal }),
    getNextPageParam: (last) => last.articles.nextCursor ?? undefined,
    staleTime: 2 * 60 * 1000,
    retry: false,
  });
}

/** Debounced value (the dialog asks the server 200 ms after the reader stops typing). */
export function useDebounced<T>(value: T, ms = 200): T {
  const [v, setV] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setV(value), ms);
    return () => clearTimeout(t);
  }, [value, ms]);
  return v;
}

/**
 * Suggestions for the dialog: the first page of results, 6 stories. A superseded request
 * is aborted (react-query cancels it when its key is no longer observed).
 */
export function useSearchSuggest(q: string) {
  const term = normaliseQuery(useDebounced(q));
  return useQuery<SearchResponse>({
    // Same key shape as the results page's first page, so opening "See all" with the
    // same words can reuse nothing but costs nothing either: the CDN has the URL.
    queryKey: ["search-suggest", term.toLowerCase()],
    enabled: isSearchable(term),
    queryFn: ({ signal }) => publicFetch<SearchResponse>(searchUrl(term, 6), { signal }),
    staleTime: 2 * 60 * 1000,
    placeholderData: (prev) => prev,
    retry: false,
  });
}

/* ------------------------------------------------------------------ highlights */

export interface Segment {
  text: string;
  mark: boolean;
}

/**
 * Cuts `text` into plain and highlighted pieces from the server's `marks`. Ranges are
 * clamped, sorted and merged, so a bad range can never throw or duplicate text. The
 * caller renders each piece as text (never as HTML).
 */
export function splitMarks(text: string, marks: readonly (readonly [number, number])[] | undefined): Segment[] {
  if (!text) return [];
  const ranges = (marks ?? [])
    .map(([a, b]) => [Math.max(0, Math.min(a, text.length)), Math.max(0, Math.min(b, text.length))] as [number, number])
    .filter(([a, b]) => b > a)
    .sort((x, y) => x[0] - y[0]);
  const merged: [number, number][] = [];
  for (const r of ranges) {
    const last = merged[merged.length - 1];
    if (last && r[0] <= last[1]) last[1] = Math.max(last[1], r[1]);
    else merged.push([...r]);
  }
  const out: Segment[] = [];
  let at = 0;
  for (const [a, b] of merged) {
    if (a > at) out.push({ text: text.slice(at, a), mark: false });
    out.push({ text: text.slice(a, b), mark: true });
    at = b;
  }
  if (at < text.length) out.push({ text: text.slice(at), mark: false });
  return out;
}

/** Ranges where the query's words appear in `text` (for titles, which carry no marks). */
export function findTerms(text: string, q: string): [number, number][] {
  const words = normaliseQuery(q)
    .toLowerCase()
    .split(/[^a-z0-9\u00c0-\u024f'-]+/)
    .filter((w) => w.length >= 2)
    .slice(0, 6);
  const lower = text.toLowerCase();
  const out: [number, number][] = [];
  for (const w of words) {
    let i = lower.indexOf(w);
    while (i >= 0) {
      out.push([i, i + w.length]);
      i = lower.indexOf(w, i + w.length);
    }
  }
  return out;
}

/* ------------------------------------------------------------------ recent searches + dialog state */

const RECENT_KEY = "np:recent-searches";

export function recentSearches(): string[] {
  try {
    const v = JSON.parse(localStorage.getItem(RECENT_KEY) || "[]");
    return Array.isArray(v) ? v.filter((s) => typeof s === "string").slice(0, 5) : [];
  } catch {
    return [];
  }
}

export function rememberSearch(q: string) {
  const term = normaliseQuery(q);
  if (!isSearchable(term)) return;
  try {
    const next = [term, ...recentSearches().filter((s) => s.toLowerCase() !== term.toLowerCase())].slice(0, 5);
    localStorage.setItem(RECENT_KEY, JSON.stringify(next));
  } catch {
    /* private mode: no history */
  }
}

export function forgetSearches() {
  try {
    localStorage.removeItem(RECENT_KEY);
  } catch {
    /* nothing to forget */
  }
}

/** Open state of the search dialog, shared by the navbar button and the shortcuts. */
export const useSearchDialog = create<{ open: boolean; setOpen: (o: boolean) => void }>((set) => ({
  open: false,
  setOpen: (open) => set({ open }),
}));
