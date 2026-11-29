import { memo } from "react";
import { Link } from "wouter";
import { Eye, Flame, MessageSquare, ThumbsUp } from "lucide-react";
import { cn } from "@/lib/utils";
import { categoryColor } from "@/lib/category-colors";
import { useImageVisibility } from "@/components/image-toggle";
import { useAuth } from "@/hooks/use-auth";
import { useReact, useReactionFor } from "@/lib/reactions";
import { articleHref, channelHref, usePrefetchHandlers, type FeedCard } from "@/lib/feed";
import { CardImage, CardImagePlaceholder } from "./card-image";

/* ------------------------------------------------------------------ small helpers */

export function compact(n: number): string {
  if (n >= 1_000_000) return (n / 1_000_000).toFixed(1).replace(/\.0$/, "") + "m";
  if (n >= 1000) return (n / 1000).toFixed(1).replace(/\.0$/, "") + "k";
  return String(n);
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** "Just now", "12 min ago", "5 h ago", "Yesterday", "4 Nov", "4 Nov 2025". */
export function timeAgo(iso: string, now = Date.now()): string {
  const t = new Date(iso).getTime();
  if (isNaN(t)) return "";
  const s = Math.max(0, (now - t) / 1000);
  if (s < 60) return "Just now";
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86400) return `${Math.floor(s / 3600)} h ago`;
  if (s < 172800) return "Yesterday";
  const d = new Date(t);
  const y = d.getFullYear() !== new Date(now).getFullYear() ? ` ${d.getFullYear()}` : "";
  return `${d.getDate()} ${MONTHS[d.getMonth()]}${y}`;
}

/**
 * The "N reading" figure: derived from the view count (an owner decision to keep it;
 * there is no live-readers signal). Deterministic, so it does not flicker.
 */
function readingNow(views: number) {
  return Math.max(1, Math.min(Math.round(views * 0.6), Math.round(Math.sqrt(views) * 12)));
}

function isToday(iso: string) {
  const d = new Date(iso);
  return !isNaN(d.getTime()) && d.toDateString() === new Date().toDateString();
}

/* ------------------------------------------------------------------ parts */

function Kicker({ card, className, label }: { card: FeedCard; className?: string; label?: string }) {
  const topic = card.topic;
  if (!label && !topic) return null;
  const color = topic ? categoryColor(topic.name) : undefined;
  return (
    <p className={cn("text-[11px] font-bold uppercase leading-none tracking-[0.12em]", className)}>
      {label && <span className="text-[hsl(var(--edition-text-muted))]">{label}</span>}
      {label && topic && <span aria-hidden className="mx-1.5 text-[hsl(var(--edition-text-dim))]">·</span>}
      {topic && (
        <Link href={`/topics/${topic.slug}`} className="relative z-10 hover:underline" style={{ color }}>
          {topic.name}
        </Link>
      )}
    </p>
  );
}

function Byline({ card, reading, className }: { card: FeedCard; reading?: boolean; className?: string }) {
  return (
    <p className={cn("flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[12.5px] text-[hsl(var(--edition-text-muted))]", className)}>
      {card.channel && (
        <Link
          href={channelHref(card.channel)}
          className="relative z-10 font-medium text-[hsl(var(--edition-text-secondary))] hover:text-[hsl(var(--edition-text))] hover:underline"
        >
          {card.channel.name}
        </Link>
      )}
      {card.channel && <span aria-hidden>·</span>}
      <time dateTime={card.createdAt}>{timeAgo(card.createdAt)}</time>
      {card.minutes > 0 && (
        <>
          <span aria-hidden>·</span>
          <span>{card.minutes} min read</span>
        </>
      )}
      {reading && card.views > 0 && (
        <>
          <span aria-hidden>·</span>
          <span className="inline-flex items-center gap-0.5 font-medium text-[hsl(var(--edition-negative))]">
            <Flame className="h-3 w-3 motion-safe:animate-pulse" aria-hidden />
            {compact(readingNow(card.views))} reading
          </span>
        </>
      )}
    </p>
  );
}

