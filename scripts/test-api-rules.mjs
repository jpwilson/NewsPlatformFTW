#!/usr/bin/env node
/**
 * Offline tests of the rules the API keeps: text lengths, usernames, one
 * subscription per person, what a public response contains, who can read a
 * draft, API keys, reader counting, plain error messages, quiet logs and
 * valid XML. The real app against the in-memory Supabase stub.
 *
 *   node scripts/test-api-rules.mjs      (part of npm run test:security)
 */

import { createHash, createHmac } from "node:crypto";

import { startStubSupabase } from "./lib/stub-supabase.mjs";
import { loadApi } from "./lib/load-api.mjs";
import { expiryProblem, isReservedChannelName, usernameProblem } from "../api/_lib/account-rules.js";
import { isValidPreviewToken, previewToken } from "../api/_lib/article-service.js";
import { READERS_PER_ADDRESS, addressOf } from "../api/_lib/readers.js";
import { maskText } from "../api/_lib/safe-log.js";

let failures = 0;
const out = [];
function check(label, ok, detail) {
  if (!ok) failures++;
  out.push(`  ${ok ? "✓" : "✗"} ${label}${ok || detail === undefined ? "" : ` — ${JSON.stringify(detail)}`}`);
}
const section = (name) => out.push(`\n${name}:`);

const bearer = (t) => ({ authorization: `Bearer ${t}` });
const owner = bearer("token-owner");
const other = bearer("token-other");
const admin = bearer("token-admin");
const KEY = "nk_" + "a".repeat(64);
const SECRET = "test-service-key"; // scripts/lib/load-api.mjs
const LONG_NAME = "N".repeat(140);
const LONG_TEXT = "D".repeat(2500);
const LONG_TITLE = "T".repeat(350);
const HIDDEN = ["admin_subscriber_count", "admin_like_count", "admin_dislike_count", "realSubscriberCount"];

const seed = () => ({
  users: [
    { id: 1, supabase_uid: "uid-owner", username: "Owner.One", description: "P".repeat(1500), created_at: "2026-01-01T00:00:00Z" },
    { id: 2, supabase_uid: "uid-other", username: "other", description: "", created_at: "2026-01-01T00:00:00Z" },
    { id: 3, supabase_uid: "uid-admin", username: "admin", description: "", created_at: "2026-01-01T00:00:00Z" },
    { id: 4, supabase_uid: null, username: "a_b", description: "", created_at: "2026-01-01T00:00:00Z" },
  ],
  admin_users: [{ user_id: "uid-admin" }],
  api_access_users: [{ user_id: "uid-owner", granted_by: "uid-admin", created_at: "2026-01-01T00:00:00Z" }],
  api_keys: [{ id: 1, user_id: 1, key_hash: createHash("sha256").update(KEY).digest("hex"), is_revoked: false, expires_at: null, created_at: "2026-01-01T00:00:00Z" }],
  channels: [
    { id: 10, user_id: 1, name: LONG_NAME, description: LONG_TEXT, slug: "desk", admin_subscriber_count: 40, created_at: "2026-01-01T00:00:00Z" },
  ],
  subscriptions: [{ id: 1, user_id: 3, channel_id: 10, created_at: "2026-01-01T00:00:00Z" }],
  categories: [1, 2, 3, 4].map((id) => ({ id, name: `Topic ${id}`, parent_id: null })),
  articles: [
    { id: 100, title: LONG_TITLE, slug: "live", content: "<p>Live\u0001 body \u000b here.</p>", channel_id: 10, user_id: 1, status: "published", published: true, created_at: "2026-01-02T10:00:00Z", published_at: "2026-01-02T10:00:00Z", view_count: 5, category: "", admin_like_count: 7, admin_dislike_count: 2, geom: "0101" },
    { id: 300, title: "A draft", slug: "draft", content: "<p>Draft.</p>", channel_id: 10, user_id: 1, status: "draft", published: false, created_at: "2026-01-04T10:00:00Z", view_count: 0, category: "", admin_like_count: 0, admin_dislike_count: 0 },
  ],
  article_images: [],
  article_categories: [],
  comments: [],
  reactions: [{ id: 1, article_id: 100, user_id: 2, is_like: true }],
  article_views: [],
});

