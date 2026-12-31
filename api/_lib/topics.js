/**
 * Topics: categories merged by name (see shared/topics.js), with exact
 * counts of published articles.
 *
 *   loadTopicIndex(sb)          the index, memoised 10 minutes
 *   registerTopicRoutes(app, { supabase })
 *     GET /api/topics           every topic with at least one published article
 *     GET /api/topics/:slug     one topic: parents, children
 *
 * The index is built from three narrow paged scans (categories, published
 * article ids, article_categories) joined in memory, so no query depends on a
 * PostgREST feature beyond filters and ordering. The service key bypasses
 * RLS, so `published = true` on the article scan is what keeps drafts out of
 * every count.
 *
 * Plain ESM with no npm imports (bundled into api/index.ts by esbuild and
 * imported by api/prerender-article.js). Types: topics.d.ts.
 */

import { TOPIC_INDEXABLE_MIN, topicSlug } from "../../shared/topics.js";
import { fetchAllRows } from "./crawler-pages.js";
import { safeConsole as console } from "./safe-log.js";

const INDEX_MS = 10 * 60_000;
const SCAN_MAX = 2_000_000;
export const TOPICS_CACHE = "public, max-age=0, s-maxage=600, stale-while-revalidate=3600";

/** sb -> { at, promise } */
let memo = new WeakMap();

/** For tests: forget the memoised index. */
export function _resetTopicState() {
  memo = new WeakMap();
}

/**
 * Builds the index from plain rows (exported for tests).
 * @param {{ id: number, name: string, parent_id: number | null }[]} categories
 * @param {{ id: number, created_at?: string | null }[]} articles published only
 * @param {{ article_id: number, category_id: number }[]} links
 */
export function buildTopicIndex(categories, articles, links) {
  const catById = new Map();
  for (const c of categories || []) {
    const slug = topicSlug(c.name);
    if (slug) catById.set(Number(c.id), { id: Number(c.id), name: String(c.name), parentId: c.parent_id == null ? null : Number(c.parent_id), slug });
  }
  /** slug -> topic */
  const topics = new Map();
  for (const c of [...catById.values()].sort((a, b) => a.id - b.id)) {
    if (!topics.has(c.slug)) {
      topics.set(c.slug, { slug: c.slug, name: c.name, categoryIds: [], ids: new Set(), parent: null, children: new Set(), count: 0, latestAt: null });
    }
    topics.get(c.slug).categoryIds.push(c.id);
  }
  // Topics a category belongs to: its own and every ancestor's (cycle-safe).
  const topicsOfCat = new Map();
  for (const c of catById.values()) {
    const slugs = new Set();
    const seen = new Set();
    for (let cur = c; cur && !seen.has(cur.id); cur = cur.parentId == null ? null : catById.get(cur.parentId)) {
      seen.add(cur.id);
      slugs.add(cur.slug);
    }
    topicsOfCat.set(c.id, slugs);
    for (const s of slugs) topics.get(s).ids.add(c.id);
  }
  // Parent and children (by topic), first parent by category id wins.
  for (const c of [...catById.values()].sort((a, b) => a.id - b.id)) {
    const parent = c.parentId == null ? null : catById.get(c.parentId);
    if (!parent || parent.slug === c.slug) continue;
    const t = topics.get(c.slug);
    if (t.parent === null && !topicsOfCat.get(parent.id).has(c.slug)) t.parent = parent.slug;
    topics.get(parent.slug).children.add(c.slug);
  }
  // Exact distinct counts.
  const published = new Map();
  for (const a of articles || []) published.set(Number(a.id), a.created_at || null);
  const byArticle = new Map();
  for (const l of links || []) {
    const aid = Number(l.article_id);
    if (!published.has(aid)) continue;
    const slugs = topicsOfCat.get(Number(l.category_id));
    if (!slugs) continue;
    if (!byArticle.has(aid)) byArticle.set(aid, new Set());
    for (const s of slugs) byArticle.get(aid).add(s);
  }
  for (const [aid, slugs] of byArticle) {
    const at = published.get(aid);
    for (const s of slugs) {
      const t = topics.get(s);
      t.count++;
      if (at && (!t.latestAt || Date.parse(at) > Date.parse(t.latestAt))) t.latestAt = at;
    }
  }
  for (const t of topics.values()) t.indexable = t.count >= TOPIC_INDEXABLE_MIN;

  const get = (slug) => {
    const t = topics.get(String(slug || ""));
    return t && t.count > 0 ? t : null;
  };
  return {
    topics,
    /** A topic with at least one published article, or null. */
    get,
    /** The topic of one category id, as { slug, name }, or null. */
    topicOfCategory(id) {
      const c = catById.get(Number(id));
      if (!c) return null;
      const t = topics.get(c.slug);
      return { slug: t.slug, name: t.name };
    },
    /** Breadcrumb chain, top-level first, not including the topic itself. */
    parentsOf(slug) {
      const out = [];
      const seen = new Set([slug]);
      for (let p = topics.get(slug)?.parent; p && !seen.has(p); p = topics.get(p)?.parent) {
        seen.add(p);
        out.unshift({ slug: p, name: topics.get(p).name });
      }
      return out;
    },
    /** Direct sub-topics with articles, count descending. */
    childrenOf(slug) {
      return [...(topics.get(slug)?.children || [])]
        .map((s) => topics.get(s))
        .filter((t) => t && t.count > 0)
        .sort(byCount)
        .map((t) => ({ slug: t.slug, name: t.name, count: t.count }));
    },
    /** Topics with articles, count descending then name. */
    list() {
      return [...topics.values()].filter((t) => t.count > 0).sort(byCount);
    },
  };
}

