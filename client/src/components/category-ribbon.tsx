import { useEffect, useRef, useState } from "react";
import { Link, useLocation } from "wouter";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { cn } from "@/lib/utils";
import { categoryColor } from "@/lib/category-colors";
import { useTopics } from "@/lib/feed";

/**
 * The section ribbon: links to topic pages (/topics/<slug>), starting with Top stories
 * and ending with All topics. Before round 2 these were filters on the home page that
 * matched almost nothing (the category list arrived as a tree the filter did not read).
 * Topics with no published story are hidden once the topic list has loaded.
 */
export const RIBBON: { slug: string; label: string }[] = [
  { slug: "news-politics", label: "Politics" },
  { slug: "business-finance", label: "Business" },
  { slug: "technology", label: "Tech" },
  { slug: "artificial-intelligence", label: "AI" },
  { slug: "science", label: "Science" },
  { slug: "health-medicine", label: "Health" },
  { slug: "sports", label: "Sports" },
  { slug: "arts-culture", label: "Culture" },
  { slug: "entertainment", label: "Entertainment" },
  { slug: "lifestyle", label: "Lifestyle" },
  { slug: "travel", label: "Travel" },
  { slug: "education", label: "Education" },
  { slug: "environment", label: "Environment" },
  { slug: "opinion-commentary", label: "Opinion" },
  { slug: "law", label: "Law" },
];

const item =
  "relative inline-flex h-11 shrink-0 items-center whitespace-nowrap px-3 text-[14px] font-medium text-[hsl(var(--edition-text-muted))] transition-colors hover:text-[hsl(var(--edition-text))] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[hsl(var(--edition-accent))]";

export function CategoryRibbon() {
  const [path] = useLocation();
  const topics = useTopics();
  const known = topics.data ? new Map(topics.data.topics.map((t) => [t.slug, t])) : null;
  const items = known ? RIBBON.filter((r) => known.has(r.slug)) : RIBBON;

  const scroller = useRef<HTMLDivElement>(null);
  const [canLeft, setCanLeft] = useState(false);
  const [canRight, setCanRight] = useState(false);

  useEffect(() => {
    const el = scroller.current;
    if (!el) return;
    const check = () => {
      setCanLeft(el.scrollLeft > 2);
      setCanRight(el.scrollLeft < el.scrollWidth - el.clientWidth - 2);
    };
    check();
    el.addEventListener("scroll", check, { passive: true });
    const ro = new ResizeObserver(check);
    ro.observe(el);
    // Keep the current section in view on phones.
    el.querySelector<HTMLElement>('[aria-current="page"]')?.scrollIntoView({ block: "nearest", inline: "center" });
    return () => {
      el.removeEventListener("scroll", check);
      ro.disconnect();
    };
  }, [items.length, path]);

  const scrollBy = (dx: number) => scroller.current?.scrollBy({ left: dx, behavior: "smooth" });

  const link = (href: string, label: string, color?: string) => {
    const current = href === "/" ? path === "/" : path === href;
    return (
      <Link
        key={href}
        href={href}
        aria-current={current ? "page" : undefined}
        className={cn(item, current && "font-semibold text-[hsl(var(--edition-text))]")}
        style={current ? { boxShadow: `inset 0 -2px 0 0 ${color ?? "hsl(var(--edition-accent))"}` } : undefined}
      >
        {label}
      </Link>
    );
  };

  return (
    <nav aria-label="Sections" className="w-full border-b border-[hsl(var(--edition-border))] bg-background">
      <div className="relative mx-auto max-w-7xl">
        {canLeft && (
          <button
            type="button"
            onClick={() => scrollBy(-240)}
            aria-label="Scroll sections left"
            className="absolute left-0 top-0 z-10 hidden h-11 w-10 items-center justify-center bg-gradient-to-r from-background via-background to-transparent sm:flex"
          >
            <ChevronLeft className="h-4 w-4" aria-hidden />
          </button>
        )}
        <div
          ref={scroller}
          className="flex overflow-x-auto px-2 [scrollbar-width:none] sm:px-4 [&::-webkit-scrollbar]:hidden"
        >
          <div className="mx-auto flex">
            {link("/", "Top stories")}
            {items.map((r) => link(`/topics/${r.slug}`, r.label, categoryColor(r.label)))}
            {link("/topics", "All topics")}
          </div>
        </div>
        {canRight && (
          <button
            type="button"
            onClick={() => scrollBy(240)}
            aria-label="Scroll sections right"
            className="absolute right-0 top-0 z-10 hidden h-11 w-10 items-center justify-center bg-gradient-to-l from-background via-background to-transparent sm:flex"
          >
            <ChevronRight className="h-4 w-4" aria-hidden />
          </button>
        )}
      </div>
    </nav>
  );
}
