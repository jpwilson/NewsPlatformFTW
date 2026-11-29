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

import { deriveExcerpt, readMinutes, sortImages, splitCaptionCredit } from "../../shared/article-media.js";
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
  return { limit, sort, asc: dir === "asc", topics, channels, location, cursor };
}

/* -------------------------------------------------------------- queries */

/**
 * Applies the shared filters (published, channel, location, topic ids) to an
 * `articles` query whose select includes TOPIC_JOIN when `topicIds` is set.
 */
function applyFilters(q, { channels, location, topicIds }) {
  q = q.eq("published", true);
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
export async function feedPage(sb, query) {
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
  const filters = { channels, location, topicIds };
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
      const { status, body } = await feedPage(supabase, req.query);
      sendPublic(res, status, body);
    } catch (err) {
      fail(res, "GET /api/feed", err);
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
