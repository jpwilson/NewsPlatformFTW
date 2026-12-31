/**
 * What an account may do on its plan. Numbers and dates: shared/plans.js.
 *
 * - A plan is a row in account_plans; no row is Free. Its end date is compared
 *   on every request, so nothing has to run when a plan or trial ends.
 * - Before the limits start, publishing and the API are open to everyone.
 * - The owner's accounts are never limited, and are recognised before any
 *   database read.
 * - A failed read allows the action and is logged: a database fault, or the
 *   table not existing yet, must never stop publishing.
 * - Only new posts are limited. Nothing here unpublishes, deletes or blocks
 *   editing.
 */

import { LIMITS_START, PLANS, TRIALS, trialEnd } from "../../shared/plans.js";

/** The owner's own accounts and publishing agents: 1, 3 and 18-27. */
export const EXEMPT_USER_IDS = new Set([1, 3, 18, 19, 20, 21, 22, 23, 24, 25, 26, 27]);

/** Channels anyone could make before the limits; still the cap until they start. */
const CHANNELS_BEFORE_LIMITS = 10;

const COLUMNS = "user_id, plan, source, ends_at, trial_started_at, trial_weeks, active_channel_id, note";

/** When the limits start, or null when switched off. PLAN_LIMITS_START: a date or "off". */
export function limitsStart() {
  const set = (process.env.PLAN_LIMITS_START || "").trim();
  if (set.toLowerCase() === "off") return null;
  const date = new Date(set || LIMITS_START);
  return Number.isNaN(date.getTime()) ? new Date(LIMITS_START) : date;
}

export function limitsActive(now = new Date()) {
  const start = limitsStart();
  return !!start && now >= start;
}

/** The plan a row gives at `now`. */
export function effectivePlan(row, now = new Date()) {
  const ended = !!row?.ends_at && new Date(row.ends_at) <= now;
  if (!row || row.plan === "free" || !PLANS[row.plan] || ended) return { plan: "free", source: "none", endsAt: null };
  return { plan: row.plan, source: row.source, endsAt: row.ends_at || null };
}

const must = ({ data, error }) => {
  if (error) throw new Error(error.message || "database error");
  return data;
};

const readRow = async (sb, userId) =>
  must(await sb.from("account_plans").select(COLUMNS).eq("user_id", userId).maybeSingle());

const readChannelIds = async (sb, userId) =>
  must(await sb.from("channels").select("id").eq("user_id", userId).order("id", { ascending: true })).map((c) => c.id);

async function countPublished(sb, userId) {
  const { count, error } = await sb
    .from("articles")
    .select("id", { count: "exact", head: true })
    .eq("user_id", userId)
    .eq("published", true);
  if (error || count === null) throw new Error(error?.message || "could not count articles");
  return count;
}

/** The one channel a Free account with several can post on: chosen, else posted on last, else the first. */
async function activeChannel(sb, userId, row, channelIds) {
  if (channelIds.length <= PLANS.free.channels) return { id: null, chosen: false };
  if (row?.active_channel_id && channelIds.includes(row.active_channel_id)) return { id: row.active_channel_id, chosen: true };
  const last = must(
    await sb.from("articles").select("channel_id").eq("user_id", userId).eq("published", true).order("created_at", { ascending: false }).limit(1)
  )[0];
  return { id: channelIds.includes(last?.channel_id) ? last.channel_id : channelIds[0], chosen: false };
}

/** Everything the signed-in screens need (PlanState in shared/plans.d.ts). Throws when it cannot be read. */
export async function getPlanState(sb, userId, now = new Date()) {
  const exempt = EXEMPT_USER_IDS.has(userId);
  const [row, channelIds, articles] = await Promise.all([
    exempt ? null : readRow(sb, userId),
    readChannelIds(sb, userId),
    countPublished(sb, userId),
  ]);
  const current = exempt ? { plan: "agency", source: "manual", endsAt: null } : effectivePlan(row, now);
  const active = current.plan === "free" ? await activeChannel(sb, userId, row, channelIds) : { id: null, chosen: false };
  const { channels, articles: articleLimit, api } = PLANS[current.plan];
  return {
    ...current,
    limits: { channels: exempt ? null : channels, articles: articleLimit, api },
    usage: { channels: channelIds.length, articles },
    activeChannelId: active.id,
    activeChannelChosen: active.chosen,
    trialUsed: !!row?.trial_started_at,
    exempt,
    limitsStartAt: limitsStart()?.toISOString() ?? null,
    limitsActive: limitsActive(now),
  };
}

const refuse = (code, error) => ({ status: 403, code, error });
const SEE = "See the plans at newsplatform.org/pricing.";

