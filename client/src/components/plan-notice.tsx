import { useState } from "react";
import { Link, useLocation } from "wouter";
import { Loader2, X } from "lucide-react";
import { PLANS, type PlanState } from "@shared/plans";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { useMyChannels } from "@/hooks/use-my-channels";
import {
  articlesToUnpublish,
  clearTrialChoice,
  count,
  limitsAnnounced,
  limitsText,
  planDate,
  trialWouldEnd,
  useStartTrial,
  useTrialChoice,
} from "@/hooks/use-plan";

/**
 * One slim line under the navigation bar about the signed-in person's plan:
 * a trial chosen on the pricing page and not started yet, limits that are
 * coming or have started, a trial that ends, a trial that ended. One at a
 * time, and each can be dismissed on its own. In the page's flow, never over it.
 */

const DAY = 24 * 3600 * 1000;
/** A trial's last days get more emphasis, and their own message. */
const LAST_DAYS = 3;
/** "Limits have started" is news for this long to someone who is within them. */
const NEWS_DAYS = 30;

interface Notice {
  /** Dismissing hides this key only, so the next message still shows. */
  key: string;
  lead: string;
  text: string;
  urgent?: boolean;
}

/** "today", "tomorrow", "in 5 days", counted in the same calendar as planDate(). */
function daysAway(iso: string) {
  const day = (t: string | number) => Date.parse(`${planDate(new Date(t))} UTC`) / DAY;
  const n = Math.round(day(iso) - day(Date.now()));
  return n <= 0 ? "today" : n === 1 ? "tomorrow" : `in ${n} days`;
}

/** What the limits mean for an account that is at or over them. "" for one with room left. */
function whatItMeans(s: PlanState, channelName: string | undefined) {
  const toDrafts = articlesToUnpublish(s);
  const parts = [
    s.activeChannelId !== null && `New articles go to ${channelName ? `${channelName} only` : "one channel"}.`,
    toDrafts > 0 && `To publish a new one, first move ${count(toDrafts, "article")} to drafts.`,
  ].filter(Boolean);
  return parts.length ? ["Everything you have stays online.", ...parts].join(" ") : "";
}

function noticeFor(s: PlanState, channelName: string | undefined): Notice | null {
  if (s.exempt || !s.usage.channels) return null;

  if (s.source === "trial" && s.plan !== "free") {
    const left = s.endsAt ? Date.parse(s.endsAt) - Date.now() : 0;
    if (!s.endsAt || left <= 0) return null; // the next answer says it ended
    const name = PLANS[s.plan].name;
    const urgent = left <= LAST_DAYS * DAY;
    const waiting = !s.limitsActive && s.limitsStartAt;
    return {
      key: `${urgent ? "trial-last" : "trial"}:${s.endsAt}`,
      urgent,
      lead: waiting
        ? `Your ${name} trial ends on ${planDate(s.endsAt)}.`
        : `Your ${name} trial ends ${daysAway(s.endsAt)}, on ${planDate(s.endsAt)}.`,
      text: waiting
        ? `Its days start counting on ${planDate(s.limitsStartAt!)}.`
        : "Then you are back on Free. Everything you have stays online.",
    };
  }
  if (s.plan !== "free") return null;

  if (!s.limitsActive) {
    if (!limitsAnnounced(s)) return null;
    const free = PLANS.free;
    const over = s.usage.channels > free.channels || s.usage.articles > free.articles!;
    return {
      key: `limits-soon:${s.limitsStartAt}`,
      lead: `From ${planDate(s.limitsStartAt!)}, the Free plan has limits:`,
      text: `${limitsText(free)}. ${
        over
          ? `You have ${count(s.usage.channels, "channel")} and ${count(s.usage.articles, "published article")}. All of it stays online.`
          : "You are within them, so nothing changes for you."
      }`,
    };
  }

  const means = whatItMeans(s, channelName);
  if (s.trialUsed) {
    return {
      key: `trial-ended:${means ? "over" : "within"}`,
      lead: "Your trial has ended and you are back on Free.",
      text: means || `Free includes ${limitsText(s.limits)}.`,
    };
  }
  const started = Date.parse(s.limitsStartAt ?? "");
  if (!means && !(Date.now() - started < NEWS_DAYS * DAY)) return null;
  return {
    key: `limits-started:${s.limitsStartAt}:${means ? "over" : "within"}`,
    lead: "Free now has limits:",
    text: `${limitsText(s.limits)}. ${means || "You are within them."}`,
  };
}

