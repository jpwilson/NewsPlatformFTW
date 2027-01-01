/**
 * The feed: story cards for home, topic and channel pages, filtered, sorted
 * and paged on the server (round 2). Contract: docs/feed-api.md.
 *
 *   registerFeedRoutes(app, { supabase, authenticateUser, getHomepageSettings })
 *     GET /api/feed              cards, cursor-paged
 *     GET /api/home              settings, hero, Most read, top channels, total
 *     GET /api/feed/channels     channels with published articles
 *     GET /api/feed/locations    location typeahead
 *     GET /api/me/reactions      the signed-in reader's own reactions (private)
 *
 * Rules:
 *   - Every endpoint except /api/me/reactions ignores Authorization and returns
 *     the same body to everyone, so a shared CDN cache is safe.
 *   - Published only: the service key bypasses RLS, so `.eq("published", true)`
 *     on every article read is the only guard (tests assert it).
 *   - One read per page for the cards, plus two reads limited to the page's
 *     ids for exact counts, both paged with fetchAllRows so a busy article
 *     (1,500 comments) cannot be cut at the 1,000-row cap.
 *   - The body never leaves the server: cards carry deriveExcerpt/readMinutes.
 *
 * Plain ESM with no npm imports (bundled into api/index.ts by esbuild).
 * Types: feed.d.ts.
 */

import { deriveExcerpt, readMinutes, sortImages, splitCaptionCredit, stripTags } from "../../shared/article-media.js";
import { fetchAllRows } from "./crawler-pages.js";
import { loadTopicIndex } from "./topics.js";

export const FEED_CACHE = "public, max-age=0, s-maxage=60, stale-while-revalidate=300";
export const NO_STORE = "no-store";
export const PRIVATE = "private, no-store";

export const DEFAULT_LIMIT = 24;
export const MAX_LIMIT = 50;
const SCAN_MAX = 2_000_000;
const RANK_MS = 60_000;
const STATS_MS = 5 * 60_000;
const MY_REACTIONS_MAX = 2000;

/** sort -> column (keyset or offset); comments/likes/dislikes are ranked in memory. */
export const SORTS = {
  newest: "created_at",
  views: "view_count",
  title: "title",
  category: "category",
  comments: null,
  likes: null,
  dislikes: null,
};
const RANKED = new Set(["comments", "likes", "dislikes"]);

const CARD_COLUMNS =
  "id, slug, title, content, created_at, location, view_count, admin_like_count, admin_dislike_count, channel_id";
const CARD_EMBEDS =
  "channel:channels(id, name, slug), images:article_images(id, image_url, caption, order), cats:article_categories(category_id, is_primary)";
/** The topic filter: a second, inner-joined alias of article_categories. */
const TOPIC_JOIN = "tf:article_categories!inner(category_id)";

/* --------------------------------------------------------------- cursor */

const b64 = (s) => Buffer.from(s, "utf8").toString("base64url");
const unb64 = (s) => Buffer.from(String(s), "base64url").toString("utf8");

/** Timestamps exactly as Postgres prints them (validated before they enter a filter). */
const TS_RE = /^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}:\d{2}(\.\d{1,6})?(Z|[+-]\d{2}(:?\d{2})?)?$/;

export function encodeCursor(obj) {
  return b64(JSON.stringify(obj));
}

/**
 * The decoded cursor for `sort`, or null when it is malformed or belongs to
 * another sort. newest: { s, t: timestamp | null, i: id }; others: { s, o }.
 */
export function decodeCursor(raw, sort) {
  let c;
  try {
    c = JSON.parse(unb64(raw));
  } catch {
    return null;
  }
  if (!c || typeof c !== "object" || c.s !== sort) return null;
  if (sort === "newest") {
    if (!Number.isSafeInteger(c.i)) return null;
    if (c.t !== null && !(typeof c.t === "string" && TS_RE.test(c.t))) return null;
    return { s: sort, t: c.t, i: c.i };
  }
  if (!Number.isSafeInteger(c.o) || c.o < 0 || c.o > SCAN_MAX) return null;
  return { s: sort, o: c.o };
}

