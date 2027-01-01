/**
 * Site search (round 2). Contract: docs/feed-api.md, "GET /api/search".
 *
 *   registerSearchRoutes(app, { supabase })
 *     GET /api/search?q=&limit=&cursor=
 *
 * Two engines, chosen per request:
 *   - "fts": the database function public.search_articles (q, lim, off) from
 *     supabase/migrations/20261129000000_round2_search_and_indexes.sql, once
 *     the director applies it: stemming, phrases, -exclusions, ranking,
 *     exact total, highlighted snippets ([[ ]] markers). If it is missing
 *     (PGRST202 / 42883), search switches to "basic" for 10 minutes.
 *   - "basic" (no database change): every word must appear (ilike), newest 50
 *     title hits and newest 50 body hits, ranked here (whole phrase in the
 *     title, then every word in the title, then body only; newer first).
 *     Hits that only match inside markup are dropped.
 *
 * Words keep letters, digits, ' and -; everything else is a separator, so a
 * hostile q (%, _, commas, brackets, quotes) never reaches a filter. Like the
 * feed, the route never reads Authorization and returns published articles
 * only.
 *
 * Plain ESM with no npm imports (bundled into api/index.ts). Types: search.d.ts.
 */

import { cardsByIds, cardsFromRows, channelList, decodeCursor, encodeCursor } from "./feed.js";
import { safeConsole as console } from "./safe-log.js";
import { loadTopicIndex } from "./topics.js";
import { dropElements, MAX_TEXT_INPUT, stripTags } from "../../shared/article-media.js";

export const SEARCH_CACHE = "public, max-age=0, s-maxage=120, stale-while-revalidate=600";
const OFF_MS = 10 * 60_000;
const BASIC_EACH = 50;
const MAX_WORDS = 6;
const SNIPPET = 200;
const CARD_SELECT =
  "id, slug, title, content, created_at, location, view_count, admin_like_count, admin_dislike_count, channel_id, channel:channels(id, name, slug), images:article_images(id, image_url, caption, order), cats:article_categories(category_id, is_primary)";

let ftsOffUntil = 0;

/** For tests: forget that the search function was missing. */
export function _resetSearchState() {
  ftsOffUntil = 0;
}

/* --------------------------------------------------------------- query */

/**
 * The words of a query: letters, digits, ' and - only, at most six.
 * @returns {{ q: string, words: string[] } | null} null when unusable
 */