async function check(sb, userId, action, { channelId } = {}, now) {
  const active = limitsActive(now);
  if (action !== "create_channel" && !active) return null;

  const row = await readRow(sb, userId);
  const { plan } = effectivePlan(row, now);
  const { name, channels, articles, api } = PLANS[plan];

  if (action === "use_api") {
    return api ? null : refuse("plan_api_required", `The publishing API is part of Pro and Agency. Your key is kept and works again on either plan. ${SEE}`);
  }

  const channelIds = await readChannelIds(sb, userId);
  if (action === "create_channel") {
    const max = active ? channels : Math.max(channels, CHANNELS_BEFORE_LIMITS);
    if (channelIds.length < max) return null;
    return refuse(
      "plan_channel_limit",
      active ? `${name} includes ${max} channel${max === 1 ? "" : "s"}. ${SEE}` : `You can have up to ${max} channels.`
    );
  }

  // publish: only Free has a limit.
  if (articles === null) return null;
  const allowed = await activeChannel(sb, userId, row, channelIds);
  if (allowed.id !== null && allowed.id !== Number(channelId)) {
    return refuse("plan_inactive_channel", `On ${name} you can post on one channel, and this isn't the one you're using now. Change it on your profile, or see the plans at newsplatform.org/pricing.`);
  }
  if ((await countPublished(sb, userId)) >= articles) {
    return refuse("plan_article_limit", `${name} includes ${articles} published articles, and you have reached that. Save this as a draft, unpublish another article, or see the plans at newsplatform.org/pricing.`);
  }
  return null;
}

/**
 * null when allowed, else { status, code, error } to send as is.
 * @param {"create_channel" | "publish" | "use_api"} action
 */
export async function checkAllowed(sb, userId, action, opts = {}, now = new Date()) {
  if (EXEMPT_USER_IDS.has(userId)) return null;
  try {
    return await check(sb, userId, action, opts, now);
  } catch (error) {
    console.error(`[plans] could not check ${action} for user ${userId}; allowed:`, error?.message);
    return null;
  }
}

/**
 * After an article was published: two requests at the same moment can both
 * pass checkAllowed. If that put the account over, this one goes back to a
 * draft. Returns the row as it now stands.
 */
export async function settlePublish(sb, userId, article, now = new Date()) {
  if (!article?.published || EXEMPT_USER_IDS.has(userId) || !limitsActive(now)) return article;
  try {
    const { articles } = PLANS[effectivePlan(await readRow(sb, userId), now).plan];
    if (articles === null || (await countPublished(sb, userId)) <= articles) return article;
    return must(await sb.from("articles").update({ published: false, status: "draft" }).eq("id", article.id).select().single());
  } catch (error) {
    console.error(`[plans] could not settle article ${article.id}:`, error?.message);
    return article;
  }
}

/** The same for a channel just created: true when it was one too many and has been removed again. */
export async function settleChannel(sb, userId, channelId, now = new Date()) {
  if (EXEMPT_USER_IDS.has(userId)) return false;
  try {
    const { channels } = PLANS[effectivePlan(await readRow(sb, userId), now).plan];
    const max = limitsActive(now) ? channels : Math.max(channels, CHANNELS_BEFORE_LIMITS);
    if ((await readChannelIds(sb, userId)).indexOf(channelId) < max) return false;
    must(await sb.from("channels").delete().eq("id", channelId).eq("user_id", userId).select("id"));
    return true;
  } catch (error) {
    console.error(`[plans] could not settle channel ${channelId}:`, error?.message);
    return false;
  }
}

/**
 * Sets an account's plan. The only writer of paid plans: Admin uses it now,
 * the Stripe webhook will. Trial history and the chosen channel are kept.
 */
export async function setAccountPlan(sb, userId, { plan, source, endsAt = null, note = null, actor = null }) {
  const free = plan === "free";
  return must(
    await sb
      .from("account_plans")
      .upsert(
        {
          user_id: userId,
          plan,
          source: free ? "none" : source,
          ends_at: free ? null : endsAt,
          note,
          updated_by: actor,
          updated_at: new Date().toISOString(),
        },
        { onConflict: "user_id" }
      )
      .select(COLUMNS)
      .single()
  );
}

/** Makes sure the account has a row, without touching one that exists. */
const ensureRow = async (sb, userId) =>
  must(await sb.from("account_plans").upsert({ user_id: userId, plan: "free", source: "none" }, { onConflict: "user_id", ignoreDuplicates: true }));

/** Starts the account's one trial. null on success, else the refusal. */
export async function startTrial(sb, userId, plan, weeks, now = new Date()) {
  const planActive = { status: 409, code: "plan_active", error: "Your account already has a plan." };
  if (EXEMPT_USER_IDS.has(userId)) return planActive;
  await ensureRow(sb, userId);
  // One conditional write, so two clicks cannot start two trials.
  const started = must(
    await sb
      .from("account_plans")
      .update({
        plan,
        source: "trial",
        ends_at: trialEnd(weeks, now, limitsStart()).toISOString(),
        trial_started_at: now.toISOString(),
        trial_weeks: weeks,
        updated_at: now.toISOString(),
      })
      .eq("user_id", userId)
      .is("trial_started_at", null)
      .or(`plan.eq.free,ends_at.lte.${now.toISOString()}`)
      .select("user_id")
  );
  if (started.length) return null;
  const row = await readRow(sb, userId);
  if (row?.trial_started_at) return { status: 409, code: "trial_used", error: "You have already used your free trial." };
  return planActive;
}

/* --------------------------------------------------------------- routes */