/* --------------------------------------------------------------- params */

const first = (v) => (Array.isArray(v) ? v[0] : v);
const list = (v, max) =>
  String(first(v) ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean)
    .slice(0, max);

/** Location text safe inside an ilike pattern (wildcards and escapes removed). */
export const cleanLocation = (v) =>
  String(first(v) ?? "")
    .replace(/[%_\\*]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 80);

/**
 * Parsed and validated query of GET /api/feed.
 * @returns {{ error?: { status: number, code: string, error: string }, limit?: number, sort?: string,
 *   asc?: boolean, topics?: string[], channels?: number[], location?: string, cursor?: any }}
 */
export function parseFeedQuery(query = {}) {
  const n = parseInt(String(first(query.limit) ?? ""), 10);
  const limit = Number.isFinite(n) ? Math.min(MAX_LIMIT, Math.max(1, n)) : DEFAULT_LIMIT;
  const sort = String(first(query.sort) ?? "newest") || "newest";
  const dir = String(first(query.dir) ?? "desc") || "desc";
  if (!Object.prototype.hasOwnProperty.call(SORTS, sort) || !["asc", "desc"].includes(dir)) {
    return { error: { status: 400, code: "bad_sort", error: "Unknown sort or dir" } };
  }
  const channels = list(query.channel, 50)
    .map(Number)
    .filter((x) => Number.isSafeInteger(x) && x > 0);
  const topics = list(query.topic, 20).map((s) => s.toLowerCase());
  const location = cleanLocation(query.location);
  let cursor = null;
  const rawCursor = first(query.cursor);
  if (rawCursor !== undefined && rawCursor !== "") {
    cursor = decodeCursor(rawCursor, sort);
    if (!cursor) return { error: { status: 400, code: "bad_cursor", error: "Invalid cursor" } };
  }
  return { limit, sort, asc: dir === "asc", topics, channels, location, cursor, front: first(query.front) === "1" };
}

/* -------------------------------------------------------------- queries */

/**
 * Accounts on the front page until a list is saved in Admin -> Homepage:
 * reviewed 2026-12-31, they publish news and features rather than promotion.
 */
export const REVIEWED_USER_IDS = [1, 3, 4, 5, 200, 233];

/** Keeps an articles query to the given channels; null means every channel. */
const inChannels = (q, ids) => (ids ? q.in("channel_id", ids) : q);

/**
 * The channels the front page lists: those of the accounts an admin approved
 * (settings.frontPageUserIds). Null means every channel: no account is listed,
 * or none of them has a channel.
 */
export async function frontChannelIds(sb, settings) {
  const owners = (Array.isArray(settings?.frontPageUserIds) ? settings.frontPageUserIds : [])
    .map(Number)
    .filter((n) => Number.isSafeInteger(n) && n > 0);
  if (!owners.length) return null;
  const rows = await fetchAllRows(() => sb.from("channels").select("id").in("user_id", owners).order("id", { ascending: true }), {
    maxRows: SCAN_MAX,
  });
  return rows.length ? rows.map((r) => Number(r.id)) : null;
}

/**
 * Applies the shared filters (published, channel, location, topic ids) to an
 * `articles` query whose select includes TOPIC_JOIN when `topicIds` is set.
 */
function applyFilters(q, { channels, location, topicIds, front }) {
  q = inChannels(q.eq("published", true), front);
  if (channels && channels.length) q = q.in("channel_id", channels);
  if (location) q = q.ilike("location", `%${location}%`);
  if (topicIds && topicIds.length) q = q.in("tf.category_id", topicIds);
  return q;
}

const selectWith = (cols, topicIds) => (topicIds && topicIds.length ? `${cols}, ${TOPIC_JOIN}` : cols);

/** The keyset filter after a `newest` cursor. */
function keysetOr(cursor, asc) {
  const op = asc ? "gt" : "lt";
  // Nulls sort last in both directions, so they always follow a non-null cursor.
  return `created_at.${op}."${cursor.t}",and(created_at.eq."${cursor.t}",id.${op}.${cursor.i}),created_at.is.null`;
}

