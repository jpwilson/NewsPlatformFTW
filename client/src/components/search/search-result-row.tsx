import { Link } from "wouter";
import { categoryColor } from "@/lib/category-colors";
import { articleHref, channelHref, usePrefetchHandlers } from "@/lib/feed";
import { findTerms, splitMarks, type SearchCard } from "@/lib/search";
import { CardImage } from "@/components/feed/card-image";
import { timeAgo } from "@/components/feed/story-card";
import { useImageVisibility } from "@/components/image-toggle";

/** Text with the server's highlight ranges drawn as <mark>, built from strings (never HTML). */
export function Highlight({ text, marks, className }: { text: string; marks: [number, number][]; className?: string }) {
  return (
    <span className={className}>
      {splitMarks(text, marks).map((s, i) =>
        s.mark ? (
          <mark key={i} className="rounded-sm bg-[hsl(var(--edition-accent))]/15 px-0.5 text-inherit">
            {s.text}
          </mark>
        ) : (
          <span key={i}>{s.text}</span>
        )
      )}
    </span>
  );
}

/** One story on the results page: thumbnail, kicker, highlighted title, two-line snippet, channel, date. */
export function SearchResultRow({ card, q }: { card: SearchCard; q: string }) {
  const { showImages } = useImageVisibility();
  const prefetch = usePrefetchHandlers(card.id);
  return (
    <article className="group relative flex gap-4 border-b border-[hsl(var(--edition-border-hair))] py-4 last:border-0">
      <div className="min-w-0 flex-1">
        {card.topic && (
          <p className="mb-1 text-[11px] font-bold uppercase tracking-[0.12em]">
            <Link href={`/topics/${card.topic.slug}`} className="relative z-10 hover:underline" style={{ color: categoryColor(card.topic.name) }}>
              {card.topic.name}
            </Link>
          </p>
        )}
        <h3 className="line-clamp-3 font-display text-[17px] font-bold leading-snug sm:text-[20px]">
          <Link
            href={articleHref(card)}
            {...prefetch}
            className="after:absolute after:inset-0 group-hover:text-[hsl(var(--edition-accent))] focus-visible:outline-none focus-visible:after:rounded-lg focus-visible:after:ring-2 focus-visible:after:ring-[hsl(var(--edition-accent))]"
          >
            <Highlight text={card.title} marks={findTerms(card.title, q)} />
          </Link>
        </h3>
        {(card.snippet || card.excerpt) && (
          <p className="mt-1 line-clamp-2 text-[14px] leading-snug text-[hsl(var(--edition-text-secondary))]">
            <Highlight text={card.snippet || card.excerpt} marks={card.snippet ? card.marks : findTerms(card.excerpt, q)} />
          </p>
        )}
        <p className="mt-1.5 text-[12.5px] text-[hsl(var(--edition-text-muted))]">
          {card.channel && (
            <>
              <Link href={channelHref(card.channel)} className="relative z-10 font-medium text-[hsl(var(--edition-text-secondary))] hover:underline">
                {card.channel.name}
              </Link>
              <span aria-hidden> · </span>
            </>
          )}
          <time dateTime={card.createdAt}>{timeAgo(card.createdAt)}</time>
        </p>
      </div>
      {showImages && card.image && (
        <div className="relative h-[72px] w-[96px] shrink-0 overflow-hidden rounded-lg bg-[hsl(var(--edition-panel))] sm:h-[90px] sm:w-[136px]">
          <CardImage url={card.image.url} alt={card.image.alt} sizes="(min-width: 640px) 136px, 96px" />
        </div>
      )}
    </article>
  );
}

export function SearchResultSkeleton() {
  const bar = "rounded bg-[hsl(var(--edition-panel))] dark:bg-[hsl(var(--muted))]";
  return (
    <div className="flex gap-4 border-b border-[hsl(var(--edition-border-hair))] py-4 motion-safe:animate-pulse" aria-hidden>
      <div className="flex-1 space-y-2.5">
        <div className={`${bar} h-2.5 w-20`} />
        <div className={`${bar} h-5 w-11/12`} />
        <div className={`${bar} h-3.5 w-full`} />
        <div className={`${bar} h-3 w-1/3`} />
      </div>
      <div className={`${bar} h-[72px] w-[96px] shrink-0 rounded-lg sm:h-[90px] sm:w-[136px]`} />
    </div>
  );
}
