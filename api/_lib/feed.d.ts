/** Types for feed.js. Contract: docs/feed-api.md. */
export interface FeedCard {
  id: number;
  slug: string | null;
  title: string;
  excerpt: string;
  createdAt: string | null;
  minutes: number;
  views: number;
  likes: number;
  dislikes: number;
  comments: number;
  location: string | null;
  topic: { slug: string; name: string } | null;
  channel: { id: number; name: string; slug: string | null } | null;
  image: { url: string; alt: string } | null;
}
export interface FeedPage {
  items: FeedCard[];
  nextCursor: string | null;
  total?: number;
}
export type FeedSort = "newest" | "views" | "comments" | "likes" | "dislikes" | "title" | "category";

export declare const FEED_CACHE: string;
export declare const NO_STORE: string;
export declare const PRIVATE: string;
export declare const DEFAULT_LIMIT: number;
export declare const MAX_LIMIT: number;
export declare const SORTS: Record<FeedSort, string | null>;

export declare function encodeCursor(obj: unknown): string;
export declare function decodeCursor(raw: string, sort: string): any;
export declare function cleanLocation(v: unknown): string;
export declare function parseFeedQuery(query?: Record<string, unknown>): any;
export declare function countsFor(sb: any, ids: number[]): Promise<Map<number, { comments: number; likes: number; dislikes: number }>>;
export declare function toCard(row: any, counts: any, topics: any): FeedCard;
export declare function cardsFromRows(sb: any, rows: any[]): Promise<FeedCard[]>;
export declare function cardsByIds(sb: any, ids: number[]): Promise<FeedCard[]>;
export declare function feedPage(sb: any, query: Record<string, unknown>): Promise<{ status: number; body: any }>;
export declare function myReactions(sb: any, userId: number): Promise<Record<string, boolean>>;
export declare function _resetFeedState(): void;
export declare function registerFeedRoutes(
  app: unknown,
  deps: {
    supabase: any;
    authenticateUser: (req: any) => Promise<{ userId?: number; error?: string }>;
    getHomepageSettings?: () => Promise<any>;
  }
): void;