/**
 * Exact comment and real-reaction counts for some article ids.
 * @returns {Promise<Map<number, { comments: number, likes: number, dislikes: number }>>}
 */
export async function countsFor(sb, ids) {
  const out = new Map(ids.map((id) => [Number(id), { comments: 0, likes: 0, dislikes: 0 }]));
  if (!ids.length) return out;
  const [comments, reactions] = await Promise.all([
    fetchAllRows(() => sb.from("comments").select("article_id").in("article_id", ids).order("id"), { maxRows: SCAN_MAX }),
    fetchAllRows(
      () => sb.from("reactions").select("article_id, is_like").in("article_id", ids).gt("user_id", 0).order("id"),
      { maxRows: SCAN_MAX }
    ),
  ]);
  for (const c of comments) {
    const e = out.get(Number(c.article_id));
    if (e) e.comments++;
  }
  for (const r of reactions) {
    const e = out.get(Number(r.article_id));
    if (e) r.is_like ? e.likes++ : e.dislikes++;
  }
  return out;
}

/** The card for one article row (CARD_COLUMNS + CARD_EMBEDS). */
export function toCard(row, counts, topics) {
  const c = counts || { comments: 0, likes: 0, dislikes: 0 };
  const cats = Array.isArray(row.cats) ? row.cats : [];
  const primary = cats.find((x) => x && x.is_primary) || cats[0];
  const cover = sortImages(row.images || []).find((img) => img && img.image_url);
  const ch = Array.isArray(row.channel) ? row.channel[0] : row.channel;
  return {
    id: row.id,
    slug: row.slug || null,
    title: row.title || "",
    excerpt: deriveExcerpt(String(row.content || ""), 200),
    createdAt: row.created_at || null,
    minutes: readMinutes(String(row.content || "")),
    views: row.view_count || 0,
    likes: c.likes + (row.admin_like_count || 0),
    dislikes: c.dislikes + (row.admin_dislike_count || 0),
    comments: c.comments,
    location: row.location || null,
    topic: primary && topics ? topics.topicOfCategory(primary.category_id) : null,
    channel: ch && ch.id != null ? { id: ch.id, name: ch.name || "", slug: ch.slug || null } : null,
    image: cover ? { url: cover.image_url, alt: splitCaptionCredit(cover.caption || "").caption } : null,
  };
}

/** Cards for article rows, in the rows' order. */
export async function cardsFromRows(sb, rows) {
  const [counts, topics] = await Promise.all([countsFor(sb, rows.map((r) => r.id)), loadTopicIndex(sb)]);
  return rows.map((r) => toCard(r, counts.get(Number(r.id)), topics));
}

/** Cards for published article ids, in the given order (missing ids are skipped). */
export async function cardsByIds(sb, ids) {
  const want = [...new Set(ids.map(Number).filter(Number.isSafeInteger))];
  if (!want.length) return [];
  const { data, error } = await sb
    .from("articles")
    .select(`${CARD_COLUMNS}, ${CARD_EMBEDS}`)
    .eq("published", true)
    .in("id", want);
  if (error) throw error;
  const byId = new Map((data || []).map((r) => [Number(r.id), r]));
  return cardsFromRows(sb, want.map((id) => byId.get(id)).filter(Boolean));
}

/* ---------------------------------------------- ranked (engagement) sorts */

let rankMemo = new Map();
let statsMemo = new WeakMap();

/** For tests: forget memoised rankings and channel stats. */
export function _resetFeedState() {
  rankMemo = new Map();
  statsMemo = new WeakMap();
}

/**
 * Every matching published article id ranked by comments, likes or dislikes
 * (then created_at, then id, same direction). Exact at any size: narrow paged
 * scans, memoised 60 seconds per filter set.
 */
