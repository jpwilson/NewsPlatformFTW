#!/usr/bin/env node
/**
 * Offline tests for plans, trials and limits (api/_lib/plans.js) through the
 * real API (api/index.ts) against the in-memory stub.
 *
 *   node scripts/test-plans.mjs        (npm run test:plans)
 */

import { createHash } from "node:crypto";
import { startStubSupabase } from "./lib/stub-supabase.mjs";
import { loadApi } from "./lib/load-api.mjs";
import { LIMITS_START, PLANS, trialEnd } from "../shared/plans.js";
import { effectivePlan, limitsStart } from "../api/_lib/plans.js";

let failures = 0;
const out = [];
function check(label, condition, detail = "") {
  if (condition) out.push(`  ✓ ${label}`);
  else {
    failures++;
    out.push(`  ✗ ${label}${detail !== "" ? ` — ${JSON.stringify(detail).slice(0, 400)}` : ""}`);
  }
}
const section = (name) => out.push(`\n${name}:`);

const DAY = 24 * 3600 * 1000;
const at = (days) => new Date(Date.now() + days * DAY).toISOString();
const ON = at(-1); // limits started yesterday
const SOON = at(30); // limits start in a month
const KEY = (id) => `nk_${String(id).repeat(64).slice(0, 64)}`;

// 1 owner (exempt), 50 free with nothing, 51 free with 2 channels, 52 at the
// article limit, 53 Pro, 54 Pro that ended, 55 another person, 56 admin.
const USERS = [1, 50, 51, 52, 53, 54, 55, 56];
const channelsOf = { 1: 12, 51: 2, 52: 1, 53: 1, 54: 2, 55: 1 };
function seed() {
  const channels = [];
  for (const [user, n] of Object.entries(channelsOf))
    for (let i = 0; i < n; i++) channels.push({ id: Number(user) * 100 + i, user_id: Number(user), name: `C${user}-${i}`, description: "d", slug: `c${user}-${i}` });
  const articles = [];
  let id = 1000;
  const add = (user, channel, n, published = true) => {
    for (let i = 0; i < n; i++)
      articles.push({ id: ++id, user_id: user, channel_id: channel, title: `A${id}`, content: "<p>x</p>", slug: `a${id}`, category: "", published, status: published ? "published" : "draft", created_at: new Date(Date.now() - (5000 - id) * 60000).toISOString() });
    return id;
  };
  add(1, 100, 30);
  add(51, 5101, 1); // posted on last: the second channel
  const draftInactive = add(51, 5100, 1, false);
  add(52, 5200, 10);
  const draftFull = add(52, 5200, 1, false);
  add(53, 5300, 15);
  add(54, 5400, 3);
  return {
    draftInactive,
    draftFull,
    tables: {
      users: USERS.map((u) => ({ id: u, username: `user${u}`, supabase_uid: `uid-${u}` })),
      channels,
      articles,
      admin_users: [{ id: 1, user_id: "uid-56" }],
      api_keys: [1, 52, 53, 54].map((u) => ({ id: u, user_id: u, name: "k", key_hash: createHash("sha256").update(KEY(u)).digest("hex"), is_revoked: false, expires_at: null })),
      account_plans: [
        { user_id: 53, plan: "pro", source: "manual", ends_at: at(20), trial_started_at: null },
        { user_id: 54, plan: "pro", source: "trial", ends_at: at(-1), trial_started_at: at(-15) },
      ],
      article_categories: [], article_images: [], categories: [], comments: [], reactions: [], subscriptions: [],
    },
  };
}

const first = seed();
const stub = await startStubSupabase({ tables: first.tables, tokens: Object.fromEntries(USERS.map((u) => [`t${u}`, `uid-${u}`])) });
const api = await loadApi({ supabaseUrl: stub.url, env: { PLAN_LIMITS_START: ON } });
const as = (u) => ({ authorization: `Bearer t${u}` });
const key = (u) => ({ "x-api-key": KEY(u) });
const reset = (start = ON) => {
  process.env.PLAN_LIMITS_START = start;
  stub.state.missingTables = null;
  stub.state.failNext = null;
  stub.reset(seed().tables);
};
const post = (u, channelId, extra = {}) =>
  api.request("POST", "/api/articles", { headers: as(u), body: { title: `New ${Math.random()}`, content: "<p>Hello</p>", channelId, ...extra } });
