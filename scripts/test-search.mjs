#!/usr/bin/env node
/**
 * Offline tests for GET /api/search (api/_lib/search.js) through the real API
 * against the in-memory stub: the "fts" engine (the stub emulates
 * search_articles from the round 2 SQL file) and the "basic" engine (the
 * function missing, as in production until the director applies the file).
 *
 *   node scripts/test-search.mjs        (npm run test:search)
 */

import { startStubSupabase } from "./lib/stub-supabase.mjs";
import { loadApi } from "./lib/load-api.mjs";
import { syntheticSeed, pgTimestamp, SEED_NOW } from "./lib/seed-data.mjs";

let failures = 0;
const out = [];
function check(label, condition, detail = "") {
  if (condition) out.push(`  ✓ ${label}`);
  else {
    failures++;
    out.push(`  ✗ ${label}${detail !== "" ? ` — ${typeof detail === "string" ? detail : JSON.stringify(detail).slice(0, 600)}` : ""}`);
  }
}
const section = (name) => out.push(`\n${name}:`);

/* ------------------------------------------------------------- fixtures */

const { tables } = syntheticSeed(400);
const t = (minutesAgo) => pgTimestamp(SEED_NOW + 3600_000 - minutesAgo * 60000);
const extra = [
  { id: 9001, title: "US Black Friday online spending reaches $9.7bn", content: "<p>Shoppers spent more online than ever on Black Friday, Adobe says.</p>", created_at: t(50) },
  { id: 9002, title: "Friday markets: black ink for retailers", content: "<p>Retail stocks closed higher on the day.</p>", created_at: t(10) },
  { id: 9003, title: "Holiday shopping season opens", content: "<p>Queues formed before dawn as Black Friday deals began across the country.</p>", created_at: t(5) },
  { id: 9004, title: "Black Friday draft", content: "<p>Black Friday secret.</p>", created_at: t(1), status: "draft", published: false },
  { id: 9005, title: "Only black here", content: "<p>Nothing about the day.</p>", created_at: t(2) },
  { id: 9006, title: "Photo essay", content: '<p>A gallery of animals from the plains.</p><figure><img src="/media/c/z.jpg" alt="zebra"></figure>', created_at: t(3) },
  { id: 9007, title: "Nvidia shares climb after earnings", content: "<p>Chip maker beats forecasts.</p>", created_at: t(4) },
];
for (const a of extra) {
  tables.articles.push({ slug: `2026-11-28-x-${a.id}`, channel_id: 2, user_id: 2, category: "", location: null, status: "published", published: true, published_at: a.created_at, last_edited: a.created_at, view_count: 1, admin_like_count: 0, admin_dislike_count: 0, ...a });
}
tables.channels.push({ id: 900, user_id: 2, name: "Friday Desk", slug: "friday-desk", description: "Black Friday coverage.", profile_image: null, admin_subscriber_count: 5 });
tables.articles.push({ id: 9010, title: "Desk note", slug: "desk-note", content: "<p>From the desk.</p>", channel_id: 900, user_id: 2, category: "", status: "published", published: true, created_at: t(60), view_count: 0, admin_like_count: 0, admin_dislike_count: 0 });

const stub = await startStubSupabase({ tables });
const api = await loadApi({ supabaseUrl: stub.url });
const get = (q, more = "") => api.request("GET", `/api/search?q=${encodeURIComponent(q)}${more}`);
const ids = (r) => (r.json?.articles?.items || []).map((c) => c.id);
const marksOk = (items) =>
  items.every((c) => Array.isArray(c.marks) && c.marks.every(([s, e]) => Number.isInteger(s) && e > s && e <= c.snippet.length));

/* ------------------------------------------------------------------ fts */

section("engine fts (search_articles present)");
{
  const r = await get("black friday");
  check("200, engine fts, public 120 s cache", r.status === 200 && r.json.engine === "fts" && r.headers.get("cache-control") === "public, max-age=0, s-maxage=120, stale-while-revalidate=600", [r.status, r.json?.engine, r.headers.get("cache-control")]);
  check("AND across words, drafts never", ids(r).includes(9001) && ids(r).includes(9003) && !ids(r).includes(9004) && !ids(r).includes(9005), ids(r));
  check("title hit ranks above body-only hit", ids(r).indexOf(9001) < ids(r).indexOf(9003), ids(r));
  check("exact total", r.json.articles.total === ids(r).length && r.json.articles.capped === false, r.json.articles.total);
  check("snippet plain text with marks inside it", marksOk(r.json.articles.items) && r.json.articles.items.every((c) => !/[<>\[\]]/.test(c.snippet)), r.json.articles.items[0]);
  const hit = r.json.articles.items.find((c) => c.marks.length);
  check("a mark covers a searched word", hit && /black|friday/i.test(hit.snippet.slice(hit.marks[0][0], hit.marks[0][1])), hit && hit.snippet);
  check("cards are FeedCards (no body, nothing per reader)", !/"content"|userReaction/.test(r.text) && r.json.articles.items.every((c) => "excerpt" in c && "topic" in c));
  const p1 = await get("black friday", "&limit=1");
  const p2 = await get("black friday", `&limit=1&cursor=${p1.json.articles.nextCursor}`);
  check("paging by cursor", p1.json.articles.items.length === 1 && p2.json.articles.items.length === 1 && p1.json.articles.items[0].id !== p2.json.articles.items[0].id && p2.json.channels.length === 0, [ids(p1), ids(p2)]);
  const partial = await get("nvid");
  check("under 5 stemmed hits: title substring hits appended ('nvid' finds Nvidia)", ids(partial).includes(9007), ids(partial));
  const ex = await get("black friday -holiday");
  check("-exclusions understood", ex.status === 200 && !ids(ex).includes(9003) && ids(ex).includes(9001), ids(ex));
}