async function rankedIds(sb, { sort, asc, channels, location, topicIds }) {
  const key = JSON.stringify([sort, asc, channels, location, topicIds]);
  const hit = rankMemo.get(key);
  if (hit && hit.sb === sb && Date.now() - hit.at < RANK_MS) return hit.promise;
  const promise = (async () => {
    const cols = selectWith("id, created_at, admin_like_count, admin_dislike_count", topicIds);
    const [articles, comments, reactions] = await Promise.all([
      fetchAllRows(() => applyFilters(sb.from("articles").select(cols), { channels, location, topicIds }).order("id"), { maxRows: SCAN_MAX }),
      sort === "comments"
        ? fetchAllRows(() => sb.from("comments").select("article_id").order("id"), { maxRows: SCAN_MAX })
        : Promise.resolve([]),
      sort === "comments"
        ? Promise.resolve([])
        : fetchAllRows(() => sb.from("reactions").select("article_id").eq("is_like", sort === "likes").gt("user_id", 0).order("id"), {
            maxRows: SCAN_MAX,
          }),
    ]);
    const n = new Map();
    for (const r of sort === "comments" ? comments : reactions) n.set(Number(r.article_id), (n.get(Number(r.article_id)) || 0) + 1);
    const admin = sort === "likes" ? "admin_like_count" : sort === "dislikes" ? "admin_dislike_count" : null;
    const scored = articles.map((a) => ({
      id: Number(a.id),
      t: a.created_at ? Date.parse(a.created_at) : -Infinity,
      v: (n.get(Number(a.id)) || 0) + (admin ? a[admin] || 0 : 0),
    }));
    const s = asc ? 1 : -1;
    scored.sort((x, y) => s * (x.v - y.v) || s * (x.t - y.t) || s * (x.id - y.id));
    return scored.map((x) => x.id);
  })();
  rankMemo.set(key, { sb, at: Date.now(), promise });
  if (rankMemo.size > 200) rankMemo.delete(rankMemo.keys().next().value);
  promise.catch(() => rankMemo.delete(key));
  return promise;
}

/* ----------------------------------------------------------------- feed */

/**
 * One page of the feed.
 * @returns {Promise<{ status: number, body: any }>}
 */
export async function feedPage(sb, query, { getHomepageSettings } = {}) {
  const p = parseFeedQuery(query);
  if (p.error) return { status: p.error.status, body: { error: p.error.error, code: p.error.code } };
  const { limit, sort, asc, channels, location, cursor } = p;
  let topicIds = null;
  if (p.topics.length) {
    const index = await loadTopicIndex(sb);
    const ids = new Set();
    for (const slug of p.topics) {
      const t = index.get(slug);
      if (!t) return { status: 404, body: { error: `No such topic: ${slug}`, code: "topic_not_found" } };
      for (const id of t.ids) ids.add(id);
    }
    topicIds = [...ids].sort((a, b) => a - b);
  }
  // The front page only: channels, topics and search always show everything.
  const front = p.front && sort === "newest" && getHomepageSettings ? await frontChannelIds(sb, await getHomepageSettings()) : null;
  const filters = { channels, location, topicIds, front };
  const isFirst = !cursor;

  if (RANKED.has(sort)) {
    const ranked = await rankedIds(sb, { sort, asc, ...filters });
    const offset = cursor ? cursor.o : 0;
    const pageIds = ranked.slice(offset, offset + limit);
    const items = await cardsByIds(sb, pageIds);
    const more = offset + limit < ranked.length;
    return {
      status: 200,
      body: { items, nextCursor: more ? encodeCursor({ s: sort, o: offset + limit }) : null, ...(isFirst ? { total: ranked.length } : {}) },
    };
  }

  const col = SORTS[sort];
  let q = sb.from("articles").select(selectWith(`${CARD_COLUMNS}, ${CARD_EMBEDS}`, topicIds), isFirst ? { count: "exact" } : undefined);
  q = applyFilters(q, filters);
  let offset = 0;
  if (sort === "newest") {
    if (cursor) {
      q = cursor.t === null ? q.is("created_at", null).filter("id", asc ? "gt" : "lt", cursor.i) : q.or(keysetOr(cursor, asc));
    }
    q = q.order("created_at", { ascending: asc, nullsFirst: false }).order("id", { ascending: asc }).limit(limit + 1);
  } else {
    offset = cursor ? cursor.o : 0;
    q = q
      .order(col, { ascending: asc, nullsFirst: false })
      .order("created_at", { ascending: asc, nullsFirst: false })
      .order("id", { ascending: asc })
      .range(offset, offset + limit);
  }
  const { data, error, count } = await q;
  if (error) throw error;
  const rows = Array.isArray(data) ? data : [];
  const more = rows.length > limit;
  const pageRows = rows.slice(0, limit);
  const items = await cardsFromRows(sb, pageRows);
  let nextCursor = null;
  if (more) {
    const last = pageRows[pageRows.length - 1];
    nextCursor = sort === "newest" ? encodeCursor({ s: sort, t: last.created_at ?? null, i: last.id }) : encodeCursor({ s: sort, o: offset + limit });
  }
  return { status: 200, body: { items, nextCursor, ...(isFirst ? { total: count ?? items.length } : {}) } };
}