export function registerPlanRoutes(app, { supabase, authenticateUser, getSupabaseUid, isAdminUser }) {
  const send = (res, { status, code, error }) => res.status(status).json({ error, code });
  const unavailable = (res, where, error) => {
    console.error(`[plans] ${where}:`, error?.message);
    return send(res, { status: 503, code: "plans_unavailable", error: "Plans are not available right now. Please try again later." });
  };
  const invalid = (res, error) => send(res, { status: 400, code: "validation_failed", error });

  /** The caller's user id, or null after answering 401. */
  const signedIn = async (req, res) => {
    res.setHeader("Cache-Control", "private, no-store");
    const { userId, error } = await authenticateUser(req);
    if (userId) return userId;
    res.status(401).json({ error: error || "Authentication required", code: "unauthorized" });
    return null;
  };
  /** The admin's auth uid, or null after answering 403. */
  const admin = async (req, res) => {
    res.setHeader("Cache-Control", "private, no-store");
    const uid = await getSupabaseUid(req);
    if (uid && (await isAdminUser(uid))) return uid;
    res.status(403).json({ error: "Admin access required" });
    return null;
  };

  app.get("/api/user/plan", async (req, res) => {
    try {
      const userId = await signedIn(req, res);
      if (userId) res.json(await getPlanState(supabase, userId));
    } catch (error) {
      unavailable(res, "GET plan", error);
    }
  });

  app.post("/api/user/trial", async (req, res) => {
    try {
      const userId = await signedIn(req, res);
      if (!userId) return;
      const { plan, weeks } = req.body || {};
      if (plan !== "pro" && plan !== "agency") return invalid(res, "Choose Pro or Agency.");
      const length = TRIALS.find((t) => t.weeks === weeks);
      if (!length) return invalid(res, "Choose one of the trial lengths on the pricing page.");
      if (length.card) {
        return send(res, { status: 400, code: "card_required", error: `The ${weeks}-week trial needs a card and is not open yet.` });
      }
      const refused = await startTrial(supabase, userId, plan, weeks);
      if (refused) return send(res, refused);
      res.status(201).json({ state: await getPlanState(supabase, userId) });
    } catch (error) {
      unavailable(res, "POST trial", error);
    }
  });

  app.put("/api/user/active-channel", async (req, res) => {
    try {
      const userId = await signedIn(req, res);
      if (!userId) return;
      const channelId = req.body?.channelId;
      if (!Number.isInteger(channelId) || !(await readChannelIds(supabase, userId)).includes(channelId)) {
        return send(res, { status: 404, code: "channel_not_found", error: "Channel not found" });
      }
      await ensureRow(supabase, userId);
      must(
        await supabase
          .from("account_plans")
          .update({ active_channel_id: channelId, updated_at: new Date().toISOString() })
          .eq("user_id", userId)
          .select("user_id")
      );
      res.json({ state: await getPlanState(supabase, userId) });
    } catch (error) {
      unavailable(res, "PUT active channel", error);
    }
  });

  const adminRow = (row, username) => ({
    userId: row.user_id,
    username,
    plan: row.plan,
    source: row.source,
    endsAt: row.ends_at,
    trialStartedAt: row.trial_started_at,
    note: row.note,
  });

  app.get("/api/v1/admin/plans", async (req, res) => {
    try {
      if (!(await admin(req, res))) return;
      const rows = must(await supabase.from("account_plans").select(COLUMNS).order("ends_at", { ascending: true }));
      const names = new Map();
      for (let i = 0; i < rows.length; i += 200) {
        const ids = rows.slice(i, i + 200).map((r) => r.user_id);
        for (const u of must(await supabase.from("users").select("id, username").in("id", ids))) names.set(u.id, u.username);
      }
      res.json({ plans: rows.map((r) => adminRow(r, names.get(r.user_id) || "Unknown")) });
    } catch (error) {
      unavailable(res, "GET admin plans", error);
    }
  });

  app.put("/api/v1/admin/plans", async (req, res) => {
    try {
      const actor = await admin(req, res);
      if (!actor) return;
      const { username, plan, endsAt = null, note = null } = req.body || {};
      if (typeof username !== "string" || !username.trim()) return invalid(res, "Enter a username.");
      if (typeof plan !== "string" || !Object.hasOwn(PLANS, plan)) return invalid(res, "Choose Free, Pro or Agency.");
      const end = endsAt === null || endsAt === "" ? null : new Date(endsAt);
      if (end && (typeof endsAt !== "string" || Number.isNaN(end.getTime()))) return invalid(res, "The end date is not a date.");
      if (note !== null && (typeof note !== "string" || note.length > 500)) return invalid(res, "The note can be at most 500 characters.");
      const user = must(await supabase.from("users").select("id, username").eq("username", username.trim()).maybeSingle());
      if (!user) return send(res, { status: 404, code: "user_not_found", error: "No account has that username." });
      const row = await setAccountPlan(supabase, user.id, { plan, source: "manual", endsAt: end?.toISOString() ?? null, note, actor });
      res.json({ plan: adminRow(row, user.username) });
    } catch (error) {
      unavailable(res, "PUT admin plans", error);
    }
  });
}
