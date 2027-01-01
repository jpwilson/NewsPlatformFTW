import { useEffect, useState } from "react";
import { Link } from "wouter";
import { Loader2 } from "lucide-react";
import { DEFAULT_TRIAL_WEEKS, PLANS, TRIALS, type PaidPlanId, type PlanState } from "@shared/plans";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { Progress } from "@/components/ui/progress";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { cn } from "@/lib/utils";
import { useMyChannels } from "@/hooks/use-my-channels";
import {
  canStartTrial,
  clearTrialChoice,
  count,
  planDate,
  planLimits,
  trialWouldEnd,
  usePlan,
  useSetActiveChannel,
  useStartTrial,
  useTrialChoice,
  type TrialChoice,
} from "@/hooks/use-plan";

const PAID: PaidPlanId[] = ["pro", "agency"];
const weeksLabel = (weeks: number) => count(weeks, "week");

/** "Your plan" on the profile page. Nothing for accounts that are never limited, or when the plan is not known. */
export function PlanCard() {
  const { data: plan } = usePlan();
  if (!plan || plan.exempt) return null;
  return (
    <Card>
      <CardHeader>
        <CardTitle>
          Your plan: {PLANS[plan.plan].name}
          {plan.source === "trial" && plan.plan !== "free" && " trial"}
        </CardTitle>
        <CardDescription>{planLine(plan)}</CardDescription>
      </CardHeader>
      <CardContent className="space-y-6">
        <Usage plan={plan} />
        {plan.activeChannelId !== null && <ActiveChannel plan={plan} />}
        <Trial plan={plan} />
        <Link href="/pricing" className="inline-block text-sm font-medium text-primary underline underline-offset-4 hover:no-underline">
          See plans and prices
        </Link>
      </CardContent>
    </Card>
  );
}

function planLine(s: PlanState) {
  const limits =
    !s.limitsActive && s.limitsStartAt
      ? `Limits start on ${planDate(s.limitsStartAt)}. Until then nothing is limited by plan.`
      : "";
  if (s.plan !== "free")
    return [
      s.endsAt ? `Ends on ${planDate(s.endsAt)}. Then you are back on Free, and everything you have stays online.` : "No end date.",
      limits,
    ].join(" ");
  return [s.trialUsed && "Your trial has ended.", limits].filter(Boolean).join(" ") || "Free, with no end date.";
}

function Usage({ plan }: { plan: PlanState }) {
  const limits = planLimits(plan);
  const rows = [
    { name: "Channels", used: plan.usage.channels, limit: limits.channels },
    { name: "Published articles", used: plan.usage.articles, limit: limits.articles },
  ];
  return (
    <dl className="grid gap-4 sm:grid-cols-3">
      {rows.map(({ name, used, limit }) => (
        <div key={name}>
          <dt className="text-sm text-muted-foreground">{name}</dt>
          <dd>
            <span className="font-medium tabular-nums">
              {used.toLocaleString("en-US")}
              {limit === null ? ", no limit" : ` of ${limit}`}
            </span>
            {limit !== null && (
              <Progress
                value={Math.min(100, (used / limit) * 100)}
                aria-label={`${name}: ${used} of ${limit}`}
                className="mt-2 h-2"
              />
            )}
          </dd>
        </div>
      ))}
      <div>
        <dt className="text-sm text-muted-foreground">Content API</dt>
        <dd className="font-medium">{PLANS[plan.plan].api ? "Included" : "With Pro and Agency"}</dd>
        {plan.plan === "free" && plan.trialUsed && (
          <dd className="mt-1 text-xs text-muted-foreground">Any API keys you made are paused and kept.</dd>
        )}
      </div>
    </dl>
  );
}