const channel = (u) => api.request("POST", "/api/channels", { headers: as(u), body: { name: `N${Math.random()}`, description: "d" } });
const viaApi = (u, headers, extra = {}) =>
  api.request("POST", "/api/v1/content/articles", { headers, body: { title: `Api ${Math.random()}`, content: "Hello", channelId: u * 100, ...extra } });
const refused = (r, code) => r.status === 403 && r.json?.code === code && typeof r.json?.error === "string" && r.json.error.length > 20;
const published = (u) => stub.db.articles.filter((a) => a.user_id === u && a.published).length;
const state = async (u) => (await api.request("GET", "/api/user/plan", { headers: as(u) })).json;

try {
  section("Settings");
  delete process.env.PLAN_LIMITS_START;
  check("limits start on the shared date", limitsStart().toISOString() === new Date(LIMITS_START).toISOString());
  process.env.PLAN_LIMITS_START = "nonsense";
  check("an unreadable date falls back to it", limitsStart().toISOString() === new Date(LIMITS_START).toISOString());
  process.env.PLAN_LIMITS_START = "off";
  check('"off" switches them off', limitsStart() === null);
  const start = new Date(LIMITS_START);
  check("a trial taken early counts from the start", trialEnd(2, new Date("2027-01-05T00:00:00Z")).getTime() === start.getTime() + 14 * DAY);
  check("a trial taken later counts from that day", trialEnd(1, new Date("2027-03-01T00:00:00Z")).toISOString() === "2027-03-08T00:00:00.000Z");
  const end = new Date("2027-03-08T00:00:00Z");
  const row = { plan: "pro", source: "trial", ends_at: end.toISOString() };
  check("a plan is on until its end, not at it", effectivePlan(row, new Date(end - 1)).plan === "pro" && effectivePlan(row, end).plan === "free");

  section("Before the limits start");
  reset(SOON);
  let r = await post(52, 5200);
  check("an 11th article is published", r.status === 201 && r.json.published === true, r.json);
  r = await post(51, 5100);
  check("any channel can be posted on", r.status === 201, r.json);
  r = await viaApi(52, key(52));
  check("the API works on Free", r.status === 201, r.json);
  r = await channel(51);
  check("Free can still add channels", r.status === 201, r.json);
  for (let i = 0; i < 7; i++) await channel(51);
  r = await channel(51);
  check("up to the old cap of 10", refused(r, "plan_channel_limit") && stub.db.channels.filter((c) => c.user_id === 51).length === 10, r.json);

  section("Free, once they have started");
  reset();
  r = await channel(50);
  check("a first channel", r.status === 201, r.json);
  r = await channel(50);
  check("not a second", refused(r, "plan_channel_limit"), r.json);
  reset();
  r = await post(52, 5200);
  check("no 11th published article", refused(r, "plan_article_limit"), r.json);
  r = await post(52, 5200, { published: false });
  check("a draft is always saved", r.status === 201 && r.json.published === false, r.json);
  const { draftFull, draftInactive } = first;
  r = await api.request("POST", `/api/articles/${draftFull}/toggle-status`, { headers: as(52) });
  check("a draft cannot be published past the limit", refused(r, "plan_article_limit") && published(52) === 10, r.json);
  const live = stub.db.articles.find((a) => a.user_id === 52 && a.published).id;
  r = await api.request("POST", `/api/articles/${live}/toggle-status`, { headers: as(52) });
  check("unpublishing is always allowed", r.status === 200 && published(52) === 9, r.json);
  r = await api.request("POST", `/api/articles/${draftFull}/toggle-status`, { headers: as(52) });
  check("which makes room for another", r.status === 200 && published(52) === 10, r.json);
  r = await api.request("PATCH", `/api/articles/${draftFull}`, { headers: as(52), body: { title: "Edited", content: "<p>y</p>", published: true, status: "published" } });
  check("editing at the limit works", r.status === 200, r.json);
  r = await api.request("PATCH", `/api/articles/${live}`, { headers: as(52), body: { title: "Edited", content: "<p>y</p>", published: true, status: "published" } });
  check("and is not a way to publish", published(52) === 10, published(52));

  r = await post(51, 5100);
  check("no posts on the other channel", refused(r, "plan_inactive_channel"), r.json);
  r = await api.request("POST", `/api/articles/${draftInactive}/toggle-status`, { headers: as(51) });
  check("nor from a draft there", refused(r, "plan_inactive_channel"), r.json);
  r = await post(51, 5101);
  check("the channel posted on last stays open", r.status === 201, r.json);
  let s = await state(51);
  check("and the account is told which", s.activeChannelId === 5101 && s.activeChannelChosen === false, s);
  r = await api.request("PUT", "/api/user/active-channel", { headers: as(51), body: { channelId: 5100 } });
  check("another can be chosen", r.status === 200 && r.json.state.activeChannelId === 5100 && r.json.state.activeChannelChosen === true, r.json);
  check("which moves the posts", (await post(51, 5100)).status === 201 && refused(await post(51, 5101), "plan_inactive_channel"));
  r = await api.request("PUT", "/api/user/active-channel", { headers: as(51), body: { channelId: 5300 } });
  check("someone else's channel cannot", r.status === 404, r.json);

  section("The publishing API");
  reset();
  for (const [name, headers] of [["key", key(52)], ["browser sign-in", as(52)]]) {
    check(`Free is refused with a ${name}`, refused(await viaApi(52, headers), "plan_api_required"));
  }
  r = await api.request("POST", "/api/v1/content/articles/batch", { headers: key(52), body: { articles: [{ title: "a", content: "b", channelId: 5200 }] } });
  check("in a batch too", refused(r, "plan_api_required"), r.json);
  r = await api.request("PATCH", `/api/v1/content/articles/${draftFull}`, { headers: key(52), body: { published: true } });
  check("and for publishing a draft", refused(r, "plan_api_required") && published(52) === 10, r.json);
  r = await api.request("POST", "/api/v1/api-keys", { headers: as(52), body: { name: "x" } });
  check("no new keys", refused(r, "plan_api_required"), r.json);
  r = await api.request("GET", "/api/v1/api-keys", { headers: as(52) });
  check("existing keys are kept and listed", r.status === 200 && stub.db.api_keys.every((k) => k.is_revoked === false), r.json);
  check("a key pauses when the plan ends", refused(await viaApi(54, key(54)), "plan_api_required"));
  stub.db.account_plans.find((p) => p.user_id === 54).ends_at = at(5);
  check("and works again when it is back", (await viaApi(54, key(54))).status === 201);

  section("Pro");
  reset();
  r = await post(53, 5300);
  check("publishes past 10", r.status === 201 && r.json.published === true, r.json);
  check("uses the API", (await viaApi(53, key(53))).status === 201);
  for (let i = 0; i < 4; i++) r = await channel(53);
  check("has 5 channels", r.status === 201, r.json);
  check("not 6", refused(await channel(53), "plan_channel_limit"));

  section("The owner's accounts");
  reset();
  const reads = () => stub.log.filter((l) => l.table === "account_plans").length;
  const before = reads();
  check("publish on any of 12 channels", (await post(1, 111)).status === 201);
  check("through the API", (await viaApi(1, key(1))).status === 201);
  check("add a 13th channel", (await channel(1)).status === 201);
  check("without their plan being read", reads() === before);

  section("Faults never stop publishing");
  reset();
  stub.state.missingTables = ["account_plans"];
  check("no table yet: Free publishes", (await post(52, 5200)).status === 201);
  check("and uses the API", (await viaApi(52, key(52))).status === 201);
  r = await api.request("POST", "/api/user/trial", { headers: as(50), body: { plan: "pro", weeks: 1 } });
  check("trials answer 503", r.status === 503 && r.json.code === "plans_unavailable", r.json);
  r = await api.request("GET", "/api/user/plan", { headers: as(50) });
  check("so does the plan", r.status === 503, r.json);
  reset();
  stub.state.failNext = { table: "account_plans", method: "GET" };
  check("a failed read lets the article through", (await post(52, 5200)).status === 201);

  section("Trials");
  reset();
  const trial = (u, body) => api.request("POST", "/api/user/trial", { headers: as(u), body });
  r = await trial(50, { plan: "pro", weeks: 4 });
  check("4 weeks needs a card", r.status === 400 && r.json.code === "card_required", r.json);
  for (const body of [{ plan: "free", weeks: 1 }, { plan: "pro", weeks: 3 }, { plan: "pro", weeks: "2" }, {}, { plan: "constructor", weeks: 1 }]) {
    r = await trial(50, body);
    check(`${JSON.stringify(body)} is refused`, r.status === 400 && r.json.code === "validation_failed", r.json);
  }
  check("nothing was written", !stub.db.account_plans.some((p) => p.user_id === 50));
  const both = await Promise.all([trial(50, { plan: "pro", weeks: 1 }), trial(50, { plan: "agency", weeks: 2 })]);
  check("two at once start one", both.map((x) => x.status).sort().join() === "201,409", both.map((x) => x.json));
  check("one row", stub.db.account_plans.filter((p) => p.user_id === 50).length === 1);
  r = await trial(52, { plan: "pro", weeks: 1 });
  const days = (new Date(r.json.state?.endsAt) - Date.now()) / DAY;
  check("one week is seven days", r.status === 201 && days > 6.99 && days <= 7, r.json);
  check("it lifts the limit at once", (await post(52, 5200)).status === 201);
  r = await trial(54, { plan: "agency", weeks: 1 });
  check("one trial per account", r.status === 409 && r.json.code === "trial_used", r.json);
  r = await trial(53, { plan: "agency", weeks: 1 });
  check("not on top of a plan", r.status === 409 && r.json.code === "plan_active", r.json);
  r = await trial(1, { plan: "pro", weeks: 1 });
  check("nor for the owner", r.status === 409 && r.json.code === "plan_active", r.json);
  check("sign-in needed", (await api.request("POST", "/api/user/trial", { body: { plan: "pro", weeks: 1 } })).status === 401);
  reset(SOON);
  r = await trial(50, { plan: "pro", weeks: 1 });
  check("before the start, days count from it", new Date(r.json.state?.endsAt).getTime() === new Date(SOON).getTime() + 7 * DAY, r.json);

  section("Two requests at the same moment");
  reset();
  await api.request("POST", `/api/articles/${live}/toggle-status`, { headers: as(52) }); // 9 published
  await Promise.all([1, 2, 3, 4].map(() => post(52, 5200)));
  check("never end above the limit", published(52) <= PLANS.free.articles, published(52));
  await Promise.all([1, 2, 3].map(() => channel(50)));
  check("nor with more channels", stub.db.channels.filter((c) => c.user_id === 50).length === 1, stub.db.channels.filter((c) => c.user_id === 50));

  section("The account and Admin");
  reset();
  s = await state(54);
  check("an ended trial reads as Free, used", s.plan === "free" && s.trialUsed && s.endsAt === null && s.limits.channels === 1, s);
  s = await state(1);
  check("the owner reads as never limited", s.exempt === true && s.limits.channels === null && s.limits.articles === null, s);
  const plan = await api.request("GET", "/api/user/plan", { headers: as(52) });
  check("the answer is private", plan.headers.get("cache-control") === "private, no-store");
  check("usage is counted", plan.json.usage.articles === 10 && plan.json.usage.channels === 1, plan.json);
  await api.request("PATCH", "/api/users/52", { headers: as(52), body: { username: "user52", plan: "agency", ends_at: null } });
  check("a profile edit cannot change the plan", (await state(52)).plan === "free");
  const put = (u, body) => api.request("PUT", "/api/v1/admin/plans", { headers: as(u), body });
  check("only admins see plans", (await api.request("GET", "/api/v1/admin/plans", { headers: as(52) })).status === 403);
  check("only admins set them", (await put(52, { username: "user52", plan: "pro" })).status === 403 && (await state(52)).plan === "free");
  r = await put(56, { username: "user52", plan: "agency", endsAt: at(30), note: "paid by invoice" });
  check("an admin can", r.status === 200 && r.json.plan.source === "manual" && (await state(52)).plan === "agency", r.json);
  r = await put(56, { username: "user54", plan: "free", endsAt: null });
  check("trial history is kept", (await state(54)).trialUsed === true && stub.db.account_plans.filter((p) => p.user_id === 54).length === 1, r.json);
  check("an unknown name is a 404", (await put(56, { username: "nobody", plan: "pro" })).status === 404);
  check("an unknown plan is a 400", (await put(56, { username: "user52", plan: "toString" })).status === 400);
  r = await api.request("GET", "/api/v1/admin/plans", { headers: as(56) });
  check("the list names accounts", r.status === 200 && r.json.plans.some((p) => p.username === "user53" && p.plan === "pro"), r.json);
} catch (error) {
  failures++;
  out.push(`  ✗ stopped: ${error.stack}`);
} finally {
  api.restoreConsole();
  await api.close();
  stub.close();
}
console.log(out.join("\n"));
console.log(failures ? `\n${failures} failed` : "\nAll passed");
process.exit(failures ? 1 : 0);
