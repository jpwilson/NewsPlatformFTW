#!/usr/bin/env node
/**
 * Offline tests for the round 2 feed (api/_lib/feed.js, api/_lib/topics.js)
 * through the real API (api/index.ts) against the in-memory stub, which caps
 * every read at 1,000 rows like production.
 *
 *   node scripts/test-feed.mjs           (npm run test:feed)
 *   node scripts/test-feed.mjs --quick   (skip the 50,000-article walk)
 *   NP_TEST_VERBOSE=1 node scripts/test-feed.mjs
 *
 * Nothing here touches the network beyond 127.0.0.1 and no .env file is
 * loaded (scripts/lib/load-api.mjs).
 */

import { startStubSupabase, timestampKey } from "./lib/stub-supabase.mjs";
import { loadApi } from "./lib/load-api.mjs";
import { DEMO, syntheticSeed } from "./lib/seed-data.mjs";
import { topicSlug } from "../shared/topics.js";

const QUICK = process.argv.includes("--quick");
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
const flush = () => {
  process.stdout.write(out.join("\n") + "\n");
  out.length = 0;
};

const CARD_KEYS = "channel,comments,createdAt,dislikes,excerpt,id,image,likes,location,minutes,slug,title,topic,views";

/* ------------------------------------------------------------- oracles */

/** Published rows of the seed, as the feed must order them for `newest`. */
function oracleNewest(tables, asc = false) {
  const s = asc ? 1 : -1;
  return tables.articles
    .filter((a) => a.published === true)
    .sort((a, b) => {
      const ta = timestampKey(a.created_at);
      const tb = timestampKey(b.created_at);
      if (ta !== tb) return ta < tb ? -s : s;
      return s * (a.id - b.id);
    })
    .map((a) => a.id);
}

/** Category ids of a topic slug, sub-categories included (independent of topics.js). */
function oracleTopicCats(tables, slug) {
  const cats = tables.categories;
  const out = new Set(cats.filter((c) => topicSlug(c.name) === slug).map((c) => c.id));
  let grew = true;
  while (grew) {
    grew = false;
    for (const c of cats) if (c.parent_id != null && out.has(c.parent_id) && !out.has(c.id)) out.add(c.id), (grew = true);
  }
  return out;
}
function oracleTopicArticles(tables, slug) {
  const cats = oracleTopicCats(tables, slug);
  const pub = new Set(tables.articles.filter((a) => a.published).map((a) => a.id));
  return new Set(tables.article_categories.filter((l) => cats.has(l.category_id) && pub.has(l.article_id)).map((l) => l.article_id));
}

/** Walks a feed URL to the end; returns { ids, pages, totals, errors }. */
async function walk(api, url, { headers } = {}) {
  const ids = [];
  const cards = [];
  let cursor = null;
  let pages = 0;
  let total;
  const errors = [];
  for (let guard = 0; guard < 5000; guard++) {
    const sep = url.includes("?") ? "&" : "?";
    const r = await api.request("GET", `${url}${cursor ? `${sep}cursor=${encodeURIComponent(cursor)}` : ""}`, { headers });
    if (r.status !== 200) {
      errors.push([r.status, r.json]);
      break;
    }
    pages++;
    if (pages === 1) total = r.json.total;
    else if ("total" in r.json) errors.push(["total on a later page"]);
    for (const c of r.json.items) {
      ids.push(c.id);
      cards.push(c);
    }
    cursor = r.json.nextCursor;
    if (!cursor) break;
  }
  return { ids, cards, pages, total, errors };
}

const sameList = (a, b) => a.length === b.length && a.every((x, i) => x === b[i]);
const firstDiff = (a, b) => {
  for (let i = 0; i < Math.max(a.length, b.length); i++) if (a[i] !== b[i]) return { at: i, got: a[i], want: b[i] };
  return null;
};

/* ----------------------------------------------------------- 2,500 run */

const { tables, facts } = syntheticSeed(2500);
const stub = await startStubSupabase({ tables, tokens: { [DEMO.token]: DEMO.uid } });
const api = await loadApi({ supabaseUrl: stub.url });
const db = stub.db;

section("Stub behaves like production's PostgREST");
{
  const r = await fetch(`${stub.url}/rest/v1/articles?select=id&limit=5000`);
  const rows = await r.json();
  check("a read is capped at 1,000 rows", rows.length === 1000, rows.length);
}

