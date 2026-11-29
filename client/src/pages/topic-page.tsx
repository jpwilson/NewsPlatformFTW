import { useCallback, useState } from "react";
import { Link, useParams } from "wouter";
import { Helmet } from "react-helmet-async";
import { ChevronRight } from "lucide-react";
import { NavigationBar } from "@/components/navigation-bar";
import { SiteFooter } from "@/components/site-footer";
import { CategoryRibbon } from "@/components/category-ribbon";
import { MetaHead } from "@/components/meta-head";
import { FeedView, FeedSkeleton } from "@/components/feed/feed-view";
import { ActiveFilters, FilterPopover, SortMenu } from "@/components/feed/feed-controls";
import { useFeedParams } from "@/hooks/use-feed-params";
import { categoryColor } from "@/lib/category-colors";
import { isDefaultView, useTopic } from "@/lib/feed";
import { ApiError } from "@/lib/public-api";
import { usePageView } from "@/lib/track";

/** /topics/<slug>: every story in a topic and its sub-topics, newest first. */
export default function TopicPage() {
  const { slug = "" } = useParams<{ slug: string }>();
  usePageView(`topic:${slug}`);
  const topic = useTopic(slug);
  const [params, setParams] = useFeedParams();
  const [total, setTotal] = useState<number | null>(null);
  const onTotal = useCallback((n: number) => setTotal(n), []);

  const notFound = topic.error instanceof ApiError && topic.error.status === 404;
  const t = topic.data;
  const color = categoryColor(t?.name ?? slug);
  const count = total ?? t?.count ?? null;

  return (
    <div className="min-h-screen bg-background">
      {t && (
        <MetaHead
          title={`${t.name} news — NewsPlatform`}
          description={`${t.count.toLocaleString()} ${t.count === 1 ? "story" : "stories"} about ${t.name} from independent channels on NewsPlatform.`}
          url={`/topics/${t.slug}`}
          type="website"
        />
      )}
      {(notFound || (t && !t.indexable)) && (
        <Helmet>
          <meta name="robots" content="noindex,follow" />
        </Helmet>
      )}
      <NavigationBar />
      <CategoryRibbon />

      <main className="container mx-auto px-4 pb-4 pt-5 lg:px-8 lg:pt-7">
        <div className="mx-auto max-w-[860px]">
          {notFound ? (
            <div className="py-20 text-center">
              <h1 className="font-display text-3xl font-extrabold">There is no topic here yet</h1>
              <p className="mt-2 text-[hsl(var(--edition-text-muted))]">No published story is filed under “{slug.replace(/-/g, " ")}”.</p>
              <Link
                href="/topics"
                className="mt-6 inline-flex h-10 items-center rounded-full bg-[hsl(var(--edition-text))] px-5 text-sm font-semibold text-[hsl(var(--edition-bg))]"
              >
                Browse all topics
              </Link>
            </div>
          ) : topic.isError ? (
            <div role="alert" className="py-20 text-center">
              <p className="font-display text-xl font-bold">This topic could not be loaded</p>
              <button type="button" onClick={() => topic.refetch()} className="mt-3 font-semibold text-[hsl(var(--edition-accent))] hover:underline">
                Try again
              </button>
            </div>
          ) : (
            <>
              <nav aria-label="Breadcrumb" className="text-[13px] text-[hsl(var(--edition-text-muted))]">
                <ol className="flex flex-wrap items-center gap-1">
                  <li>
                    <Link href="/topics" className="hover:text-[hsl(var(--edition-text))] hover:underline">
                      Topics
                    </Link>
                  </li>
                  {t?.parents.map((p) => (
                    <li key={p.slug} className="flex items-center gap-1">
                      <ChevronRight className="h-3.5 w-3.5" aria-hidden />
                      <Link href={`/topics/${p.slug}`} className="hover:text-[hsl(var(--edition-text))] hover:underline">
                        {p.name}
                      </Link>
                    </li>
                  ))}
                </ol>
              </nav>
              <header className="mt-2 border-b-2 pb-4" style={{ borderColor: color }}>
                {t ? (
                  <h1 className="font-display text-[34px] font-extrabold leading-tight tracking-tight sm:text-[44px]">{t.name}</h1>
                ) : (
                  <div className="h-11 w-64 rounded bg-[hsl(var(--edition-panel))] motion-safe:animate-pulse" aria-hidden />
                )}
                <p className="mt-1 text-[14px] text-[hsl(var(--edition-text-muted))]">
                  {count !== null ? `${count.toLocaleString()} ${count === 1 ? "story" : "stories"}` : " "}
                </p>
                {t && t.children.length > 0 && (
                  <ul className="mt-3 flex flex-wrap gap-2" aria-label={`Topics within ${t.name}`}>
                    {t.children.map((c) => (
                      <li key={c.slug}>
                        <Link
                          href={`/topics/${c.slug}`}
                          className="inline-flex h-8 items-center gap-1.5 rounded-full border border-[hsl(var(--edition-border))] px-3 text-[13px] font-medium hover:bg-[hsl(var(--edition-panel))]"
                        >
                          {c.name}
                          <span className="tabular-nums text-[hsl(var(--edition-text-dim))]">{c.count}</span>
                        </Link>
                      </li>
                    ))}
                  </ul>
                )}
              </header>

              <div className="mt-4 flex flex-wrap items-center justify-end gap-2">
                <SortMenu value={params} onChange={setParams} />
                <FilterPopover value={params} onChange={setParams} hideTopics />
              </div>
              <div className="mt-3">
                <ActiveFilters value={params} onChange={setParams} hideTopics />
              </div>

              <div className="mt-5">
                {topic.isPending ? (
                  <FeedSkeleton />
                ) : (
                  <FeedView
                    params={{ ...params, topics: [slug] }}
                    leadEyebrow={isDefaultView(params) ? "Latest" : ""}
                    onTotal={onTotal}
                    empty={
                      <p className="py-16 text-center text-[hsl(var(--edition-text-muted))]">
                        No stories in this topic match these filters.
                      </p>
                    }
                  />
                )}
              </div>
            </>
          )}
        </div>
      </main>
      <SiteFooter />
    </div>
  );
}
