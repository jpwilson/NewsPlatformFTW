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
import { channelList, REVIEWED_USER_IDS } from "../api/_lib/feed.js";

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

const FEED_CACHE = "public, max-age=0, s-maxage=60, stale-while-revalidate=300";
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

section("GET /api/home");
{
  // The old client algorithm (home-page.tsx pickHero / Most read), run over
  // every published article, newest first, as the oracle.
  const list = oracleNewest(db).map((id) => db.articles.find((a) => a.id === id));
  const time = (a) => new Date(a.created_at).getTime();
  const oracleHero = (algo) => {
    if ((algo.heroMode === "manual" || algo.heroMode === "manual_sponsored") && algo.featuredArticleId != null) {
      const pinned = list.find((a) => a.id === algo.featuredArticleId);
      if (pinned) return pinned;
    }
    if (algo.heroMode === "newest") return list.reduce((m, a) => (time(a) > time(m) ? a : m), list[0]);
    if (algo.heroMode === "most_read_all_time") return list.reduce((m, a) => (a.view_count > m.view_count ? a : m), list[0]);
    const windowMs = (algo.heroRecencyHours || 24) * 3600000;
    const newest = list.reduce((m, a) => Math.max(m, time(a)), 0);
    // Most read of the window's 20 most read that has a photo, else the most read.
    const top = list.filter((a) => newest - time(a) <= windowMs).sort((a, b) => b.view_count - a.view_count).slice(0, 20);
    return top.find((a) => db.article_images.some((i) => i.article_id === a.id)) || top[0] || list[0];
  };
  const oracleMostRead = (win) => {
    const h = { "24h": 24, "7d": 168, "30d": 720 }[win];
    const now = Date.now();
    const byViews = (arr) => arr.slice().sort((a, b) => b.view_count - a.view_count).slice(0, 5).map((a) => a.id);
    const inWin = list.filter((a) => h === undefined || now - time(a) <= h * 3600000);
    return inWin.length ? byViews(inWin) : byViews(list);
  };
  const settingsRow = db.homepage_settings[0];
  const draft = db.articles.find((a) => !a.published);
  const pinned = list[40];
  const modes = [
    ["recency_most_read", null, 24],
    ["recency_most_read", null, 6],
    ["newest", null, 24],
    ["most_read_all_time", null, 24],
    ["manual", pinned.id, 24],
    ["manual_sponsored", pinned.id, 24],
    ["manual", draft.id, 24],
  ];
  for (const [mode, featured, hours] of modes) {
    Object.assign(settingsRow, { hero_mode: mode, featured_article_id: featured, hero_recency_hours: hours });
    const r = await api.request("GET", "/api/home");
    const want = oracleHero({ heroMode: mode, featuredArticleId: featured, heroRecencyHours: hours });
    check(`hero ${mode}${featured === draft.id ? " (pinned draft ignored)" : ""}, ${hours} h = old client rule`, r.status === 200 && r.json.hero?.id === want.id, [r.json?.hero?.id, want.id]);
    check(`  heroSponsored`, r.json.heroSponsored === (mode === "manual_sponsored"), r.json.heroSponsored);
  }
  Object.assign(settingsRow, { hero_mode: "recency_most_read", featured_article_id: null, hero_recency_hours: 24 });
  for (const win of ["24h", "7d", "30d", "all"]) {
    settingsRow.most_read_window = win;
    const r = await api.request("GET", "/api/home");
    const want = oracleMostRead(win);
    check(`mostRead ${win}: top 5 by views = old client rule`, sameList(r.json.mostRead.map((c) => c.id), want), [r.json.mostRead.map((c) => c.id), want]);
  }
  settingsRow.most_read_window = "7d";
  {
    // The approved accounts (Admin -> Homepage): set, kept private, applied.
    const auth = { authorization: `Bearer ${DEMO.token}` };
    const save = (names, headers = auth) => api.request("PUT", "/api/homepage/settings", { headers, body: { frontPageUsernames: names } });
    const theirs = new Set(db.channels.filter((c) => c.user_id === DEMO.userId).map((c) => c.id));
    const isTheirs = (card) => theirs.has(card?.channel?.id);
    const before = (await api.request("GET", "/api/home")).json;
    check("front page, no approved accounts: everyone's stories", before.mostRead.some((c) => !isTheirs(c)) && before.channels.some((c) => !theirs.has(c.id)));

    const anon = await save([DEMO.username], {});
    const reader = await save([DEMO.username]);
    check("approved accounts: only an admin can save them", anon.status === 403 && reader.status === 403 && settingsRow.front_page_user_ids.length === 0, [anon.status, reader.status]);
    db.admin_users.push({ user_id: DEMO.uid });
    const typo = await save([DEMO.username, "nobody-here"]);
    check("approved accounts: an unknown username is named, nothing is saved", typo.status === 400 && /nobody-here/.test(typo.json.error) && settingsRow.front_page_user_ids.length === 0, typo.json);
    const saved = await save([` ${DEMO.username} `, DEMO.username]);
    check("approved accounts: stored as ids, sent back as usernames", saved.status === 200 && sameList(saved.json.frontPageUsernames, [DEMO.username]) && sameList(settingsRow.front_page_user_ids, [DEMO.userId]), saved.json);
    const pub = await api.request("GET", "/api/homepage/settings");
    const adm = await api.request("GET", "/api/homepage/settings", { headers: auth });
    check("approved accounts: shown to admins only", !/frontPage/.test(pub.text) && sameList(adm.json.frontPageUsernames, [DEMO.username]), pub.json);

    const home = await api.request("GET", "/api/home");
    check("approved accounts: the lead, Most read and Discover are only theirs", isTheirs(home.json.hero) && home.json.mostRead.length > 0 && home.json.mostRead.every(isTheirs) && home.json.channels.length > 0 && home.json.channels.every((c) => theirs.has(c.id)), home.json.mostRead.map((c) => c.channel));
    check("approved accounts: not in the public home data", !/frontPage/.test(home.text));
    const front = await walk(api, "/api/feed?front=1&limit=50");
    const wantFront = list.filter((a) => theirs.has(a.channel_id)).map((a) => a.id);
    check("approved accounts: the front feed has all their stories, once, in order", wantFront.length > 0 && sameList(front.ids, wantFront), firstDiff(front.ids, wantFront));
    const outside = list.find((a) => !theirs.has(a.channel_id));
    const own = (await api.request("GET", `/api/feed?channel=${outside.channel_id}`)).json;
    const all = (await api.request("GET", "/api/feed")).json;
    check("approved accounts: other channels and the full feed are unaffected", own.total > 0 && all.total === list.length, [own.total, all.total]);
    Object.assign(settingsRow, { hero_mode: "manual_sponsored", featured_article_id: outside.id });
    const paid = (await api.request("GET", "/api/home")).json;
    check("approved accounts: a sponsored lead can come from anyone", paid.hero.id === outside.id && paid.heroSponsored === true);
    Object.assign(settingsRow, { hero_mode: "recency_most_read", featured_article_id: null });
    const cleared = await save([]);
    check("approved accounts: an empty list means everyone again", cleared.status === 200 && (await api.request("GET", "/api/home")).json.hero.id === before.hero.id);
    db.admin_users.length = 0;

    // Before the column exists (or a list is saved): the built-in reviewed accounts.
    const ownerOf = new Map(db.channels.map((c) => [c.id, c.user_id]));
    delete settingsRow.front_page_user_ids;
    const builtIn = await walk(api, "/api/feed?front=1&limit=50");
    const reviewed = list.filter((a) => REVIEWED_USER_IDS.includes(ownerOf.get(a.channel_id))).map((a) => a.id);
    check("no saved list: the front feed is the built-in reviewed accounts", reviewed.length > 0 && reviewed.length < list.length && sameList(builtIn.ids, reviewed), firstDiff(builtIn.ids, reviewed));
    settingsRow.front_page_user_ids = [];
  }
  const r = await api.request("GET", "/api/home");
  check("settings mapped", r.json.settings.heroMode === "recency_most_read" && r.json.settings.mostReadWindow === "7d", r.json.settings);
  check("total = published", r.json.total === facts.published, r.json.total);
  check("12 channels with articles, with a ≤160-char plain description", r.json.channels.length === 12 && r.json.channels.every((c) => c.articleCount > 0 && c.description.length <= 160 && !/[<>]/.test(c.description)), r.json.channels[0]);
  check("public cache, nothing per reader", r.headers.get("cache-control") === FEED_CACHE && !/userReaction/.test(r.text));
  const signed = await api.request("GET", "/api/home", { headers: { authorization: `Bearer ${DEMO.token}` } });
  check("identical with a token", signed.text === r.text);
}

