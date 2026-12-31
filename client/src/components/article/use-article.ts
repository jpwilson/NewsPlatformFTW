import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import type { Channel } from "@shared/schema";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { supabase } from "@/lib/supabase";
import { useAuth } from "@/hooks/use-auth";
import { useToast } from "@/hooks/use-toast";
import { usePostHog } from "@/lib/posthog";
import { startReadTracking, trafficContext, whenPresent } from "@/lib/track";
import type { ArticleWithSnakeCase } from "./article-types";
import type { RelatedArticles, RelatedCard } from "./related-types";
import { useReact, useReactionFor } from "@/lib/reactions";
import { findCachedCard } from "@/lib/feed";

async function authHeaders(): Promise<Record<string, string>> {
  try {
    const {
      data: { session },
    } = await supabase.auth.getSession();
    return session?.access_token ? { Authorization: `Bearer ${session.access_token}` } : {};
  } catch {
    return {};
  }
}

/**
 * The article. A published story is fetched without a token, so the CDN can serve it
 * (GET /api/articles/:id is cached for 60 s when no token is sent); the reader's own
 * reaction comes from the reactions store instead. A draft (404 without a token) is
 * fetched again with the session, so owners and admins can open it, and a
 * `?preview=<token>` link always goes with the session. A missing article is null.
 * The cache key stays `/api/articles/:id` so existing invalidations keep working.
 */
export async function fetchArticle(
  articleId: string,
  preview?: string | null
): Promise<ArticleWithSnakeCase | null> {
  const base = `/api/articles/${articleId}`;
  if (!preview) {
    const res = await fetch(base);
    if (res.ok) return res.json();
    if (res.status !== 404) throw new Error(`Failed to fetch article (${res.status})`);
  }
  const headers = await authHeaders();
  if (!preview && !headers.Authorization) return null;
  const res = await fetch(`${base}${preview ? `?preview=${encodeURIComponent(preview)}` : ""}`, { headers });
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`Failed to fetch article (${res.status})`);
  return res.json();
}

/** An article-shaped stand-in built from a feed card, so the page paints at once. */
function cardPlaceholder(articleId: string): ArticleWithSnakeCase | undefined {
  const card = findCachedCard(Number(articleId));
  if (!card) return undefined;
  return {
    id: card.id,
    slug: card.slug,
    title: card.title,
    content: "",
    created_at: card.createdAt,
    createdAt: card.createdAt,
    location: card.location,
    category: card.topic?.name ?? "",
    categories: card.topic ? [{ id: 0, name: card.topic.name, isPrimary: true }] : [],
    channel: card.channel ? { id: card.channel.id, name: card.channel.name, slug: card.channel.slug } : undefined,
    channel_id: card.channel?.id,
    images: card.image ? [{ imageUrl: card.image.url, caption: card.image.alt, order: 0 }] : [],
    likes: card.likes,
    dislikes: card.dislikes,
    viewCount: card.views,
    _count: { comments: card.comments },
    published: true,
    __placeholder: true,
  } as unknown as ArticleWithSnakeCase;
}

export function isPlaceholderArticle(a: ArticleWithSnakeCase | null | undefined): boolean {
  return !!(a as { __placeholder?: boolean } | null | undefined)?.__placeholder;
}

export function useArticle(articleId: string) {
  return useQuery<ArticleWithSnakeCase | null>({
    queryKey: [`/api/articles/${articleId}`],
    enabled: !!articleId,
    placeholderData: () => cardPlaceholder(articleId),
    queryFn: () =>
      fetchArticle(
        articleId,
        typeof window !== "undefined"
          ? new URLSearchParams(window.location.search).get("preview")
          : null
      ),
  });
}

/** Records one view per article per page visit, once the visit has shown a person (lib/track.ts). */
export function useRecordView(article: ArticleWithSnakeCase | null | undefined) {
  const recorded = useRef<number | null>(null);
  const { trackEvent } = usePostHog();
  const [viewCount, setViewCount] = useState<number | null>(null);

  useEffect(() => {
    // Views are counted on the real article only, never on the card placeholder.
    if (!article?.id || !article.slug || isPlaceholderArticle(article) || recorded.current === article.id) return;
    const path = window.location.pathname;
    return whenPresent(() => {
      recorded.current = article.id;

      trackEvent("article_viewed", {
        article_id: article.id,
        article_slug: article.slug,
        article_title: article.title,
        channel_id: article.channel_id || article.channelId,
        channel_name: article.channel?.name,
        category: article.category,
      });

      // Where the reader came from (once per landing) feeds the Analytics tab;
      // empty when the reader opted out (Do Not Track / GPC).
      const ctx = trafficContext();
      const body = ctx
        ? { ...ctx, path, channelId: article.channel_id || article.channelId || null }
        : { dnt: true };
      apiRequest("POST", `/api/articles/${article.slug}/view`, body)
        .then((r) => r.json())
        .then((data) => {
          if (typeof data.view_count === "number") setViewCount(data.view_count);
          // A counted view no longer invalidates the feeds: they are cached pages, and a
          // one-view difference is not worth re-downloading them on Back.
        })
        .catch(() => {
          /* a failed view count must never disturb the reader */
        });
    });
  }, [article, trackEvent]);

  // Read-through (engaged time, scroll depth): one beacon per article visit.
  // Published stories only, by the view route's rule: proofreading a draft is not reading.
  const status = (article as { status?: string | null } | null | undefined)?.status;
  const articleId = article && (status === "published" || (status == null && article.published)) ? article.id : undefined;
  useEffect(() => {
    if (!articleId) return;
    return startReadTracking(articleId, window.location.pathname);
  }, [articleId]);

  return viewCount;
}