const byCount = (a, b) => b.count - a.count || a.name.localeCompare(b.name);

/**
 * The topic index for this Supabase client, memoised 10 minutes.
 * @param {any} sb
 */
export function loadTopicIndex(sb, { maxAgeMs = INDEX_MS } = {}) {
  const hit = memo.get(sb);
  if (hit && Date.now() - hit.at < maxAgeMs) return hit.promise;
  const promise = (async () => {
    const [categories, articles, links] = await Promise.all([
      fetchAllRows(() => sb.from("categories").select("id, name, parent_id").order("id"), { maxRows: SCAN_MAX }),
      fetchAllRows(() => sb.from("articles").select("id, created_at").eq("published", true).order("id"), { maxRows: SCAN_MAX }),
      fetchAllRows(
        () => sb.from("article_categories").select("article_id, category_id").order("article_id").order("category_id"),
        { maxRows: SCAN_MAX }
      ),
    ]);
    return buildTopicIndex(categories, articles, links);
  })();
  memo.set(sb, { at: Date.now(), promise });
  promise.catch(() => memo.delete(sb));
  return promise;
}

/** `/api/topics` item. */
export const topicListItem = (t) => ({ slug: t.slug, name: t.name, count: t.count, parent: t.parent, indexable: t.indexable });

/**
 * @param {import("express").Express} app
 * @param {{ supabase: any }} deps
 */
export function registerTopicRoutes(app, { supabase }) {
  const fail = (res, err) => {
    console.error("topics:", err);
    res.setHeader("Cache-Control", "no-store");
    res.status(500).json({ error: "Could not load topics", code: "server_error" });
  };

  app.get("/api/topics", async (req, res) => {
    try {
      const index = await loadTopicIndex(supabase);
      res.setHeader("Cache-Control", TOPICS_CACHE);
      res.json({ topics: index.list().map(topicListItem) });
    } catch (err) {
      fail(res, err);
    }
  });

  app.get("/api/topics/:slug", async (req, res) => {
    try {
      const index = await loadTopicIndex(supabase);
      const t = index.get(req.params.slug);
      if (!t) {
        res.setHeader("Cache-Control", "no-store");
        return res.status(404).json({ error: "No such topic", code: "topic_not_found" });
      }
      res.setHeader("Cache-Control", TOPICS_CACHE);
      res.json({
        slug: t.slug,
        name: t.name,
        count: t.count,
        indexable: t.indexable,
        parents: index.parentsOf(t.slug),
        children: index.childrenOf(t.slug),
      });
    } catch (err) {
      fail(res, err);
    }
  });
}
