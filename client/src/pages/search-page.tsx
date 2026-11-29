import { useEffect, useMemo, useRef, useState } from "react";
import { Link, useLocation, useSearch } from "wouter";
import { Helmet } from "react-helmet-async";
import { ArrowDown, Hash, Loader2, RotateCw, Search, Users } from "lucide-react";
import { NavigationBar } from "@/components/navigation-bar";
import { SiteFooter } from "@/components/site-footer";
import { SearchResultRow, SearchResultSkeleton } from "@/components/search/search-result-row";
import { compact } from "@/components/feed/story-card";
import { articleHref, channelHref, useHome, useTopics } from "@/lib/feed";
import { isSearchable, normaliseQuery, rememberSearch, useSearchResults, type SearchCard } from "@/lib/search";
import { usePageView } from "@/lib/track";

/** /search?q=…: every matching story, plus matching channels and topics. Not indexed. */
export default function SearchPage() {
  usePageView("search");
  const search = useSearch();
  const [, navigate] = useLocation();
  const q = normaliseQuery(new URLSearchParams(search).get("q") || "");
  const [text, setText] = useState(q);
  useEffect(() => setText(q), [q]);
  const input = useRef<HTMLInputElement>(null);

  const results = useSearchResults(q);
  const { fetchNextPage, hasNextPage, isFetchingNextPage, isFetchNextPageError } = results;
  const pages = results.data?.pages;
  const first = pages?.[0];
  const items = useMemo(() => {
    const seen = new Set<number>();
    const out: SearchCard[] = [];
    for (const p of pages ?? []) for (const c of p.articles.items) if (!seen.has(c.id)) (seen.add(c.id), out.push(c));
    return out;
  }, [pages]);
  const total = first?.articles.total ?? 0;

  useEffect(() => {
    if (first && isSearchable(q)) rememberSearch(q);
  }, [first, q]);

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    const term = normaliseQuery(text);
    if (!isSearchable(term)) return input.current?.focus();
    navigate(`/search?q=${encodeURIComponent(term)}`);
  };

  return (
    <div className="min-h-screen bg-background">
      <Helmet>
        <title>{q ? `“${q}” — Search — NewsPlatform` : "Search — NewsPlatform"}</title>
        <meta name="robots" content="noindex,follow" />
      </Helmet>
      <NavigationBar />
      <main className="container mx-auto px-4 pb-4 pt-6 lg:px-8 lg:pt-8">
        <div className="mx-auto max-w-[760px]">
          <form role="search" onSubmit={submit} className="relative">
            <label htmlFor="search-page-q" className="sr-only">
              Search stories
            </label>
            <Search className="pointer-events-none absolute left-4 top-1/2 h-5 w-5 -translate-y-1/2 text-[hsl(var(--edition-text-muted))]" aria-hidden />
            <input
              id="search-page-q"
              ref={input}
              type="search"
              enterKeyHint="search"
              autoFocus={!q}
              value={text}
              maxLength={80}
              onChange={(e) => setText(e.target.value)}
              placeholder="Search stories, channels and topics"
              className="h-14 w-full rounded-full border border-[hsl(var(--edition-border-strong))] bg-[hsl(var(--edition-bg))] pl-12 pr-28 text-[17px] placeholder:text-[hsl(var(--edition-text-dim))] focus:outline-none focus:ring-2 focus:ring-[hsl(var(--edition-accent))]"
            />
            <button
              type="submit"
              className="absolute right-2 top-1/2 h-10 -translate-y-1/2 rounded-full bg-[hsl(var(--edition-text))] px-5 text-[14px] font-semibold text-[hsl(var(--edition-bg))] hover:opacity-90"
            >
              Search
            </button>
          </form>

          {!isSearchable(q) ? (
            <Idle />
          ) : results.isPending ? (
            <div className="mt-6" aria-busy="true" aria-label="Searching">
              <div className="h-5 w-48 rounded bg-[hsl(var(--edition-panel))] motion-safe:animate-pulse" />
              {[0, 1, 2, 3, 4].map((i) => (
                <SearchResultSkeleton key={i} />
              ))}
            </div>
          ) : results.isError ? (
            <div role="alert" className="mt-10 rounded-xl border border-[hsl(var(--edition-border))] p-8 text-center">
              <p className="font-display text-xl font-bold">Search is not available right now</p>
              <p className="mt-1 text-sm text-[hsl(var(--edition-text-muted))]">Please try again in a moment.</p>
              <button
                type="button"
                onClick={() => results.refetch()}
                className="mt-4 inline-flex h-10 items-center gap-2 rounded-full bg-[hsl(var(--edition-text))] px-5 text-sm font-semibold text-[hsl(var(--edition-bg))]"
              >
                <RotateCw className="h-4 w-4" aria-hidden /> Try again
              </button>
            </div>
          ) : (
            <>
              <p className="mt-5 text-[14px] text-[hsl(var(--edition-text-muted))]" aria-live="polite">
                {total === 0 ? (
                  <>No stories match “{q}”</>
                ) : (
                  <>
                    <span className="font-semibold text-[hsl(var(--edition-text))]">{total.toLocaleString()}</span>{" "}
                    {total === 1 ? "story" : "stories"} for “{q}”
                    {first?.articles.capped && " · showing the best 100 matches"}
                  </>
                )}
              </p>

              {first && (first.topics.length > 0 || first.channels.length > 0) && (
                <div className="mt-3 flex flex-wrap gap-2">
                  {first.topics.map((t) => (
                    <Link
                      key={t.slug}
                      href={`/topics/${t.slug}`}
                      className="inline-flex h-9 items-center gap-1.5 rounded-full border border-[hsl(var(--edition-border))] px-3 text-[13px] font-medium hover:bg-[hsl(var(--edition-panel))]"
                    >
                      <Hash className="h-3.5 w-3.5 text-[hsl(var(--edition-text-dim))]" aria-hidden />
                      {t.name}
                      <span className="tabular-nums text-[hsl(var(--edition-text-dim))]">{t.count}</span>
                    </Link>
                  ))}
                  {first.channels.map((c) => (
                    <Link
                      key={c.id}
                      href={channelHref(c)}
                      className="inline-flex h-9 items-center gap-1.5 rounded-full border border-[hsl(var(--edition-border))] px-3 text-[13px] font-medium hover:bg-[hsl(var(--edition-panel))]"
                    >
                      <Users className="h-3.5 w-3.5 text-[hsl(var(--edition-text-dim))]" aria-hidden />
                      {c.name}
                    </Link>
                  ))}
                </div>
              )}

              {total === 0 ? (
                <NoResults q={q} />
              ) : (
                <section aria-label="Stories" className="mt-2">
                  {items.map((c) => (
                    <SearchResultRow key={c.id} card={c} q={q} />
                  ))}
                  {isFetchingNextPage && <SearchResultSkeleton />}
                  {isFetchNextPageError && (
                    <p role="alert" className="py-4 text-center text-sm text-[hsl(var(--edition-text-muted))]">
                      More results could not be loaded.{" "}
                      <button type="button" onClick={() => fetchNextPage()} className="font-semibold text-[hsl(var(--edition-accent))] hover:underline">
                        Try again
                      </button>
                    </p>
                  )}
                  {hasNextPage && !isFetchingNextPage && (
                    <div className="flex flex-col items-center gap-1.5 pt-5">
                      <button
                        type="button"
                        onClick={() => fetchNextPage()}
                        className="inline-flex h-11 items-center gap-2 rounded-full border border-[hsl(var(--edition-border-strong))] px-6 text-[14px] font-semibold hover:bg-[hsl(var(--edition-panel))]"
                      >
                        <ArrowDown className="h-4 w-4" aria-hidden /> Show more results
                      </button>
                      <span className="text-[12px] text-[hsl(var(--edition-text-muted))]">
                        {items.length} of {total.toLocaleString()}
                      </span>
                    </div>
                  )}
                  {isFetchingNextPage && <Loader2 className="sr-only" aria-label="Loading more results" />}
                </section>
              )}
            </>
          )}
        </div>
      </main>
      <SiteFooter />
    </div>
  );
}