/* ------------------------------------------------------- channel stats */

/**
 * Real subscriber and published-article counts per channel, from two narrow
 * paged scans, memoised 5 minutes. Replaces two count queries per channel.
 * @returns {Promise<Map<number, { subscribers: number, articles: number }>>}
 */
export function channelStats(sb, { maxAgeMs = STATS_MS } = {}) {
  const hit = statsMemo.get(sb);
  if (hit && Date.now() - hit.at < maxAgeMs) return hit.promise;
  const promise = (async () => {
    const [subs, arts] = await Promise.all([
      fetchAllRows(() => sb.from("subscriptions").select("channel_id").order("id"), { maxRows: SCAN_MAX }),
      fetchAllRows(() => sb.from("articles").select("channel_id").eq("published", true).order("id"), { maxRows: SCAN_MAX }),
    ]);
    const out = new Map();
    const entry = (id) => {
      const k = Number(id);
      if (!out.has(k)) out.set(k, { subscribers: 0, articles: 0 });
      return out.get(k);
    };
    for (const r of subs) entry(r.channel_id).subscribers++;
    for (const r of arts) entry(r.channel_id).articles++;
    return out;
  })();
  statsMemo.set(sb, { at: Date.now(), promise });
  promise.catch(() => statsMemo.delete(sb));
  return promise;
}

/** Characters of a stored channel description that are read for its summary. */
const MAX_DESCRIPTION_INPUT = 20_000;

/** Plain text of a channel description, at most `max` characters. */
const plainText = (html, max) => {
  const t = stripTags(html || "", MAX_DESCRIPTION_INPUT)
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#0?39;/g, "'")
    .replace(/\s+/g, " ")
    .replace(/\s+([.,;:!?])/g, "$1")
    .trim();
  if (t.length <= max) return t;
  const cut = t.slice(0, max - 1);
  const sp = cut.lastIndexOf(" ");
  return `${(sp > max * 0.6 ? cut.slice(0, sp) : cut).replace(/[\s.,;:!?-]+$/, "")}…`;
};

/**
 * Channels with at least one published article, most subscribers first (ties:
 * more articles, then lower id). Shape of GET /api/feed/channels; with
 * `{ description: true }` each also carries a 160-character plain description.
 */
export async function channelList(sb, { description = false } = {}) {
  const [stats, rows] = await Promise.all([
    channelStats(sb),
    fetchAllRows(
      () => sb.from("channels").select(`id, name, slug, profile_image, user_id, admin_subscriber_count${description ? ", description" : ""}`).order("id"),
      { maxRows: SCAN_MAX }
    ),
  ]);
  return rows
    .filter((c) => (stats.get(Number(c.id))?.articles || 0) > 0)
    .map((c) => {
      const st = stats.get(Number(c.id));
      const item = {
        id: c.id,
        name: c.name || "",
        slug: c.slug || null,
        profileImage: c.profile_image || null,
        subscribers: st.subscribers + (c.admin_subscriber_count || 0),
        articleCount: st.articles,
        userId: c.user_id ?? null,
      };
      if (description) item.description = plainText(c.description, 160);
      return item;
    })
    .sort((a, b) => b.subscribers - a.subscribers || b.articleCount - a.articleCount || a.id - b.id);
}

