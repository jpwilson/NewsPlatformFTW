/**
 * Seed data for the in-memory Supabase stub (scripts/lib/stub-supabase.mjs):
 * a deterministic synthetic site of any size, and the loader for the public
 * snapshot written by scripts/snapshot-public.mjs.
 *
 *   import { syntheticSeed, DEMO } from "./lib/seed-data.mjs";
 *   const { tables, facts } = syntheticSeed(2500);
 *   const stub = await startStubSupabase({ tables, tokens: { [DEMO.token]: DEMO.uid } });
 *
 * The synthetic set mirrors production's awkward shape (round 2 spec, item 5):
 *   - a category tree with duplicate names (two "Adult Education" rows, two
 *     "Retail" rows under different parents) and about 70% of articles with
 *     no category at all;
 *   - drafts and unpublished articles (never to appear anywhere);
 *   - created_at ties (groups of three articles share one timestamp), in
 *     production's text form ("…57.4+00:00");
 *   - one article with 1,500 comments and one with 1,200 real likes;
 *   - one channel with 600 articles (or a quarter of the set when smaller);
 *   - bodies with a standfirst, a figure, a table and a callout, and some
 *     Wikimedia (hot-linked) photos;
 *   - a topic whose only articles are drafts, and one with exactly 2 articles.
 * `facts` says where each of those landed, so tests can assert on them.
 */

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
export const SNAPSHOT_PATH = path.join(ROOT, "node_modules", ".cache", "np-snapshot", "tables.json");

/** The seeded reader for `dev:offline --user=demo` and the tests. */
export const DEMO = { token: "demo-token", uid: "uid-demo", userId: 1, username: "demo" };

/** Newest article time in the synthetic set. */
export const SEED_NOW = Date.UTC(2026, 10, 28, 18, 0, 0);

/** Deterministic PRNG (mulberry32). */
function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Production's timestamp text: "2026-11-28T17:36:57.4+00:00" (trailing zeros dropped). */
export function pgTimestamp(ms) {
  const iso = new Date(ms).toISOString(); // 2026-11-28T17:36:57.400Z
  const [base, frac] = iso.slice(0, -1).split(".");
  const f = frac.replace(/0+$/, "");
  return `${base}${f ? `.${f}` : ""}+00:00`;
}

/** Category tree: [id, name, parentId]. Duplicates on purpose. */
const CATEGORIES = [
  [1, "News & Politics", null],
  [2, "Business & Finance", null],
  [3, "Technology", null],
  [4, "Science", null],
  [5, "Health & Medicine", null],
  [6, "Sports", null],
  [7, "Arts & Culture", null],
  [8, "Entertainment", null],
  [9, "Lifestyle", null],
  [10, "Travel", null],
  [11, "Education", null],
  [12, "Environment", null],
  [13, "Opinion & Commentary", null],
  [14, "Law", null],
  [25, "Artificial Intelligence", 3],
  [26, "Software", 3],
  [27, "Machine Learning", 25],
  [30, "Retail", 2],
  [31, "Markets", 2],
  [32, "Retail", 9], // duplicate name, other parent
  [40, "Adult Education", 11],
  [41, "Adult Education", 11], // duplicate name, same parent
  [42, "Café Culture", 9], // accent: slug cafe-culture
  [50, "Football", 6],
  [51, "Space", 4],
  [60, "Chess", 9], // exactly two published articles: noindex
  [61, "Draft Only Topic", null], // only drafts: 404
  [62, "Empty Topic", null], // no articles at all: 404
];
/** Categories articles are spread over (not the special ones). */
const SPREAD = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 25, 26, 27, 30, 31, 32, 40, 41, 42, 50, 51];

const CITIES = [
  "London, United Kingdom", "New York, United States", "Paris, France", "Johannesburg, South Africa",
  "Johor Bahru, Malaysia", "Madrid, Spain", "Tokyo, Japan", "Nairobi, Kenya", "São Paulo, Brazil", "Berlin, Germany",
];
const WORDS = [
  "market", "election", "climate", "court", "budget", "launch", "storm", "league", "vaccine", "festival",
  "strike", "ports", "harbour", "minister", "satellite", "museum", "transit", "harvest", "summit", "reform",
];