function PopularTopics() {
  const topics = useTopics();
  const top = (topics.data?.topics ?? []).filter((t) => !t.parent).slice(0, 10);
  if (!top.length) return null;
  return (
    <section className="mt-8">
      <h2 className="text-[12px] font-bold uppercase tracking-[0.12em] text-[hsl(var(--edition-text-muted))]">Popular topics</h2>
      <div className="mt-3 flex flex-wrap gap-2">
        {top.map((t) => (
          <Link
            key={t.slug}
            href={`/topics/${t.slug}`}
            className="inline-flex h-9 items-center gap-1.5 rounded-full bg-[hsl(var(--edition-panel))] px-3 text-[13px] font-medium hover:bg-[hsl(var(--edition-border))]"
          >
            {t.name}
            <span className="tabular-nums text-[hsl(var(--edition-text-dim))]">{t.count}</span>
          </Link>
        ))}
      </div>
    </section>
  );
}

function MostReadList() {
  const home = useHome();
  const cards = (home.data?.mostRead ?? []).slice(0, 5);
  if (!cards.length) return null;
  return (
    <section className="mt-8">
      <h2 className="text-[12px] font-bold uppercase tracking-[0.12em] text-[hsl(var(--edition-text-muted))]">Most read</h2>
      <ol className="mt-2">
        {cards.map((c, i) => (
          <li key={c.id} className="flex gap-3 border-b border-[hsl(var(--edition-border-hair))] py-3 last:border-0">
            <span aria-hidden className="w-5 font-display text-xl text-[hsl(var(--edition-text-dim))]">
              {i + 1}
            </span>
            <div className="min-w-0">
              <Link href={articleHref(c)} className="text-[15px] font-semibold leading-snug hover:underline">
                {c.title}
              </Link>
              <p className="text-[12px] text-[hsl(var(--edition-text-muted))]">{compact(c.views)} reads</p>
            </div>
          </li>
        ))}
      </ol>
    </section>
  );
}

function Idle() {
  return (
    <div className="mt-6">
      <p className="text-[14px] text-[hsl(var(--edition-text-muted))]">Type at least two letters to search every story on NewsPlatform.</p>
      <PopularTopics />
      <MostReadList />
    </div>
  );
}

function NoResults({ q }: { q: string }) {
  return (
    <div className="mt-6">
      <div className="rounded-xl border border-dashed border-[hsl(var(--edition-border))] p-6">
        <p className="font-display text-xl font-bold">No stories match “{q}”</p>
        <ul className="mt-2 list-disc space-y-1 pl-5 text-[14px] text-[hsl(var(--edition-text-secondary))]">
          <li>Check the spelling, or try fewer words.</li>
          <li>Try a broader word: “election” instead of “election recount”.</li>
          <li>Browse a topic below, or see the newest stories.</li>
        </ul>
      </div>
      <PopularTopics />
      <MostReadList />
    </div>
  );
}
