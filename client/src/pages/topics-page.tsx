import { useMemo, useState } from "react";
import { Link } from "wouter";
import { Search } from "lucide-react";
import { NavigationBar } from "@/components/navigation-bar";
import { SiteFooter } from "@/components/site-footer";
import { CategoryRibbon } from "@/components/category-ribbon";
import { MetaHead } from "@/components/meta-head";
import { categoryColor } from "@/lib/category-colors";
import { useTopics, type Topic } from "@/lib/feed";
import { usePageView } from "@/lib/track";

interface Group {
  root: Topic;
  /** Every topic under the root (any depth), largest first. */
  within: Topic[];
}

/** Groups topics under their top-level topic; a topic whose parent is missing becomes a root. */
export function groupTopics(topics: Topic[]): Group[] {
  const bySlug = new Map(topics.map((t) => [t.slug, t]));
  const rootOf = (t: Topic): Topic => {
    let cur = t;
    const seen = new Set<string>();
    while (cur.parent && bySlug.has(cur.parent) && !seen.has(cur.slug)) {
      seen.add(cur.slug);
      cur = bySlug.get(cur.parent)!;
    }
    return cur;
  };
  const groups = new Map<string, Group>();
  for (const t of topics) {
    const r = rootOf(t);
    const g = groups.get(r.slug) ?? { root: r, within: [] };
    if (r.slug !== t.slug) g.within.push(t);
    groups.set(r.slug, g);
  }
  return Array.from(groups.values())
    .map((g) => ({ ...g, within: g.within.sort((a, b) => b.count - a.count || a.name.localeCompare(b.name)) }))
    .sort((a, b) => b.root.count - a.root.count || a.root.name.localeCompare(b.root.name));
}

/** /topics: every topic with at least one story, grouped under its top-level topic. */
export default function TopicsPage() {
  usePageView("topics");
  const topics = useTopics();
  const [q, setQ] = useState("");
  const groups = useMemo(() => groupTopics(topics.data?.topics ?? []), [topics.data]);
  const term = q.trim().toLowerCase();
  const shown = term
    ? groups
        .map((g) => ({
          ...g,
          within: g.within.filter((t) => t.name.toLowerCase().includes(term)),
          rootMatch: g.root.name.toLowerCase().includes(term),
        }))
        .filter((g) => g.rootMatch || g.within.length)
    : groups;

  return (
    <div className="min-h-screen bg-background">
      <MetaHead
        title="Topics — NewsPlatform"
        description="Every topic on NewsPlatform, from politics and business to running and robotics, with the latest stories from independent channels."
        url="/topics"
        type="website"
      />
      <NavigationBar />
      <CategoryRibbon />
      <main className="container mx-auto px-4 pb-4 pt-6 lg:px-8 lg:pt-8">
        <div className="mx-auto max-w-[1040px]">
          <div className="flex flex-wrap items-end justify-between gap-4 border-b border-[hsl(var(--edition-border))] pb-5">
            <div>
              <h1 className="font-display text-[34px] font-extrabold leading-tight tracking-tight sm:text-[44px]">Topics</h1>
              <p className="mt-1 text-[14px] text-[hsl(var(--edition-text-muted))]">
                {topics.data ? `${topics.data.topics.length} topics with published stories` : "Every subject on NewsPlatform"}
              </p>
            </div>
            <div className="relative w-full sm:w-72">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[hsl(var(--edition-text-dim))]" aria-hidden />
              <input
                type="search"
                value={q}
                onChange={(e) => setQ(e.target.value)}
                placeholder="Find a topic"
                aria-label="Find a topic"
                className="h-10 w-full rounded-full border border-[hsl(var(--edition-border))] bg-transparent pl-9 pr-3 text-[14px] placeholder:text-[hsl(var(--edition-text-dim))] focus:outline-none focus:ring-2 focus:ring-[hsl(var(--edition-accent))]"
              />
            </div>
          </div>

          {topics.isPending && (
            <div className="mt-6 grid gap-5 sm:grid-cols-2 lg:grid-cols-3" aria-busy="true" aria-label="Loading topics">
              {Array.from({ length: 6 }, (_, i) => (
                <div key={i} className="h-40 rounded-xl border border-[hsl(var(--edition-border))] motion-safe:animate-pulse" />
              ))}
            </div>
          )}
          {topics.isError && (
            <div role="alert" className="py-16 text-center">
              <p className="font-display text-xl font-bold">Topics could not be loaded</p>
              <button type="button" onClick={() => topics.refetch()} className="mt-3 font-semibold text-[hsl(var(--edition-accent))] hover:underline">
                Try again
              </button>
            </div>
          )}
          {topics.data && !shown.length && (
            <p className="py-16 text-center text-[hsl(var(--edition-text-muted))]">No topic matches “{q}”.</p>
          )}

          <div className="mt-6 grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
            {shown.map((g) => (
              <section
                key={g.root.slug}
                className="rounded-xl border border-[hsl(var(--edition-border))] p-4"
                style={{ borderTopColor: categoryColor(g.root.name), borderTopWidth: 3 }}
                aria-labelledby={`topic-${g.root.slug}`}
              >
                <h2 id={`topic-${g.root.slug}`} className="flex items-baseline justify-between gap-2">
                  <Link href={`/topics/${g.root.slug}`} className="font-display text-[20px] font-bold hover:underline">
                    {g.root.name}
                  </Link>
                  <span className="text-[13px] tabular-nums text-[hsl(var(--edition-text-muted))]">
                    {g.root.count} {g.root.count === 1 ? "story" : "stories"}
                  </span>
                </h2>
                {g.within.length > 0 && (
                  <ul className="mt-2.5 flex flex-wrap gap-1.5">
                    {g.within.slice(0, term ? undefined : 12).map((t) => (
                      <li key={t.slug}>
                        <Link
                          href={`/topics/${t.slug}`}
                          className="inline-flex h-8 items-center gap-1 rounded-full bg-[hsl(var(--edition-panel))] px-2.5 text-[13px] hover:bg-[hsl(var(--edition-border))]"
                        >
                          {t.name}
                          <span className="tabular-nums text-[hsl(var(--edition-text-dim))]">{t.count}</span>
                        </Link>
                      </li>
                    ))}
                    {!term && g.within.length > 12 && (
                      <li>
                        <Link
                          href={`/topics/${g.root.slug}`}
                          className="inline-flex h-8 items-center px-2 text-[13px] font-medium text-[hsl(var(--edition-accent))] hover:underline"
                        >
                          {g.within.length - 12} more
                        </Link>
                      </li>
                    )}
                  </ul>
                )}
              </section>
            ))}
          </div>
        </div>
      </main>
      <SiteFooter />
    </div>
  );
}
