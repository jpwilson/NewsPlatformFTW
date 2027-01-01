import { useState, type ReactNode } from "react";
import { NavigationBar } from "@/components/navigation-bar";
import { PricingBackdrop } from "@/components/pricing/backdrop";
import { PeriodToggle, PlanCards, type Period } from "@/components/pricing/plan-cards";
import { ShopFront } from "@/components/pricing/shop-front";
import { TrialPicker } from "@/components/pricing/trial-picker";
import { FREE_ALLOWANCE, LIMITS_DATE } from "@/content/plan-text";
import { cn } from "@/lib/utils";
import { DEFAULT_TRIAL_WEEKS, PLANS } from "@shared/plans.js";

// /pricing: prices, limits, dates and trial lengths come from shared/plans.js. The page is
// also prerendered (scripts/lib/render-app-page.mjs), without the signed-in app around it:
// no session or query hooks here. Paid plans are arranged by email until cards work.
const mailto = (subject: string) =>
  `mailto:jeanpaulwilson@gmail.com?subject=${encodeURIComponent(`NewsPlatform: ${subject}`)}`;
const PLAN_MAILTO = mailto("a paid plan");

const WRAP = "mx-auto max-w-[1320px] px-5 lg:px-12";
const HEADING = "text-balance text-[clamp(36px,4.4vw,60px)] font-bold leading-[1.02] tracking-[-.045em]";

const BARS = [34, 48, 42, 66, 96];
const WAVE = [22, 40, 65, 38, 82, 55, 95, 60, 34, 74, 48, 88, 42, 66, 30, 52, 78, 44, 60, 26, 48, 70, 36, 54, 20];
const OPENING_HOURS = [
  ["Monday to Friday", "8 to 6"],
  ["Saturday", "9 to 4"],
  ["Sunday", "Closed"],
];

const ALWAYS_INCLUDED = [
  {
    title: "Pages search engines can read",
    text: "Every article has its own permanent address and structured news data, and is listed in our sitemap. Search engines that use IndexNow are told when you publish.",
  },
  {
    title: "Pages AI assistants can read",
    text: "Articles load as plain, readable pages, so AI tools can open them.",
  },
  { title: "Your own channel", text: "Name, description, images, subscribers and an RSS feed." },
  {
    title: "You stay in control",
    text: "You own what you write. Edit, unpublish or delete it at any time. No pop-up ads, and no ads that play sound.",
  },
];

