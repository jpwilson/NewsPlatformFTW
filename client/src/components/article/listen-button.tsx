import { Headphones, Pause } from "lucide-react";
import { cn } from "@/lib/utils";
import type { ArticleSpeech } from "./use-article-speech";

/**
 * "Listen · 6 min": the first item in the article's action row, labelled at every width.
 * Not rendered when the browser has no speech engine. Starts speech only when pressed.
 */
export function ListenButton({ speech, minutes }: { speech: ArticleSpeech; minutes: number }) {
  if (!speech.supported) return null;
  const playing = speech.status === "playing" || speech.status === "loading";
  return (
    <button
      type="button"
      onClick={speech.toggle}
      aria-pressed={speech.active}
      aria-label={
        playing
          ? "Pause listening"
          : speech.status === "paused"
            ? "Resume listening"
            : `Listen to this story, about ${minutes} minute${minutes === 1 ? "" : "s"}`
      }
      className={cn(
        "inline-flex h-10 items-center gap-1.5 rounded-full px-3 text-[13px] font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[hsl(var(--edition-accent))]",
        speech.active
          ? "bg-[hsl(var(--edition-accent))]/10 text-[hsl(var(--edition-accent))]"
          : "text-[hsl(var(--edition-text-secondary))] ring-1 ring-[hsl(var(--edition-border))] hover:bg-[hsl(var(--edition-panel))] hover:text-[hsl(var(--edition-text))]"
      )}
    >
      {playing ? (
        <Pause className="h-[17px] w-[17px]" aria-hidden />
      ) : (
        <Headphones className="h-[17px] w-[17px]" aria-hidden />
      )}
      <span>
        {playing ? "Pause" : speech.status === "paused" ? "Resume" : "Listen"}
        <span className="font-normal text-[hsl(var(--edition-text-muted))]"> · {minutes} min</span>
      </span>
    </button>
  );
}
