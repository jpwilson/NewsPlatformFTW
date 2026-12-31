/** Types for search.js. Contract: docs/feed-api.md, "GET /api/search". */
import type { FeedCard } from "./feed.js";

export interface SearchHit extends FeedCard {
  snippet: string;
  marks: [number, number][];
}
export interface SearchResponse {
  q: string;
  engine: "basic" | "fts";
  articles: { items: SearchHit[]; nextCursor: string | null; total: number; capped: boolean };
  channels: { id: number; name: string; slug: string | null; profileImage: string | null; subscribers: number; articleCount: number }[];
  topics: { slug: string; name: string; count: number }[];
}
export declare const SEARCH_CACHE: string;
export declare function parseSearchQuery(raw: unknown): { q: string; words: string[] } | null;
export declare function markRanges(text: string, words: string[]): [number, number][];
export declare function snippetFor(text: string, words: string[]): { snippet: string; marks: [number, number][] };
export declare function fromHeadline(headline: string): { snippet: string; marks: [number, number][] };
export declare function basicRanked(sb: any, parsed: { q: string; words: string[] }): Promise<{ ranked: any[]; capped: boolean; q: string }>;
export declare function searchPage(sb: any, query?: Record<string, unknown>): Promise<{ status: number; body: SearchResponse | { error: string; code: string } }>;
export declare function registerSearchRoutes(app: unknown, deps: { supabase: any }): void;
export declare function _resetSearchState(): void;