/* ------------------------------------------------------------------ home */

const WINDOW_HOURS = { "24h": 24, "7d": 24 * 7, "30d": 24 * 30 };

/** Published article ids by views (ties: newer), optionally created at or after `since`. */
async function topByViews(sb, { since = null, limit, front }) {
  let q = inChannels(sb.from("articles").select("id").eq("published", true), front);
  if (since) q = q.gte("created_at", since);
  const { data, error } = await q
    .order("view_count", { ascending: false, nullsFirst: false })
    .order("created_at", { ascending: false, nullsFirst: false })
    .order("id", { ascending: false })
    .limit(limit);
  if (error) throw error;
  return (data || []).map((r) => r.id);
}

/** The first of `ids` that has a photo, else the first. The lead is a photo slot. */
async function firstWithPhoto(sb, ids) {
  if (ids.length < 2) return ids[0] ?? null;
  const { data, error } = await sb.from("article_images").select("article_id").in("article_id", ids);
  if (error) throw error;
  const withPhoto = new Set((data || []).map((r) => Number(r.article_id)));
  return ids.find((id) => withPhoto.has(Number(id))) ?? ids[0];
}

/**
 * The hero id for the homepage settings (same rules the browser used to
 * apply over the newest 1,000; see docs/feed-api.md). `front`: the channels it
 * may come from (frontChannelIds); a pinned article may come from any channel.
 */
export async function pickHeroId(sb, settings, front = null) {
  const mode = settings.heroMode;
  if ((mode === "manual" || mode === "manual_sponsored") && settings.featuredArticleId != null) {
    const { data, error } = await sb.from("articles").select("id").eq("published", true).eq("id", settings.featuredArticleId).limit(1);
    if (error) throw error;
    if (data && data[0]) return { id: data[0].id, pinned: true };
  }
  const { data: newest, error } = await inChannels(sb.from("articles").select("id, created_at").eq("published", true), front)
    .order("created_at", { ascending: false, nullsFirst: false })
    .order("id", { ascending: false })
    .limit(1);
  if (error) throw error;
  if (!newest || !newest[0]) return { id: null, pinned: false };
  if (mode === "newest") return { id: newest[0].id, pinned: false };
  if (mode === "most_read_all_time") return { id: (await topByViews(sb, { limit: 1, front }))[0] ?? null, pinned: false };
  const hours = Number(settings.heroRecencyHours) || 24;
  const since = newest[0].created_at ? new Date(Date.parse(newest[0].created_at) - hours * 3600_000).toISOString() : null;
  return { id: (await firstWithPhoto(sb, await topByViews(sb, { since, limit: 20, front }))) ?? newest[0].id, pinned: false };
}

/** Body of GET /api/home. */
export async function homeData(sb, { getHomepageSettings, now = Date.now() }) {
  // Which accounts are approved is not public.
  const { frontPageUserIds, ...settings } = await getHomepageSettings();
  const front = await frontChannelIds(sb, { frontPageUserIds });
  const hours = WINDOW_HOURS[settings.mostReadWindow];
  const since = hours ? new Date(now - hours * 3600_000).toISOString() : null;
  const [hero, windowed, channels, countRes] = await Promise.all([
    pickHeroId(sb, settings, front),
    topByViews(sb, { since, limit: 5, front }),
    channelList(sb, { description: true }),
    sb.from("articles").select("id", { count: "exact", head: true }).eq("published", true),
  ]);
  if (countRes.error) throw countRes.error;
  const mostReadIds = windowed.length || !since ? windowed : await topByViews(sb, { limit: 5, front });
  const cards = await cardsByIds(sb, [...(hero.id != null ? [hero.id] : []), ...mostReadIds]);
  const byId = new Map(cards.map((c) => [c.id, c]));
  return {
    settings,
    hero: hero.id != null ? byId.get(Number(hero.id)) || null : null,
    heroSponsored: settings.heroMode === "manual_sponsored" && hero.pinned,
    mostRead: mostReadIds.map((id) => byId.get(Number(id))).filter(Boolean),
    channels: channels.filter((c) => !front || front.includes(Number(c.id))).slice(0, 12),
    total: countRes.count ?? 0,
  };
}