/* ---------------------------------------------------------------- basic */

section("engine basic (function missing → fallback, remembered)");
{
  stub.state.missingRpc = ["search_articles"];
  let r = await get("black friday");
  check("falls back to basic", r.status === 200 && r.json.engine === "basic", r.json?.engine);
  check("AND across words, drafts never", ids(r).includes(9001) && ids(r).includes(9003) && ids(r).includes(9002) && !ids(r).includes(9004) && !ids(r).includes(9005), ids(r));
  check("ranking: phrase in title, then all words in title, then body only", ids(r).slice(0, 3).join() === "9001,9002,9003", ids(r));
  check("marks inside the snippet, plain text", marksOk(r.json.articles.items) && r.json.articles.items.every((c) => !/[<>]/.test(c.snippet)));
  const body = r.json.articles.items.find((c) => c.id === 9003);
  check("body hit: snippet around the words", body && /Black Friday/.test(body.snippet) && body.marks.length >= 1, body?.snippet);
  stub.state.missingRpc = null;
  const rpcBefore = stub.log.filter((l) => l.rpc === "search_articles").length;
  r = await get("black friday");
  const rpcAfter = stub.log.filter((l) => l.rpc === "search_articles").length;
  check("the missing function is remembered (no retry for 10 minutes)", r.json.engine === "basic" && rpcAfter === rpcBefore, [r.json.engine, rpcBefore, rpcAfter]);

  r = await get("zebra");
  check("a word only inside markup is no hit", !ids(r).includes(9006), ids(r));
  r = await get("story");
  check("capped at 50 + 50 candidates, flagged", r.json.articles.capped === true && r.json.articles.total <= 100 && r.json.articles.total >= 50, [r.json.articles.capped, r.json.articles.total]);
  const all = [];
  let cursor = null;
  for (let i = 0; i < 20; i++) {
    const p = await get("story", `&limit=20${cursor ? `&cursor=${cursor}` : ""}`);
    all.push(...ids(p));
    cursor = p.json.articles.nextCursor;
    if (!cursor) break;
  }
  check("paging walks every candidate once", all.length === r.json.articles.total && new Set(all).size === all.length, [all.length, r.json.articles.total]);
  r = await get("friday");
  check("channel hits (name or description), with counts", r.json.channels.some((c) => c.id === 900 && c.articleCount === 1 && "subscribers" in c), r.json.channels);
  r = await get("retail");
  check("topic hits from the topic index", r.json.topics.some((x) => x.slug === "retail" && x.count > 0), r.json.topics);
  r = await get("friday", "&cursor=" + p2cursor());
  check("channels and topics only on the first page", r.status === 200 && r.json.channels.length === 0 && r.json.topics.length === 0);
}

function p2cursor() {
  return Buffer.from(JSON.stringify({ s: "search", o: 1 })).toString("base64url");
}

section("bad and hostile input");
{
  for (const q of ["", "a", " b ", "x".repeat(81), "%%", "()", '""']) {
    const r = await get(q);
    check(`q=${JSON.stringify(q.length > 10 ? q.slice(0, 10) + "…" : q)} → 400 bad_query, no-store`, r.status === 400 && r.json?.code === "bad_query" && r.headers.get("cache-control") === "no-store", [r.status, r.json]);
  }
  for (const q of ["black%friday", "black,friday", "black(friday)", 'black "friday', "o'brien's", "black_friday", "a*b*c", "black\\friday"]) {
    const r = await get(q);
    check(`hostile q ${JSON.stringify(q)} handled (200)`, r.status === 200 && Array.isArray(r.json.articles.items), [r.status, r.json]);
  }
  const r = await api.request("GET", "/api/search?q=black&cursor=garbage");
  check("bad cursor → 400 bad_cursor", r.status === 400 && r.json?.code === "bad_cursor", r.json);
  const signed = await api.request("GET", "/api/search?q=black+friday", { headers: { authorization: "Bearer anything" } });
  const anon = await get("black friday");
  check("identical with a token (Authorization not read)", signed.text === anon.text);
}

await api.close();
await stub.close();
process.stdout.write(out.join("\n") + "\n");
process.stdout.write(failures ? `\n${failures} check(s) failed.\n` : "\nAll search checks passed.\n");
process.exit(failures ? 1 : 0);
