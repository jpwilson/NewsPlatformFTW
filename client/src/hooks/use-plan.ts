import { useEffect, useSyncExternalStore } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import {
  PLANS,
  TRIALS,
  TRIAL_CHOICE_KEY,
  trialEnd,
  type PaidPlanId,
  type PlanErrorCode,
  type PlanState,
} from "@shared/plans";
import { useAuth } from "@/hooks/use-auth";
import { useToast } from "@/hooks/use-toast";
import { apiRequest, errorCode, queryClient } from "@/lib/queryClient";

/**
 * The signed-in person's plan, from GET /api/user/plan, and what the screens
 * need to know about it. While it loads, or when it fails, `data` is
 * undefined: callers then show nothing and block nothing, and the server
 * decides. Prices, limits and dates come from shared/plans.js or the state.
 */

const KEY = "/api/user/plan";

/** The day the owner's notice about the limits goes out: nothing on the site brings them up before it. */
const LIMITS_NOTICE_FROM = "2027-01-02T06:00:00Z";

/** Every account could have this many channels before there were plans, and can until the limits start. */
const CHANNELS_BEFORE_LIMITS = 10;

/* ------------------------------------------------------------------ data */

/** An answer that is not a PlanState counts as no answer. */
const readState = (s: PlanState | null) => (s && s.usage && s.limits && PLANS[s.plan] ? s : undefined);

export function usePlan() {
  const { user } = useAuth();
  return useQuery<PlanState | null, Error, PlanState | undefined>({
    queryKey: [KEY, user?.id],
    enabled: !!user,
    select: readState,
    staleTime: 5 * 60_000,
  });
}

/** Call after anything that changes what is used: publishing, unpublishing, deleting. */
export function invalidatePlan() {
  queryClient.invalidateQueries({ queryKey: [KEY] });
}

/** Puts the state a plan endpoint answered with in place of the old one. */
async function keepState(response: Response, userId: number | undefined) {
  const { state } = (await response.json()) as { state: PlanState };
  queryClient.setQueryData([KEY, userId], state);
  return state;
}

export function useStartTrial() {
  const { user } = useAuth();
  const { toast } = useToast();
  return useMutation<PlanState, Error, TrialChoice>({
    mutationFn: async (choice) => keepState(await apiRequest("POST", "/api/user/trial", choice), user?.id),
    onSuccess: (state) => {
      clearTrialChoice();
      toast({
        title: `Your ${PLANS[state.plan].name} trial has started`,
        description: state.endsAt ? `It ends on ${planDate(state.endsAt)}.` : undefined,
      });
    },
    onError: (error) => {
      const code = errorCode(error);
      if (code === "trial_used" || code === "plan_active" || code === "card_required") {
        clearTrialChoice();
        invalidatePlan();
      }
      toast({ title: "The trial did not start", description: error.message, variant: "destructive" });
    },
  });
}

export function useSetActiveChannel() {
  const { user } = useAuth();
  const { toast } = useToast();
  return useMutation<PlanState, Error, { channelId: number; name: string }>({
    mutationFn: async ({ channelId }) => keepState(await apiRequest("PUT", "/api/user/active-channel", { channelId }), user?.id),
    onSuccess: (_state, { name }) => toast({ title: `New articles now go to ${name}` }),
    onError: (error) => toast({ title: "The channel was not changed", description: error.message, variant: "destructive" }),
  });
}

/* ------------------------------------------------- the choice made on /pricing */

export interface TrialChoice {
  plan: PaidPlanId;
  weeks: number;
}

const CHOICE_EVENT = "np-trial-choice";

function readRawChoice() {
  try {
    return localStorage.getItem(TRIAL_CHOICE_KEY);
  } catch {
    return null; // storage switched off
  }
}

/** Only a trial that can be started today counts as a choice. */
function parseChoice(raw: string | null): TrialChoice | null {
  try {
    const { plan, weeks } = JSON.parse(raw ?? "null") ?? {};
    const known = (plan === "pro" || plan === "agency") && TRIALS.some((t) => t.weeks === weeks && !t.card);
    return known ? { plan, weeks } : null;
  } catch {
    return null;
  }
}

