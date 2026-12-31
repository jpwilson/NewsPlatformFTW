/**
 * Plans, limits, prices and dates: the one place they are set. Read by the
 * API (api/_lib/plans.js), the pricing page and the signed-in screens, so
 * the page cannot promise something the server does not do.
 *
 * Plain ESM with no imports (bundled into api/index.ts and the client).
 * Types: plans.d.ts.
 */

/** `articles`: published at the same time. null = no limit. */
export const PLANS = {
  free: { name: "Free", channels: 1, articles: 10, api: false, price: { week: 0, month: 0, year: 0 } },
  pro: { name: "Pro", channels: 5, articles: null, api: true, price: { week: 5, month: 19, year: 180 } },
  agency: { name: "Agency", channels: 20, articles: null, api: true, price: { week: 12, month: 49, year: 468 } },
};

/** The limits apply from here on: midnight US Central, 1 February 2027. */
export const LIMITS_START = "2027-02-01T06:00:00Z";

/** Trial lengths in weeks. A length that needs a card opens when card payments work. */
export const TRIALS = [
  { weeks: 1, card: false },
  { weeks: 2, card: false },
  { weeks: 4, card: true },
];
export const DEFAULT_TRIAL_WEEKS = 2;

/** Where the pricing page leaves { plan, weeks } for after sign-in (localStorage). */
export const TRIAL_CHOICE_KEY = "np_trial_choice";

/** When a trial taken at `now` ends. Its days count from the start of the limits: before it nobody is limited. */
export function trialEnd(weeks, now = new Date(), limitsStart = new Date(LIMITS_START)) {
  const from = Math.max(now.getTime(), limitsStart ? limitsStart.getTime() : 0);
  return new Date(from + weeks * 7 * 24 * 3600 * 1000);
}