section("GET /api/feed: newest, 2,500 articles");
{
  const want = oracleNewest(db);
  const w = await walk(api, "/api/feed?limit=50");
  check("no errors while walking", w.errors.length === 0, w.errors);
  check("every published article exactly once, in order (ties on created_at by id)", sameList(w.ids, want), firstDiff(w.ids, want));
  check("no duplicates", new Set(w.ids).size === w.ids.length);
  check("total on the first page = published count", w.total === facts.published, [w.total, facts.published]);
  check("more than 1,000 reachable (the old cap)", w.ids.length > 1000, w.ids.length);
  const drafts = new Set(db.articles.filter((a) => !a.published).map((a) => a.id));
  check("no draft or unpublished article", !w.ids.some((id) => drafts.has(id)));
  check("created_at ties exist in the seed", new Set(db.articles.map((a) => a.created_at)).size < db.articles.length);

  const asc = await walk(api, "/api/feed?limit=50&dir=asc");
  check("dir=asc walks oldest first, every article once", sameList(asc.ids, oracleNewest(db, true)), firstDiff(asc.ids, oracleNewest(db, true)));

  const d = await walk(api, "/api/feed");
  check("default limit 24 walk matches", sameList(d.ids, want) && d.pages === Math.ceil(want.length / 24), [d.pages]);
}

section("Cards");
{
  const r = await api.request("GET", "/api/feed?limit=50");
  const c = r.json.items[0];
  check("exact card keys", Object.keys(c).sort().join() === CARD_KEYS, Object.keys(c).sort().join());
  check("no body or per-reader field anywhere", !/"content"|userReaction|user_reaction/.test(r.text));
  check("a 24-card page is small (< 20 KB)", (await api.request("GET", "/api/feed")).text.length < 20000);
  const withImg = r.json.items.find((x) => x.image && x.image.url.startsWith("/media/"));
  check("our photos are /media URLs", !!withImg && !r.text.includes("/storage/v1/"), withImg?.image);
  check("cover is the lowest (order, id) and alt drops the credit", withImg && /^\/media\/c\/cover-/.test(withImg.image.url) && !/Photo:/.test(withImg.image.alt), withImg?.image);
  const wiki = (await walk(api, "/api/feed?limit=50")).cards.find((x) => x.image && /wikimedia/.test(x.image.url));
  check("Wikimedia covers keep their URL", !!wiki);
  const withDek = db.articles.find((a) => a.published && a.content.includes("article-dek"));
  const card = (await walk(api, "/api/feed?limit=50")).cards.find((x) => x.id === withDek.id);
  check("excerpt is the standfirst", card && card.excerpt.startsWith("Standfirst for story"), card?.excerpt);
  check("minutes >= 1", card && card.minutes >= 1);
  const tagged = db.article_categories.find((l) => l.is_primary && db.articles.find((a) => a.id === l.article_id && a.published) && l.category_id === 25);
  const tcard = (await walk(api, "/api/feed?limit=50&topic=artificial-intelligence")).cards.find((x) => x.id === tagged?.article_id);
  check("topic is the primary category as { slug, name }", tcard && tcard.topic?.slug === "artificial-intelligence" && tcard.topic.name === "Artificial Intelligence", tcard?.topic);
}

section("Exact counts past the 1,000-row cap");
{
  const all = await walk(api, "/api/feed?limit=50");
  const busy = all.cards.find((c) => c.id === facts.busyArticleId);
  const busyWant = db.comments.filter((c) => c.article_id === facts.busyArticleId).length;
  check("1,500+ comments on one article counted exactly", busyWant >= 1500 && busy?.comments === busyWant, [busy?.comments, busyWant]);
  const liked = all.cards.find((c) => c.id === facts.likedArticleId);
  const row = db.articles.find((a) => a.id === facts.likedArticleId);
  check("1,200 real likes + admin likes", liked?.likes === 1200 + row.admin_like_count, [liked?.likes, row.admin_like_count]);
  check("30 real dislikes + admin; user_id 0 rows ignored", liked?.dislikes === 30 + row.admin_dislike_count, liked?.dislikes);
}