/** Views, a working like button and the comment count, for grid cards. */
function Engagement({ card, onNeedAuth }: { card: FeedCard; onNeedAuth: () => void }) {
  const { user } = useAuth();
  const reaction = useReactionFor(card);
  const send = useReact();
  const liked = reaction.userReaction === true;
  return (
    <div className="relative z-10 mt-3 flex items-center gap-1 border-t border-[hsl(var(--edition-border-hair))] pt-2 text-[12px] text-[hsl(var(--edition-text-muted))]">
      <span className="inline-flex items-center gap-1 px-1.5" title="Reads">
        <Eye className="h-3.5 w-3.5" aria-hidden />
        <span className="sr-only">Reads:</span>
        {compact(card.views)}
      </span>
      <button
        type="button"
        onClick={() => (user ? void send(card, reaction, true) : onNeedAuth())}
        aria-pressed={liked}
        aria-label={`${liked ? "Unlike" : "Like"} this story, ${reaction.likes} likes`}
        className={cn(
          "inline-flex h-8 items-center gap-1 rounded-full px-2 transition-colors hover:bg-[hsl(var(--edition-panel))] hover:text-[hsl(var(--edition-accent))] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[hsl(var(--edition-accent))]",
          liked && "font-semibold text-[hsl(var(--edition-accent))]"
        )}
      >
        <ThumbsUp className={cn("h-3.5 w-3.5", liked && "fill-current")} aria-hidden />
        {compact(reaction.likes)}
      </button>
      {card.comments > 0 && (
        <Link
          href={`${articleHref(card)}#comments`}
          className="inline-flex h-8 items-center gap-1 rounded-full px-2 hover:bg-[hsl(var(--edition-panel))] hover:text-[hsl(var(--edition-text))]"
          aria-label={`${card.comments} comments`}
        >
          <MessageSquare className="h-3.5 w-3.5" aria-hidden />
          {compact(card.comments)}
        </Link>
      )}
    </div>
  );
}

/* ------------------------------------------------------------------ variants */

export type StoryVariant = "hero" | "row" | "grid";

interface Props {
  card: FeedCard;
  variant: StoryVariant;
  /** The first-screen hero: loaded at once, at high priority. */
  eager?: boolean;
  showReadingNow?: boolean;
  /** "Sponsored" etc. instead of "Today's lead" / "Top story" on the hero. */
  eyebrow?: string;
  onNeedAuth: () => void;
}

/**
 * One story in a list. The whole card is one link target (the title's link is stretched
 * over the card), with the topic, channel and like controls above it, so a tap anywhere
 * opens the story and nested controls still work.
 */
export const StoryCard = memo(function StoryCard({ card, variant, eager, showReadingNow = true, eyebrow, onNeedAuth }: Props) {
  const { showImages } = useImageVisibility();
  const href = articleHref(card);
  const prefetch = usePrefetchHandlers(card.id);
  const alt = card.image?.alt || "";

  const titleLink = (cls: string, Tag: "h2" | "h3" = "h3") => (
    <Tag className={cls}>
      <Link
        href={href}
        {...prefetch}
        className="after:absolute after:inset-0 after:content-[''] focus-visible:outline-none focus-visible:after:rounded-xl focus-visible:after:ring-2 focus-visible:after:ring-[hsl(var(--edition-accent))]"
      >
        {card.title}
      </Link>
    </Tag>
  );

  if (variant === "hero") {
    const label = eyebrow ?? (isToday(card.createdAt) ? "Today's lead" : "Top story");
    return (
      <article
        className={cn(
          "group relative",
          showImages && card.image && "md:grid md:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)] md:items-center md:gap-6"
        )}
        data-card-id={card.id}
      >
        {showImages && card.image && (
          <div className="relative mb-3 aspect-[16/9] w-full overflow-hidden rounded-xl bg-[hsl(var(--edition-panel))] md:mb-0 md:aspect-[4/3] xl:aspect-[3/2]">
            <CardImage
              url={card.image.url}
              alt={alt}
              sizes="(min-width: 1280px) 480px, (min-width: 768px) 55vw, 100vw"
              eager={eager}
              className="motion-safe:transition-transform motion-safe:duration-500 motion-safe:group-hover:scale-[1.015]"
            />
          </div>
        )}
        <div className="min-w-0">
          <Kicker card={card} label={label} className={eyebrow ? "[&>span:first-child]:text-[hsl(var(--cat-business))]" : undefined} />
          {titleLink(
            "mt-2 text-balance font-display text-[25px] font-extrabold leading-[1.12] tracking-[-0.01em] text-[hsl(var(--edition-text))] group-hover:underline decoration-2 underline-offset-4 sm:text-[28px] xl:text-[32px]",
            "h2"
          )}
          {card.excerpt && (
            <p className="mt-2 line-clamp-3 text-[15px] leading-snug text-[hsl(var(--edition-text-secondary))] xl:line-clamp-4 xl:text-[16px]">
              {card.excerpt}
            </p>
          )}
          <Byline card={card} reading={showReadingNow} className="mt-2.5" />
        </div>
      </article>
    );
  }

  if (variant === "row") {
    return (
      <article
        className="group relative flex gap-3.5 border-b border-[hsl(var(--edition-border-hair))] py-4 last:border-b-0 sm:gap-4"
        data-card-id={card.id}
      >
        <div className="min-w-0 flex-1">
          <Kicker card={card} className="mb-1.5" />
          {titleLink(
            "font-display text-[18px] font-bold leading-[1.2] text-[hsl(var(--edition-text))] group-hover:text-[hsl(var(--edition-accent))] sm:text-[20px] line-clamp-3"
          )}
          {card.excerpt && (
            <p className="mt-1 hidden text-[14px] leading-snug text-[hsl(var(--edition-text-secondary))] sm:line-clamp-2">
              {card.excerpt}
            </p>
          )}
          <Byline card={card} reading={showReadingNow} className="mt-1.5" />
        </div>
        {showImages && (
          <div className="relative h-[76px] w-[100px] shrink-0 overflow-hidden rounded-lg bg-[hsl(var(--edition-panel))] sm:h-[96px] sm:w-[144px]">
            {card.image ? (
              <CardImage url={card.image.url} alt={alt} sizes="(min-width: 640px) 144px, 100px" />
            ) : (
              <CardImagePlaceholder />
            )}
          </div>
        )}
      </article>
    );
  }

  return (
    <article
      className="group relative flex h-full flex-col overflow-hidden rounded-xl border border-[hsl(var(--edition-border))] bg-[hsl(var(--edition-bg))] transition-shadow hover:shadow-md"
      data-card-id={card.id}
    >
      {showImages && (
        <div className="relative aspect-[16/9] w-full overflow-hidden bg-[hsl(var(--edition-panel))]">
          {card.image ? (
            <CardImage url={card.image.url} alt={alt} sizes="(min-width: 1024px) 400px, (min-width: 768px) 50vw, 100vw" />
          ) : (
            <CardImagePlaceholder />
          )}
        </div>
      )}
      <div className="flex flex-1 flex-col p-4">
        <Kicker card={card} className="mb-1.5" />
        {titleLink(
          "font-display text-[18px] font-bold leading-[1.22] text-[hsl(var(--edition-text))] group-hover:text-[hsl(var(--edition-accent))] line-clamp-3"
        )}
        {card.excerpt && (
          <p className="mt-1.5 line-clamp-2 text-[14px] leading-snug text-[hsl(var(--edition-text-secondary))]">{card.excerpt}</p>
        )}
        <Byline card={card} className="mt-auto pt-2.5" />
        <Engagement card={card} onNeedAuth={onNeedAuth} />
      </div>
    </article>
  );
});