export function clearTrialChoice() {
  try {
    localStorage.removeItem(TRIAL_CHOICE_KEY);
  } catch {
    /* nothing was kept */
  }
  window.dispatchEvent(new Event(CHOICE_EVENT));
}

function onChoiceChange(listener: () => void) {
  window.addEventListener(CHOICE_EVENT, listener);
  window.addEventListener("storage", listener);
  return () => {
    window.removeEventListener(CHOICE_EVENT, listener);
    window.removeEventListener("storage", listener);
  };
}

/** The saved choice, or null. Forgets one that can no longer be started. */
export function useTrialChoice(state: PlanState | undefined): TrialChoice | null {
  const raw = useSyncExternalStore(onChoiceChange, readRawChoice, () => null);
  const choice = parseChoice(raw);
  const impossible = raw !== null && !!state && (!choice || !canStartTrial(state));
  useEffect(() => {
    if (impossible) clearTrialChoice();
  }, [impossible]);
  return impossible ? null : choice;
}

/* --------------------------------------------------------- what a state means */

export const canStartTrial = (s: PlanState) => !s.exempt && !s.trialUsed && s.plan === "free";

/** When a trial started now would end. */
export const trialWouldEnd = (s: PlanState, weeks: number) =>
  trialEnd(weeks, new Date(), s.limitsStartAt ? new Date(s.limitsStartAt) : null);

/** The numbers of the plan: those in force, or before the limits start, those that will be. */
export const planLimits = (s: PlanState) => (s.exempt || s.limitsActive ? s.limits : PLANS[s.plan]);

/** How many channels the account can have today. null = no limit; undefined = not known, so say nothing. */
export function channelLimit(s: PlanState | undefined): number | null | undefined {
  if (!s) return undefined;
  if (s.exempt || s.limitsActive) return s.limits.channels;
  return Math.max(CHANNELS_BEFORE_LIMITS, PLANS[s.plan].channels);
}

/** Limits are coming and the owner's notice about them is out. */
export const limitsAnnounced = (s: PlanState) =>
  !s.exempt && !s.limitsActive && !!s.limitsStartAt && Date.now() >= Date.parse(LIMITS_NOTICE_FROM);

export const planHasApi = (s: PlanState | undefined) => !!s && PLANS[s.plan].api;

/** Why the server would refuse a new published article here, or null. Pass `published` as it would be without this one. */
export function publishBlock(
  s: PlanState | undefined,
  channelId: number | null | undefined,
  published = s?.usage.articles ?? 0
): Extract<PlanErrorCode, "plan_article_limit" | "plan_inactive_channel"> | null {
  if (!s || s.exempt || !s.limitsActive) return null;
  if (s.limits.articles !== null && published >= s.limits.articles) return "plan_article_limit";
  return isInactiveChannel(s, channelId) ? "plan_inactive_channel" : null;
}

/** How many published articles must go to drafts before a new one can be published. */
export const articlesToUnpublish = (s: PlanState) =>
  s.limitsActive && s.limits.articles !== null ? Math.max(0, s.usage.articles - s.limits.articles + 1) : 0;

export const isInactiveChannel = (s: PlanState | undefined, channelId: number | null | undefined) =>
  !!s && !s.exempt && s.limitsActive && s.activeChannelId !== null && !!channelId && Number(channelId) !== s.activeChannelId;

/** The server refused because of a plan limit. */
export const isPlanRefusal = (error: unknown) => !!errorCode(error)?.startsWith("plan_");

/* ------------------------------------------------------------------ words */

/** "1 February 2027". In US Central time, where the limits start at midnight, so everyone reads the same day. */
export const planDate = (iso: string | Date) =>
  new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "America/Chicago" });

export const count = (n: number, one: string) => `${n.toLocaleString("en-US")} ${one}${n === 1 ? "" : "s"}`;

/** "1 channel and 10 published articles" */
export const limitsText = (l: { channels: number | null; articles: number | null }) =>
  `${l.channels === null ? "any number of channels" : count(l.channels, "channel")} and ${
    l.articles === null ? "unlimited published articles" : `${count(l.articles, "article")} published at one time`
  }`;