section("Filters");
{
  const ch = await walk(api, `/api/feed?limit=50&channel=${facts.bigChannelId}`);
  check("channel: only that channel, total exact", ch.cards.every((c) => c.channel.id === facts.bigChannelId) && ch.total === facts.bigChannelPublished && ch.ids.length === facts.bigChannelPublished, [ch.total, facts.bigChannelPublished]);
  const two = await walk(api, "/api/feed?limit=50&channel=2,3");
  const wantTwo = db.articles.filter((a) => a.published && (a.channel_id === 2 || a.channel_id === 3)).length;
  check("channel list is OR-ed", two.ids.length === wantTwo && two.total === wantTwo, [two.ids.length, wantTwo]);

  const loc = await walk(api, "/api/feed?limit=50&location=johannes");
  const wantLoc = db.articles.filter((a) => a.published && /johannes/i.test(a.location || "")).length;
  check("location: case-insensitive substring", loc.ids.length === wantLoc && wantLoc > 0 && loc.cards.every((c) => /johannesburg/i.test(c.location)), [loc.ids.length, wantLoc]);
  const hostile = await api.request("GET", "/api/feed?location=" + encodeURIComponent('%_\\,()"'));
  check("hostile location is harmless", hostile.status === 200, hostile.status);

  for (const slug of ["technology", "adult-education", "retail", "business-finance", "cafe-culture"]) {
    const want = oracleTopicArticles(db, slug);
    const t = await walk(api, `/api/feed?limit=50&topic=${slug}`);
    check(`topic ${slug}: every tagged article (sub-topics, merged duplicates) once, total exact`, t.ids.length === want.size && new Set(t.ids).size === t.ids.length && t.ids.every((id) => want.has(id)) && t.total === want.size, [t.ids.length, want.size, t.total]);
  }
  const multi = await walk(api, "/api/feed?limit=50&topic=sports,science");
  const wantMulti = new Set([...oracleTopicArticles(db, "sports"), ...oracleTopicArticles(db, "science")]);
  check("topic list is OR-ed, no duplicates", multi.ids.length === wantMulti.size && new Set(multi.ids).size === multi.ids.length, [multi.ids.length, wantMulti.size]);
  const combo = await walk(api, "/api/feed?limit=50&topic=technology&channel=2,3,4,5&dir=asc");
  const tech = oracleTopicArticles(db, "technology");
  const wantCombo = oracleNewest(db, true).filter((id) => tech.has(id) && [2, 3, 4, 5].includes(db.articles.find((a) => a.id === id).channel_id));
  check("topic + channel + asc combine, in order", sameList(combo.ids, wantCombo), firstDiff(combo.ids, wantCombo));
}

section("Sorts");
{
  const pub = db.articles.filter((a) => a.published);
  const tkey = (a) => timestampKey(a.created_at);
  const by = (val, asc) => (a, b) => {
    const s = asc ? 1 : -1;
    const va = val(a), vb = val(b);
    if (va === null && vb !== null) return 1;
    if (vb === null && va !== null) return -1;
    if (va !== vb) return (va < vb ? -1 : 1) * s;
    if (tkey(a) !== tkey(b)) return (tkey(a) < tkey(b) ? -1 : 1) * s;
    return (a.id - b.id) * s;
  };
  const comments = new Map();
  for (const c of db.comments) comments.set(c.article_id, (comments.get(c.article_id) || 0) + 1);
  const real = (like) => {
    const m = new Map();
    for (const r of db.reactions) if (r.user_id > 0 && r.is_like === like) m.set(r.article_id, (m.get(r.article_id) || 0) + 1);
    return m;
  };
  const likes = real(true), dislikes = real(false);
  const vals = {
    views: (a) => a.view_count,
    title: (a) => a.title,
    category: (a) => a.category,
    comments: (a) => comments.get(a.id) || 0,
    likes: (a) => (likes.get(a.id) || 0) + (a.admin_like_count || 0),
    dislikes: (a) => (dislikes.get(a.id) || 0) + (a.admin_dislike_count || 0),
  };
  for (const [sort, val] of Object.entries(vals)) {
    for (const dir of ["desc", "asc"]) {
      const want = pub.slice().sort(by(val, dir === "asc")).map((a) => a.id);
      const w = await walk(api, `/api/feed?limit=50&sort=${sort}&dir=${dir}`);
      check(`sort=${sort} dir=${dir}: every article once, in order`, w.errors.length === 0 && sameList(w.ids, want) && w.total === want.length, w.errors.length ? w.errors : firstDiff(w.ids, want));
    }
  }
  const t = await walk(api, "/api/feed?limit=50&sort=comments&topic=technology");
  check("ranked sort respects the topic filter", t.ids.length === oracleTopicArticles(db, "technology").size, t.ids.length);
}

