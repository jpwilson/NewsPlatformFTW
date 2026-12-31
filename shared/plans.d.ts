export type PlanId = "free" | "pro" | "agency";
export type PaidPlanId = Exclude<PlanId, "free">;
export interface Plan {
  name: string;
  channels: number;
  /** Published at the same time; null = no limit. */
  articles: number | null;
  api: boolean;
  price: { week: number; month: number; year: number };
}
export declare const PLANS: Record<PlanId, Plan>;
export declare const LIMITS_START: string;
export declare const TRIALS: { weeks: number; card: boolean }[];
export declare const DEFAULT_TRIAL_WEEKS: number;
export declare const TRIAL_CHOICE_KEY: string;
export declare function trialEnd(weeks: number, now?: Date, limitsStart?: Date | null): Date;

/** Body of GET /api/user/plan, and `state` in the answers of the plan endpoints. */
export interface PlanState {
  plan: PlanId;
  source: "none" | "trial" | "manual" | "stripe";
  /** ISO date, or null for no end. */
  endsAt: string | null;
  limits: { channels: number | null; articles: number | null; api: boolean };
  usage: { channels: number; articles: number };
  /** The one channel a Free account over its channel limit can post on. null when all can be used. */
  activeChannelId: number | null;
  /** True when the owner chose it; false when it is the one posted on last. */
  activeChannelChosen: boolean;
  trialUsed: boolean;
  /** Never limited (the owner's accounts). Show no plan notices. */
  exempt: boolean;
  /** ISO date the limits start, or null when they are switched off. */
  limitsStartAt: string | null;
  limitsActive: boolean;
}
export type PlanErrorCode =
  | "plan_channel_limit"
  | "plan_article_limit"
  | "plan_inactive_channel"
  | "plan_api_required"
  | "card_required"
  | "trial_used"
  | "plan_active"
  | "plans_unavailable";