const WIKI_FILE = ["Shibuya_Crossing.jpg", "Eiffel_Tower.jpg", "Table_Mountain.jpg"];

function body(i, r, { wiki }) {
  const w = (k) => WORDS[(i * 7 + k * 3) % WORDS.length];
  const para = (k) =>
    `<p>Paragraph ${k} of story ${i} about the ${w(k)} and the ${w(k + 1)}, with enough words to read like a real paragraph of news copy.</p>`;
  const parts = [];
  if (i % 2 === 0) parts.push(`<p class="article-dek">Standfirst for story ${i}: the ${w(0)} in one sentence.</p>`);
  if (i % 5 === 0) {
    parts.push(
      `<aside class="callout callout-summary" data-callout="summary"><div class="callout-title">Summary</div><div class="callout-body"><ul><li>Key point about the ${w(2)}.</li></ul></div></aside>`
    );
  }
  parts.push(para(1));
  if (wiki) {
    parts.push(
      `<figure><img src="https://commons.wikimedia.org/wiki/Special:FilePath/${WIKI_FILE[i % 3]}?width=1920" alt="A view"><figcaption>A view. Photo: Wikimedia Commons</figcaption></figure>`
    );
  } else if (i % 4 === 1) {
    parts.push(`<figure><img src="/media/c/body-${i}.jpg" alt="Scene"><figcaption>Scene of the ${w(3)}. Photo: Staff</figcaption></figure>`);
  }
  parts.push(para(2));
  if (i % 6 === 0) parts.push(`<table><thead><tr><th>Item</th><th>Value</th></tr></thead><tbody><tr><td>${w(4)}</td><td>${i}</td></tr></tbody></table>`);
  const extra = Math.floor(r() * 6);
  for (let k = 3; k < 3 + extra; k++) parts.push(para(k));
  return parts.join("");
}

/**
 * A deterministic synthetic site with `n` articles.
 * @param {number} n
 * @param {{ seed?: number, supabaseUrl?: string }} [opts]
 */
