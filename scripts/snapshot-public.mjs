#!/usr/bin/env node
/**
 * A snapshot of the live site's PUBLIC data, as stub tables for
 * `npm run dev:offline`. Plain unauthenticated GETs to the public site only
 * (no keys, no database access); the result is never committed.
 *
 *   npm run snapshot                 newest 1,000 articles, full bodies for the newest 60
 *   npm run snapshot -- --bodies=120 full bodies (and real comments) for more
 *   npm run snapshot -- --site=https://<preview>
 *
 * Writes node_modules/.cache/np-snapshot/tables.json:
 *   { source, takenAt, tables: { articles, article_images, article_categories,
 *     categories, channels, comments, homepage_settings, … } }
 *
 * What a snapshot cannot know, and how it is filled in:
 *   - likes: the public API sends real + admin totals, so the whole number is
 *     stored as admin_like_count and there are no reaction rows (the demo
 *     reader's are added by dev-offline);
 *   - comments: real rows for the articles whose bodies were fetched, else
 *     placeholder rows so counts match;
 *   - bodies: the list sends a 500-character text excerpt, kept as one
 *     paragraph for articles whose full body was not fetched;
 *   - users: none (channels keep their user_id); subscribers are stored as
 *     admin_subscriber_count.
 * Photos stay as /media/<path> URLs; dev-offline sends the browser to the
 * live /media for them.
 */

import fs from "node:fs";
import path from "node:path";

import { SNAPSHOT_PATH } from "./lib/seed-data.mjs";
import { rewriteStorageUrls, storagePathFromUrl } from "../shared/article-media.js";

/** Storage URLs (signed or public) -> /media/<path>; anything else unchanged. */
const media = (url) => {
  if (!url) return url || null;
  const p = storagePathFromUrl(url);
  return p ? `/media/${p}` : url;
};

const args = process.argv.slice(2);
const opt = (name, dflt) => {
  const a = args.find((x) => x.startsWith(`--${name}=`));
  return a ? a.slice(name.length + 3) : dflt;
};
const SITE = opt("site", "https://www.newsplatform.org").replace(/\/+$/, "");
const BODIES = Number(opt("bodies", 60));
const HEADERS = { accept: "application/json", "user-agent": "newsplatform-offline-snapshot/1.0" };

async function getJson(p) {
  const r = await fetch(SITE + p, { headers: HEADERS });
  if (!r.ok) throw new Error(`GET ${p} → ${r.status}`);
  return r.json();
}

async function pool(items, n, fn) {
  const out = new Array(items.length);
  let i = 0;
  await Promise.all(
    Array.from({ length: n }, async () => {
      while (i < items.length) {
        const k = i++;
        try {
          out[k] = await fn(items[k]);
        } catch (err) {
          out[k] = null;
          process.stderr.write(`  skipped: ${err.message}\n`);
        }
      }
    })
  );
  return out;
}

const escapeText = (s) => String(s || "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

process.stdout.write(`Snapshot of ${SITE} (plain GETs)\n`);
const [list, channels, categoryTree, settings] = await Promise.all([
  getJson("/api/articles"),
  getJson("/api/channels"),
  getJson("/api/categories"),
  getJson("/api/homepage/settings").catch(() => null),
]);
process.stdout.write(`  ${list.length} articles, ${channels.length} channels\n`);

const categories = [];
(function flatten(nodes, parent) {
  for (const c of nodes || []) {
    categories.push({ id: c.id, name: c.name, parent_id: c.parent_id ?? parent ?? null });
    flatten(c.children, c.id);
  }
})(categoryTree, null);

const newest = list.slice(0, BODIES);
const full = await pool(newest, 4, async (a) => {
  const [article, comments] = await Promise.all([getJson(`/api/articles/${a.id}`), getJson(`/api/articles/${a.id}/comments`).catch(() => [])]);
  return { article, comments: Array.isArray(comments) ? comments : [] };
});
const fullById = new Map(full.filter(Boolean).map((f) => [f.article.id, f]));
process.stdout.write(`  ${fullById.size} full bodies\n`);

const articles = [];
const article_images = [];
const article_categories = [];
const comments = [];
let imageId = 1;
let commentId = 1;
for (const a of list) {
  const f = fullById.get(a.id);
  const created = a.created_at || a.createdAt;
  articles.push({
    id: a.id,
    title: a.title,
    slug: a.slug,
    content: rewriteStorageUrls(f?.article?.content || `<p>${escapeText(a.content)}</p>`, ""),
    channel_id: a.channel_id ?? a.channelId,
    user_id: a.user_id ?? a.userId ?? 0,
    category: a.category || "",
    location: a.location || null,
    status: "published",
    published: true,
    created_at: created,
    published_at: a.published_at || created,
    last_edited: a.last_edited || created,
    view_count: a.view_count ?? a.viewCount ?? 0,
    admin_like_count: a.like_count ?? a.likes ?? 0,
    admin_dislike_count: a.dislike_count ?? a.dislikes ?? 0,
  });
  (a.images || []).forEach((img, order) => {
    article_images.push({ id: imageId++, article_id: a.id, image_url: media(img.imageUrl || img.image_url), caption: img.caption || "", order });
  });
  (a.categories || []).forEach((c) => article_categories.push({ article_id: a.id, category_id: c.id, is_primary: !!c.isPrimary }));
  if (f && f.comments.length) {
    for (const c of f.comments) comments.push({ id: commentId++, article_id: a.id, user_id: 0, content: String(c.content || ""), created_at: c.created_at || c.createdAt || created });
  } else {
    const n = a.commentCount ?? a.comment_count ?? 0;
    for (let k = 0; k < n; k++) comments.push({ id: commentId++, article_id: a.id, user_id: 0, content: "(comment in the live site)", created_at: created });
  }
}

const tables = {
  articles,
  article_images,
  article_categories,
  categories,
  comments,
  channels: channels.map((c) => ({
    id: c.id,
    name: c.name,
    slug: c.slug,
    description: c.description || "",
    user_id: c.user_id ?? c.userId ?? 0,
    profile_image: media(c.profile_image || c.profileImage || null),
    banner_image: media(c.banner_image || null),
    admin_subscriber_count: c.subscriberCount ?? 0,
    created_at: c.created_at || null,
  })),
  reactions: [],
  subscriptions: [],
  users: [],
  admin_users: [],
  article_views: [],
  homepage_settings: settings
    ? [{ id: 1, hero_mode: settings.heroMode, hero_recency_hours: settings.heroRecencyHours, featured_article_id: settings.featuredArticleId, most_read_window: settings.mostReadWindow, show_reading_now: settings.showReadingNow }]
    : [],
};

fs.mkdirSync(path.dirname(SNAPSHOT_PATH), { recursive: true });
fs.writeFileSync(SNAPSHOT_PATH, JSON.stringify({ source: SITE, takenAt: new Date().toISOString(), tables }));
process.stdout.write(`Wrote ${SNAPSHOT_PATH} (${(fs.statSync(SNAPSHOT_PATH).size / 1e6).toFixed(1)} MB)\n`);