function EveryPlan() {
  const caption = "mt-2 block text-[13px] text-muted-foreground";
  return (
    <section className="overflow-hidden bg-[#ea1a21] px-3 py-16 lg:px-6 lg:py-28">
      <div className="mx-auto max-w-[1240px] rounded-md bg-white px-5 py-8 text-[#0b0b0c] shadow-[0_50px_90px_rgba(80,0,5,.5)] dark:bg-card dark:text-card-foreground sm:px-10 lg:px-12 lg:py-11 lg:[transform:perspective(2200px)_rotateX(4deg)_rotateZ(-1.6deg)]">
        <h2 className="border-b-[6px] border-current pb-6 text-center font-display text-[clamp(44px,8.2vw,116px)] font-black leading-[.95] tracking-[-.035em]">
          Every plan includes
        </h2>
        <div className="mt-1 grid border-t border-current lg:grid-cols-[2fr_1fr]">
          <div className="pt-7 lg:border-r lg:border-r-border lg:pr-9">
            <h3 className="font-display text-[34px] font-extrabold leading-tight tracking-tight lg:text-[44px]">
              An editor built for news
            </h3>
            <p className="mt-2.5 max-w-[56ch] text-lg text-muted-foreground">
              Photos with captions, galleries, YouTube and Vimeo video, tables, charts, pull quotes and callout boxes.
            </p>
            <div aria-hidden="true" className="mt-6 grid gap-6 sm:grid-cols-[1.45fr_1fr]">
              <div>
                <ShopFront />
                <small className={caption}>A photo, with its caption.</small>
              </div>
              <div>
                <div className="flex h-28 items-end gap-2 border-b-2 border-current">
                  {BARS.map((height, i) => (
                    <i
                      key={i}
                      style={{ height: `${height}%` }}
                      className={cn("flex-1", i === BARS.length - 1 ? "bg-[#ea1a21]" : "bg-current")}
                    />
                  ))}
                </div>
                <small className={caption}>A chart.</small>
                <dl className="mt-4 text-sm">
                  {OPENING_HOURS.map(([day, hours]) => (
                    <div key={day} className="flex justify-between border-t border-border py-[7px]">
                      <dt>{day}</dt>
                      <dd className="font-bold">{hours}</dd>
                    </div>
                  ))}
                </dl>
                <small className={cn(caption, "mt-0")}>A table.</small>
              </div>
            </div>
          </div>
          <div className="mt-8 grid border-t border-border sm:grid-cols-2 sm:gap-9 lg:mt-0 lg:block lg:border-0 lg:pl-9">
            <article className="border-b border-border py-7 sm:border-0 lg:border-b">
              <img src="/og-share.jpg" alt="The NewsPlatform share card" width={1200} height={630} loading="lazy" className="mb-4 h-auto w-full rounded" />
              <h3 className="font-display text-[26px] font-extrabold leading-tight">Share cards</h3>
              <p className="mt-2.5 text-muted-foreground">
                Links show a picture and headline on X, Facebook and LinkedIn.
              </p>
            </article>
            <article className="py-7">
              <div aria-hidden="true" className="mb-4 flex h-14 items-center gap-1">
                {WAVE.map((height, i) => (
                  <i key={i} style={{ height: `${height}%` }} className={cn("flex-1 rounded-sm", i < 9 ? "bg-[#ea1a21]" : "bg-current")} />
                ))}
              </div>
              <h3 className="font-display text-[26px] font-extrabold leading-tight">Listen mode</h3>
              <p className="mt-2.5 text-muted-foreground">
                Readers can have your article read aloud in browsers that support it.
              </p>
            </article>
          </div>
        </div>
        <div className="grid border-t border-current sm:grid-cols-2 sm:gap-x-9 lg:mt-8 lg:grid-cols-4 lg:gap-x-0">
          {ALWAYS_INCLUDED.map(({ title, text }) => (
            <article
              key={title}
              className="border-b border-border py-6 last:border-b-0 sm:border-0 lg:border-l lg:px-6 lg:pb-0 lg:pt-7 lg:first:border-l-0 lg:first:pl-0 lg:last:pr-0"
            >
              <h3 className="font-display text-2xl font-extrabold leading-tight">{title}</h3>
              <p className="mt-2.5 text-muted-foreground">{text}</p>
            </article>
          ))}
        </div>
      </div>
    </section>
  );
}

type Cell = string | number | boolean;
const COLUMNS = [PLANS.free, PLANS.pro, PLANS.agency];
const COMPARISON: [feature: string, ...cells: Cell[]][] = [
  ["Channels", ...COLUMNS.map((p) => p.channels)],
  ["Published articles", ...COLUMNS.map((p) => p.articles ?? "Unlimited")],
  ["Subscribers", "Unlimited", "Unlimited", "Unlimited"],
  ["Full editor", true, true, true],
  ["Publishing API", ...COLUMNS.map((p) => p.api)],
  ["First-article check", false, true, true],
  ["Business badge", false, "soon", "soon"],
  ["Contact button", false, "soon", "soon"],
  ["Scheduling", false, "soon", "soon"],
  ["Estimated readers", false, "soon", "soon"],
  ["Help", "Email", "Email", "Within one business day"],
];

function CellValue({ value, onRed }: { value: Cell; onRed: boolean }) {
  if (value === true)
    return (
      <>
        <span className="sr-only">Yes</span>
        <span
          aria-hidden="true"
          className={cn(
            "inline-block h-[9px] w-4 -translate-y-0.5 -rotate-45 border-b-[3px] border-l-[3px]",
            onRed ? "border-white" : "border-[#ea1a21] dark:border-[#ff4a50]"
          )}
        />
      </>
    );
  if (value === false)
    return (
      <>
        <span className="sr-only">No</span>
        <span aria-hidden="true" className="inline-block h-0.5 w-3.5 bg-muted-foreground/60 align-middle" />
      </>
    );
  if (value === "soon")
    return (
      <span className={cn("rounded px-1.5 py-1 text-xs font-semibold leading-none", onRed ? "bg-[#8f0d12] text-white" : "bg-muted text-foreground/80")}>
        soon
      </span>
    );
  return <>{value}</>;
}