const stub = await startStubSupabase({ tables: seed(), tokens: { "token-owner": "uid-owner", "token-other": "uid-other", "token-admin": "uid-admin", "token-new": "uid-new" } });
const api = await loadApi({ supabaseUrl: stub.url });
const row = (table, id) => stub.table(table).find((r) => r.id === id);
const call = (method, url, headers = {}, body) => api.request(method, url, { headers, body });

section("text lengths");
{
  const create = (body) => call("POST", "/api/channels", owner, { name: "Fine", description: "Fine", ...body });
  let r = await create({ name: "x".repeat(101) });
  check("channel name over 100 → 400 with the limit in the message", r.status === 400 && /100 characters/.test(r.json?.error), r.json);
  r = await create({ description: "x".repeat(2001) });
  check("channel description over 2,000 → 400", r.status === 400 && /2,000 characters/.test(r.json?.error), r.json);
  r = await create({ name: "x".repeat(100), description: "x".repeat(2000) });
  check("exactly at the limits → 201", r.status === 201, r.json);

  const edit = (body) => call("PATCH", "/api/channels/10", owner, body);
  r = await edit({ name: LONG_NAME, description: LONG_TEXT, category: "Sport" });
  check("a longer stored name and description stay valid when unchanged", r.status === 200 && row("channels", 10).category === "Sport", r.json);
  r = await edit({ description: LONG_TEXT + "x" });
  check("a changed description follows the limit", r.status === 400, r.json);

  const article = (body) => call("POST", "/api/articles", owner, { title: "T", content: "<p>x</p>", channelId: 10, ...body });
  r = await article({ title: "x".repeat(301) });
  check("article title over 300 → 400", r.status === 400 && /300/.test(r.json?.error), r.json);
  r = await article({ categoryIds: [1, 2, 3, 4] });
  check("four categories → 400, nothing created", r.status === 400 && /at most 3/.test(r.json?.error) && stub.table("articles").length === 2, r.json);
  r = await article({ categoryIds: [1, 2, 3] });
  check("three categories → 201", r.status === 201 && stub.table("article_categories").length === 3, r.json);
  r = await call("PATCH", "/api/articles/100", owner, { title: LONG_TITLE, location: "Lagos" });
  check("a longer stored title stays valid when unchanged", r.status === 200 && row("articles", 100).location === "Lagos", r.json);
  r = await call("PATCH", "/api/articles/100", owner, { title: LONG_TITLE + "x" });
  check("a changed title follows the limit", r.status === 400, r.json);

  const v1 = (method, path, body) => call(method, `/api/v1/content/articles${path}`, { "x-api-key": KEY }, body);
  r = await v1("POST", "", { title: "x".repeat(301), content: "x", channelId: 10 });
  check("v1 title over 300 → 400 validation_failed", r.status === 400 && r.json?.code === "validation_failed", r.json);
  r = await v1("POST", "", { title: 5, content: "x", channelId: 10 });
  check("v1 title of another type → 400 validation_failed", r.status === 400 && r.json?.code === "validation_failed" && r.json.error === "Title is required", r.json);
  r = await v1("PATCH", "/100", { title: LONG_TITLE, location: "Accra" });
  check("v1 PATCH keeps a longer stored title", r.status === 200, r.json);

  r = await call("PATCH", "/api/users/1", owner, { description: "P".repeat(1500) });
  check("longer stored profile text stays valid", r.status === 200, r.json);
  r = await call("PATCH", "/api/users/2", other, { description: "x".repeat(1001) });
  check("profile text over 1,000 → 400", r.status === 400 && /1,000/.test(r.json?.message), r.json);
}

