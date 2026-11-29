import { useQuery } from "@tanstack/react-query";
import type { Channel } from "@shared/schema";
import { useAuth } from "@/hooks/use-auth";
import { queryClient } from "@/lib/queryClient";

/**
 * The signed-in writer's own channels, from GET /api/user/channels (authenticated).
 *
 * Before round 2 four places filtered the public /api/channels list by `userId`, which
 * that API never sent (it sends rows as stored, with `user_id`), then fell back to
 * /api/debug/channels, which answers 404 on the live site. So the channel switcher,
 * "Write an Article" defaults and the profile's channel list were all empty.
 */

export type MyChannel = Channel & {
  profileImage?: string | null;
  bannerImage?: string | null;
};

const KEY = "/api/user/channels";

type Row = Record<string, unknown>;

/** Accepts both the stored (snake_case) and the camelCase shape. */
export function normaliseChannel(row: Row): MyChannel {
  const pick = (a: string, b: string) => (row[a] ?? row[b] ?? null) as never;
  return {
    ...(row as object),
    id: Number(row.id),
    name: String(row.name ?? ""),
    slug: pick("slug", "slug"),
    description: (row.description ?? "") as string,
    category: pick("category", "category"),
    userId: Number(row.userId ?? row.user_id),
    profileImage: pick("profileImage", "profile_image"),
    bannerImage: pick("bannerImage", "banner_image"),
    createdAt: pick("createdAt", "created_at"),
  } as unknown as MyChannel;
}

const selectChannels = (rows: Row[]) => (Array.isArray(rows) ? rows.map(normaliseChannel) : []);

export function useMyChannels() {
  const { user } = useAuth();
  return useQuery<Row[], Error, MyChannel[]>({
    queryKey: [KEY, user?.id],
    enabled: !!user,
    select: selectChannels,
  });
}

/** Call after creating, renaming or deleting one of the reader's channels. */
export function invalidateMyChannels() {
  queryClient.invalidateQueries({ queryKey: [KEY] });
}