section("Errors");
{
  let r = await api.request("GET", "/api/feed?cursor=not-a-cursor");
  check("bad cursor → 400 bad_cursor, no-store", r.status === 400 && r.json?.code === "bad_cursor" && r.headers.get("cache-control") === "no-store", [r.status, r.json]);
  const p1 = await api.request("GET", "/api/feed?sort=views");
  r = await api.request("GET", `/api/feed?cursor=${p1.json.nextCursor}`);
  check("cursor from another sort → 400 bad_cursor", r.status === 400 && r.json?.code === "bad_cursor", r.json);
  const forged = Buffer.from(JSON.stringify({ s: "newest", t: '2026-01-01",id.gt.0)', i: 5 })).toString("base64url");
  r = await api.request("GET", `/api/feed?cursor=${forged}`);
  check("forged timestamp in a cursor → 400 (never reaches a filter)", r.status === 400 && r.json?.code === "bad_cursor", r.json);
  r = await api.request("GET", "/api/feed?sort=random");
  check("unknown sort → 400 bad_sort", r.status === 400 && r.json?.code === "bad_sort", r.json);
  r = await api.request("GET", "/api/feed?dir=sideways");
  check("unknown dir → 400 bad_sort", r.status === 400 && r.json?.code === "bad_sort", r.json);
  r = await api.request("GET", "/api/feed?topic=no-such-topic");
  check("unknown topic → 404 topic_not_found", r.status === 404 && r.json?.code === "topic_not_found", r.json);
  r = await api.request("GET", "/api/feed?topic=draft-only-topic");
  check("topic with drafts only → 404", r.status === 404 && r.json?.code === "topic_not_found", r.json);
  r = await api.request("GET", "/api/feed?limit=500");
  check("limit clamped to 50", r.status === 200 && r.json.items.length === 50);
  r = await api.request("GET", "/api/feed?limit=0");
  check("limit clamped to 1", r.status === 200 && r.json.items.length === 1);
  r = await api.request("GET", `/api/feed?channel=${facts.emptyChannelId}`);
  check("empty result → 200 { items: [], nextCursor: null, total: 0 }", r.status === 200 && r.json.items.length === 0 && r.json.nextCursor === null && r.json.total === 0, r.json);
}

section("Shared cache safety: nothing per reader");
{
  const anon = await api.request("GET", "/api/feed?limit=50");
  const before = stub.log.filter((l) => l.auth).length;
  const signed = await api.request("GET", "/api/feed?limit=50", { headers: { authorization: `Bearer ${DEMO.token}` } });
  const after = stub.log.filter((l) => l.auth).length;
  check("public cache header", anon.headers.get("cache-control") === "public, max-age=0, s-maxage=60, stale-while-revalidate=300", anon.headers.get("cache-control"));
  check("identical body with and without a token", anon.text === signed.text);
  check("same header with a token", signed.headers.get("cache-control") === anon.headers.get("cache-control"));
  check("the token is never verified (Authorization is not read)", after === before, [before, after]);
  check("no Vary: Authorization needed", !/authorization/i.test(anon.headers.get("vary") || ""), anon.headers.get("vary"));
}

section("GET /api/me/reactions");
{
  let r = await api.request("GET", "/api/me/reactions");
  check("401 unauthorized without a token, private no-store", r.status === 401 && r.json?.code === "unauthorized" && r.headers.get("cache-control") === "private, no-store", [r.status, r.json]);
  r = await api.request("GET", "/api/me/reactions", { headers: { authorization: "Bearer wrong" } });
  check("401 with a bad token", r.status === 401, r.status);
  r = await api.request("GET", "/api/me/reactions", { headers: { authorization: `Bearer ${DEMO.token}` } });
  check("the reader's map", r.status === 200 && JSON.stringify(r.json.reactions) === JSON.stringify(facts.demoReactions), [r.json, facts.demoReactions]);
  check("private, no-store", r.headers.get("cache-control") === "private, no-store", r.headers.get("cache-control"));
}