export function syntheticSeed(n, { seed = 42, supabaseUrl = "https://stub.supabase.co" } = {}) {
  const r = rng(seed);
  const PUBLIC = (p) => `${supabaseUrl}/storage/v1/object/public/article-images/${p}`;
  const users = [
    { id: DEMO.userId, supabase_uid: DEMO.uid, username: DEMO.username, display_name: "Demo Reader", email: "demo@example.test" },
  ];
  for (let u = 2; u <= 12; u++) users.push({ id: u, supabase_uid: `uid-${u}`, username: `writer${u}`, display_name: `Writer ${u}` });

  const channelCount = Math.max(4, Math.min(40, Math.ceil(n / 60)));
  const channels = [];
  for (let c = 1; c <= channelCount; c++) {
    channels.push({
      id: c,
      user_id: c === 2 ? DEMO.userId : 2 + (c % 11),
      name: c === 1 ? "The Big Channel" : `Channel ${c}`,
      slug: c === 1 ? "the-big-channel" : `channel-${c}`,
      description: `<p>Channel ${c} reports on ${WORDS[c % WORDS.length]} and more. ${"Long description. ".repeat(12)}</p>`,
      profile_image: c % 3 === 0 ? PUBLIC(`channels/c${c}.jpg`) : null,
      admin_subscriber_count: (c * 37) % 500,
      created_at: pgTimestamp(SEED_NOW - 400 * 86400000 + c * 1000),
    });
  }
  // One channel with no published article (must not be listed anywhere).
  channels.push({ id: channelCount + 1, user_id: 3, name: "Empty Channel", slug: "empty-channel", description: "Nothing yet.", profile_image: null, admin_subscriber_count: 900 });

  const bigChannelArticles = Math.min(600, Math.floor(n / 4));
  const articles = [];
  const article_images = [];
  const article_categories = [];
  let imageId = 1;
  let t = SEED_NOW;
  for (let i = 1; i <= n; i++) {
    const id = n - i + 1000; // newest has the highest id… mostly
    // ties: every 10th article starts a group of three with one timestamp
    if (!(i % 10 === 2 || i % 10 === 3)) t -= 60000 + Math.floor(r() * 47 * 60000);
    const isDraft = i % 20 === 7;
    const isUnpublished = i % 50 === 13;
    const status = isDraft ? "draft" : isUnpublished ? "unpublished" : "published";
    const channel_id = i <= bigChannelArticles * 4 && i % 4 === 0 ? 1 : 2 + (i % (channelCount - 1));
    const wiki = i % 9 === 4;
    const cat = r() < 0.3 ? SPREAD[Math.floor(r() * SPREAD.length)] : null;
    const catName = cat ? CATEGORIES.find((c) => c[0] === cat)[1] : "";
    articles.push({
      id: i === 5 ? 999999 : id, // one id out of order with time (keyset must not rely on ids)
      title: `${WORDS[i % WORDS.length][0].toUpperCase()}${WORDS[i % WORDS.length].slice(1)} story ${i}: ${WORDS[(i * 3) % WORDS.length]} ${WORDS[(i * 11) % WORDS.length]}`,
      slug: `2026-11-${String(1 + (i % 28)).padStart(2, "0")}-story-${i}`,
      content: body(i, r, { wiki }),
      channel_id,
      user_id: channels[channel_id - 1]?.user_id ?? 2,
      category: catName,
      location: i % 3 === 0 ? CITIES[i % CITIES.length] : null,
      status,
      published: status === "published",
      created_at: pgTimestamp(t),
      published_at: pgTimestamp(t),
      last_edited: pgTimestamp(t),
      view_count: Math.floor(r() * 2000) + (i % 97 === 0 ? 50000 : 0),
      admin_like_count: Math.floor(r() * 40),
      admin_dislike_count: Math.floor(r() * 3),
    });
    const aid = articles[articles.length - 1].id;
    if (cat) {
      article_categories.push({ article_id: aid, category_id: cat, is_primary: true });
      // some articles are tagged with a parent and its child: counted once
      const parent = CATEGORIES.find((c) => c[0] === cat)[2];
      if (parent && i % 3 === 0) article_categories.push({ article_id: aid, category_id: parent, is_primary: false });
    }
    if (i % 7 !== 3) {
      const url = wiki
        ? `https://upload.wikimedia.org/wikipedia/commons/thumb/a/a9/${WIKI_FILE[i % 3]}/1920px-${WIKI_FILE[i % 3]}`
        : PUBLIC(`c/cover-${i}.jpg`);
      // two rows, inserted out of order: the cover is the lowest (order, id)
      article_images.push({ id: imageId + 1, article_id: aid, image_url: PUBLIC(`c/second-${i}.jpg`), caption: "Second photo", order: 1 });
      article_images.push({ id: imageId, article_id: aid, image_url: url, caption: `Cover of story ${i}. Photo: Agency`, order: 0 });
      imageId += 2;
    }
  }

  // Special categories: Chess on exactly 2 published articles, Draft Only on drafts.
  const published = articles.filter((a) => a.published);
  const drafts = articles.filter((a) => !a.published);
  for (const a of published.slice(3, 5)) article_categories.push({ article_id: a.id, category_id: 60, is_primary: false });
  for (const a of drafts.slice(0, 3)) article_categories.push({ article_id: a.id, category_id: 61, is_primary: true });

  // Engagement extremes.
  const busy = published[1]; // 1,500 comments
  const liked = published[2]; // 1,200 real likes
  const comments = [];
  let commentId = 1;
  for (let k = 0; k < 1500; k++) comments.push({ id: commentId++, article_id: busy.id, user_id: 2 + (k % 11), content: `Comment ${k}`, created_at: busy.created_at });
  for (const a of published.slice(0, Math.min(published.length, 400))) {
    const c = a.id % 4;
    for (let k = 0; k < c; k++) comments.push({ id: commentId++, article_id: a.id, user_id: 3, content: "Nice", created_at: a.created_at });
  }
  const reactions = [];
  let reactionId = 1;
  for (let k = 0; k < 1200; k++) reactions.push({ id: reactionId++, article_id: liked.id, user_id: 100 + k, is_like: true });
  for (let k = 0; k < 30; k++) reactions.push({ id: reactionId++, article_id: liked.id, user_id: 5000 + k, is_like: false });
  // admin-generated rows (user_id <= 0) are never counted as real
  reactions.push({ id: reactionId++, article_id: liked.id, user_id: 0, is_like: true });
  // the demo reader's own reactions
  const demoReactions = [
    [published[0].id, true],
    [published[4].id, false],
    [published[6].id, true],
  ];
  for (const [article_id, is_like] of demoReactions) reactions.push({ id: reactionId++, article_id, user_id: DEMO.userId, is_like });
  // a reaction on a draft (never visible)
  if (drafts[0]) reactions.push({ id: reactionId++, article_id: drafts[0].id, user_id: 7, is_like: true });

  const subscriptions = [];
  let subId = 1;
  for (const ch of channels) {
    const real = (ch.id * 13) % 25;
    for (let k = 0; k < real; k++) subscriptions.push({ id: subId++, channel_id: ch.id, user_id: 100 + k, created_at: pgTimestamp(SEED_NOW - k * 3600000) });
  }
  subscriptions.push({ id: subId++, channel_id: 1, user_id: DEMO.userId, created_at: pgTimestamp(SEED_NOW) });
  subscriptions.push({ id: subId++, channel_id: 3, user_id: DEMO.userId, created_at: pgTimestamp(SEED_NOW) });

  const tables = {
    users,
    admin_users: [],
    channels,
    categories: CATEGORIES.map(([id, name, parent_id]) => ({ id, name, parent_id })),
    articles,
    article_images,
    article_categories,
    comments,
    reactions,
    subscriptions,
    article_views: [],
    homepage_settings: [{ id: 1, hero_mode: "recency_most_read", hero_recency_hours: 24, featured_article_id: null, most_read_window: "7d", show_reading_now: true, front_page_user_ids: [] }],
  };
  const facts = {
    n,
    published: published.length,
    drafts: drafts.length,
    busyArticleId: busy.id,
    likedArticleId: liked.id,
    bigChannelId: 1,
    bigChannelPublished: published.filter((a) => a.channel_id === 1).length,
    emptyChannelId: channelCount + 1,
    demoReactions: Object.fromEntries(demoReactions.map(([id, v]) => [String(id), v])),
  };
  return { tables, facts };
}

