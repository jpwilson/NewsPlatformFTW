import { useCallback } from "react";
import { create } from "zustand";
import { apiRequest } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";

/**
 * The reader's own likes, kept apart from the (shared, CDN-cached) feed pages.
 *
 *  - `mine` is the reader's whole reaction map from GET /api/me/reactions, fetched once
 *    per session (see `useMyReactions` in lib/feed.ts) and overlaid on cards by id.
 *  - `overrides` holds the answer of each reaction POST: the true totals and the
 *    reader's reaction. Cards and the article page read it first, so a feed page cached
 *    a minute ago cannot undo a like. Overrides are kept in localStorage for 10 minutes,
 *    longer than any cached page can be stale (s-maxage 60 + stale-while-revalidate 300),
 *    so a like also survives a reload.
 */

export interface ReactionCounts {
  likes: number;
  dislikes: number;
  userReaction: boolean | null;
}

interface Override extends ReactionCounts {
  at: number;
}

const STORE_KEY = "np:reaction-overrides";
const OVERRIDE_TTL = 10 * 60 * 1000;

function loadOverrides(): Record<number, Override> {
  try {
    const raw = JSON.parse(localStorage.getItem(STORE_KEY) || "{}") as Record<string, Override>;
    const now = Date.now();
    const out: Record<number, Override> = {};
    for (const [id, o] of Object.entries(raw)) {
      if (o && now - o.at < OVERRIDE_TTL) out[Number(id)] = o;
    }
    return out;
  } catch {
    return {};
  }
}

function saveOverrides(all: Record<number, Override>) {
  try {
    localStorage.setItem(STORE_KEY, JSON.stringify(all));
  } catch {
    /* private mode: the override still lasts for this page view */
  }
}

interface ReactionStore {
  /** null until GET /api/me/reactions has answered (or when signed out). */
  mine: Record<number, boolean> | null;
  overrides: Record<number, Override>;
  setMine: (map: Record<number, boolean> | null) => void;
  setOverride: (id: number, counts: ReactionCounts) => void;
  clearOverride: (id: number) => void;
}

export const useReactionStore = create<ReactionStore>((set) => ({
  mine: null,
  overrides: typeof window === "undefined" ? {} : loadOverrides(),
  setMine: (map) => set({ mine: map }),
  setOverride: (id, counts) =>
    set((s) => {
      const overrides = { ...s.overrides, [id]: { ...counts, at: Date.now() } };
      saveOverrides(overrides);
      const mine = s.mine ? { ...s.mine } : s.mine;
      if (mine) {
        if (counts.userReaction === null) delete mine[id];
        else mine[id] = counts.userReaction;
      }
      return { overrides, mine };
    }),
  clearOverride: (id) =>
    set((s) => {
      const overrides = { ...s.overrides };
      delete overrides[id];
      saveOverrides(overrides);
      return { overrides };
    }),
}));

/** Base numbers of a card or article as the (possibly cached) server sent them. */
export interface ReactionBase {
  id: number;
  likes?: number | null;
  dislikes?: number | null;
  /** Only the legacy per-user endpoints send this; feed cards never do. */
  userReaction?: boolean | null;
}

/** What to show: a fresh POST answer first, then the reader's map, then the card. */
export function resolveReaction(
  base: ReactionBase,
  override: Override | undefined,
  mine: Record<number, boolean> | null
): ReactionCounts {
  if (override && Date.now() - override.at < OVERRIDE_TTL) {
    return { likes: override.likes, dislikes: override.dislikes, userReaction: override.userReaction };
  }
  const own = mine && base.id in mine ? mine[base.id] : (base.userReaction ?? null);
  return { likes: base.likes || 0, dislikes: base.dislikes || 0, userReaction: own };
}

export function useReactionFor(base: ReactionBase): ReactionCounts {
  const override = useReactionStore((s) => s.overrides[base.id]);
  const mine = useReactionStore((s) => s.mine);
  return resolveReaction(base, override, mine);
}

/** The next state after pressing like (true) or dislike (false): pressing again undoes it. */
export function nextReaction(current: ReactionCounts, isLike: boolean): ReactionCounts {
  let { likes, dislikes } = current;
  const was = current.userReaction;
  if (was === true) likes = Math.max(0, likes - 1);
  if (was === false) dislikes = Math.max(0, dislikes - 1);
  if (was === isLike) return { likes, dislikes, userReaction: null };
  if (isLike) likes += 1;
  else dislikes += 1;
  return { likes, dislikes, userReaction: isLike };
}

/**
 * Like or dislike a story from anywhere (card, article page). Optimistic, then the
 * server's answer is stored as the override. The route accepts an id or a slug; the
 * slug is sent when known because the live route before round 2 looked up slugs only.
 */
export function useReact() {
  const { toast } = useToast();
  const setOverride = useReactionStore((s) => s.setOverride);
  const clearOverride = useReactionStore((s) => s.clearOverride);

  return useCallback(
    async (target: { id: number; slug?: string | null }, current: ReactionCounts, isLike: boolean) => {
      const previous = useReactionStore.getState().overrides[target.id];
      setOverride(target.id, nextReaction(current, isLike));
      try {
        const res = await apiRequest(
          "POST",
          `/api/articles/${encodeURIComponent(target.slug || String(target.id))}/reactions`,
          { isLike }
        );
        const data = await res.json();
        if (typeof data?.like_count === "number") {
          setOverride(target.id, {
            likes: data.like_count,
            dislikes: data.dislike_count ?? 0,
            userReaction: data.user_reaction ?? null,
          });
        }
        return true;
      } catch {
        if (previous) setOverride(target.id, previous);
        else clearOverride(target.id);
        toast({
          title: "Your reaction was not saved",
          description: "Please check your connection and try again.",
          variant: "destructive",
        });
        return false;
      }
    },
    [setOverride, clearOverride, toast]
  );
}