section("GET /api/topics");
{
  let r = await api.request("GET", "/api/topics");
  const list = r.json?.topics || [];
  const bySlug = Object.fromEntries(list.map((t) => [t.slug, t]));
  check("cached 600 s", r.headers.get("cache-control") === "public, max-age=0, s-maxage=600, stale-while-revalidate=3600", r.headers.get("cache-control"));
  check("only topics with articles (no draft-only, no empty)", list.length > 0 && list.every((t) => t.count > 0) && !bySlug["draft-only-topic"] && !bySlug["empty-topic"]);
  check("duplicate names merge into one topic", list.filter((t) => t.slug === "adult-education").length === 1 && list.filter((t) => t.slug === "retail").length === 1);
  for (const slug of ["technology", "adult-education", "retail", "artificial-intelligence", "cafe-culture"]) {
    check(`count of ${slug} is distinct articles incl. sub-topics`, bySlug[slug]?.count === oracleTopicArticles(db, slug).size, [bySlug[slug]?.count, oracleTopicArticles(db, slug).size]);
  }
  check("parent slugs", bySlug["artificial-intelligence"]?.parent === "technology" && bySlug["machine-learning"]?.parent === "artificial-intelligence" && bySlug.technology?.parent === null);
  check("indexable at 3+, Chess (2) is not", bySlug.chess?.count === 2 && bySlug.chess.indexable === false && bySlug.technology.indexable === true, bySlug.chess);
  check("ordered by count descending", list.every((t, i) => i === 0 || list[i - 1].count >= t.count));
  r = await api.request("GET", "/api/topics/machine-learning");
  check("one topic: parents chain and children", r.status === 200 && r.json.parents.map((p) => p.slug).join() === "technology,artificial-intelligence" && Array.isArray(r.json.children), r.json);
  r = await api.request("GET", "/api/topics/technology");
  check("children with counts", r.json.children.some((c) => c.slug === "artificial-intelligence" && c.count > 0), r.json.children);
  const feed = await api.request("GET", "/api/feed?topic=technology");
  check("feed total equals the topic count", feed.json.total === r.json.count, [feed.json.total, r.json.count]);
  r = await api.request("GET", "/api/topics/draft-only-topic");
  check("draft-only topic → 404 topic_not_found", r.status === 404 && r.json?.code === "topic_not_found");
  r = await api.request("GET", "/api/topics/nope");
  check("unknown → 404, no-store", r.status === 404 && r.headers.get("cache-control") === "no-store");
}

section("Legacy routes untouched");
{
  const r = await api.request("GET", "/api/articles");
  check("GET /api/articles still returns at most 1,000", r.status === 200 && Array.isArray(r.json) && r.json.length === 1000, r.json?.length);
}

await api.close();
await stub.close();
flush();

/* ---------------------------------------------------------- 50,000 run */

if (!QUICK) {
  section("GET /api/feed: newest, 50,000 articles");
  const started = Date.now();
  const big = syntheticSeed(50000, { seed: 7 });
  const stub2 = await startStubSupabase({ tables: big.tables, quietLog: true });
  const api2 = await loadApi({ supabaseUrl: stub2.url });
  const want = oracleNewest(stub2.db);
  const w = await walk(api2, "/api/feed?limit=50");
  check("every published article exactly once, in order", w.errors.length === 0 && sameList(w.ids, want), w.errors.length ? w.errors : firstDiff(w.ids, want));
  check("total exact", w.total === big.facts.published, [w.total, big.facts.published]);
  const t = await walk(api2, "/api/feed?limit=50&topic=technology");
  check("a topic walk at 50,000 is complete", t.ids.length === oracleTopicArticles(stub2.db, "technology").size && t.total === t.ids.length, [t.ids.length, t.total]);
  out.push(`  (${w.pages + t.pages} pages in ${((Date.now() - started) / 1000).toFixed(1)} s)`);
  await api2.close();
  await stub2.close();
  flush();
}

process.stdout.write(failures ? `\n${failures} check(s) failed.` : "\nAll feed checks passed.\n");
process.exit(failures ? 1 : 0);