/** The public snapshot as stub tables, or null when none has been taken. */
export function loadSnapshot(file = SNAPSHOT_PATH) {
  if (!fs.existsSync(file)) return null;
  const data = JSON.parse(fs.readFileSync(file, "utf8"));
  return data && data.tables ? data : null;
}

/**
 * Adds the demo reader (and its subscriptions/reactions) to snapshot tables,
 * which hold no real users.
 */
export function withDemoReader(tables) {
  const t = { ...tables };
  const maxId = Math.max(0, ...(t.users || []).map((u) => Number(u.id) || 0));
  const userId = (t.users || []).some((u) => u.id === DEMO.userId) ? maxId + 1 : DEMO.userId;
  t.users = [...(t.users || []), { id: userId, supabase_uid: DEMO.uid, username: DEMO.username, display_name: "Demo Reader", email: "demo@example.test" }];
  const pub = (t.articles || []).filter((a) => a.published);
  let rid = Math.max(0, ...(t.reactions || []).map((x) => Number(x.id) || 0));
  t.reactions = [...(t.reactions || []), ...pub.slice(0, 3).map((a, i) => ({ id: ++rid, article_id: a.id, user_id: userId, is_like: i !== 1 }))];
  let sid = Math.max(0, ...(t.subscriptions || []).map((x) => Number(x.id) || 0));
  t.subscriptions = [...(t.subscriptions || []), ...(t.channels || []).slice(0, 2).map((c) => ({ id: ++sid, channel_id: c.id, user_id: userId }))];
  return { tables: t, userId };
}
