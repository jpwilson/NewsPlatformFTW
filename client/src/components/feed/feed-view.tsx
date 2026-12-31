import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { AlertCircle, ArrowDown, Loader2, RotateCw } from "lucide-react";
import { AuthDialog } from "@/components/auth-dialog";
import { dedupeById, useFeed, type FeedCard, type FeedParams } from "@/lib/feed";
import { StoryCard, StoryCardSkeleton } from "./story-card";

/** Pages loaded by scrolling before the "Load more stories" button takes over. */
const AUTO_PAGES = 3;
const ROWS = 5;

interface Props {
  params: FeedParams;
  /**
   * The lead story chosen by the server (home's hero rule). `undefined` means the first
   * story of the list leads; `null` while it is loading is treated like undefined.
   */
  lead?: FeedCard | null;
  /** The lead is still on its way: keep the skeleton so the layout does not jump. */
  leadPending?: boolean;
  leadEyebrow?: string;
  showReadingNow?: boolean;
  /** Heading over the five compact rows under the lead. */
  rowsTitle?: string;
  /** Rendered between the rows and the grid (e.g. Most read on phones). */
  afterRows?: ReactNode;
  /** Shown when the view has no stories at all. */
  empty: ReactNode;
  /** Receives the exact number of matching stories (first page). */
  onTotal?: (total: number) => void;
}

/**
 * A paged list of stories: a lead, five rows, then a grid. The first three pages load as
 * the reader scrolls (an observer 800 px ahead of the end), then a button loads each
 * further page, so the footer is always reachable. Every story appears once.
 */