section("usernames and channel names");
{
  stub.reset(seed());
  const rename = (username) => call("PATCH", "/api/users/2", other, { username });
  for (const good of ["abc", "News.Desk_1-2", "x".repeat(30)]) check(`${good} is allowed`, usernameProblem(good) === null);
  for (const bad of ["ab", "x".repeat(31), "with space", "né", "...", 5, null, "Admin", "sup-port", "NewsPlatform", "the_news.platform"]) check(`${JSON.stringify(bad)} is not`, !!usernameProblem(bad));
  let r = await rename("OWNER.one");
  check("a name that differs only in capitals is taken → 409", r.status === 409, r.json);
  r = await rename("axb");
  check("an underscore in someone's name matches only itself", r.status === 200 && row("users", 2).username === "axb", r.json);
  r = await rename("AXB");
  check("a person can change the capitals of their own name", r.status === 200, r.json);
  check("the answer has the new name, and so do the signed-in user and the profile", r.json?.username === "AXB" && (await call("GET", "/api/user", other)).json?.username === "AXB" && (await call("GET", "/api/users/by-username/AXB")).json?.id === 2, r.json);
  for (const [name, status, text] of [["Support", 400, /reserved/], ["a b", 400, /3 to 30 characters/], ["owner.ONE", 409, /taken/]]) {
    r = await rename(name);
    check(`${name} → ${status} with a message for the person`, r.status === status && text.test(r.json?.message) && row("users", 2).username === "AXB", r.json);
  }
  r = await call("PATCH", "/api/users/1", other, { username: "someone" });
  check("only the person can change their name", r.status === 403 && row("users", 1).username === "Owner.One", r.json);
  r = await call("PATCH", "/api/users/3", admin, { username: "admin", description: "Hi" });
  check("an existing name is never refused", r.status === 200, r.json);
  r = await call("POST", "/api/auth/supabase-callback", bearer("token-new"), {});
  check("a new account gets a neutral, valid username", /^user_[0-9a-f]{8}$/.test(r.json?.user?.username) && usernameProblem(r.json.user.username) === null, r.json);

  for (const name of ["NewsPlatform", "News Platform", "newsplatform.org", "Official News-Platform", "NewsPlatform Support"]) check(`channel name "${name}" is reserved`, isReservedChannelName(name));
  for (const name of ["Cape Town News", "A News Platform for Runners"]) check(`channel name "${name}" is free`, !isReservedChannelName(name));
  r = await call("POST", "/api/channels", other, { name: "News Platform", description: "x" });
  check("reserved channel name → 400", r.status === 400 && /reserved/.test(r.json?.error), r.json);
  r = await call("PATCH", "/api/channels/10", owner, { name: "NewsPlatform" });
  check("reserved on edit too", r.status === 400, r.json);
  r = await call("POST", "/api/channels", admin, { name: "NewsPlatform", description: "x" });
  check("an admin may use it", r.status === 201, r.json);
}

section("one subscription per person");
for (const unique of [null, { subscriptions: [["user_id", "channel_id"]] }]) {
  const when = unique ? "with the index" : "without the index";
  stub.reset(seed());
  stub.state.unique = unique;
  const all = await Promise.all(Array.from({ length: 8 }, () => call("POST", "/api/channels/10/subscribe", other)));
  const mine = () => stub.table("subscriptions").filter((s) => s.user_id === 2);
  check(`${when}: requests together leave one row`, mine().length === 1 && all.every((r) => r.status === 200 || r.status === 201), [mine().length, all.map((r) => r.status)]);
  let r = await call("POST", "/api/channels/10/subscribe", other);
  check(`${when}: again → Already subscribed`, r.status === 200 && r.json?.message === "Already subscribed" && mine().length === 1, r.json);
  r = await call("GET", "/api/channels/10", other);
  check(`${when}: the channel page knows, total is right`, r.json?.isSubscribed === true && r.json.subscriberCount === 42, r.json);
  r = await call("DELETE", "/api/channels/10/subscribe", other);
  check(`${when}: unsubscribe leaves none`, r.status === 200 && mine().length === 0);
}
stub.state.unique = null;