/** Skeletons in the same shapes, so nothing jumps when the cards arrive. */
export function StoryCardSkeleton({ variant }: { variant: StoryVariant }) {
  const bar = "rounded bg-[hsl(var(--edition-panel))] dark:bg-[hsl(var(--muted))]";
  if (variant === "hero") {
    return (
      <div className="motion-safe:animate-pulse" aria-hidden>
        <div className="md:grid md:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)] md:items-center md:gap-6">
          <div className={`${bar} aspect-[16/9] w-full rounded-xl md:aspect-[4/3] xl:aspect-[3/2]`} />
          <div>
            <div className={`${bar} mt-4 h-3 w-40 md:mt-0`} />
            <div className={`${bar} mt-3 h-8 w-11/12`} />
            <div className={`${bar} mt-2 h-8 w-2/3`} />
            <div className={`${bar} mt-3 h-4 w-3/4`} />
          </div>
        </div>
      </div>
    );
  }
  if (variant === "row") {
    return (
      <div className="flex gap-4 border-b border-[hsl(var(--edition-border-hair))] py-4 motion-safe:animate-pulse" aria-hidden>
        <div className="flex-1 space-y-2.5">
          <div className={`${bar} h-2.5 w-20`} />
          <div className={`${bar} h-5 w-11/12`} />
          <div className={`${bar} h-5 w-2/3`} />
          <div className={`${bar} h-3 w-1/2`} />
        </div>
        <div className={`${bar} h-[76px] w-[100px] shrink-0 rounded-lg sm:h-[96px] sm:w-[144px]`} />
      </div>
    );
  }
  return (
    <div className="overflow-hidden rounded-xl border border-[hsl(var(--edition-border))] motion-safe:animate-pulse" aria-hidden>
      <div className={`${bar} aspect-[16/9] w-full rounded-none`} />
      <div className="space-y-2.5 p-4">
        <div className={`${bar} h-2.5 w-20`} />
        <div className={`${bar} h-5 w-11/12`} />
        <div className={`${bar} h-5 w-3/4`} />
        <div className={`${bar} h-3 w-1/2`} />
      </div>
    </div>
  );
}
