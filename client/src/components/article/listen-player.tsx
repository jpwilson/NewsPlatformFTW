import { useEffect, useRef } from "react";
import { Loader2, Pause, Play, SkipBack, SkipForward, X } from "lucide-react";
import { cn } from "@/lib/utils";
import { SPEEDS, type ArticleSpeech } from "./use-article-speech";

const control =
  "inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-[hsl(var(--edition-text))] transition-colors hover:bg-[hsl(var(--edition-panel))] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[hsl(var(--edition-accent))] disabled:opacity-40";

/**
 * The player docked at the bottom of the screen while Listen is active: previous and
 * next paragraph, play/pause, speed, progress and close. Space or K toggles playback
 * while focus is inside it; Esc closes it.
 */
export function ListenPlayer({ speech }: { speech: ArticleSpeech }) {
  const region = useRef<HTMLDivElement>(null);
  const opened = useRef(false);

  // Move focus into the player when it first opens, so keyboard users can reach it.
  useEffect(() => {
    if (speech.active && !opened.current) {
      opened.current = true;
      region.current?.querySelector<HTMLButtonElement>("[data-listen-toggle]")?.focus({ preventScroll: true });
    }
    if (!speech.active) opened.current = false;
  }, [speech.active]);

  if (!speech.active) return null;

  const playing = speech.status === "playing";
  const loading = speech.status === "loading";
  const novoice = speech.status === "novoice";
  const total = Math.max(1, speech.total);
  const shown = Math.min(speech.index + 1, total);
  const progress = (shown / total) * 100;
  const nextSpeed = SPEEDS[(SPEEDS.indexOf(speech.rate as (typeof SPEEDS)[number]) + 1) % SPEEDS.length];

  return (
    <div
      ref={region}
      role="region"
      aria-label="Listen to this story"
      onKeyDown={(e) => {
        if (e.key === "Escape") {
          e.preventDefault();
          speech.close();
        } else if ((e.key === " " || e.key.toLowerCase() === "k") && !(e.target as HTMLElement).closest("button")) {
          e.preventDefault();
          speech.toggle();
        } else if (e.key.toLowerCase() === "k") {
          e.preventDefault();
          speech.toggle();
        }
      }}
      className="fixed inset-x-0 bottom-0 z-40 border-t border-[hsl(var(--edition-border))] bg-[hsl(var(--edition-bg))]/95 shadow-[0_-8px_24px_rgba(0,0,0,0.08)] backdrop-blur supports-[backdrop-filter]:bg-[hsl(var(--edition-bg))]/85"
      style={{ paddingBottom: "env(safe-area-inset-bottom)" }}
    >
      <div
        className="h-[3px] bg-[hsl(var(--edition-border-hair))]"
        role="progressbar"
        aria-label="Progress through the story"
        aria-valuemin={1}
        aria-valuemax={total}
        aria-valuenow={shown}
      >
        <div
          className="h-full bg-[hsl(var(--edition-accent))] motion-safe:transition-[width] motion-safe:duration-300"
          style={{ width: `${progress}%` }}
        />
      </div>
      <div className="mx-auto flex max-w-[1040px] items-center gap-1 px-2 py-1.5 sm:gap-2 sm:px-4">
        <div className="min-w-0 flex-1 pl-2">
          <p className="truncate text-[13px] font-semibold text-[hsl(var(--edition-text))]">
            {novoice ? "No reading voice" : loading ? "Starting…" : playing ? "Listening" : "Paused"}
          </p>
          <p className="truncate text-[12px] text-[hsl(var(--edition-text-muted))]" aria-live="polite">
            {novoice ? (
              <span className="whitespace-normal">
                Your browser has no reading voice. On Android install Speech Services by Google; on desktop use
                Chrome, Edge or Safari.
              </span>
            ) : (
              <>
                Paragraph <span className="tabular-nums">{shown}</span> of <span className="tabular-nums">{total}</span>
              </>
            )}
          </p>
        </div>

        <button type="button" className={control} onClick={speech.previous} aria-label="Previous paragraph" disabled={novoice}>
          <SkipBack className="h-5 w-5" aria-hidden />
        </button>
        <button
          type="button"
          data-listen-toggle
          className={cn(control, "h-12 w-12 bg-[hsl(var(--edition-text))] text-[hsl(var(--edition-bg))] hover:bg-[hsl(var(--edition-text))]/90")}
          onClick={speech.toggle}
          aria-label={playing || loading ? "Pause" : "Play"}
        >
          {loading ? (
            <Loader2 className="h-5 w-5 motion-safe:animate-spin" aria-hidden />
          ) : playing ? (
            <Pause className="h-5 w-5" aria-hidden />
          ) : (
            <Play className="h-5 w-5 translate-x-[1px]" aria-hidden />
          )}
        </button>
        <button type="button" className={control} onClick={speech.next} aria-label="Next paragraph" disabled={novoice}>
          <SkipForward className="h-5 w-5" aria-hidden />
        </button>
        <button
          type="button"
          className={cn(control, "w-auto min-w-11 px-2 text-[13px] font-semibold tabular-nums")}
          onClick={() => speech.setRate(nextSpeed)}
          aria-label={`Reading speed ${speech.rate} times. Change to ${nextSpeed} times`}
          disabled={novoice}
        >
          {speech.rate}×
        </button>
        <button type="button" className={control} onClick={speech.close} aria-label="Close the player and stop listening">
          <X className="h-5 w-5" aria-hidden />
        </button>
      </div>
    </div>
  );
}