section("public responses carry totals only");
{
  stub.reset(seed());
  const hidden = (text) => HIDDEN.filter((k) => text.includes(k));
  const reads = [
    ["/api/channels", {}, (j) => j[0].subscriberCount === 41],
    ["/api/channels/10", {}, (j) => j.subscriberCount === 41 && j.name === LONG_NAME && j.userId === 1],
    ["/api/channels/desk", owner, (j) => j.subscriberCount === 41],
    ["/api/user/channels", owner, (j) => j[0].subscriberCount === 41],
    ["/api/user/subscriptions", admin, (j) => j[0].subscriberCount === 41],
    ["/api/articles", {}, (j) => j[0].like_count === 8 && j[0].dislike_count === 2 && j[0].channel.id === 10],
    ["/api/channels/10/articles", {}, (j) => j[0].like_count === 8 && j[0].dislikes === 2],
    ["/api/channels/10/drafts", owner, (j) => j[0].id === 300],
    ["/api/articles/100", {}, (j) => j.like_count === 8 && j.dislikes === 2 && j.content.includes("Live") && !("geom" in j)],
    ["/api/articles/live", {}, (j) => j.likes === 8 && j.channel.id === 10],
    ["/api/articles/100/reactions", {}, (j) => j.likes === 8 && j.dislikes === 2],
  ];
  for (const [path, headers, ok] of reads) {
    const r = await call("GET", path, headers);
    check(`GET ${path}`, r.status === 200 && hidden(r.text).length === 0 && ok(r.json), [r.status, hidden(r.text)]);
  }
  const writes = [
    ["POST", "/api/channels", { name: "New", description: "x" }],
    ["PATCH", "/api/channels/10", { category: "News" }],
    ["POST", "/api/articles", { title: "New", content: "<p>x</p>", channelId: 10 }],
    ["PATCH", "/api/articles/100", { location: "Rome" }],
    ["POST", "/api/articles/300/toggle-status", {}],
  ];
  for (const [method, path, body] of writes) {
    const r = await call(method, path, owner, body);
    check(`${method} ${path}`, r.status < 300 && r.json?.id > 0 && hidden(r.text).length === 0, [r.status, hidden(r.text)]);
  }
  const r = await call("POST", "/api/v1/admin/articles/100/engagement", admin, { adminLikeCount: 9 });
  check("an admin still sees the parts", r.json?.admin_like_count === 9, r.json);
}

section("drafts: only the owner, an admin or a preview link");
{
  stub.reset(seed());
  const fresh = previewToken(300, SECRET);
  const legacy = createHmac("sha256", SECRET).update("preview:300").digest("hex").slice(0, 32);
  const routes = [["GET", "/api/articles/300"], ["GET", "/api/articles/300/comments"], ["GET", "/api/articles/300/reactions"], ["GET", "/api/articles/300/related"], ["GET", "/api/articles/by-slug/draft"], ["POST", "/api/articles/draft/view"]];
  for (const [method, path] of routes) {
    const status = async (headers, query = "") => (await call(method, path + query, headers)).status;
    const got = [await status({}), await status(other), await status({}, "?preview=x"), await status(owner), await status(admin), await status({}, `?preview=${fresh}`), await status({}, `?preview=${legacy}`)];
    check(`${method} ${path}`, got.join() === "404,404,404,200,200,200,200", got);
  }
  const r = await call("GET", "/api/articles/300/related", owner);
  check("nothing about a draft is shared by the CDN", /no-store/.test(r.headers.get("cache-control") || ""));
  const day = 86400_000;
  const t = previewToken(300, SECRET, 0);
  check("a new link works for 30 days", isValidPreviewToken(300, t, SECRET, 29 * day) && !isValidPreviewToken(300, t, SECRET, 31 * day));
  check("its expiry cannot be edited", !isValidPreviewToken(300, `9999999999.${t.split(".")[1]}`, SECRET) && !isValidPreviewToken(301, t, SECRET, 0));
}