/* ------------------------------------------------------- dismissed messages */

const dismissedKey = (userId: number) => `np_plan_notices_dismissed-${userId}`;

function readDismissed(userId: number): string[] {
  try {
    const list = JSON.parse(localStorage.getItem(dismissedKey(userId)) ?? "[]");
    return Array.isArray(list) ? list : [];
  } catch {
    return [];
  }
}

function useDismissed(userId: number) {
  const [dismissed, setDismissed] = useState(() => readDismissed(userId));
  const dismiss = (key: string) => {
    const next = [...readDismissed(userId).filter((k) => k !== key), key].slice(-20);
    setDismissed(next);
    try {
      localStorage.setItem(dismissedKey(userId), JSON.stringify(next));
    } catch {
      /* hidden until the next page load */
    }
  };
  return { dismissed, dismiss };
}

/* ------------------------------------------------------------------- the bar */

function Bar({
  urgent,
  onDismiss,
  dismissLabel,
  actions,
  children,
}: {
  urgent?: boolean;
  onDismiss: () => void;
  dismissLabel: string;
  actions: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <aside
      aria-label="Your plan"
      data-plan-notice
      className={cn(
        "border-b text-sm",
        urgent
          ? "border-amber-300 bg-amber-100 text-amber-950 dark:border-amber-800 dark:bg-amber-950 dark:text-amber-100"
          : "bg-muted text-foreground"
      )}
    >
      <div className="container mx-auto flex items-start gap-2 px-4 py-2 sm:items-center">
        <div className="flex min-w-0 flex-1 flex-col gap-x-4 gap-y-1 sm:flex-row sm:items-center sm:justify-between">
          <p className="min-w-0 leading-snug">{children}</p>
          <div className="flex shrink-0 flex-wrap items-center gap-x-4 gap-y-1">{actions}</div>
        </div>
        <button
          type="button"
          onClick={onDismiss}
          aria-label={dismissLabel}
          className="-mr-2 flex h-9 w-9 shrink-0 items-center justify-center rounded-md hover:bg-foreground/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          <X className="h-4 w-4" aria-hidden="true" />
        </button>
      </div>
    </aside>
  );
}

const linkClass = "inline-flex min-h-8 items-center font-medium underline underline-offset-4 hover:no-underline";

export default function PlanNotice({ plan, userId }: { plan: PlanState; userId: number }) {
  const [location] = useLocation();
  const choice = useTrialChoice(plan);
  const startTrial = useStartTrial();
  const { data: channels } = useMyChannels();
  const { dismissed, dismiss } = useDismissed(userId);

  const pricing = location === "/pricing" ? null : (
    <Link href="/pricing" className={linkClass}>
      See plans and prices
    </Link>
  );

  // The profile page asks the same question in its plan card.
  if (choice && location !== "/profile") {
    const trial = `${choice.weeks}-week ${PLANS[choice.plan].name} trial`;
    return (
      <Bar
        onDismiss={clearTrialChoice}
        dismissLabel={`Do not start the ${trial}`}
        actions={
          <>
            <Button size="sm" onClick={() => startTrial.mutate(choice)} disabled={startTrial.isPending}>
              {startTrial.isPending && <Loader2 className="animate-spin" aria-hidden="true" />}
              Start my {trial}
            </Button>
            {pricing}
          </>
        }
      >
        <strong className="font-semibold">You chose a {trial}.</strong> It is free, needs no card and would end on{" "}
        {planDate(trialWouldEnd(plan, choice.weeks))}.
      </Bar>
    );
  }

  const notice = noticeFor(plan, channels?.find((c) => c.id === plan.activeChannelId)?.name);
  if (!notice || dismissed.includes(notice.key)) return null;
  return (
    <Bar
      urgent={notice.urgent}
      onDismiss={() => dismiss(notice.key)}
      dismissLabel="Dismiss this message"
      actions={
        <>
          {plan.activeChannelId !== null && location !== "/profile" && (
            <Link href="/profile" className={linkClass}>
              Choose the channel
            </Link>
          )}
          {pricing}
        </>
      }
    >
      <strong className="font-semibold">{notice.lead}</strong> {notice.text}
    </Bar>
  );
}
