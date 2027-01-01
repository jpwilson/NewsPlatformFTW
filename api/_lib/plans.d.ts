/** Types for plans.js. */
import type { PlanState, PlanErrorCode, PlanId } from "../../shared/plans.js";

export interface Refusal {
  status: number;
  code: PlanErrorCode;
  error: string;
}
export declare const EXEMPT_USER_IDS: Set<number>;
export declare function limitsStart(): Date | null;
export declare function limitsActive(now?: Date): boolean;
export declare function effectivePlan(row: any, now?: Date): Pick<PlanState, "plan" | "source" | "endsAt">;
export declare function getPlanState(sb: any, userId: number, now?: Date): Promise<PlanState>;
export declare function checkAllowed(
  sb: any,
  userId: number,
  action: "create_channel" | "publish" | "use_api",
  opts?: { channelId?: number },
  now?: Date
): Promise<Refusal | null>;
export declare function settlePublish(sb: any, userId: number, article: any, now?: Date): Promise<any>;
export declare function settleChannel(sb: any, userId: number, channelId: number, now?: Date): Promise<boolean>;
export declare function setAccountPlan(
  sb: any,
  userId: number,
  plan: { plan: PlanId; source: "manual" | "stripe"; endsAt?: string | null; note?: string | null; actor?: string | null }
): Promise<any>;
export declare function startTrial(sb: any, userId: number, plan: "pro" | "agency", weeks: number, now?: Date): Promise<Refusal | null>;
export declare function registerPlanRoutes(
  app: unknown,
  deps: {
    supabase: any;
    authenticateUser: (req: any) => Promise<{ userId?: number; error?: string }>;
    getSupabaseUid: (req: any) => Promise<string | null>;
    isAdminUser: (uid: string) => Promise<boolean>;
  }
): void;