section("database errors stay in the log");
{
  const RAW = "relation internal_detail is broken";
  const cases = [
    ["POST", "/api/channels", { name: "New", description: "x" }, "channels", "POST"],
    ["POST", "/api/articles", { title: "New", content: "<p>x</p>", channelId: 10 }, "articles", "POST"],
    ["PATCH", "/api/articles/100", { location: "Rome" }, "articles", "PATCH"],
    ["DELETE", "/api/articles/100", undefined, "articles", "DELETE"],
    ["PATCH", "/api/users/1", { description: "x" }, "users", "PATCH"],
    ["GET", "/api/user/channels", undefined, "channels", "GET"],
    ["GET", "/api/user/subscriptions", undefined, "subscriptions", "GET"],
    ["POST", "/api/articles/100/images", [{ image_url: "/media/a.jpg" }], "article_images", "POST"],
  ];
  for (const [method, path, body, table, verb] of cases) {
    stub.reset(seed());
    api.logs.length = 0;
    stub.state.failNext = { table, method: verb, message: RAW };
    const r = await call(method, path, owner, body);
    check(`${method} ${path}`, r.status === 500 && !r.text.includes("internal_detail") && !("details" in r.json) && api.logs.join().includes("internal_detail"), [r.status, r.text]);
  }
  const v1Body = { title: "New", content: "x", channelId: 10 };
  for (const [name, path, body] of [["v1 create", "", v1Body], ["v1 batch", "/batch", { articles: [v1Body] }]]) {
    stub.reset(seed());
    stub.state.failNext = { table: "articles", method: "POST", message: RAW };
    const r = await call("POST", `/api/v1/content/articles${path}`, { "x-api-key": KEY }, body);
    const e = path ? r.json?.failed?.[0] : r.json;
    check(`${name}: code server_error, plain message`, e?.code === "server_error" && !r.text.includes("internal_detail"), r.json);
  }
  stub.state.failNext = null;
  const r = await call("POST", "/api/channels", { ...owner, "content-type": "application/json" }, "{bad");
  check("a body that is not JSON → 400 as JSON", r.status === 400 && r.json?.code === "validation_failed" && !/SyntaxError| at /.test(r.text), r.text);
}

section("logs");
{
  stub.reset(seed());
  api.logs.length = 0;
  const headers = { ...owner, "x-forwarded-for": "203.0.113.77", "user-agent": "Reader/9.9" };
  await call("GET", "/api/user", headers);
  await call("POST", "/api/channels", headers, { name: "Private words", description: "secret-body-text" });
  await call("POST", "/api/articles/100/comments", headers, { content: "comment-body-text" });
  await call("GET", "/api/articles/300?preview=0123456789abcdef0123456789abcdef", headers);
  await call("POST", "/api/articles/live/view", { "x-forwarded-for": "203.0.113.77", "user-agent": "Reader/9.9" }, { path: "/x" });
  const all = api.logs.join("\n");
  for (const text of ["@example.test", "203.0.113.77", "Reader/9.9", "secret-body-text", "Private words", "comment-body-text", "0123456789abcdef", "token-owner", "uid-owner"]) check(`no ${text}`, !all.includes(text));
  check("one line per request: method, path, status, duration", api.logs.filter((l) => /^(GET|POST) \/\S+ \d{3} \d+ms$/.test(l)).length === 5 && /^GET \/api\/articles\/300 200 \d+ms$/m.test(all), all.slice(0, 600));
  check("text is masked", maskText("a.b@c.org 10.0.0.1 nk_12ab /x?preview=zz eyJhbGci.eyJz.aa") === "[email] [ip] [api key] /x?preview=[hidden] [token]", maskText("a.b@c.org 10.0.0.1 nk_12ab /x?preview=zz eyJhbGci.eyJz.aa"));
}

