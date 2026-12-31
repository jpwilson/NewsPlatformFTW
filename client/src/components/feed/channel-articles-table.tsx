import { useEffect, useMemo, useState } from "react";
import { Link } from "wouter";
import { ArrowDown, ArrowUp, ArrowUpDown, Loader2, RotateCw } from "lucide-react";
import { cn } from "@/lib/utils";
import { articleHref, dedupeById, DEFAULT_PARAMS, useFeed, type FeedDir, type FeedSort } from "@/lib/feed";
import { compact } from "./story-card";

const PAGE = 50;

type Column = { key: string; label: string; sort?: FeedSort; numeric?: boolean; wide?: boolean };
const COLUMNS: Column[] = [
  { key: "title", label: "Title", sort: "title" },
  { key: "date", label: "Date", sort: "newest" },
  { key: "topic", label: "Topic" },
  { key: "views", label: "Views", sort: "views", numeric: true, wide: true },
  { key: "comments", label: "Comments", sort: "comments", numeric: true, wide: true },
  { key: "likes", label: "Likes", sort: "likes", numeric: true, wide: true },
];

/**
 * The channel owner's list of published stories: sorted on the server (any order, any
 * size), 50 rows a page with "Load more". Before round 2 the page downloaded every
 * article in full and sorted in the browser.
 */
export function ChannelArticlesTable({ channelId, onTotal }: { channelId: number; onTotal?: (n: number) => void }) {
  const [sort, setSort] = useState<FeedSort>("newest");
  const [dir, setDir] = useState<FeedDir>("desc");
  const params = useMemo(() => ({ ...DEFAULT_PARAMS, sort, dir, channels: [channelId] }), [sort, dir, channelId]);
  const feed = useFeed(params, { limit: PAGE });
  const rows = useMemo(() => dedupeById(feed.data?.pages), [feed.data]);
  const total = feed.data?.pages[0]?.total;
  useEffect(() => {
    if (typeof total === "number") onTotal?.(total);
  }, [total, onTotal]);

  const onHeader = (c: Column) => {
    if (!c.sort) return;
    if (c.sort === sort) setDir(dir === "asc" ? "desc" : "asc");
    else {
      setSort(c.sort);
      setDir(c.sort === "title" ? "asc" : "desc");
    }
  };

  if (feed.isPending) {
    return (
      <div className="flex justify-center p-8" aria-busy="true">
        <Loader2 className="h-6 w-6 motion-safe:animate-spin text-[hsl(var(--edition-text-muted))]" aria-label="Loading stories" />
      </div>
    );
  }
  if (feed.isError) {
    return (
      <div role="alert" className="p-6 text-center text-sm text-[hsl(var(--edition-text-muted))]">
        Your stories could not be loaded.{" "}
        <button type="button" className="font-semibold text-[hsl(var(--edition-accent))] hover:underline" onClick={() => feed.refetch()}>
          <RotateCw className="mr-1 inline h-3.5 w-3.5" aria-hidden />
          Try again
        </button>
      </div>
    );
  }
  if (!rows.length) return <p className="p-6 text-center text-[hsl(var(--edition-text-muted))]">No articles published yet.</p>;

  return (
    <div>
      <div className="overflow-x-auto">
        <table className="w-full text-[14px]">
          <thead>
            <tr className="border-b border-[hsl(var(--edition-border))] text-left text-[12px] uppercase tracking-wide text-[hsl(var(--edition-text-muted))]">
              {COLUMNS.map((c) => {
                const active = c.sort === sort;
                const Icon = active ? (dir === "asc" ? ArrowUp : ArrowDown) : ArrowUpDown;
                return (
                  <th
                    key={c.key}
                    scope="col"
                    aria-sort={active ? (dir === "asc" ? "ascending" : "descending") : undefined}
                    className={cn("px-3 py-2.5 font-semibold", c.numeric && "text-right", c.wide && "hidden md:table-cell")}
                  >
                    {c.sort ? (
                      <button
                        type="button"
                        onClick={() => onHeader(c)}
                        className={cn("inline-flex items-center gap-1 hover:text-[hsl(var(--edition-text))]", active && "text-[hsl(var(--edition-text))]")}
                      >
                        {c.label}
                        <Icon className={cn("h-3.5 w-3.5", !active && "opacity-50")} aria-hidden />
                      </button>
                    ) : (
                      c.label
                    )}
                  </th>
                );
              })}
            </tr>
          </thead>
          <tbody>
            {rows.map((a) => (
              <tr key={a.id} className="border-b border-[hsl(var(--edition-border-hair))] last:border-0">
                <td className="px-3 py-2.5">
                  <Link href={articleHref(a)} className="font-medium text-[hsl(var(--edition-text))] hover:underline">
                    {a.title}
                  </Link>
                </td>
                <td className="whitespace-nowrap px-3 py-2.5 text-[hsl(var(--edition-text-muted))]">
                  {new Date(a.createdAt).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" })}
                </td>
                <td className="px-3 py-2.5 text-[hsl(var(--edition-text-muted))]">{a.topic?.name ?? "—"}</td>
                <td className="hidden px-3 py-2.5 text-right tabular-nums md:table-cell">{compact(a.views)}</td>
                <td className="hidden px-3 py-2.5 text-right tabular-nums md:table-cell">{a.comments}</td>
                <td className="hidden px-3 py-2.5 text-right tabular-nums md:table-cell">{compact(a.likes)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="flex items-center justify-between gap-3 px-3 py-3 text-[13px] text-[hsl(var(--edition-text-muted))]">
        <span>
          {rows.length.toLocaleString()} of {(total ?? rows.length).toLocaleString()}
        </span>
        {feed.hasNextPage && (
          <button
            type="button"
            disabled={feed.isFetchingNextPage}
            onClick={() => feed.fetchNextPage()}
            className="inline-flex h-9 items-center gap-2 rounded-full border border-[hsl(var(--edition-border))] px-4 font-semibold text-[hsl(var(--edition-text))] hover:bg-[hsl(var(--edition-panel))] disabled:opacity-60"
          >
            {feed.isFetchingNextPage && <Loader2 className="h-4 w-4 motion-safe:animate-spin" aria-hidden />}
            Load 50 more
          </button>
        )}
      </div>
    </div>
  );
}