export function parseSearchQuery(raw) {
  const q = String(Array.isArray(raw) ? raw[0] : raw ?? "").trim().replace(/\s+/g, " ");
  if (q.length < 2 || q.length > 80) return null;
  const words = q
    .split(/[^\p{L}\p{N}'-]+/u)
    .map((w) => w.replace(/^['-]+|['-]+$/g, ""))
    .filter((w) => w.length > 0)
    .slice(0, MAX_WORDS);
  if (words.join("").length < 2) return null;
  return { q, words };
}

const plain = (html) =>
  stripTags(["script", "style"].reduce(dropElements, String(html || "").slice(0, MAX_TEXT_INPUT)))
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#0?39;|&apos;/g, "'")
    .replace(/\s+/g, " ")
    .trim();

const lowerIncludes = (hay, needle) => hay.toLowerCase().includes(needle.toLowerCase());

/** [start, end) ranges of every word in `text`, merged, in order. */
export function markRanges(text, words) {
  const lower = text.toLowerCase();
  const ranges = [];
  for (const w of words) {
    const lw = w.toLowerCase();
    if (!lw) continue;
    for (let i = lower.indexOf(lw); i !== -1; i = lower.indexOf(lw, i + lw.length)) ranges.push([i, i + lw.length]);
  }
  ranges.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const merged = [];
  for (const r of ranges) {
    const last = merged[merged.length - 1];
    if (last && r[0] <= last[1]) last[1] = Math.max(last[1], r[1]);
    else merged.push([r[0], r[1]]);
  }
  return merged;
}

/** Plain-text window of the body around the first hit, about 200 characters. */
export function snippetFor(text, words) {
  const lower = text.toLowerCase();
  const hits = words.map((w) => lower.indexOf(w.toLowerCase())).filter((i) => i >= 0);
  const at = hits.length ? Math.min(...hits) : 0;
  let start = Math.max(0, at - 60);
  if (start > 0) {
    const sp = text.indexOf(" ", start);
    start = sp !== -1 && sp < at ? sp + 1 : start;
  }
  let end = Math.min(text.length, start + SNIPPET);
  if (end < text.length) {
    const sp = text.lastIndexOf(" ", end);
    if (sp > at) end = sp;
  }
  const body = text.slice(start, end).trim();
  const snippet = `${start > 0 ? "… " : ""}${body}${end < text.length ? " …" : ""}`;
  return { snippet, marks: markRanges(snippet, words) };
}

/** A ts_headline snippet with [[ ]] markers -> plain text + mark ranges. */
export function fromHeadline(headline) {
  const src = plain(String(headline || ""));
  let out = "";
  const marks = [];
  let open = -1;
  for (let i = 0; i < src.length; i++) {
    if (src.startsWith("[[", i)) {
      open = out.length;
      i++;
    } else if (src.startsWith("]]", i) && open !== -1) {
      if (out.length > open) marks.push([open, out.length]);
      open = -1;
      i++;
    } else out += src[i];
  }
  return { snippet: out, marks };
}

/* ------------------------------------------------------------- engines */

async function titleHits(sb, words, limit) {
  let q = sb.from("articles").select(CARD_SELECT).eq("published", true);
  for (const w of words) q = q.ilike("title", `%${w}%`);
  const { data, error } = await q.order("created_at", { ascending: false, nullsFirst: false }).order("id", { ascending: false }).limit(limit);
  if (error) throw error;
  return data || [];
}

async function bodyHits(sb, words, limit) {
  let q = sb.from("articles").select(CARD_SELECT).eq("published", true);
  for (const w of words) q = q.ilike("content", `%${w}%`);
  const { data, error } = await q.order("created_at", { ascending: false, nullsFirst: false }).order("id", { ascending: false }).limit(limit);
  if (error) throw error;
  return data || [];
}

/** Every basic-engine match, ranked (at most 100). */
export async function basicRanked(sb, { q, words }) {
  const [titles, bodies] = await Promise.all([titleHits(sb, words, BASIC_EACH), bodyHits(sb, words, BASIC_EACH)]);
  const byId = new Map();
  for (const r of [...titles, ...bodies]) if (!byId.has(r.id)) byId.set(r.id, r);
  const phrase = words.join(" ").toLowerCase();
  const ranked = [];
  for (const r of byId.values()) {
    const title = String(r.title || "");
    const text = plain(r.content);
    // A word that appears only inside markup (an attribute, a tag) is no hit.
    if (!words.every((w) => lowerIncludes(title, w) || lowerIncludes(text, w))) continue;
    const allTitle = words.every((w) => lowerIncludes(title, w));
    const rank = allTitle && title.toLowerCase().includes(phrase) ? 3 : allTitle ? 2 : 1;
    ranked.push({ row: r, text, rank, t: r.created_at ? Date.parse(r.created_at) : -Infinity });
  }
  ranked.sort((a, b) => b.rank - a.rank || b.t - a.t || b.row.id - a.row.id);
  return { ranked, capped: titles.length >= BASIC_EACH || bodies.length >= BASIC_EACH, q };
}

const isMissingFunction = (error) => {
  if (!error) return false;
  const code = String(error.code || "");
  return code === "PGRST202" || code === "42883" || /could not find the function/i.test(String(error.message || ""));
};

/** The fts page, or null when the function is missing (and remembered). */
async function ftsPage(sb, { q, words }, { limit, offset }) {
  if (Date.now() < ftsOffUntil) return null;
  const { data, error } = await sb.rpc("search_articles", { q, lim: limit, off: offset });
  if (error) {
    if (isMissingFunction(error)) {
      ftsOffUntil = Date.now() + OFF_MS;
      return null;
    }
    throw error;
  }
  const rows = Array.isArray(data) ? data : [];
  const cards = await cardsByIds(sb, rows.map((r) => r.article_id));
  const byId = new Map(cards.map((c) => [c.id, c]));
  let items = rows
    .map((r) => {
      const card = byId.get(Number(r.article_id));
      return card ? { ...card, ...fromHeadline(r.snippet) } : null;
    })
    .filter(Boolean);
  let total = rows.length ? Number(rows[0].total) || items.length : offset === 0 ? 0 : null;
  // Few stemmed hits: add title substring hits ("nvid" finds "Nvidia").
  if (offset === 0 && items.length < 5) {
    const seen = new Set(items.map((c) => c.id));
    const extra = (await titleHits(sb, words, limit)).filter((r) => !seen.has(r.id)).slice(0, limit - items.length);
    const extraCards = await cardsFromRows(sb, extra);
    items = items.concat(extraCards.map((c, i) => ({ ...c, ...snippetFor(plain(extra[i].content), words) })));
    total = (total || 0) + extraCards.length;
  }
  return { items, total, more: total !== null && offset + rows.length < Number(rows[0]?.total || 0) };
}

/* --------------------------------------------------------------- search */

async function matchingChannels(sb, words) {
  let q = sb.from("channels").select("id");
  for (const w of words) q = q.or(`name.ilike.*${w}*,description.ilike.*${w}*`);
  const { data, error } = await q.limit(200);
  if (error) throw error;
  const ids = new Set((data || []).map((r) => Number(r.id)));
  if (!ids.size) return [];
  return (await channelList(sb))
    .filter((c) => ids.has(Number(c.id)))
    .slice(0, 5)
    .map(({ id, name, slug, profileImage, subscribers, articleCount }) => ({ id, name, slug, profileImage, subscribers, articleCount }));
}

async function matchingTopics(sb, words) {
  const index = await loadTopicIndex(sb);
  return index
    .list()
    .filter((t) => words.every((w) => lowerIncludes(t.name, w)))
    .slice(0, 5)
    .map((t) => ({ slug: t.slug, name: t.name, count: t.count }));
}

/**
 * GET /api/search.
 * @returns {Promise<{ status: number, body: any }>}
 */
export async function searchPage(sb, query = {}) {
  const parsed = parseSearchQuery(query.q);
  if (!parsed) return { status: 400, body: { error: "Search for 2 to 80 characters", code: "bad_query" } };
  const n = parseInt(String(query.limit ?? ""), 10);
  const limit = Number.isFinite(n) ? Math.min(50, Math.max(1, n)) : 20;
  let offset = 0;
  if (query.cursor !== undefined && query.cursor !== "") {
    const c = decodeCursor(String(query.cursor), "search");
    if (!c || c.o > 1000) return { status: 400, body: { error: "Invalid cursor", code: "bad_cursor" } };
    offset = c.o;
  }
  const first = offset === 0;
  const [extras, fts] = await Promise.all([
    first ? Promise.all([matchingChannels(sb, parsed.words), matchingTopics(sb, parsed.words)]) : Promise.resolve([[], []]),
    ftsPage(sb, parsed, { limit, offset }),
  ]);
  const [channels, topics] = extras;
  let engine;
  let articles;
  if (fts) {
    engine = "fts";
    const total = fts.total ?? offset + fts.items.length;
    articles = { items: fts.items, nextCursor: fts.more ? encodeCursor({ s: "search", o: offset + limit }) : null, total, capped: false };
  } else {
    engine = "basic";
    const { ranked, capped } = await basicRanked(sb, parsed);
    const page = ranked.slice(offset, offset + limit);
    const cards = await cardsFromRows(sb, page.map((p) => p.row));
    articles = {
      items: cards.map((c, i) => ({ ...c, ...snippetFor(page[i].text, parsed.words) })),
      nextCursor: offset + limit < ranked.length ? encodeCursor({ s: "search", o: offset + limit }) : null,
      total: ranked.length,
      capped,
    };
  }
  return { status: 200, body: { q: parsed.q, engine, articles, channels, topics } };
}

/**
 * @param {import("express").Express} app
 * @param {{ supabase: any }} deps
 */
export function registerSearchRoutes(app, { supabase }) {
  app.get("/api/search", async (req, res) => {
    try {
      const { status, body } = await searchPage(supabase, req.query);
      res.setHeader("Cache-Control", status === 200 ? SEARCH_CACHE : "no-store");
      res.status(status).json(body);
    } catch (err) {
      console.error("GET /api/search:", err);
      res.setHeader("Cache-Control", "no-store");
      res.status(500).json({ error: "Search is not available right now", code: "server_error" });
    }
  });
}