export function FeedView({ params, lead, leadPending, leadEyebrow, showReadingNow = true, rowsTitle, afterRows, empty, onTotal }: Props) {
  const feed = useFeed(params);
  const { hasNextPage, isFetchingNextPage, isFetchNextPageError, fetchNextPage } = feed;
  const [authOpen, setAuthOpen] = useState(false);
  const needAuth = useCallback(() => setAuthOpen(true), []);
  const [announce, setAnnounce] = useState("");

  const pages = feed.data?.pages;
  const total = pages?.[0]?.total;
  useEffect(() => {
    if (typeof total === "number") onTotal?.(total);
  }, [total, onTotal]);

  const leadCard = lead ?? null;
  const items = useMemo(() => dedupeById(pages, leadCard?.id), [pages, leadCard?.id]);
  const hero = leadCard ?? items[0] ?? null;
  const rest = leadCard ? items : items.slice(1);
  const rows = rest.slice(0, ROWS);
  const grid = rest.slice(ROWS);

  // Announce each page that arrives after the first.
  const pageCount = pages?.length ?? 0;
  const prevPages = useRef(pageCount);
  useEffect(() => {
    if (pageCount > prevPages.current && pageCount > 1) {
      const added = pages?.[pageCount - 1]?.items.length ?? 0;
      setAnnounce(`${added} more ${added === 1 ? "story" : "stories"} loaded`);
    }
    prevPages.current = pageCount;
  }, [pageCount, pages]);

  // Auto-load pages 2 and 3 as the end of the list comes within 800 px. A scroll check
  // rather than an IntersectionObserver: a fast fling can jump from "below the zone" to
  // "past the end" in one frame, which an observer never reports.
  const sentinel = useRef<HTMLDivElement>(null);
  const canAuto = hasNextPage && pageCount < AUTO_PAGES && !isFetchingNextPage && !isFetchNextPageError;
  useEffect(() => {
    if (!canAuto) return;
    let frame = 0;
    const check = () => {
      frame = 0;
      const el = sentinel.current;
      if (el && el.getBoundingClientRect().top < window.innerHeight + 800) fetchNextPage();
    };
    const onScroll = () => {
      if (!frame) frame = requestAnimationFrame(check);
    };
    check();
    window.addEventListener("scroll", onScroll, { passive: true });
    window.addEventListener("resize", onScroll);
    return () => {
      window.removeEventListener("scroll", onScroll);
      window.removeEventListener("resize", onScroll);
      if (frame) cancelAnimationFrame(frame);
    };
  }, [canAuto, fetchNextPage]);

  if (feed.isPending || leadPending) return <FeedSkeleton />;

  if (feed.isError) {
    return (
      <div role="alert" className="rounded-xl border border-[hsl(var(--edition-border))] p-8 text-center">
        <AlertCircle className="mx-auto h-8 w-8 text-[hsl(var(--edition-text-dim))]" aria-hidden />
        <p className="mt-3 font-display text-xl font-bold">Stories could not be loaded</p>
        <p className="mt-1 text-sm text-[hsl(var(--edition-text-muted))]">Check your connection and try again.</p>
        <button
          type="button"
          onClick={() => feed.refetch()}
          className="mt-4 inline-flex h-10 items-center gap-2 rounded-full bg-[hsl(var(--edition-text))] px-5 text-sm font-semibold text-[hsl(var(--edition-bg))]"
        >
          <RotateCw className="h-4 w-4" aria-hidden /> Try again
        </button>
      </div>
    );
  }

  if (!hero) return <>{empty}</>;

  return (
    <div className="space-y-8">
      <div className="border-b border-[hsl(var(--edition-border-hair))] pb-6">
        <StoryCard card={hero} variant="hero" eager showReadingNow={showReadingNow} eyebrow={leadEyebrow} onNeedAuth={needAuth} />
      </div>

      {rows.length > 0 && (
        <section aria-label={rowsTitle || "More stories"}>
          {rowsTitle && (
            <h2 className="text-[11px] font-bold uppercase tracking-[0.14em] text-[hsl(var(--edition-text-muted))]">{rowsTitle}</h2>
          )}
          <div>
            {rows.map((c) => (
              <StoryCard key={c.id} card={c} variant="row" showReadingNow={showReadingNow} onNeedAuth={needAuth} />
            ))}
          </div>
        </section>
      )}

      {afterRows}

      {grid.length > 0 && (
        <section aria-label="Latest stories" className="grid grid-cols-1 gap-5 sm:grid-cols-2">
          {grid.map((c) => (
            <StoryCard key={c.id} card={c} variant="grid" onNeedAuth={needAuth} />
          ))}
        </section>
      )}

      <div ref={sentinel} aria-hidden />
      <p className="sr-only" aria-live="polite">
        {announce}
      </p>

      {isFetchingNextPage && (
        <div className="grid grid-cols-1 gap-5 sm:grid-cols-2">
          <StoryCardSkeleton variant="grid" />
          <StoryCardSkeleton variant="grid" />
        </div>
      )}

      {isFetchNextPageError && (
        <div role="alert" className="flex flex-col items-center gap-3 py-4 text-center text-sm text-[hsl(var(--edition-text-muted))]">
          More stories could not be loaded.
          <button
            type="button"
            onClick={() => fetchNextPage()}
            className="inline-flex h-10 items-center gap-2 rounded-full border border-[hsl(var(--edition-border))] px-5 font-semibold text-[hsl(var(--edition-text))] hover:bg-[hsl(var(--edition-panel))]"
          >
            <RotateCw className="h-4 w-4" aria-hidden /> Try again
          </button>
        </div>
      )}

      {hasNextPage && !canAuto && !isFetchingNextPage && !isFetchNextPageError && (
        <div className="flex flex-col items-center gap-2 pt-2">
          <button
            type="button"
            onClick={() => fetchNextPage()}
            className="inline-flex h-11 items-center gap-2 rounded-full border border-[hsl(var(--edition-border-strong))] px-6 text-[14px] font-semibold text-[hsl(var(--edition-text))] transition-colors hover:bg-[hsl(var(--edition-panel))] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[hsl(var(--edition-accent))]"
          >
            <ArrowDown className="h-4 w-4" aria-hidden /> Load more stories
          </button>
          {typeof total === "number" && (
            <p className="text-[12px] text-[hsl(var(--edition-text-muted))]">
              Showing {items.length + (leadCard ? 1 : 0)} of {total.toLocaleString()}
            </p>
          )}
        </div>
      )}

      {!hasNextPage && items.length > 0 && (
        <p className="border-t border-[hsl(var(--edition-border-hair))] pt-6 text-center text-[13px] text-[hsl(var(--edition-text-muted))]">
          You have reached the end of this list.{" "}
          {/* /latest is a server-rendered page, so a plain link (full load) */}
          <a href="/latest" className="font-medium text-[hsl(var(--edition-accent))] hover:underline">
            Every story, newest first
          </a>
        </p>
      )}

      {isFetchingNextPage && <Loader2 className="sr-only" aria-label="Loading more stories" />}

      <AuthDialog
        open={authOpen}
        onOpenChange={setAuthOpen}
        title="Log in to like stories"
        description="Create a free account or log in to like stories and follow channels."
      />
    </div>
  );
}

export function FeedSkeleton({ withLead = true }: { withLead?: boolean }) {
  return (
    <div className="space-y-8" aria-busy="true" aria-label="Loading stories">
      {withLead && <StoryCardSkeleton variant="hero" />}
      <div>
        {[0, 1, 2, 3].map((i) => (
          <StoryCardSkeleton key={i} variant="row" />
        ))}
      </div>
    </div>
  );
}
