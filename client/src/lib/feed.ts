import { useEffect, useRef } from "react";
import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
import { queryClient } from "@/lib/queryClient";
import { supabase } from "@/lib/supabase";
import { useAuth } from "@/hooks/use-auth";
import { useReactionStore } from "@/lib/reactions";
import { publicFetch, publicUrl } from "@/lib/public-api";
import {
  feedApiParams,
  type FeedParams,
} from "@/lib/feed-params";

export * from "@/lib/feed-params";

/* ------------------------------------------------------------------ types (docs/feed-api.md) */

export interface FeedCard {
  id: number;
  slug: string | null;
  title: string;
  excerpt: string;
  createdAt: string;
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

export interface FeedChannel {
  id: number;
  name: string;
  slug: string | null;
  profileImage: string | null;
  subscribers: number;
  articleCount: number;
  userId: number | null;
  description?: string;
}

export interface HomeSettings {
  heroMode: string;
  heroRecencyHours: number;
  featuredArticleId: number | null;
  mostReadWindow: string;
  showReadingNow: boolean;
}

export interface HomeData {
  settings: HomeSettings;
  hero: FeedCard | null;
  heroSponsored: boolean;
  mostRead: FeedCard[];
  channels: FeedChannel[];
  total: number;
}

export interface Topic {
  slug: string;
  name: string;
  count: number;
  parent: string | null;
  indexable: boolean;
}

export interface TopicDetail {
  slug: string;
  name: string;
  count: number;
  indexable: boolean;
  parents: { slug: string; name: string }[];
  children: { slug: string; name: string; count: number }[];
}

/* ------------------------------------------------------------------ cache busting after own writes */

const EPOCH_KEY = "np:feed-epoch";
const EPOCH_TTL = 2 * 60 * 1000;

/** `v=<ts>` for two minutes after the reader's own publish or edit (the CDN keeps pages 60 s). */
function feedEpoch(): number | undefined {
  try {
    const ts = Number(sessionStorage.getItem(EPOCH_KEY) || 0);
    return ts && Date.now() - ts < EPOCH_TTL ? ts : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Call after the reader publishes, edits or deletes a story: feed and home requests skip
 * the shared cache for two minutes, and the lists in memory are refetched.
 */
export function invalidateFeed() {
  try {
    sessionStorage.setItem(EPOCH_KEY, String(Date.now()));
  } catch {
    /* fine: the in-memory refetch below still happens */
  }
  queryClient.invalidateQueries({ queryKey: ["feed"] });
  queryClient.invalidateQueries({ queryKey: ["home"] });
  queryClient.invalidateQueries({ queryKey: ["/api/articles"] });
}

/* ------------------------------------------------------------------ queries */

export const FEED_PAGE_SIZE = 24;
const FIVE_MINUTES = 5 * 60 * 1000;

export function feedUrl(params: FeedParams, cursor?: string | null, limit = FEED_PAGE_SIZE) {
  return publicUrl("/api/feed", { ...feedApiParams(params), limit, cursor, v: feedEpoch() });
}

/** Cards for one view, page by page (cursor paging on the server). */
export function useFeed(params: FeedParams, opts: { limit?: number; enabled?: boolean } = {}) {
  const limit = opts.limit ?? FEED_PAGE_SIZE;
  return useInfiniteQuery<FeedPage>({
    queryKey: ["feed", feedApiParams(params), limit],
    enabled: opts.enabled ?? true,
    initialPageParam: null as string | null,
    queryFn: ({ pageParam, signal }) =>
      publicFetch<FeedPage>(feedUrl(params, pageParam as string | null, limit), { signal }),
    getNextPageParam: (last) => last.nextCursor ?? undefined,
    staleTime: FIVE_MINUTES,
  });
}

export function useHome() {
  return useQuery<HomeData>({
    queryKey: ["home"],
    queryFn: ({ signal }) => publicFetch<HomeData>(publicUrl("/api/home", { v: feedEpoch() }), { signal }),
    staleTime: FIVE_MINUTES,
  });
}

/** Every channel with articles (for the Filter popover and the menu): only when needed. */
export function useFeedChannels(enabled: boolean) {
  return useQuery<FeedChannel[]>({
    queryKey: ["feed-channels"],
    queryFn: ({ signal }) => publicFetch<FeedChannel[]>("/api/feed/channels", { signal }),
    enabled,
    staleTime: FIVE_MINUTES,
  });
}

export function useLocations(q: string) {
  const term = q.trim();
  return useQuery<{ locations: string[] }>({
    queryKey: ["feed-locations", term.toLowerCase()],
    queryFn: ({ signal }) => publicFetch(publicUrl("/api/feed/locations", { q: term }), { signal }),
    enabled: term.length >= 2,
    staleTime: FIVE_MINUTES,
    placeholderData: (prev) => prev,
  });
}

export function useTopics(enabled = true) {
  return useQuery<{ topics: Topic[] }>({
    queryKey: ["topics"],
    queryFn: ({ signal }) => publicFetch("/api/topics", { signal }),
    enabled,
    staleTime: 10 * 60 * 1000,
  });
}

export function useTopic(slug: string) {
  return useQuery<TopicDetail>({
    queryKey: ["topic", slug],
    queryFn: ({ signal }) => publicFetch(`/api/topics/${encodeURIComponent(slug)}`, { signal }),
    staleTime: 10 * 60 * 1000,
    retry: false,
  });
}

/* ------------------------------------------------------------------ the reader's own reactions */

/**
 * Fetches the signed-in reader's whole reaction map once per session and puts it in the
 * reactions store, which overlays it on every card. Mounted once, in App.
 */
export function useMyReactionsSync() {
  const { user } = useAuth();
  const setMine = useReactionStore((s) => s.setMine);
  const { data } = useQuery<Record<number, boolean> | null>({
    queryKey: ["/api/me/reactions", user?.id],
    enabled: !!user,
    staleTime: Infinity,
    retry: false,
    queryFn: async ({ signal }) => {
      const { data: s } = await supabase.auth.getSession();
      const token = s.session?.access_token;
      if (!token) return null;
      const res = await fetch("/api/me/reactions", { signal, headers: { Authorization: `Bearer ${token}` } });
      if (!res.ok) return null; // older server or signed out: cards fall back to their own data
      const body = await res.json();
      const out: Record<number, boolean> = {};
      for (const [id, v] of Object.entries(body?.reactions ?? {})) out[Number(id)] = v === true;
      return out;
    },
  });
  useEffect(() => {
    setMine(user && data ? data : null);
  }, [user, data, setMine]);
}

/* ------------------------------------------------------------------ prefetch on intent */

function saveData(): boolean {
  const c = (navigator as Navigator & { connection?: { saveData?: boolean } }).connection;
  return !!c?.saveData;
}

/** Starts loading an article page's data when the reader shows intent to open it. */
export function prefetchArticle(id: number) {
  if (saveData()) return;
  const key = [`/api/articles/${id}`];
  if (queryClient.getQueryData(key) !== undefined) return;
  import("@/components/article/use-article").then(({ fetchArticle }) =>
    queryClient.prefetchQuery({ queryKey: key, queryFn: () => fetchArticle(String(id)), staleTime: 60_000 })
  );
}

/**
 * Props for a link to an article: prefetch after 80 ms of hover, on touch start (the
 * tap is about to land) and on keyboard focus.
 */
export function usePrefetchHandlers(id: number) {
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => {
    if (timer.current) clearTimeout(timer.current);
  }, []);
  return {
    onPointerEnter: (e: React.PointerEvent) => {
      if (e.pointerType !== "mouse") return;
      timer.current = setTimeout(() => prefetchArticle(id), 80);
    },
    onPointerLeave: () => {
      if (timer.current) clearTimeout(timer.current);
    },
    onTouchStart: () => prefetchArticle(id),
    onFocus: () => prefetchArticle(id),
  };
}

/** Finds a card already on screen (any feed, home or search list) to paint an article at once. */
export function findCachedCard(id: number): FeedCard | undefined {
  for (const [, data] of queryClient.getQueriesData<unknown>({ queryKey: ["feed"] })) {
    const pages = (data as { pages?: FeedPage[] } | undefined)?.pages;
    for (const p of pages ?? []) {
      const hit = p.items.find((c) => c.id === id);
      if (hit) return hit;
    }
  }
  const home = queryClient.getQueryData<HomeData>(["home"]);
  if (home?.hero?.id === id) return home.hero;
  const mr = home?.mostRead.find((c) => c.id === id);
  if (mr) return mr;
  for (const [, data] of queryClient.getQueriesData<unknown>({ queryKey: ["search"] })) {
    const pages = (data as { pages?: { articles: { items: FeedCard[] } }[] } | undefined)?.pages;
    for (const p of pages ?? []) {
      const hit = p.articles.items.find((c) => c.id === id);
      if (hit) return hit;
    }
  }
  return undefined;
}

/** The article URL for a card: /articles/<id>/<slug>. */
export function articleHref(card: { id: number; slug: string | null }) {
  return card.slug ? `/articles/${card.id}/${card.slug}` : `/articles/${card.id}`;
}

/** The channel URL (same form as createSlugUrl: the slug when there is one). */
export function channelHref(ch: { id: number; slug: string | null }) {
  return `/channels/${ch.slug || ch.id}`;
}
