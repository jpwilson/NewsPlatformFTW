/**
 * The plans in words, for the public pages: every number, price and date comes from
 * shared/plans.js. A relative import, so `tsx` can run the prerender scripts directly.
 */
import { LIMITS_START, PLANS } from "../../../shared/plans.js";

/** Where the start of the limits is a calendar day: midnight there. */
export const LIMITS_TIME_ZONE = "America/Chicago";

/** "1 February 2027" */
export const LIMITS_DATE = new Date(LIMITS_START).toLocaleDateString("en-GB", {
  day: "numeric",
  month: "long",
  year: "numeric",
  timeZone: LIMITS_TIME_ZONE,
});

const count = (n: number, noun: string) => `${n} ${noun}${n === 1 ? "" : "s"}`;

/** "1 channel and 10 published articles" */
export const FREE_ALLOWANCE = `${count(PLANS.free.channels, "channel")} and ${PLANS.free.articles} published articles`;

export const PRICING_LINK = '<a href="/pricing">Pricing</a>';

/** The Free limits and when they start, as sentences that follow "publishing is free to start". */
export const FREE_LIMITS = `From ${LIMITS_DATE}, the Free plan covers ${FREE_ALLOWANCE} at a time. There are no limits before then, and everything already published stays online after it.`;

/** Who can publish through the API, and from when. */
export const API_PLANS = `From ${LIMITS_DATE}, publishing through the API needs the ${PLANS.pro.name} or ${PLANS.agency.name} plan`;