section("channel descriptions");
{
  // Channel 1 has a story; the others have none, so their text is never read.
  let read = 0;
  const empty = (id) => ({ id, name: `E${id}`, get description() { read++; return "x"; } });
  const data = {
    channels: [{ id: 1, name: "One", description: `<p>About , this <b>channel</b> &amp; more.</p>` }, { id: 2, name: "Two", description: "<".repeat(200_000) }, empty(3), empty(4)],
    articles: [{ channel_id: 1 }, { channel_id: 2 }],
    subscriptions: [],
  };
  const from = (table) => {
    let rows = data[table];
    const q = { select: () => q, eq: () => q, order: () => q, range: (a, b) => ((rows = data[table].slice(a, b + 1)), q), then: (ok, no) => Promise.resolve({ data: rows, error: null }).then(ok, no) };
    return q;
  };
  const started = Date.now();
  const list = await channelList({ from }, { description: true });
  check("only channels with stories are listed", sameList(list.map((c) => c.id), [1, 2]), list.map((c) => c.id));
  check("text of channels without stories is not read", read === 0, read);
  check("a description is plain text", list[0].description === "About, this channel & more.", list[0].description);
  check("a very long description is quick and cut to 160 characters", Date.now() - started < 1000 && list[1].description.length <= 160, [Date.now() - started, list[1].description.length]);
}