function ActiveChannel({ plan }: { plan: PlanState }) {
  const { data: channels } = useMyChannels();
  const setActive = useSetActiveChannel();
  const [picked, setPicked] = useState(plan.activeChannelId!);
  useEffect(() => setPicked(plan.activeChannelId!), [plan.activeChannelId]);
  const pickedChannel = channels?.find((c) => c.id === picked);
  if (!channels?.length) return null;
  return (
    <section aria-labelledby="active-channel" className="border-t pt-5">
      <h3 id="active-channel" className="font-semibold">
        Channel for new articles
      </h3>
      <p id="active-channel-help" className="mt-1 text-sm text-muted-foreground">
        On {PLANS[plan.plan].name}, new articles go to one channel. Your other channels stay online and you can edit them.
        {plan.activeChannelChosen ? "" : " We picked the one you posted on last."} You can change it at any time.
      </p>
      <div className="mt-3 flex flex-col gap-2 sm:flex-row">
        <Select value={String(picked)} onValueChange={(v) => setPicked(Number(v))}>
          <SelectTrigger className="sm:max-w-xs" aria-labelledby="active-channel" aria-describedby="active-channel-help">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {channels.map((c) => (
              <SelectItem key={c.id} value={String(c.id)}>
                {c.name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Button
          variant="outline"
          disabled={!pickedChannel || setActive.isPending || (picked === plan.activeChannelId && plan.activeChannelChosen)}
          onClick={() => setActive.mutate({ channelId: picked, name: pickedChannel!.name })}
        >
          {setActive.isPending && <Loader2 className="animate-spin" aria-hidden="true" />}
          Use this channel
        </Button>
      </div>
    </section>
  );
}

/* --------------------------------------------------------------------- trial */

function Trial({ plan }: { plan: PlanState }) {
  const choice = useTrialChoice(plan);
  if (!canStartTrial(plan)) return null;
  return (
    <section aria-labelledby="plan-trial" className="border-t pt-5">
      {choice ? <ConfirmChoice plan={plan} choice={choice} /> : <PickTrial plan={plan} />}
    </section>
  );
}

function StartButton({ choice }: { choice: TrialChoice }) {
  const startTrial = useStartTrial();
  return (
    <Button onClick={() => startTrial.mutate(choice)} disabled={startTrial.isPending} className="w-full sm:w-auto">
      {startTrial.isPending && <Loader2 className="animate-spin" aria-hidden="true" />}
      Start my {choice.weeks}-week {PLANS[choice.plan].name} trial
    </Button>
  );
}

function trialTerms(s: PlanState, weeks: number) {
  const waits = s.limitsStartAt && Date.parse(s.limitsStartAt) > Date.now();
  return `${waits ? `Its days start counting on ${planDate(s.limitsStartAt!)}, when the limits do, and it` : "It"} ends on ${planDate(
    trialWouldEnd(s, weeks)
  )}. Then you are back on Free, and everything you have stays online.`;
}

/** The trial chosen on the pricing page before signing in: one click to start it. */
function ConfirmChoice({ plan, choice }: { plan: PlanState; choice: TrialChoice }) {
  return (
    <>
      <h3 id="plan-trial" className="font-semibold">
        You chose a {choice.weeks}-week {PLANS[choice.plan].name} trial
      </h3>
      <p className="mt-1 text-sm text-muted-foreground">Free, and no card needed. {trialTerms(plan, choice.weeks)}</p>
      <div className="mt-3 flex flex-col gap-2 sm:flex-row">
        <StartButton choice={choice} />
        <Button variant="outline" onClick={clearTrialChoice}>
          Choose a different trial
        </Button>
      </div>
    </>
  );
}

const optionClass = (on: boolean, off = false) =>
  cn("flex items-start gap-3 rounded-md border p-3 text-sm font-normal", on && "border-primary bg-primary/5", off ? "opacity-60" : "cursor-pointer");

function PickTrial({ plan }: { plan: PlanState }) {
  const [paid, setPaid] = useState<PaidPlanId>("pro");
  const [weeks, setWeeks] = useState(DEFAULT_TRIAL_WEEKS);
  return (
    <>
      <h3 id="plan-trial" className="font-semibold">
        Try a paid plan free
      </h3>
      <p className="mt-1 text-sm text-muted-foreground">No card needed. One trial for each account.</p>

      <RadioGroup value={paid} onValueChange={(v) => setPaid(v as PaidPlanId)} aria-label="Plan to try" className="mt-3 sm:grid-cols-2">
        {PAID.map((id) => (
          <Label key={id} htmlFor={`trial-${id}`} className={optionClass(paid === id)}>
            <RadioGroupItem id={`trial-${id}`} value={id} />
            <span>
              <span className="font-medium">{PLANS[id].name}</span>
              <span className="mt-1 block text-muted-foreground">
                {count(PLANS[id].channels, "channel")}, {PLANS[id].articles === null ? "unlimited" : PLANS[id].articles} articles
                {PLANS[id].api && ", the Content API"}
              </span>
            </span>
          </Label>
        ))}
      </RadioGroup>

      <RadioGroup
        value={String(weeks)}
        onValueChange={(v) => setWeeks(Number(v))}
        aria-label="Length of the trial"
        className="mt-3 grid-cols-3"
      >
        {TRIALS.map((t) => (
          <Label key={t.weeks} htmlFor={`trial-weeks-${t.weeks}`} className={optionClass(weeks === t.weeks, t.card)}>
            <RadioGroupItem id={`trial-weeks-${t.weeks}`} value={String(t.weeks)} disabled={t.card} />
            <span>
              {weeksLabel(t.weeks)}
              {t.card && <span className="mt-1 block text-xs">Coming soon</span>}
            </span>
          </Label>
        ))}
      </RadioGroup>

      <p className="my-3 text-sm text-muted-foreground">{trialTerms(plan, weeks)}</p>
      <StartButton choice={{ plan: paid, weeks }} />
    </>
  );
}