export type { ReactionCounts as ReactionState } from "@/lib/reactions";

/**
 * Like / dislike on the article page. Shares the reactions store with the feed cards,
 * so a like given on a card shows here and survives a reload of a cached page.
 */
export function useReaction(
  article: ArticleWithSnakeCase | null | undefined,
  onNeedAuth: () => void
) {
  const { user } = useAuth();
  const counts = useReactionFor({
    id: article?.id ?? -1,
    likes: article?.likes,
    dislikes: article?.dislikes,
    userReaction: article?.userReaction,
  });
  const send = useReact();
  const [pending, setPending] = useState(false);

  const react = useCallback(
    async (isLike: boolean) => {
      if (!user) return onNeedAuth();
      if (!article?.id || pending) return;
      setPending(true);
      try {
        await send({ id: article.id, slug: article.slug }, counts, isLike);
      } finally {
        setPending(false);
      }
    },
    [user, article?.id, article?.slug, pending, onNeedAuth, send, counts]
  );

  return { ...counts, pending, react };
}

/** Follow (subscribe to) the article's channel. */
export function useChannelFollow(
  channel: { id: number; name: string } | null | undefined,
  onNeedAuth: () => void
) {
  const { user } = useAuth();
  const { toast } = useToast();
  const { trackEvent } = usePostHog();
  const { data: subscriptions } = useQuery<Channel[]>({
    queryKey: ["/api/user/subscriptions"],
    enabled: !!user,
  });
  const following = !!channel && !!subscriptions?.some((s) => Number(s.id) === Number(channel.id));

  const mutation = useMutation({
    mutationFn: async (follow: boolean) => {
      await apiRequest(follow ? "POST" : "DELETE", `/api/channels/${channel!.id}/subscribe`);
      return follow;
    },
    onSuccess: (follow) => {
      if (follow) {
        trackEvent("channel_subscribed", { channel_id: channel!.id, channel_name: channel!.name });
      }
      queryClient.invalidateQueries({ queryKey: ["/api/user/subscriptions"] });
      toast({
        title: follow ? `Following ${channel!.name}` : `Unfollowed ${channel!.name}`,
        description: follow ? "New stories will show up in your feed." : undefined,
      });
    },
    onError: () =>
      toast({
        title: "Something went wrong",
        description: "Please try again.",
        variant: "destructive",
      }),
  });

  const toggle = useCallback(() => {
    if (!channel) return;
    if (!user) return onNeedAuth();
    mutation.mutate(!following);
  }, [channel, user, following, mutation, onNeedAuth]);

  return { following, pending: mutation.isPending, toggle };
}

/**
 * Cards for the end of the article: GET /api/articles/:id/related (Builder A). Until that
 * endpoint exists (404), fall back to today's channel list (same-channel cards only).
 */
export function useRelated(article: ArticleWithSnakeCase | null | undefined) {
  const id = article?.id;
  const channelId = article?.channel_id || article?.channelId;

  const related = useQuery<RelatedArticles | null>({
    queryKey: [`/api/articles/${id}/related?limit=6`],
    enabled: !!id,
    queryFn: async () => {
      const res = await fetch(`/api/articles/${id}/related?limit=6`);
      if (!res.ok) return null;
      const ct = res.headers.get("content-type") || "";
      if (!ct.includes("json")) return null;
      return res.json();
    },
  });

  const needFallback = !!id && related.isFetched && !related.data;
  const fallback = useQuery<any[]>({
    queryKey: [`/api/channels/${channelId}/articles`],
    enabled: needFallback && !!channelId,
  });

  return useMemo<RelatedArticles | null>(() => {
    if (related.data) return related.data;
    if (!needFallback || !article) return null;
    const toCard = (a: any): RelatedCard => ({
      id: a.id,
      slug: a.slug ?? null,
      title: a.title,
      category:
        a.categories?.find((c: any) => c.isPrimary)?.name ||
        a.categories?.[0]?.name ||
        a.category ||
        null,
      createdAt: a.createdAt || a.created_at || a.published_at || null,
      channel: a.channel
        ? {
            id: a.channel.id,
            name: a.channel.name,
            slug: a.channel.slug ?? null,
            profileImage: a.channel.profileImage || a.channel.profile_image || null,
          }
        : article.channel
          ? {
              id: article.channel.id,
              name: article.channel.name,
              slug: article.channel.slug ?? null,
              profileImage: article.channel.profileImage || article.channel.profile_image || null,
            }
          : null,
      image: a.images?.[0]?.imageUrl ? { url: a.images[0].imageUrl, caption: a.images[0].caption || "" } : null,
    });
    const notThis = (a: any) => a && a.id !== article.id && (a.status ?? "published") !== "draft";
    const sameChannel = (fallback.data || []).filter(notThis).slice(0, 4).map(toCard);
    // Cross-channel stories need the related endpoint; the full feed is too heavy to fetch here.
    const more: RelatedCard[] = [];
    if (!sameChannel.length) return null;
    // "Read next": the previous story in this channel, else the first of `more`.
    const created = new Date(article.created_at || article.createdAt || 0).getTime();
    const older = sameChannel.find((c) => c.createdAt && new Date(c.createdAt).getTime() < created);
    const next = older || sameChannel[0] || more[0] || null;
    return {
      next,
      sameChannel: sameChannel.filter((c) => c.id !== next?.id).slice(0, 3),
      more: more.filter((c) => c.id !== next?.id),
    };
  }, [related.data, needFallback, article, fallback.data]);
}