function Comparison() {
  return (
    <section id="compare" className="scroll-mt-16 bg-background text-foreground">
      <div className={cn(WRAP, "py-20 lg:py-28")}>
        <h2 className={HEADING}>Compare the plans</h2>
        <table className="mt-8 w-full table-fixed border-separate border-spacing-0 text-[13px] sm:text-base lg:mt-11">
          <colgroup>
            <col className="w-[30%]" />
            <col span={3} />
          </colgroup>
          <thead>
            <tr className="text-[15px] sm:text-xl">
              <td />
              {COLUMNS.map((plan) => (
                <th
                  key={plan.name}
                  scope="col"
                  className={cn("px-1 py-4 font-bold tracking-tight sm:px-4", plan === PLANS.pro && "rounded-t-xl bg-[#ea1a21] text-white")}
                >
                  {plan.name}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {COMPARISON.map(([feature, ...cells], row) => {
              const last = row === COMPARISON.length - 1;
              return (
                <tr key={feature}>
                  <th scope="row" className="border-b border-border py-3.5 pr-1 text-left font-medium leading-snug">
                    {feature}
                  </th>
                  {cells.map((value, i) => {
                    const onRed = COLUMNS[i] === PLANS.pro;
                    return (
                      <td
                        key={i}
                        className={cn(
                          "border-b px-1 py-3.5 text-center leading-snug sm:px-4",
                          onRed ? "border-white/25 bg-[#ea1a21] font-semibold text-white" : "border-border",
                          onRed && last && "rounded-b-xl border-transparent"
                        )}
                      >
                        <CellValue value={value} onRed={onRed} />
                      </td>
                    );
                  })}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </section>
  );
}

function FrontPage() {
  return (
    <section id="front" className="scroll-mt-16 overflow-hidden bg-[#ea1a21] text-white">
      <div className={cn(WRAP, "grid items-center gap-12 py-20 lg:grid-cols-[1fr_minmax(0,540px)] lg:gap-20 lg:py-24")}>
        <div>
          <h2 className="text-balance text-[clamp(42px,5.4vw,76px)] font-bold leading-[.98] tracking-[-.045em]">
            Take the front page.
          </h2>
          <p className="mb-8 mt-6 max-w-[30em] text-lg font-medium">
            Your article as the top story, labelled “Sponsored”. We approve each one first. Otherwise, the front page
            shows only channels we’ve reviewed.
          </p>
          <a
            href={mailto("a front-page feature")}
            className="inline-block rounded-md bg-[#0b0b0c] px-5 py-3.5 font-bold text-white hover:bg-[#36363b] focus-visible:outline focus-visible:outline-[3px] focus-visible:outline-offset-[3px] focus-visible:outline-white"
          >
            Ask about a feature
          </a>
        </div>
        <div
          aria-hidden="true"
          className="rotate-2 rounded-lg bg-white px-6 pb-7 pt-6 text-[#0b0b0c] shadow-[0_36px_70px_rgba(70,0,4,.45)] dark:bg-card dark:text-card-foreground"
        >
          <span className="inline-block rounded bg-[#0b0b0c] px-2.5 py-1 text-sm font-bold text-white">Sponsored</span>
          <strong className="mb-5 mt-4 block font-display text-[clamp(34px,4vw,52px)] font-black leading-[1.02] tracking-tight">
            Your headline goes right here.
          </strong>
          <ShopFront />
        </div>
      </div>
    </section>
  );
}

const QUESTIONS: [question: string, answer: ReactNode][] = [
  ["When do the limits start?", `${LIMITS_DATE}. Until then, you can publish as you do now.`],
  [
    "What happens to what I’ve already published?",
    `It all stays online, including articles on extra channels. From ${LIMITS_DATE}, you need a paid plan to go past ${FREE_ALLOWANCE}. On Free, you choose which channel stays active, and you can change it at any time. If you don’t choose, it’s the one you posted on most recently.`,
  ],
  [
    `What counts towards the ${PLANS.free.articles}?`,
    "Articles that are published now. Drafts don’t count. If you delete or unpublish one, you can publish another.",
  ],
  [
    "How does the free trial work?",
    `Choose 1 or 2 weeks of ${PLANS.pro.name} or ${PLANS.agency.name}. You don’t need a card, and nothing is charged. If you start before ${LIMITS_DATE}, the days count from that date. When the trial ends you choose a plan, or go back to Free: everything you’ve published stays online, and you choose one channel to keep posting on. A 4-week trial, which will need a card, is coming soon.`,
  ],
  [
    "How do I start a paid plan?",
    <>
      <a href={PLAN_MAILTO} className="font-semibold text-foreground underline underline-offset-2">Email us</a> and say
      which plan you want. We arrange it with you by email; you can’t pay by card on the site yet.
    </>,
  ],
  ["Can I pay for just a week?", "Yes. Weekly suits a launch or an event. Monthly costs less if you stay."],
  [
    "Can I cancel?",
    "Yes, at any time. Just email us. Your plan runs to the end of the time you’ve paid for, and your articles stay online.",
  ],
  ["Do readers pay?", "No. Reading is free, and so is subscribing to a channel."],
  [
    "Will links in my article raise my Google ranking?",
    "No. Links to other sites are tagged so they don’t pass ranking.",
  ],
  ["How many people will see my article?", "We can’t promise a number."],
  [
    "Can you turn an article down?",
    "Yes. We can remove anything that breaks our terms, and we choose which articles can be featured.",
  ],
];

function Questions() {
  return (
    <section className="bg-background text-foreground">
      <div className={cn(WRAP, "grid gap-10 py-20 lg:grid-cols-[340px_1fr] lg:gap-16 lg:py-28")}>
        <h2 className={HEADING}>Before you publish</h2>
        <div className="border-b border-border">
          {QUESTIONS.map(([question, answer], i) => (
            <details key={question} open={i === 0} className="group border-t border-border">
              <summary className="flex cursor-pointer list-none items-start justify-between gap-5 py-5 text-lg font-bold tracking-tight [&::-webkit-details-marker]:hidden">
                {question}
                <span aria-hidden="true" className="text-2xl leading-none text-[#ea1a21] dark:text-[#ff4a50]">
                  <span className="group-open:hidden">+</span>
                  <span className="hidden group-open:inline">–</span>
                </span>
              </summary>
              <p className="-mt-2 max-w-[64ch] pb-6 text-muted-foreground">{answer}</p>
            </details>
          ))}
        </div>
      </div>
    </section>
  );
}

export default function PricingPage() {
  const [period, setPeriod] = useState<Period>("year");
  const [weeks, setWeeks] = useState(DEFAULT_TRIAL_WEEKS);

  return (
    <div className="min-h-screen bg-background">
      <NavigationBar />
      {/* The stage is black in both themes: it is the brand picture, like the share card. */}
      <div className="relative isolate overflow-hidden bg-black text-white">
        <PricingBackdrop />
        <div className={cn(WRAP, "pb-9 pt-11 text-center lg:pb-16")}>
          <h1 className="text-balance text-[clamp(40px,4.75vw,68px)] font-bold leading-[1.02] tracking-[-.045em] [text-shadow:0_2px_30px_rgba(0,0,0,.55)]">
            Your business has news. Publish it.
          </h1>
          <p className="mb-6 mt-3.5 text-lg font-medium [text-shadow:0_1px_14px_rgba(0,0,0,.8)]">
            Start free. Move to Pro when you publish regularly.
          </p>
          <PeriodToggle period={period} onChange={setPeriod} />
        </div>
        <PlanCards period={period} weeks={weeks} />
        <div className={cn(WRAP, "space-y-2 pb-14 text-center font-medium")}>
          <p>
            Limits start {LIMITS_DATE}. Everything you’ve already published stays online.{" "}
            <a href="#compare" className="font-bold underline underline-offset-2">Compare every feature</a>
          </p>
          <p>
            Ready for a paid plan?{" "}
            <a href={PLAN_MAILTO} className="font-bold underline underline-offset-2">Email us</a> and we’ll arrange it.
          </p>
        </div>
      </div>
      <TrialPicker weeks={weeks} onChange={setWeeks} />
      <EveryPlan />
      <Comparison />
      <FrontPage />
      <Questions />
    </div>
  );
}
