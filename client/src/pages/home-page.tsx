import { lazy, Suspense, useCallback, useState } from "react";
import { Link } from "wouter";
import { Helmet } from "react-helmet-async";
import { useQuery } from "@tanstack/react-query";
import { PenSquare, X } from "lucide-react";
import type { Channel } from "@shared/schema";
import { NavigationBar } from "@/components/navigation-bar";
import { SiteFooter } from "@/components/site-footer";
import { CategoryRibbon } from "@/components/category-ribbon";
import { MarketTicker } from "@/components/market-ticker";
import { AdvertiseCard } from "@/components/advertise-card";
import { ChannelCard } from "@/components/channel-card";
import { FeedView } from "@/components/feed/feed-view";
import { ActiveFilters, FilterPopover, SortMenu } from "@/components/feed/feed-controls";
import { compact } from "@/components/feed/story-card";
import { HOME_DESCRIPTION, HOME_TITLE } from "@/content/site";
import { useAuth } from "@/hooks/use-auth";
import { useSelectedChannel } from "@/hooks/use-selected-channel";
import { useFeedParams } from "@/hooks/use-feed-params";
import { articleHref, isDefaultView, useHome, usePrefetchHandlers, type FeedCard, type FeedChannel } from "@/lib/feed";
import { usePageView } from "@/lib/track";
import { cn } from "@/lib/utils";

const HomeAbout = lazy(() => import("@/components/home-about"));

const ONBOARD_KEY = "np_onboard_dismissed";

/**
 * The front page: a paged feed (server-side filter, sort and cursor; docs/feed-api.md)
 * with the editor's lead story, Most read and Discover channels from GET /api/home.
 * Filter and sort live in the URL.
 */
export default function HomePage() {
  usePageView("home");
  const { user } = useAuth();
  const { selectedChannelId } = useSelectedChannel();
  const [params, setParams] = useFeedParams();
  const home = useHome();
  const [total, setTotal] = useState<number | null>(null);
  const onTotal = useCallback((n: number) => setTotal(n), []);

  const { data: subscriptions } = useQuery<Channel[]>({
    queryKey: ["/api/user/subscriptions"],
    enabled: !!user,
  });

  const defaultView = isDefaultView(params);
  const settings = home.data?.settings;
  const showReadingNow = settings?.showReadingNow ?? true;
  // The editor's lead only on the unfiltered front page; a filtered or re-sorted view
  // is led by its own first story, so the reader's choice is never overridden.
  const lead = defaultView ? home.data?.hero ?? undefined : undefined;
  const leadPending = defaultView && home.isPending;
  const heroId = lead?.id ?? null;

  const followed = new Set((subscriptions ?? []).map((s) => Number(s.id)));
  const discover = (home.data?.channels ?? [])
    .filter((c) => !(user && c.userId === user.id) && !followed.has(c.id))
    .slice(0, 4);
  const mostRead = (home.data?.mostRead ?? []).filter((c) => c.id !== heroId).slice(0, 4);

  const [onboardDismissed, setOnboardDismissed] = useState(() => {
    try {
      return localStorage.getItem(ONBOARD_KEY) === "1";
    } catch {
      return false;
    }
  });
  const showOnboarding =
    !!user && subscriptions !== undefined && subscriptions.length === 0 && !onboardDismissed && discover.length > 0;

  const filtered = params.topics.length > 0 || params.channels.length > 0 || !!params.location;
  const heading = defaultView ? "Top stories" : filtered ? "Filtered stories" : "All stories";
  const subline = defaultView
    ? "Today's top stories from independent channels"
    : total !== null
      ? `${total.toLocaleString()} ${total === 1 ? "story" : "stories"}`
      : "Loading…";

  return (
    <div className="min-h-screen bg-background">
      <Helmet>
        <title>{HOME_TITLE}</title>
        <meta name="description" content={HOME_DESCRIPTION} />
      </Helmet>
      <NavigationBar selectedChannelId={user ? selectedChannelId : undefined} />
      <MarketTicker />
      <CategoryRibbon />

      <div className="container mx-auto px-4 pb-4 pt-4 sm:pt-5 lg:px-8 lg:pt-6">
        <div className="grid grid-cols-1 gap-8 lg:grid-cols-3 lg:gap-10">
          <main className="min-w-0 space-y-5 lg:col-span-2">
            {showOnboarding && (
              <div className="relative rounded-xl border border-[hsl(var(--edition-accent))]/30 bg-[hsl(var(--edition-accent))]/5 p-4">
                <button
                  type="button"
                  aria-label="Dismiss"
                  className="absolute right-2 top-2 inline-flex h-9 w-9 items-center justify-center rounded-full text-[hsl(var(--edition-text-muted))] hover:bg-[hsl(var(--edition-panel))]"
                  onClick={() => {
                    try {
                      localStorage.setItem(ONBOARD_KEY, "1");
                    } catch {
                      /* the banner still hides for this visit */
                    }
                    setOnboardDismissed(true);
                  }}
                >
                  <X className="h-4 w-4" aria-hidden />
                </button>
                <h2 className="pr-8 font-display text-lg font-bold">Make it yours — follow your first channels</h2>
                <p className="mt-0.5 text-sm text-[hsl(var(--edition-text-muted))]">
                  Subscribe to the channels you trust and your homepage fills with their stories.
                </p>
                <div className="mt-3 grid gap-3 sm:grid-cols-3">
                  {discover.slice(0, 3).map((c) => (
                    <ChannelCard key={c.id} channel={toChannelCard(c)} variant="rail" />
                  ))}
                </div>
              </div>
            )}

            <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 sm:items-end">
              <div className="min-w-0">
                <h1 className="font-display text-[26px] font-extrabold leading-tight tracking-tight sm:text-[30px] lg:text-[34px]">{heading}</h1>
                <p className={cn("mt-0.5 text-[14px] text-[hsl(var(--edition-text-muted))]", defaultView && "hidden sm:block")}>{subline}</p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <SortMenu value={params} onChange={setParams} />
                <FilterPopover value={params} onChange={setParams} />
                {user && (
                  <Link
                    href={selectedChannelId ? `/channels/${selectedChannelId}/articles/new` : "/articles/new"}
                    className="inline-flex h-10 items-center gap-2 rounded-full bg-[hsl(var(--edition-text))] px-4 text-[13px] font-semibold text-[hsl(var(--edition-bg))] hover:opacity-90"
                  >
                    <PenSquare className="h-4 w-4" aria-hidden />
                    Write
                  </Link>
                )}
              </div>
            </div>

            <ActiveFilters value={params} onChange={setParams} />

            <FeedView
              params={params}
              lead={lead}
              leadPending={leadPending}
              leadEyebrow={!defaultView ? "" : home.data?.heroSponsored ? "Sponsored" : undefined}
              showReadingNow={showReadingNow}
              rowsTitle={defaultView ? "More top stories" : undefined}
              onTotal={onTotal}
              afterRows={
                <div className="space-y-8 lg:hidden">
                  <AdvertiseCard />
                  <MostRead cards={mostRead} />
                </div>
              }
              empty={
                <div className="rounded-xl border border-dashed border-[hsl(var(--edition-border))] px-6 py-14 text-center">
                  <p className="font-display text-xl font-bold">No stories match these filters</p>
                  <p className="mt-1 text-sm text-[hsl(var(--edition-text-muted))]">Remove a filter, or search every story.</p>
                  <button
                    type="button"
                    onClick={() => setParams({ sort: "newest", dir: "desc", topics: [], channels: [], location: "" })}
                    className="mt-4 inline-flex h-10 items-center rounded-full bg-[hsl(var(--edition-text))] px-5 text-sm font-semibold text-[hsl(var(--edition-bg))]"
                  >
                    Show all stories
                  </button>
                </div>
              }
            />
          </main>

          <aside className="space-y-8" aria-label="More on NewsPlatform">
            <section>
              <div className="mb-4 flex items-center justify-between">
                <h2 className="font-display text-xl font-bold">Discover channels</h2>
                <Link href="/channels" className="text-sm font-medium text-[hsl(var(--edition-accent))] hover:underline">
                  See all
                </Link>
              </div>
              {home.isPending ? (
                <div className="space-y-3" aria-hidden>
                  {[0, 1, 2].map((i) => (
                    <div key={i} className="h-[118px] rounded-xl border border-[hsl(var(--edition-border))] motion-safe:animate-pulse" />
                  ))}
                </div>
              ) : discover.length === 0 ? (
                <p className="p-4 text-center text-sm text-[hsl(var(--edition-text-muted))]">
                  {user ? "You follow every top channel already." : "No channels yet."}
                </p>
              ) : (
                <div className="space-y-3">
                  {discover.map((c) => (
                    <ChannelCard key={c.id} channel={toChannelCard(c)} variant="rail" />
                  ))}
                </div>
              )}
            </section>
            <div className="hidden space-y-8 lg:block">
              <MostRead cards={mostRead} />
              <AdvertiseCard />
            </div>
          </aside>
        </div>
      </div>

      <Suspense fallback={null}>
        <HomeAbout />
      </Suspense>
      <SiteFooter />
    </div>
  );
}