section("API keys");
{
  stub.reset(seed());
  const create = (body) => call("POST", "/api/v1/api-keys", owner, { name: "Bot", ...body });
  for (const days of [undefined, null, 1, 3650]) check(`expiresInDays ${days} is valid`, expiryProblem(days) === null);
  for (const days of [0, -1, 1.5, 3651, "30", NaN, true]) check(`expiresInDays ${JSON.stringify(days)} is not`, !!expiryProblem(days));
  let r = await create({ expiresInDays: 1e12 });
  check("invalid expiry → 400", r.status === 400 && /1 to 3650/.test(r.json?.error), r.json);
  r = await create({ expiresInDays: 30 });
  check("30 days → 201 with an expiry", r.status === 201 && !!r.json.expiresAt, r.json);
  stub.table("api_keys").push({ id: 50, user_id: 1, is_revoked: true, expires_at: null, created_at: "2025-01-01T00:00:00Z" }, { id: 51, user_id: 1, is_revoked: false, expires_at: "2025-02-01T00:00:00Z", created_at: "2025-01-01T00:00:00Z" });
  const active = () => stub.table("api_keys").filter((k) => k.user_id === 1 && !k.is_revoked && !(k.expires_at && k.expires_at < "2026"));
  const many = await Promise.all(Array.from({ length: 12 }, () => create({})));
  check("never more than 10 active, also when asked together", active().length === 10 && many.some((x) => x.status === 400 && /at most 10/.test(x.json.error)), [active().length, many.map((x) => x.status)]);
  r = await call("DELETE", "/api/v1/api-access-users/uid-owner", admin);
  check("ending someone's API access revokes their keys", r.status === 200 && active().length === 0 && stub.table("api_access_users").length === 0, r.json);
  r = await call("GET", "/api/v1/content/channels", { "x-api-key": KEY });
  check("and the key stops working", r.status === 401, r.status);
}

section("reader counting");
{
  stub.reset(seed());
  const view = (ip, ua, headers = {}) => call("POST", "/api/articles/live/view", { "x-forwarded-for": ip, "user-agent": ua, ...headers });
  const views = () => stub.table("article_views").length;
  for (let i = 0; i < READERS_PER_ADDRESS + 10; i++) await view("203.0.113.5", `Reader/${i}`);
  check(`one address adds at most ${READERS_PER_ADDRESS} readers a day`, views() === READERS_PER_ADDRESS && row("articles", 100).view_count === 5 + READERS_PER_ADDRESS, [views(), row("articles", 100).view_count]);
  let r = await view("203.0.113.6", "Reader/1");
  check("another address counts", r.json?.counted === true, r.json);
  r = await view("203.0.113.5", "Reader/x", owner);
  check("a signed-in reader at a full address counts", r.json?.counted === true, r.json);
  stub.table("article_views").forEach((v) => (v.viewed_at = "2026-01-01T00:00:00.000Z"));
  r = await view("203.0.113.5", "Reader/new");
  check("the address has room again a day later", r.json?.counted === true, r.json);

  stub.reset(seed());
  const pepper = createHash("sha256").update(SECRET).digest("hex");
  stub.table("article_views").push({ id: 1, article_id: 100, client_identifier: `anon-${createHash("sha256").update(pepper + "198.51.100.1" + "Reader/1").digest("hex").slice(0, 24)}`, viewed_at: "2026-01-01T00:00:00Z" });
  r = await view("198.51.100.1", "Reader/1");
  check("a reader stored in the earlier form is not counted again", r.json?.counted === false && views() === 1, r.json);
  check("an IPv6 connection is one address", addressOf("2001:db8:1:2:3:4:5:6") === addressOf("2001:db8:1:2::9") && addressOf("2001:db8::1") !== addressOf("2001:db8:0:1::1") && addressOf("::ffff:192.0.2.1") === "192.0.2.1");
}

section("XML");
{
  const data = seed();
  data.articles[0].title = "Bell\u0007 & \ud83d\ude00 \ud800 end\ufffe";
  stub.reset(data);
  for (const path of ["/rss.xml", "/channels/10/rss.xml"]) {
    const r = await call("GET", path);
    const forbidden = /[^\t\n\r\u0020-\uD7FF\uE000-\uFFFD\u{10000}-\u{10FFFF}]/u;
    check(`${path} has only characters XML allows`, r.status === 200 && !forbidden.test(r.text) && r.text.includes("Bell &amp; \ud83d\ude00  end") && r.text.includes("Live body"), r.text.slice(0, 500));
  }
}

await api.close();
await stub.close();
api.restoreConsole();
console.log(out.join("\n"));
console.log(failures ? `\ntest-api-rules: ${failures} failure(s).\n` : "\ntest-api-rules: all checks passed.\n");
process.exit(failures ? 1 : 0);