/* ------------------------------------------------------------- locations */

/** Up to 8 distinct locations containing `q`, most used first. */
export async function locationSuggestions(sb, rawQ) {
  const q = cleanLocation(rawQ);
  if (q.length < 2) return [];
  const rows = await fetchAllRows(
    () => sb.from("articles").select("location").eq("published", true).ilike("location", `%${q}%`).order("id", { ascending: false }),
    { maxRows: 5000 }
  );
  const counts = new Map();
  for (const r of rows) {
    const loc = String(r.location || "").trim();
    if (!loc) continue;
    const key = loc.toLowerCase();
    const e = counts.get(key) || { loc, n: 0 };
    e.n++;
    counts.set(key, e);
  }
  return [...counts.values()]
    .sort((a, b) => b.n - a.n || a.loc.localeCompare(b.loc))
    .slice(0, 8)
    .map((e) => e.loc);
}

/* ------------------------------------------------------------ reactions */

/**
 * The reader's own reactions: { "<articleId>": true | false }, newest 2,000.
 */
export async function myReactions(sb, userId) {
  const rows = await fetchAllRows(
    () => sb.from("reactions").select("article_id, is_like").eq("user_id", userId).order("id", { ascending: false }),
    { maxRows: MY_REACTIONS_MAX }
  );
  const out = {};
  for (const r of rows) if (!(String(r.article_id) in out)) out[String(r.article_id)] = !!r.is_like;
  return out;
}

/* --------------------------------------------------------------- routes */

/**
 * @param {import("express").Express} app
 * @param {{ supabase: any, authenticateUser: (req: any) => Promise<{ userId?: number, error?: string }>,
 *   getHomepageSettings?: () => Promise<any> }} deps
 */
export function registerFeedRoutes(app, deps) {
  const { supabase, authenticateUser } = deps;

  /** Public JSON: shared cache on success, no-store on errors. */
  const sendPublic = (res, status, body, cache = FEED_CACHE) => {
    res.setHeader("Cache-Control", status === 200 ? cache : NO_STORE);
    res.status(status).json(body);
  };
  const fail = (res, where, err) => {
    console.error(`${where}:`, err);
    res.setHeader("Cache-Control", NO_STORE);
    res.status(500).json({ error: "Could not load the feed", code: "server_error" });
  };

  app.get("/api/feed", async (req, res) => {
    try {
      const { status, body } = await feedPage(supabase, req.query, { getHomepageSettings: deps.getHomepageSettings });
      sendPublic(res, status, body);
    } catch (err) {
      fail(res, "GET /api/feed", err);
    }
  });

  app.get("/api/home", async (req, res) => {
    try {
      const getHomepageSettings = deps.getHomepageSettings || (async () => ({}));
      sendPublic(res, 200, await homeData(supabase, { getHomepageSettings }));
    } catch (err) {
      fail(res, "GET /api/home", err);
    }
  });

  app.get("/api/feed/channels", async (req, res) => {
    try {
      sendPublic(res, 200, await channelList(supabase));
    } catch (err) {
      fail(res, "GET /api/feed/channels", err);
    }
  });

  app.get("/api/feed/locations", async (req, res) => {
    try {
      const q = String(first(req.query.q) ?? "");
      sendPublic(res, 200, { locations: q.trim().length > 80 ? [] : await locationSuggestions(supabase, q) });
    } catch (err) {
      fail(res, "GET /api/feed/locations", err);
    }
  });

  app.get("/api/me/reactions", async (req, res) => {
    res.setHeader("Cache-Control", PRIVATE);
    try {
      const auth = await authenticateUser(req);
      if (!auth || !auth.userId) return res.status(401).json({ error: "Sign in to see your reactions", code: "unauthorized" });
      res.json({ reactions: await myReactions(supabase, auth.userId) });
    } catch (err) {
      console.error("GET /api/me/reactions:", err);
      res.status(500).json({ error: "Could not load reactions", code: "server_error" });
    }
  });
}