section("GET /api/feed/channels and /api/feed/locations");
{
  let r = await api.request("GET", "/api/feed/channels");
  const list = r.json;
  const subs = (id) => db.subscriptions.filter((s) => s.channel_id === id).length;
  const arts = (id) => db.articles.filter((a) => a.published && a.channel_id === id).length;
  check("channels with published articles only (empty channel left out)", Array.isArray(list) && list.length > 0 && list.every((c) => c.articleCount > 0) && !list.some((c) => c.id === facts.emptyChannelId));
  check("exact keys", Object.keys(list[0]).sort().join() === "articleCount,id,name,profileImage,slug,subscribers,userId", Object.keys(list[0]));
  check("subscribers = real + admin, articleCount exact", list.every((c) => c.subscribers === subs(c.id) + (db.channels.find((x) => x.id === c.id).admin_subscriber_count || 0) && c.articleCount === arts(c.id)));
  check("most subscribers first", list.every((c, i) => i === 0 || list[i - 1].subscribers >= c.subscribers));
  check("public cache", r.headers.get("cache-control") === FEED_CACHE);
  r = await api.request("GET", "/api/feed/locations?q=joh");
  check("typeahead: distinct matches", r.status === 200 && r.json.locations.includes("Johannesburg, South Africa") && r.json.locations.includes("Johor Bahru, Malaysia") && r.json.locations.length <= 8, r.json);
  r = await api.request("GET", "/api/feed/locations?q=j");
  check("q under 2 chars → []", r.json.locations.length === 0);
  r = await api.request("GET", "/api/feed/locations?q=" + encodeURIComponent("%_,()"));
  check("hostile q is harmless", r.status === 200, r.status);
}

