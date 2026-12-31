import { useEffect, useState } from "react";
import { cn } from "@/lib/utils";
import { LIMITS_DATE, LIMITS_TIME_ZONE } from "@/content/plan-text";
import { LIMITS_START, TRIALS, trialEnd } from "@shared/plans.js";

const DAY = 24 * 3600 * 1000;
const TILES = 28;

export const weeksLabel = (weeks: number) => `${weeks} ${weeks === 1 ? "week" : "weeks"}`;

/** The dates of a trial taken now. Its days count from the start of the limits when that is still ahead. */
function trialDates(weeks: number, now: Date) {
  const limitsAhead = now < new Date(LIMITS_START);
  const firstDay = limitsAhead ? new Date(LIMITS_START) : now;
  // Days that hang on the start of the limits are calendar days there; the rest are the reader's own.
  const timeZone = limitsAhead ? LIMITS_TIME_ZONE : undefined;
  const format = (d: Date, options: Intl.DateTimeFormatOptions) =>
    d.toLocaleDateString("en-GB", { ...options, timeZone });
  const long = { weekday: "long", day: "numeric", month: "long" } as const;
  return {
    limitsAhead,
    today: now.toLocaleDateString("en-GB", { day: "numeric", month: "long" }),
    start: format(firstDay, long),
    end: format(trialEnd(weeks, now), long),
    tiles: Array.from({ length: TILES }, (_, i) => {
      const d = new Date(firstDay.getTime() + i * DAY);
      const day = format(d, { day: "numeric" });
      return { day, label: format(d, i === 0 || day === "1" ? { month: "short" } : { weekday: "short" }) };
    }),
  };
}

function Calendar({ weeks, dates }: { weeks: number; dates: ReturnType<typeof trialDates> | null }) {
  const end = weeks * 7;
  return (
    <div aria-hidden="true" className="lg:[perspective:1300px]">
      <ol className="grid grid-cols-7 gap-1.5 sm:gap-2 lg:origin-left lg:[transform:rotateY(-16deg)_rotateX(7deg)]">
        {Array.from({ length: TILES }, (_, i) => (
          <li
            key={i}
            style={{ transitionDelay: `${i * 14}ms` }}
            className={cn(
              "relative aspect-[.8] rounded-md bg-muted pl-1.5 pt-1.5 leading-tight text-muted-foreground transition-colors duration-300 motion-reduce:transition-none sm:aspect-[.86] sm:rounded-lg sm:pl-2.5 sm:pt-2",
              i < end && "bg-[#ea1a21] text-white shadow-[0_0_24px_rgba(255,32,42,.35)]",
              i === end && "z-10 bg-background text-foreground ring-[3px] ring-[#ea1a21] sm:ring-4"
            )}
          >
            <small className="block text-[10px] font-semibold sm:text-xs">{dates?.tiles[i].label ?? "\u00a0"}</small>
            <b className="text-lg font-bold tracking-tight sm:text-[28px]">{dates?.tiles[i].day}</b>
            {i === end && (
              <span className="absolute inset-x-0 bottom-1 pl-1.5 text-[10px] font-bold text-[#c20f16] dark:text-[#ff6b70] sm:bottom-1.5 sm:pl-2.5 sm:text-xs">
                Ends
              </span>
            )}
          </li>
        ))}
      </ol>
    </div>
  );
}

function LengthKeys({ weeks, onChange }: { weeks: number; onChange: (weeks: number) => void }) {
  return (
    <fieldset>
      <legend className="sr-only">Length of free trial</legend>
      <div className="grid grid-cols-3 gap-2.5 sm:gap-3">
        {TRIALS.map((trial) => (
          <label key={trial.weeks} className={cn("relative", trial.card ? "cursor-not-allowed" : "cursor-pointer")}>
            <input
              type="radio"
              name="trial-weeks"
              value={trial.weeks}
              checked={weeks === trial.weeks}
              disabled={trial.card}
              onChange={() => onChange(trial.weeks)}
              className="peer sr-only"
            />
            <span
              className={cn(
                "flex h-full min-h-[116px] flex-col items-center justify-center rounded-2xl px-1 py-4 text-center font-semibold transition motion-reduce:transition-none",
                "peer-focus-visible:outline peer-focus-visible:outline-[3px] peer-focus-visible:outline-offset-4 peer-focus-visible:outline-foreground",
                trial.card
                  ? "border border-dashed border-foreground/30 text-muted-foreground"
                  : "border-b-[6px] border-foreground/20 bg-muted hover:bg-foreground/10 peer-checked:translate-y-1 peer-checked:border-b-2 peer-checked:border-[#8f0d12] peer-checked:bg-[#ea1a21] peer-checked:text-white peer-checked:shadow-[0_0_50px_rgba(255,32,42,.5)]"
              )}
            >
              <b className="block text-[44px] font-bold leading-none tracking-tighter sm:text-[52px]">{trial.weeks}</b>
              {trial.weeks === 1 ? "week" : "weeks"}
              {trial.card && <span className="mt-1 whitespace-nowrap text-xs font-bold text-foreground">Coming soon</span>}
            </span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}

/** "Pick your free trial": the length, a calendar of it and what happens when. */
export function TrialPicker({ weeks, onChange }: { weeks: number; onChange: (weeks: number) => void }) {
  // Set after mount: the prerendered page must not carry the day it was built.
  const [now, setNow] = useState<Date | null>(null);
  useEffect(() => setNow(new Date()), []);
  const dates = now && trialDates(weeks, now);

  const steps = [
    {
      title: dates ? `Today, ${dates.today}` : "Today",
      text: "Everything in the plan you choose is switched on.",
    },
    dates?.limitsAhead
      ? { title: dates.start, text: `The limits start, and your free ${weeks === 1 ? "week starts" : `${weeks} weeks start`} counting.` }
      : { title: "At any time", text: "Email us to move to a paid plan, or just carry on." },
    {
      title: dates ? dates.end : "When it ends",
      text: "Choose a plan, or go back to Free. What you’ve published stays online.",
    },
  ];

  return (
    <section id="trial" className="scroll-mt-16 overflow-x-clip bg-background text-foreground">
      <div className="mx-auto grid max-w-[1320px] items-center gap-x-16 gap-y-10 px-5 py-16 lg:grid-cols-[minmax(0,1fr)_minmax(0,600px)] lg:px-12 lg:py-24">
        <div>
          <h2 className="text-balance text-[clamp(42px,5.6vw,80px)] font-bold leading-[.98] tracking-[-.05em]">
            Pick your free trial
          </h2>
          <p className="mb-8 mt-5 max-w-[36em] text-lg text-muted-foreground">
            No card needed, and nothing is charged when it ends. One trial of Pro or Agency per account. Front-page
            features are not part of a trial.
          </p>
          <LengthKeys weeks={weeks} onChange={onChange} />
          {dates?.limitsAhead && (
            <p className="mt-6 font-medium">
              Start today if you like: your free days only start counting on {LIMITS_DATE}.
            </p>
          )}
        </div>
        <Calendar weeks={weeks} dates={dates} />
        <ol aria-live="polite" className="grid gap-6 md:grid-cols-3 md:gap-10 lg:col-span-2 lg:mt-6">
          {steps.map((step, i) => (
            <li key={i} className="border-t-[3px] border-[#ea1a21] pt-4">
              <b className="mb-1 block text-xl font-bold tracking-tight lg:text-[23px]">{step.title}</b>
              <span className="text-muted-foreground">{step.text}</span>
            </li>
          ))}
        </ol>
      </div>
    </section>
  );
}