function toChannelCard(c: FeedChannel) {
  return {
    id: c.id,
    name: c.name,
    slug: c.slug,
    description: c.description ?? "",
    profileImage: c.profileImage,
    subscriberCount: c.subscribers,
    articleCount: c.articleCount,
    userId: c.userId,
  } as unknown as Parameters<typeof ChannelCard>[0]["channel"];
}

function MostRead({ cards }: { cards: FeedCard[] }) {
  if (!cards.length) return null;
  return (
    <section>
      <h2 className="mb-4 font-display text-xl font-bold">Most read</h2>
      <ol className="space-y-4">
        {cards.map((c, i) => (
          <MostReadItem key={c.id} card={c} rank={i + 1} />
        ))}
      </ol>
    </section>
  );
}

function MostReadItem({ card, rank }: { card: FeedCard; rank: number }) {
  const prefetch = usePrefetchHandlers(card.id);
  return (
    <li className="flex gap-3 border-b border-[hsl(var(--edition-border-hair))] pb-4 last:border-0">
      <span
        aria-hidden
        className={cn(
          "w-6 shrink-0 font-display text-2xl leading-none",
          rank === 1 ? "text-[hsl(var(--edition-accent))]" : "text-[hsl(var(--edition-text-dim))]/60"
        )}
      >
        {rank}
      </span>
      <div className="min-w-0">
        <h3 className="text-[15px] font-semibold leading-snug">
          <Link href={articleHref(card)} {...prefetch} className="line-clamp-3 hover:underline">
            {card.title}
          </Link>
        </h3>
        <p className="mt-1 text-xs text-[hsl(var(--edition-text-muted))]">{compact(card.views)} reads</p>
      </div>
    </li>
  );
}