section("Changed legacy routes");
{
  const me = { authorization: `Bearer ${DEMO.token}` };
  const target = db.articles.find((a) => a.published && !db.reactions.some((x) => x.article_id === a.id && x.user_id === DEMO.userId) && !db.reactions.some((x) => x.article_id === a.id));
  const base = () => {
    const row = db.articles.find((a) => a.id === target.id);
    const real = (like) => db.reactions.filter((x) => x.article_id === target.id && x.user_id > 0 && x.is_like === like).length;
    return { likes: real(true) + row.admin_like_count, dislikes: real(false) + row.admin_dislike_count };
  };
  const before = base();
  let r = await api.request("POST", `/api/articles/${target.id}/reactions`, { headers: me, body: { isLike: true } });
  check("POST reactions by numeric id → 200 (was 404)", r.status === 200, [r.status, r.json]);
  check("like: totals include admin counts, user_reaction true", r.json?.like_count === before.likes + 1 && r.json?.dislike_count === before.dislikes && r.json?.user_reaction === true && r.json?.articleId === target.id, [r.json, before]);
  r = await api.request("POST", `/api/articles/${target.slug}/reactions`, { headers: me, body: { isLike: false } });
  check("switch to dislike by slug: user_reaction false (was null)", r.json?.user_reaction === false && r.json.like_count === before.likes && r.json.dislike_count === before.dislikes + 1, r.json);
  r = await api.request("POST", `/api/articles/${target.id}/reactions`, { headers: me, body: { isLike: false } });
  check("same again removes: user_reaction null, totals back", r.json?.user_reaction === null && r.json.like_count === before.likes && r.json.dislike_count === before.dislikes, r.json);
  const draft = db.articles.find((a) => !a.published);
  r = await api.request("POST", `/api/articles/${draft.id}/reactions`, { headers: me, body: { isLike: true } });
  check("draft → 404", r.status === 404, r.status);
  r = await api.request("POST", `/api/articles/${target.id}/reactions`, { body: { isLike: true } });
  check("no token → 401", r.status === 401, r.status);

  r = await api.request("GET", "/api/channels");
  const ch = r.json.find((c) => c.id === facts.bigChannelId);
  check("GET /api/channels: userId added, counts exact", ch && ch.userId === ch.user_id && ch.articleCount === facts.bigChannelPublished && ch.subscriberCount === db.subscriptions.filter((s) => s.channel_id === ch.id).length + db.channels.find((c) => c.id === ch.id).admin_subscriber_count, ch && { userId: ch.userId, articleCount: ch.articleCount, subscriberCount: ch.subscriberCount });
  check("GET /api/channels: every channel, old keys kept", r.json.length === db.channels.length && ["subscriberCount", "articleCount", "name", "user_id"].every((k) => k in ch) && !("admin_subscriber_count" in ch));
  check("GET /api/channels: listCacheHeaders kept", r.headers.get("cache-control") === "public, s-maxage=60, stale-while-revalidate=300");

  const liked = db.articles.find((a) => a.id === facts.likedArticleId);
  r = await api.request("GET", `/api/articles/${liked.id}`);
  check("GET /api/articles/:id counts every reaction (1,200 + admin)", r.json?.like_count === 1200 + liked.admin_like_count, r.json?.like_count);
  check("  published, no token → public s-maxage=60, Vary: Authorization", r.headers.get("cache-control") === "public, s-maxage=60, stale-while-revalidate=300" && /Authorization/.test(r.headers.get("vary") || ""), [r.headers.get("cache-control"), r.headers.get("vary")]);
  r = await api.request("GET", `/api/articles/${liked.id}`, { headers: me });
  check("  with a token → private, no-store", r.headers.get("cache-control") === "private, no-store", r.headers.get("cache-control"));
  r = await api.request("GET", `/api/articles/${liked.id}?preview=x`);
  check("  with ?preview → not shared", !/public/.test(r.headers.get("cache-control") || ""), r.headers.get("cache-control"));
  r = await api.request("GET", `/api/articles/${draft.id}`);
  check("  draft → 404", r.status === 404);
  r = await api.request("GET", "/api/categories");
  check("GET /api/categories cached an hour", r.headers.get("cache-control") === "public, max-age=0, s-maxage=3600, stale-while-revalidate=86400", r.headers.get("cache-control"));
  r = await api.request("GET", `/api/articles/${facts.busyArticleId}/comments`);
  check("GET /api/articles/:id/comments reads every comment", Array.isArray(r.json) && r.json.length === db.comments.filter((c) => c.article_id === facts.busyArticleId).length, r.json?.length);

  r = await api.request("GET", "/api/ai/latest-stories?category=technology&limit=100");
  const tech = oracleTopicArticles(db, "technology");
  check("ai/latest-stories?category=<slug> matches through categories (sub-topics too)", r.status === 200 && r.json.data.length > 0 && r.json.data.every((a) => tech.has(a.id)), [r.status, r.json?.data?.length]);
  const byName = await api.request("GET", "/api/ai/latest-stories?category=Technology&limit=100");
  check("  by category name, same result", JSON.stringify(byName.json.data.map((a) => a.id)) === JSON.stringify(r.json.data.map((a) => a.id)));

  r = await api.request("GET", "/api/user/channels", { headers: me });
  check("GET /api/user/channels: own channels with userId", r.status === 200 && r.json.length > 0 && r.json.every((c) => c.userId === DEMO.userId), r.json);
  check("  article and subscriber counts exact", r.json.every((c) => c.articleCount === db.articles.filter((a) => a.channel_id === c.id && a.published).length && c.subscriberCount === db.subscriptions.filter((s) => s.channel_id === c.id).length + (db.channels.find((x) => x.id === c.id).admin_subscriber_count || 0)), r.json.map((c) => [c.id, c.articleCount, c.subscriberCount]));
  const userReads = stub.log.filter((l) => l.table === "users" && /limit=10/.test(l.query));
  check("  no debug reads of other users", userReads.length === 0, userReads.length);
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
