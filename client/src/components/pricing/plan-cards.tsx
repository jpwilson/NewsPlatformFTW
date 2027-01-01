import type { ReactNode } from "react";
import { Link } from "wouter";
import { cn } from "@/lib/utils";
import { PLANS, TRIAL_CHOICE_KEY } from "@shared/plans.js";
import type { PaidPlanId, PlanId } from "@shared/plans.js";
import { weeksLabel } from "./trial-picker";

export type Period = "week" | "month" | "year";

const paid = [PLANS.pro, PLANS.agency];
/** The smaller of the two yearly savings, so "Save" is true of both plans. */
const YEARLY_SAVING = Math.floor(Math.min(...paid.map((p) => 1 - p.price.year / (p.price.month * 12))) * 100);

const PERIODS: { id: Period; label: string }[] = [
  { id: "week", label: "Weekly" },
  { id: "month", label: "Monthly" },
  { id: "year", label: "Yearly" },
];

export function PeriodToggle({ period, onChange }: { period: Period; onChange: (period: Period) => void }) {
  return (
    <fieldset className="mx-auto w-full max-w-md sm:w-fit">
      <legend className="sr-only">Billing period</legend>
      <div className="flex rounded-xl bg-[#0b0b0c] p-[5px] shadow-[0_0_0_1px_rgba(255,255,255,.22),0_12px_40px_rgba(0,0,0,.5)]">
        {PERIODS.map(({ id, label }) => (
          <label key={id} className={cn("relative cursor-pointer text-center", id === "year" ? "flex-[1.75]" : "flex-1")}>
            <input
              type="radio"
              name="billing-period"
              value={id}
              checked={period === id}
              onChange={() => onChange(id)}
              className="peer sr-only"
            />
            <span className="block whitespace-nowrap rounded-lg px-1 py-[11px] text-[15px] font-semibold text-[#d6d6db] transition-colors hover:text-white peer-checked:bg-white peer-checked:text-[#0b0b0c] peer-focus-visible:outline peer-focus-visible:outline-[3px] peer-focus-visible:outline-offset-2 peer-focus-visible:outline-white motion-reduce:transition-none sm:px-6 sm:text-base">
              {label}
              {id === "year" && (
                <b className={cn("ml-1.5 text-xs font-bold sm:text-sm", period === id ? "text-[#c20f16]" : "text-[#ff6b70]")}>
                  Save {YEARLY_SAVING}%
                </b>
              )}
            </span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}

/** What the card shows for a plan and billing period. A year is shown per month. */
function priceOf(plan: PlanId, period: Period) {
  const { price } = PLANS[plan];
  if (price.month === 0) return { amount: 0, unit: "", was: null, bill: "" };
  if (period !== "year") return { amount: price[period], unit: `a ${period}`, was: null, bill: "" };
  return { amount: price.year / 12, unit: "a month", was: price.month, bill: `Billed $${price.year} a year` };
}

function Price({ plan, period }: { plan: PlanId; period: Period }) {
  const { amount, unit, was, bill } = priceOf(plan, period);
  const red = plan === "pro";
  const quiet = red ? "text-white" : "text-[#55555c] dark:text-[#b4b4ba]";
  return (
    <div>
      <p className={cn("mt-5 flex items-baseline whitespace-nowrap font-medium leading-none", quiet)}>
        <span className={cn("mr-0.5 self-start pt-1", red ? "text-4xl" : "text-3xl")}>$</span>
        <b
          className={cn(
            "mr-2 font-bold tabular-nums tracking-[-.055em]",
            red ? "text-[64px] lg:text-[76px]" : "text-[60px] text-[#0b0b0c] dark:text-white lg:text-[64px]"
          )}
        >
          {amount}
        </b>
        {unit}
        {was !== null && (
          <s className="ml-auto text-xl">
            <span className="sr-only">Paid monthly: </span>${was}
          </s>
        )}
      </p>
      <p className={cn("mb-4 mt-1.5 min-h-6 text-[15px]", quiet)}>{bill}</p>
    </div>
  );
}

/** Leaves the choice for the signed-in screens; the trial itself starts on /profile. */
function rememberTrial(plan: PaidPlanId, weeks: number) {
  try {
    localStorage.setItem(TRIAL_CHOICE_KEY, JSON.stringify({ plan, weeks }));
  } catch {
    // Storage is blocked: the choice can still be made on /profile.
  }
}

interface CardProps {
  plan: PlanId;
  who: string;
  lead: string;
  items: ReactNode[];
  period: Period;
  weeks: number;
  soon?: string;
}

function PlanCard({ plan, who, lead, items, period, weeks, soon }: CardProps) {
  const red = plan === "pro";
  const { name } = PLANS[plan];
  const quiet = red ? "text-white" : "text-[#55555c] dark:text-[#b4b4ba]";
  const button = cn(
    "block rounded-md px-3 py-[15px] text-center text-[17px] font-bold transition-colors focus-visible:outline focus-visible:outline-[3px] focus-visible:outline-offset-[3px] motion-reduce:transition-none",
    red
      ? "bg-white text-[#0b0b0c] hover:bg-[#ffe3e4] focus-visible:outline-white"
      : "bg-[#0b0b0c] text-white hover:bg-[#36363b] focus-visible:outline-[#ea1a21] dark:bg-white dark:text-[#0b0b0c] dark:hover:bg-[#dedee2]"
  );
  return (
    <section
      aria-labelledby={`plan-${plan}`}
      className={cn(
        "group relative transition-transform duration-500 ease-out motion-reduce:transition-none",
        plan === "free" &&
          "lg:origin-bottom-right lg:[transform:translateX(10px)_rotateY(20deg)] lg:focus-within:[transform:translateX(-14px)] lg:hover:[transform:translateX(-14px)]",
        plan === "agency" &&
          "lg:origin-bottom-left lg:[transform:translateX(-10px)_rotateY(-20deg)] lg:focus-within:[transform:translateX(14px)] lg:hover:[transform:translateX(14px)]",
        red && "z-10 lg:origin-bottom lg:[transform:translateZ(56px)]"
      )}
    >
      <div
        className={cn(
          "rounded-[14px] px-6 py-7 transition-shadow duration-300 motion-reduce:transition-none lg:[-webkit-box-reflect:below_5px_linear-gradient(transparent_74%,rgba(0,0,0,.3))]",
          red
            ? "bg-[linear-gradient(170deg,#ea1a21_0,#dc161d_40%,#c90f17_100%)] text-white shadow-[0_0_0_2px_#ff7a7f,0_0_56px_rgba(255,26,36,.9)] lg:px-8 lg:py-9"
            : "bg-white text-[#0b0b0c] shadow-[0_0_0_2px_#ff3a41,0_0_44px_rgba(255,32,42,.7)] group-hover:shadow-[0_0_0_2px_#ff3a41,0_0_90px_rgba(255,32,42,.95)] dark:bg-[#17171a] dark:text-white lg:min-h-[590px] lg:px-7",
          plan === "free" && "lg:pr-10",
          plan === "agency" && "lg:pl-11"
        )}
      >
        <h2 id={`plan-${plan}`} className={cn("font-bold leading-tight tracking-tight", red ? "text-[38px]" : "text-[30px]")}>
          {name}
        </h2>
        <p className={cn("mt-1", quiet, red && "font-medium")}>{who}</p>
        <Price plan={plan} period={period} />
        {plan === "free" ? (
          <Link href="/channels/new" className={button}>
            Start free
          </Link>
        ) : (
          <Link href="/profile" onClick={() => rememberTrial(plan, weeks)} className={button}>
            Try {name} free for {weeksLabel(weeks)}
          </Link>
        )}
        <p className={cn("mt-2.5 text-center text-sm", quiet)}>
          {plan === "free" ? (
            "Free for as long as you like"
          ) : (
            <>
              No card needed.{" "}
              <a href="#trial" className="font-semibold underline underline-offset-2">
                Change the length
              </a>
            </>
          )}
        </p>
        <p className="mb-1 mt-4 font-bold">{lead}</p>
        <ul className={cn(red && "text-[17px] font-medium")}>
          {items.map((item, i) => (
            <li
              key={i}
              className={cn(
                "relative py-[7px] pl-7 leading-snug before:absolute before:left-0.5 before:top-[12px] before:h-[7px] before:w-[13px] before:-rotate-45 before:border-b-[2.5px] before:border-l-[2.5px] before:content-['']",
                red ? "before:border-white" : "before:border-[#ea1a21] dark:before:border-[#ff4a50]"
              )}
            >
              {item}
            </li>
          ))}
        </ul>
        {soon && (
          <p className="mt-3 border-t border-white/45 pt-3 text-sm leading-relaxed">
            <b>Coming soon:</b> {soon}
          </p>
        )}
      </div>
    </section>
  );
}

export function PlanCards({ period, weeks }: { period: Period; weeks: number }) {
  const { free, pro, agency } = PLANS;
  return (
    <div className="mx-auto grid max-w-[560px] gap-8 px-5 pb-14 lg:max-w-[1300px] lg:grid-cols-[1fr_1.14fr_1fr] lg:items-end lg:gap-0 lg:px-12 lg:pb-40 lg:[perspective:1500px]">
      <PlanCard
        plan="free"
        who="For trying it out"
        lead="What you get:"
        period={period}
        weeks={weeks}
        items={[
          <><b>{free.channels}</b> channel</>,
          <><b>{free.articles}</b> published articles at a time</>,
          "Unlimited subscribers",
          "Full editor: photos, galleries, video, tables and charts",
          "Listed in search, and on topic pages when you pick a topic",
        ]}
      />
      <PlanCard
        plan="pro"
        who="For a business that publishes regularly"
        lead={`Everything in ${free.name}, plus:`}
        period={period}
        weeks={weeks}
        items={[
          <><b>{pro.channels}</b> channels</>,
          <><b>Unlimited</b> articles</>,
          "Publish from your own website or tools with our API",
          "A personal check of your first article: headline, photos and layout",
        ]}
        soon="business badge, contact button, scheduling and estimated readers."
      />
      <PlanCard
        plan="agency"
        who="For publishing on behalf of clients"
        lead={`Everything in ${pro.name}, plus:`}
        period={period}
        weeks={weeks}
        items={[
          <><b>{agency.channels}</b> channels, one for each client</>,
          "Priority help: a reply within one business day",
        ]}
      />
    </div>
  );
}
