#!/usr/bin/env node
/**
 * Offline tests for the search and discoverability routes of api/index.ts:
 * /sitemap.xml (paging, cover images), /news-sitemap.xml, /latest, crawler
 * HTML for /channels/:id, /rss.xml, and the IndexNow ping.
 *
 * Same harness as scripts/test-api-routes.mjs: the real Express app against
 * the in-memory Supabase stub. Nothing leaves 127.0.0.1: global fetch is
 * wrapped so a request to IndexNow is recorded and answered locally.
 *
 *   node scripts/test-seo-routes.mjs      (npm run test:seo)
 */

import { createHash } from "node:crypto";
import fs from "node:fs";
import { createClient } from "@supabase/supabase-js";

import { startStubSupabase } from "./lib/stub-supabase.mjs";
import { loadApi } from "./lib/load-api.mjs";
import { INDEXNOW_KEY, pingIndexNow } from "../api/_lib/indexnow.js";
import { crawlerName, latestStories, newsSitemapXml, renderChannelPage, xmlEscape } from "../api/_lib/crawler-pages.js";

const SB_HOST_URL = "https://mwrhaqghxatfwzsjjfrv.supabase.co";
const SITE = "https://www.newsplatform.org";

let failures = 0;
const out = [];
function check(label, condition, detail = "") {
  if (condition) out.push(`  ✓ ${label}`);
  else {
    failures++;
    out.push(`  ✗ ${label}${detail ? ` — ${typeof detail === "string" ? detail : JSON.stringify(detail)}` : ""}`);
  }
}
const section = (name) => out.push(`\n${name}:`);

/* --------------------------------------------- outbound requests (IndexNow) */

const indexNowCalls = [];
/** The static homepage on the CDN, and a brake on database reads (crawler homepage tests). */
const cdn = { calls: [], reply: () => new Response("", { status: 404 }), dbDelayMs: 0 };
const realFetch = globalThis.fetch;
globalThis.fetch = async (input, init) => {
  const url = typeof input === "string" ? input : input.url;
  if (/indexnow/i.test(url)) {
    indexNowCalls.push({ url, body: JSON.parse(init?.body || "{}") });
    return new Response("", { status: 202 });
  }
  if (url.endsWith("/home.html")) {
    cdn.calls.push({ url, headers: init?.headers || {} });
    return cdn.reply();
  }
  if (cdn.dbDelayMs && url.includes("/rest/v1/articles")) await new Promise((r) => setTimeout(r, cdn.dbDelayMs));
  if (!/^http:\/\/127\.0\.0\.1[:/]/.test(url)) throw new Error(`test-seo-routes: blocked outbound request to ${url}`);
  return realFetch(input, init);
};

/* ------------------------------------------------------------- fixtures */

const hoursAgo = (h) => new Date(Date.now() - h * 3600 * 1000).toISOString();
const OWNER_TOKEN = "token-owner";
const OWNER_KEY = "nk_" + "c".repeat(64);
const sha = (v) => createHash("sha256").update(v).digest("hex");

function article(id, over = {}) {
  return {
    id,
    title: `Story ${id}`,
    slug: `2026-01-01-story-${id}`,
    content: `<p>Body of story ${id}, long enough to be an excerpt.</p>`,
    channel_id: 10,
    user_id: 1,
    status: "published",
    published: true,
    category: "Tech",
    created_at: "2026-01-01T10:00:00.000Z",
    published_at: "2026-01-01T10:00:00.000Z",
    view_count: 0,
    ...over,
  };
}

function seed() {
  return {
    users: [{ id: 1, supabase_uid: "uid-owner", username: "owner" }],
    api_keys: [{ id: 1, user_id: 1, key_hash: sha(OWNER_KEY), is_revoked: false, expires_at: null }],
    channels: [
      { id: 10, user_id: 1, name: "Desk & Co", slug: "desk", description: "Local reporting <b>daily</b>.", profile_image: null },
      { id: 20, user_id: 1, name: "Empty Desk", slug: "empty", description: "" },
    ],
    articles: [
      article(1, { title: "Fresh <news>", published_at: hoursAgo(2), created_at: hoursAgo(2) }),
      article(2, { title: "Yesterday's", published_at: hoursAgo(30), created_at: hoursAgo(30) }),
      article(3, { title: "Last week", published_at: hoursAgo(24 * 7), created_at: hoursAgo(24 * 7) }),
      article(4, { title: "Secret draft", status: "draft", published: false, published_at: hoursAgo(1), created_at: hoursAgo(1), slug: "secret-draft" }),
    ],
    article_images: [
      { id: 2, article_id: 1, image_url: `${SB_HOST_URL}/storage/v1/object/sign/article-images/c/second.jpg?token=x`, caption: "", order: 1 },
      { id: 1, article_id: 1, image_url: `${SB_HOST_URL}/storage/v1/object/public/article-images/c/cover.jpg`, caption: "Cover", order: 0 },
      { id: 3, article_id: 4, image_url: `${SB_HOST_URL}/storage/v1/object/public/article-images/c/draft.jpg`, caption: "", order: 0 },
    ],
    article_views: [],
    // Topics (round 2): a duplicate name under one parent, a thin topic and
    // a topic whose only article is a draft.
    categories: [
      { id: 1, name: "Technology", parent_id: null },
      { id: 2, name: "Artificial Intelligence", parent_id: 1 },
      { id: 3, name: "Artificial Intelligence", parent_id: 1 },
      { id: 4, name: "Chess", parent_id: null },
      { id: 5, name: "Secrets", parent_id: null },
    ],
    article_categories: [
      { article_id: 1, category_id: 2, is_primary: true },
      { article_id: 2, category_id: 3, is_primary: true },
      { article_id: 2, category_id: 4, is_primary: false },
      { article_id: 3, category_id: 1, is_primary: true },
      { article_id: 4, category_id: 5, is_primary: true },
    ],
  };
}

const stub = await startStubSupabase({ tables: seed(), tokens: { [OWNER_TOKEN]: "uid-owner" } });
const api = await loadApi({ supabaseUrl: stub.url });
// The crawler prerenderer (articles and channels) reads SUPABASE_URL at import.
const { default: prerender } = await import("../api/prerender-article.js");

/** Calls api/prerender-article.js the way the vercel.json rewrite does. */
async function prerenderGet(path, userAgent, headers = {}) {
  const res = {
    statusCode: 200, headers: {}, body: "",
    setHeader(k, v) { this.headers[k.toLowerCase()] = v; return this; },
    status(c) { this.statusCode = c; return this; },
    send(b) { this.body = b ?? ""; return this; },
    end(b) { this.body = b ?? ""; return this; },
  };
  await prerender({ url: `/api/prerender-article.js?path=${path}`, query: { path }, headers: { "user-agent": userAgent, host: "www.newsplatform.org", ...headers } }, res);
  return res;
}
const GOOGLEBOT = "Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)";
const ldBlocks = (html) => [...html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)].map((m) => JSON.parse(m[1]));

/* ------------------------------------------------------------- sitemaps */

section("GET /sitemap.xml");
{
  const data = seed();
  data.channels.push({ id: 30, user_id: 1, name: "Draft Desk", slug: "drafts", description: "" });
  data.articles.push(article(5, { channel_id: 30, status: "draft", published: false }));
  // More than two pages of 1,000 rows: a single query would be truncated.
  for (let i = 0; i < 2100; i++) data.articles.push(article(1000 + i, { created_at: new Date(Date.UTC(2025, 0, 1) + i * 60000).toISOString() }));
  stub.reset(data);
  stub.log.length = 0;
  const r = await api.request("GET", "/sitemap.xml");
  const locs = [...r.text.matchAll(/<loc>[^<]*\/articles\/(\d+)\//g)].map((m) => Number(m[1]));
  check("200 application/xml", r.status === 200 && /xml/.test(r.headers.get("content-type") || ""), r.status);
  check("every published article is listed (read in pages)", locs.length === 2103 && new Set(locs).size === 2103, locs.length);
  const reads = stub.log.filter((l) => l.method === "GET" && l.table === "articles");
  check("articles read in pages of at most 1,000", reads.length >= 3 && reads.every((l) => /limit=1000/.test(l.query)), reads.map((l) => l.query));
  check("drafts not listed", !r.text.includes("/articles/4/") && !r.text.includes("draft.jpg"));
  check("image namespace declared", r.text.includes('xmlns:image="http://www.google.com/schemas/sitemap-image/1.1"'));
  check(
    "cover (lowest order) as an absolute permanent URL",
    r.text.includes(`/articles/1/2026-01-01-story-1</loc><lastmod>`) && r.text.includes(`<image:image><image:loc>${SITE}/media/c/cover.jpg</image:loc></image:image>`),
    r.text.match(/<url><loc>[^<]*\/articles\/1\/[\s\S]*?<\/url>/)?.[0]
  );
  check("no signed URL anywhere", !r.text.includes("token=") && !r.text.includes("/object/sign/"));
  check("channels with a published article listed, once", r.text.split(`<loc>${SITE}/channels/10</loc>`).length === 2);
  check("channels without one (none, or only a draft) not listed", !r.text.includes("/channels/20<") && !r.text.includes("/channels/30<"));
  check("no query per channel", stub.log.filter((l) => l.table === "channels").length === 0, stub.log.filter((l) => l.table === "channels").length);
  check("topic index and indexable topics listed (3+ articles)", r.text.includes(`<loc>${SITE}/topics</loc>`) && /<loc>https:\/\/www\.newsplatform\.org\/topics\/technology<\/loc><lastmod>\d{4}-\d\d-\d\d<\/lastmod>/.test(r.text));
  check("thin and draft-only topics not listed", !r.text.includes("/topics/artificial-intelligence") && !r.text.includes("/topics/chess") && !r.text.includes("/topics/secrets"));
}

section("GET /news-sitemap.xml");
{
  stub.reset(seed());
  stub.log.length = 0;
  const r = await api.request("GET", "/news-sitemap.xml");
  check("200 application/xml", r.status === 200 && /xml/.test(r.headers.get("content-type") || ""), r.status);
  check("news namespace", r.text.includes('xmlns:news="http://www.google.com/schemas/sitemap-news/0.9"'));
  check("articles from the last 48 hours", r.text.includes("/articles/1/") && r.text.includes("/articles/2/"), r.text);
  check("older articles left out", !r.text.includes("/articles/3/"));
  check("drafts never listed", !r.text.includes("/articles/4/") && !r.text.includes("Secret draft") && !r.text.includes("secret-draft"));
  const entry = r.text.match(/<url><loc>[^<]*\/articles\/1\/[\s\S]*?<\/url>/)?.[0] || "";
  check("publication name and language", entry.includes("<news:publication><news:name>NewsPlatform</news:name><news:language>en</news:language></news:publication>"), entry);
  check("title XML-escaped", entry.includes("<news:title>Fresh &lt;news&gt;</news:title>"), entry);
  check("publication date in W3C format", /<news:publication_date>\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z<\/news:publication_date>/.test(entry), entry);
  check("cover image absolute /media URL", entry.includes(`<image:loc>${SITE}/media/c/cover.jpg</image:loc>`), entry);
  check("filters published=eq.true", stub.log.some((l) => l.table === "articles" && /published=eq\.true/.test(l.query) && /published_at=gte\./.test(l.query)));
}

section("X-Robots-Tag on the public JSON (robots.txt lets crawlers load it)");
{
  stub.reset(seed());
  for (const path of ["/api/feed?limit=2", "/api/feed/channels", "/api/home", "/api/topics", "/api/topics/technology", "/api/channels", "/api/channels/10"]) {
    const r = await api.request("GET", path);
    check(`${path}: noindex`, r.status === 200 && r.headers.get("x-robots-tag") === "noindex", [r.status, r.headers.get("x-robots-tag")]);
  }
  const latest = await api.request("GET", "/latest");
  const channel = await prerenderGet("/channels/10", GOOGLEBOT);
  const topic = await prerenderGet("/topics/technology", GOOGLEBOT);
  check("the HTML pages stay indexable", !latest.headers.get("x-robots-tag") && [channel, topic].every((p) => p.statusCode === 200 && !p.headers["x-robots-tag"]));
}

/* ------------------------------------------------------------- /latest */

section("GET /latest");
{
  const data = seed();
  // 120 published articles + the seeded ones; drafts sprinkled in.
  for (let i = 0; i < 120; i++) {
    const draft = i % 10 === 0;
    data.articles.push(article(2000 + i, {
      title: draft ? `Draft number ${i}` : `Archive story ${i}`,
      slug: draft ? `draft-slug-${i}` : `2025-06-01-archive-${i}`,
      status: draft ? "draft" : "published",
      published: !draft,
      created_at: new Date(Date.UTC(2025, 5, 1) + i * 3600000).toISOString(),
      published_at: new Date(Date.UTC(2025, 5, 1) + i * 3600000).toISOString(),
    }));
  }
  stub.reset(data);
  const published = data.articles.filter((a) => a.published).length; // 3 seeded + 108
  const pages = Math.ceil(published / 50);
  const all = [];
  for (let p = 1; p <= pages; p++) {
    const r = await api.request("GET", p === 1 ? "/latest" : `/latest?page=${p}`, { headers: { "user-agent": "Mozilla/5.0 (a person)" } });
    const html = r.text;
    if (p === 1) {
      check("200 text/html for a person (no user-agent sniffing)", r.status === 200 && /text\/html/.test(r.headers.get("content-type") || ""), r.status);
      check("cached at the edge", /s-maxage=/.test(r.headers.get("cache-control") || ""));
      check("canonical /latest", html.includes(`<link rel="canonical" href="${SITE}/latest" />`));
      check("rel=next, no rel=prev on page 1", html.includes(`<link rel="next" href="${SITE}/latest?page=2" />`) && !html.includes('rel="prev"'));
      check("one <h1>", (html.match(/<h1[\s>]/g) || []).length === 1);
      check("the static site header and footer", html.includes('aria-label="Primary"') && html.includes('aria-label="Footer"') && html.includes('href="/latest"'));
      check("header marks Latest stories as current", /href="\/latest"[^>]*aria-current="page"/.test(html));
      check("links the stable stylesheet", html.includes('<link rel="stylesheet" href="/site.css" />'));
      const entry = html.match(/<li class="np-item">[\s\S]*?<\/li>/)?.[0] || "";
      check("entry: title link, channel link, date, excerpt", entry.includes(`href="${SITE}/articles/1/2026-01-01-story-1"`) && entry.includes("Fresh &lt;news&gt;") && entry.includes(`href="${SITE}/channels/10"`) && entry.includes("Desk &amp; Co") && /<time datetime="[^"]+">\d{1,2} \w{3} \d{4}<\/time>/.test(entry) && entry.includes("Body of story 1, long enough"), entry);
      const ld = ldBlocks(html)[0];
      check("CollectionPage + ItemList JSON-LD", ld["@type"] === "CollectionPage" && ld.mainEntity["@type"] === "ItemList" && ld.mainEntity.itemListElement.length === 50 && ld.mainEntity.numberOfItems === published, ld.mainEntity?.numberOfItems);
    }
    if (p === 2) {
      check("page 2: canonical, prev and next", html.includes(`<link rel="canonical" href="${SITE}/latest?page=2" />`) && html.includes(`<link rel="prev" href="${SITE}/latest" />`) && html.includes(`<link rel="next" href="${SITE}/latest?page=3" />`));
      check("page 2: numbered list continues at 51", html.includes('<ol class="np-list" start="51">'));
    }
    if (p === pages) check("last page: no rel=next", !html.includes('rel="next"') && html.includes('rel="prev"'));
    all.push(...[...html.matchAll(/<h2><a href="[^"]*\/articles\/(\d+)\//g)].map((m) => Number(m[1])));
  }
  const expected = data.articles.filter((a) => a.published).map((a) => a.id).sort((a, b) => a - b);
  check(`every published article reachable across ${pages} pages, once`, JSON.stringify([...all].sort((a, b) => a - b)) === JSON.stringify(expected), { got: all.length, want: expected.length });
  check("newest first", all[0] === 1 && all[1] === 2, all.slice(0, 3));
  let r = await api.request("GET", "/latest?page=1");
  const page1 = r.text;
  check("drafts never appear", !page1.includes("Draft number") && !page1.includes("draft-slug") && !page1.includes("Secret draft"));
  check("filters published=eq.true", stub.log.some((l) => l.table === "articles" && /published=eq\.true/.test(l.query) && /limit=50/.test(l.query)));
  r = await api.request("GET", `/latest?page=${pages + 1}`);
  check("past the last page → 404 noindex, not cached", r.status === 404 && /no-store/.test(r.headers.get("cache-control") || "") && /noindex/.test(r.headers.get("x-robots-tag") || ""), r.status);
  for (const bad of ["0", "-1", "abc", "1.5"]) {
    r = await api.request("GET", `/latest?page=${bad}`);
    if (r.status !== 404) check(`?page=${bad} → 404`, false, r.status);
  }
  check("invalid page numbers → 404", true);
  stub.reset({ ...seed(), articles: [] });
  r = await api.request("GET", "/latest");
  check("no articles yet: page 1 still 200", r.status === 200 && r.text.includes("No stories have been published yet"));
}

/* ------------------------------------------------- channel crawler page */

section("crawler user agents (vercel.json and CRAWLER_TOKENS)");
{
  const vercel = JSON.parse(fs.readFileSync(new URL("../vercel.json", import.meta.url), "utf8"));
  const regexes = vercel.rewrites.flatMap((r) => (r.has || []).filter((h) => h.key === "user-agent").map((h) => new RegExp(`^${h.value}$`)));
  const AGENTS = {
    "Google-InspectionTool": "Mozilla/5.0 (compatible; Google-InspectionTool/1.0;)",
    GoogleOther: "Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; GoogleOther) Chrome/130.0.0.0 Safari/537.36",
    BraveSearchBot: "Mozilla/5.0 (compatible; BraveSearchBot/1.0; +https://search.brave.com/help/brave-search-crawler)",
    googlebot: GOOGLEBOT,
    Pinterestbot: "Mozilla/5.0 (compatible; Pinterestbot/1.0; +http://www.pinterest.com/bot.html)",
    "Pinterest/0.": "Pinterest/0.2 (+https://www.pinterest.com/bot.html)",
    "yandex.com/bots": "Mozilla/5.0 (compatible; YandexBot/3.0; +http://yandex.com/bots)",
    redditbot: "Mozilla/5.0 (compatible; redditbot/1.0; +http://www.reddit.com/feedback)",
    Cardyb: "Mozilla/5.0 (compatible; Bluesky Cardyb/1.1; +mailto:support@bsky.app)",
    SkypeUriPreview: "Mozilla/5.0 (Windows NT 6.1; WOW64) SkypeUriPreview Preview/0.5",
    "meta-externalfetcher": "meta-externalfetcher/1.1",
    "MistralAI-User": "Mozilla/5.0 (compatible; MistralAI-User/1.0; +https://docs.mistral.ai/robots)",
  };
  for (const [token, ua] of Object.entries(AGENTS)) {
    check(`${token} is a crawler in every rewrite and in the code`, crawlerName(ua) === token && regexes.length >= 5 && regexes.every((re) => re.test(ua)), crawlerName(ua));
  }
  const person = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36";
  const inApp = ["Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 [Pinterest/iOS]", "Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 Chrome/130.0 Mobile Safari/537.36 YandexSearch/24.1"];
  check("a person's browser matches neither, nor do the Pinterest and Yandex apps", [person, ...inApp].every((ua) => crawlerName(ua) === null && !regexes.some((re) => re.test(ua))));
}

section("channel pages for crawlers (api/prerender-article.js)");
{
  const data = seed();
  for (let i = 0; i < 60; i++) data.articles.push(article(3000 + i, { created_at: new Date(Date.UTC(2025, 0, 1) + i * 3600000).toISOString() }));
  data.articles.push(article(3999, { title: "Channel draft", slug: "channel-draft", status: "draft", published: false, created_at: "2027-01-01T00:00:00.000Z" }));
  data.articles.push(article(4000, { title: "Other channel story", channel_id: 20 }));
  stub.reset(data);
  stub.log.length = 0;
  let r = await prerenderGet("/channels/10", GOOGLEBOT);
  const html = r.body;
  check("200 text/html for Googlebot", r.statusCode === 200 && /text\/html/.test(r.headers["content-type"] || ""), r.statusCode);
  check("canonical", html.includes(`<link rel="canonical" href="${SITE}/channels/10" />`));
  check("channel name in <title> and <h1>, escaped", html.includes("<title>Desk &amp; Co — NewsPlatform</title>") && html.includes("<h1>Desk &amp; Co</h1>"));
  check("description as text (tags stripped, not live)", html.includes("Local reporting daily.") && !html.includes("<b>daily</b>"));
  const items = [...html.matchAll(/<li class="np-item">/g)].length;
  check("latest 50 articles as links", items === 50, items);
  check("drafts never appear", !html.includes("Channel draft") && !html.includes("channel-draft") && !html.includes("Secret draft"));
  check("only this channel's articles", !html.includes("Other channel story"));
  const ld = ldBlocks(html)[0];
  check("ItemList JSON-LD (50 items, total count)", ld.mainEntity?.["@type"] === "ItemList" && ld.mainEntity.itemListElement.length === 50 && ld.mainEntity.numberOfItems === 63 && ld.mainEntity.itemListElement[0].url.startsWith(`${SITE}/articles/`), ld.mainEntity?.numberOfItems);
  check("links /latest and the channel RSS", html.includes(`href="${SITE}/latest"`) && html.includes(`href="${SITE}/channels/10/rss.xml"`));
  check("query filters published=eq.true", stub.log.some((l) => l.table === "articles" && /published=eq\.true/.test(l.query) && /channel_id=eq\.10/.test(l.query)));
  r = await prerenderGet("/channels/desk", GOOGLEBOT);
  check("by slug too", r.statusCode === 200 && r.body.includes("<h1>Desk &amp; Co</h1>"));
  r = await prerenderGet("/channels/20", GOOGLEBOT);
  check("a channel with no description gets a generated one", r.statusCode === 200 && r.body.includes('content="Latest articles from Empty Desk on NewsPlatform."'));
  r = await prerenderGet("/channels/999", GOOGLEBOT);
  check("missing channel → 404, not cached", r.statusCode === 404 && /no-store/.test(r.headers["cache-control"] || ""), r.statusCode);
  check("large share card without a logo; an empty channel is noindex, one with stories is not", /twitter:card" content="summary_large_image"/.test(html) && !/noindex/.test(html));
  stub.db.articles = stub.table("articles").filter((a) => a.channel_id !== 20);
  r = await prerenderGet("/channels/20", GOOGLEBOT);
  check("a channel with no stories → noindex,follow", r.statusCode === 200 && r.body.includes('<meta name="robots" content="noindex,follow" />'));
  stub.state.failNext = { table: "channels", method: "GET" };
  r = await prerenderGet("/channels/10", GOOGLEBOT);
  check("database failure → 503 with Retry-After, not cached, never 404", r.statusCode === 503 && r.headers["retry-after"] === "120" && /no-store/.test(r.headers["cache-control"]), r.statusCode);
  process.env.NODE_ENV = "production";
  r = await prerenderGet("/channels/10", "Mozilla/5.0 (a person)");
  check("a person in production → 404 (vercel.json gives people the SPA)", r.statusCode === 404);
  r = await prerenderGet("/articles/1/2026-01-01-story-1", GOOGLEBOT);
  check("article crawler page links /latest", r.statusCode === 200 && r.body.includes(`href="${SITE}/latest"`));
  r = await prerenderGet("/articles/4/secret-draft", GOOGLEBOT);
  check("article draft still 404", r.statusCode === 404);
  process.env.NODE_ENV = "test";
}

/* ------------------------------------------------------------------ RSS */

section("the homepage for crawlers (/)");
{
  const STATIC = `<!DOCTYPE html><html lang="en"><head><title>Home</title><link data-rh="true" rel="canonical" href="${SITE}/" /></head><body><div id="root"><main><h1>NewsPlatform</h1></main><footer>f</footer></div></body></html>`;
  const home = (extra = {}) => prerenderGet("/", GOOGLEBOT, extra);
  const isStatic = (r) => r.statusCode === 200 && r.body === STATIC;
  const data = seed();
  data.articles[0].title = 'Hot </script><script>alert(1)</script>';
  for (let i = 0; i < 40; i++) data.articles.push(article(6000 + i, { channel_id: 20 }));
  stub.reset(data);

  // The static file is out of reach and was never read before.
  let r = await home();
  check("static file unreachable, no copy yet → sent to it, not cached", r.statusCode === 302 && r.headers.location === "/home.html" && /no-store/.test(r.headers["cache-control"]) && cdn.calls.length === 2, [r.statusCode, r.headers, cdn.calls.length]);

  cdn.reply = () => new Response(STATIC, { status: 200 });
  stub.log.length = 0;
  r = await home();
  const html = r.body;
  const items = html.match(/<li class="np-item">[\s\S]*?<\/li>/g) || [];
  check("200 HTML, cached at the edge", r.statusCode === 200 && /text\/html/.test(r.headers["content-type"]) && /s-maxage=300/.test(r.headers["cache-control"]), [r.statusCode, r.headers]);
  check("the static page around 30 stories, inside <main>", html.startsWith(STATIC.split("</main>")[0]) && html.endsWith("</main>" + STATIC.split("</main>")[1]) && items.length === 30, items.length);
  check("one h1, an h2 for the list, an h3 for each story", (html.match(/<h1/g) || []).length === 1 && html.includes(">Latest stories</h2>") && (html.match(/<h3>/g) || []).length === 30);
  check("newest first: title link, channel, date, excerpt", items[0].includes(`href="${SITE}/articles/1/2026-01-01-story-1"`) && items[0].includes(`href="${SITE}/channels/10">Desk &amp; Co</a>`) && /<time datetime=/.test(items[0]) && items[0].includes("Body of story 1"), items[0]);
  check("titles escaped", items[0].includes("Hot &lt;/script&gt;") && !html.includes("<script>alert"));
  check("drafts never appear, and the query says published=eq.true", !html.includes("Secret draft") && stub.log.filter((l) => l.table === "articles").every((l) => /published=eq\.true/.test(l.query)));

  // The database fails or is slow: exactly the static page, 200, retried soon.
  stub.state.missingTables = ["articles"];
  r = await home();
  check("database error → exactly the static page, 200", isStatic(r), [r.statusCode, r.body.length]);
  check("…kept at the edge for a minute only", r.headers["cache-control"] === "public, s-maxage=60", r.headers["cache-control"]);
  stub.state.missingTables = null;
  cdn.dbDelayMs = 4000;
  const t0 = Date.now();
  r = await home();
  const waited = Date.now() - t0;
  check("slow database → exactly the static page within 3 s", isStatic(r) && waited >= 2400 && waited < 3200, { status: r.statusCode, waited });
  cdn.dbDelayMs = 0;
  stub.reset({ ...seed(), articles: [] });
  check("no stories → exactly the static page", isStatic(await home()));

  // The front page's approved accounts (api/_lib/feed.js) apply here too.
  const outside = { ...data, users: [...data.users, { id: 99, supabase_uid: "uid-99", username: "promo" }], channels: [...data.channels, { id: 30, user_id: 99, name: "Promo", slug: "promo", description: "" }], articles: [...data.articles, article(7000, { channel_id: 30, title: "Buy now", published_at: hoursAgo(0), created_at: hoursAgo(0) })] };
  const lists = async (settings) => {
    stub.reset({ ...outside, homepage_settings: settings });
    const b = (await home()).body;
    return { promo: b.includes("Buy now"), ours: b.includes("/articles/2/") };
  };
  const [none, everyone, onlyPromo] = [await lists([]), await lists([{ id: 1, front_page_user_ids: [] }]), await lists([{ id: 1, front_page_user_ids: [99] }])];
  check("only approved accounts' stories: the built-in list, everyone when it is empty, else the saved list", !none.promo && none.ours && everyone.promo && everyone.ours && onlyPromo.promo && !onlyPromo.ours, { none, everyone, onlyPromo });

  // The static file fails later: the copy this instance read is used.
  stub.reset(data);
  cdn.reply = () => new Response("<html>Vercel login</html>", { status: 200 });
  r = await home();
  check("static file replaced by something else → the last good copy, with stories", r.statusCode === 200 && r.body.includes("<h1>NewsPlatform</h1>") && r.body.includes("Latest stories"), r.statusCode);

  // Which host is read.
  cdn.reply = () => new Response(STATIC, { status: 200 });
  cdn.calls.length = 0;
  process.env.VERCEL_ENV = "preview";
  await home({ host: "preview.example", cookie: "_vercel_jwt=x" });
  process.env.VERCEL_ENV = "production";
  await home({ host: "evil.example", cookie: "session=x" });
  delete process.env.VERCEL_ENV;
  check("a preview reads itself; production only the canonical host, without the caller's cookies", cdn.calls[0].url === "https://preview.example/home.html" && cdn.calls[0].headers.cookie === "_vercel_jwt=x" && cdn.calls[1].url === `${SITE}/home.html` && !cdn.calls[1].headers.cookie, cdn.calls);
  process.env.NODE_ENV = "production";
  check("a person in production → 404 here (vercel.json gives people /home.html)", (await prerenderGet("/", "Mozilla/5.0 (a person)")).statusCode === 404);
  process.env.NODE_ENV = "test";

  // The optional channel filter.
  const sb = createClient(stub.url, "test-service-key", { auth: { persistSession: false } });
  const ids = async (opts) => (await latestStories(sb, opts)).map((a) => a.channel.id);
  const only10 = await ids({ channelIds: [10] });
  check("latestStories: only the given channels; an empty list gives none; limit", only10.length === 3 && only10.every((c) => c === 10) && (await ids({ channelIds: [] })).length === 0 && (await ids({ limit: 5 })).length === 5, only10);
  stub.reset(seed());
}

section("the channel directory for crawlers (/channels)");
{
  const data = seed();
  data.channels[1].description = '<p>A desk with <a href="javascript:alert(1)">markup</a> &amp; entities.</p><script>alert(1)</script>';
  data.articles.push(article(5, { channel_id: 20, title: "One", published_at: "2026-02-03T00:00:00.000Z" }));
  data.channels.push({ id: 30, user_id: 1, name: "Draft Desk", slug: "drafts", description: "" });
  data.articles.push(article(6, { channel_id: 30, status: "draft", published: false }));
  // More than one page of channels and of articles.
  for (let i = 0; i < 1100; i++) {
    data.channels.push({ id: 100 + i, user_id: 1, name: `Desk ${i}`, slug: `desk-${i}`, description: "" });
    data.articles.push(article(5000 + i, { channel_id: 100 + i }));
  }
  stub.reset(data);
  stub.log.length = 0;
  const r = await prerenderGet("/channels", GOOGLEBOT);
  const html = r.body;
  check("200 HTML, cached 600 s", r.statusCode === 200 && /text\/html/.test(r.headers["content-type"]) && /s-maxage=600/.test(r.headers["cache-control"]), [r.statusCode, r.headers]);
  check("title, description, canonical, one h1", html.includes("<title>Channels — NewsPlatform</title>") && /<meta name="description" content="The 1102 independent channels/.test(html) && html.includes(`<link rel="canonical" href="${SITE}/channels" />`) && (html.match(/<h1/g) || []).length === 1);
  const items = html.match(/<li class="np-item">[\s\S]*?<\/li>/g) || [];
  check("every channel with a published article, once", items.length === 1102, items.length);
  check("entry: linked escaped name, count, latest date, description", items[0].includes(`<a href="${SITE}/channels/10">Desk &amp; Co</a>`) && items[0].includes("3 stories") && /latest <time datetime="[^"]+">\d{1,2} \w{3} \d{4}<\/time>/.test(items[0]) && items[0].includes("Local reporting daily."), items[0]);
  const two = items.find((i) => i.includes("/channels/20\"")) || "";
  check("description as plain text", two.includes("A desk with markup &amp; entities.") && two.includes("1 story ") && two.includes("3 Feb 2026") && !/<script>alert|javascript:/.test(html), two);
  check("channels with no article or only drafts are left out", !html.includes("/channels/30\"") && !html.includes("Draft Desk"));
  const ld = ldBlocks(html)[0];
  check("CollectionPage + BreadcrumbList + ItemList JSON-LD", ld["@type"] === "CollectionPage" && ld.breadcrumb["@type"] === "BreadcrumbList" && ld.mainEntity["@type"] === "ItemList" && ld.mainEntity.numberOfItems === 1102 && ld.mainEntity.itemListElement[0].url === `${SITE}/channels/10`);
  const reads = stub.log.filter((l) => l.method === "GET");
  check("a few paged reads, not one per channel", reads.length <= 6, reads.length);
  check("articles filtered on published=eq.true", reads.filter((l) => l.table === "articles").length > 0 && reads.filter((l) => l.table === "articles").every((l) => /published=eq\.true/.test(l.query)));
  stub.reset(seed());
}

section("topic pages for crawlers (api/prerender-article.js)");
{
  let r = await prerenderGet("/topics/technology", GOOGLEBOT);
  const html = r.body;
  check("200 HTML, cached 600 s", r.statusCode === 200 && /text\/html/.test(r.headers["content-type"]) && r.headers["cache-control"] === "public, s-maxage=600, stale-while-revalidate=3600", [r.statusCode, r.headers]);
  check("canonical", html.includes(`<link rel="canonical" href="${SITE}/topics/technology" />`));
  check("indexable: no noindex", !/noindex/.test(html));
  check("one h1 with the name", (html.match(/<h1/g) || []).length === 1 && html.includes("<h1>Technology</h1>"));
  check("lists its articles and its sub-topic's (merged duplicate) once", [1, 2, 3].every((id) => html.includes(`href="${SITE}/articles/${id}/2026-01-01-story-${id}"`)) && (html.match(/class="np-item"/g) || []).length === 3);
  check("never the draft", !html.includes("Secret draft") && !html.includes("/articles/4/"));
  check("links its sub-topic", html.includes(`href="${SITE}/topics/artificial-intelligence"`));
  const ld = ldBlocks(html)[0];
  check("CollectionPage + BreadcrumbList + ItemList JSON-LD", ld?.["@type"] === "CollectionPage" && ld.breadcrumb?.["@type"] === "BreadcrumbList" && ld.mainEntity?.["@type"] === "ItemList" && ld.mainEntity.numberOfItems === 3, ld);
  r = await prerenderGet("/topics/artificial-intelligence", GOOGLEBOT);
  check("thin topic (2): 200 with noindex,follow and a breadcrumb to its parent", r.statusCode === 200 && r.body.includes('<meta name="robots" content="noindex,follow" />') && r.body.includes(`href="${SITE}/topics/technology"`), r.statusCode);
  r = await prerenderGet("/topics/secrets", GOOGLEBOT);
  check("draft-only topic → 404 no-store", r.statusCode === 404 && /no-store/.test(r.headers["cache-control"]), r.statusCode);
  r = await prerenderGet("/topics/nope", GOOGLEBOT);
  check("unknown topic → 404", r.statusCode === 404);
  r = await prerenderGet("/topics", GOOGLEBOT);
  check("/topics: 200, canonical, indexable topics only", r.statusCode === 200 && r.body.includes(`<link rel="canonical" href="${SITE}/topics" />`) && r.body.includes(`href="${SITE}/topics/technology"`) && !r.body.includes("/topics/chess") && !r.body.includes("/topics/secrets"), r.statusCode);
  check("/topics JSON-LD parses", ldBlocks(r.body)[0]?.mainEntity?.["@type"] === "ItemList");
  for (const name of ["Technology", "Artificial Intelligence", "Chess"]) {
    const slug = name.toLowerCase().replace(/[^a-z0-9]+/g, "-");
    r = await prerenderGet(`/topics/${slug}`, GOOGLEBOT);
    check(`category "${name}" (has an article) resolves to a 200`, r.statusCode === 200, r.statusCode);
  }
  r = await prerenderGet("/articles/1/2026-01-01-story-1", GOOGLEBOT);
  check("article crawler page links its topic and names it as articleSection", r.body.includes(`href="${SITE}/topics/artificial-intelligence"`) && ldBlocks(r.body).some((b) => b.articleSection === "Artificial Intelligence"), r.statusCode);
}

section("RSS feeds");
{
  const data = seed();
  data.articles[0].content =
    '<p class="article-dek">The standfirst.</p><p>Lede with a <a href="/articles/2/x">link</a>.</p>' +
    `<figure class="article-figure"><img src="${SB_HOST_URL}/storage/v1/object/sign/article-images/c/body.jpg?token=secret"><figcaption>Cap</figcaption></figure>` +
    '<script>alert(1)</script><img src=x onerror=alert(2)><p>Odd ]]> sequence.</p>' +
    '<aside class="callout callout-summary" data-callout="summary"><div class="callout-title">In brief</div><div class="callout-body"><ul><li>Point</li></ul></div></aside>';
  data.article_images.push({ id: 9, article_id: 2, image_url: `${SB_HOST_URL}/storage/v1/object/public/article-images/c/two.png`, caption: "", order: 0 });
  stub.reset(data);
  const r = await api.request("GET", "/rss.xml");
  const xml = r.text;
  check("200 application/rss+xml", r.status === 200 && /rss\+xml/.test(r.headers.get("content-type") || ""), r.status);
  check("content and atom namespaces", xml.includes('xmlns:content="http://purl.org/rss/1.0/modules/content/"') && xml.includes('xmlns:atom="http://www.w3.org/2005/Atom"'));
  check("atom:link rel=self", xml.includes(`<atom:link href="${SITE}/rss.xml" rel="self" type="application/rss+xml"/>`));
  const item1 = xml.match(/<item><title>Fresh[\s\S]*?<\/item>/)?.[0] || "";
  check("description is the excerpt (standfirst)", item1.includes("<description>The standfirst.</description>"), item1.slice(0, 400));
  check("enclosure: permanent cover URL with an image type", item1.includes(`<enclosure url="${SITE}/media/c/cover.jpg" type="image/jpeg" length="0"/>`), item1);
  const body = item1.match(/<content:encoded><!\[CDATA\[([\s\S]*)\]\]><\/content:encoded>/)?.[1] || "";
  check("content:encoded carries the body", body.includes("Lede with a") && body.includes("callout-summary") && body.includes("<figcaption>Cap</figcaption>"), body);
  check("content:encoded is sanitised", !/<script/i.test(body) && !/onerror/i.test(body), body);
  check("photos as absolute /media URLs, no token", body.includes(`src="${SITE}/media/c/body.jpg"`) && !xml.includes("token=") && !xml.includes("/object/sign/"), body);
  check("relative links made absolute", body.includes(`href="${SITE}/articles/2/x"`), body);
  check("]]> inside the body cannot end the CDATA section", item1.split("]]></content:encoded>").length === 2 && !/Odd ]]> sequence/.test(item1), item1.slice(-200));
  const item2 = xml.match(/<item><title>Yesterday[\s\S]*?<\/item>/)?.[0] || "";
  check("png cover → image/png enclosure", item2.includes(`<enclosure url="${SITE}/media/c/two.png" type="image/png" length="0"/>`), item2);
  check("article without photos has no enclosure", !(xml.match(/<item><title>Last week[\s\S]*?<\/item>/)?.[0] || "<enclosure").includes("<enclosure"));
  check("drafts never in the feed", !xml.includes("Secret draft") && !xml.includes("draft.jpg"));
  const ch = await api.request("GET", "/channels/10/rss.xml");
  check("channel feed: atom self link", ch.status === 200 && ch.text.includes(`<atom:link href="${SITE}/channels/10/rss.xml" rel="self"`), ch.status);
  check("channel feed: enclosure + content:encoded, no drafts", ch.text.includes("<enclosure ") && ch.text.includes("<content:encoded>") && !ch.text.includes("Secret draft"));
}

/* ------------------------------------------------------------- IndexNow */

section("pingIndexNow (api/_lib/indexnow.js)");
{
  const calls = [];
  const okFetch = async (url, init) => (calls.push({ url, init }), new Response("", { status: 200 }));
  const url = `${SITE}/articles/1/a`;
  let r = await pingIndexNow([url], { env: {}, fetchImpl: okFetch });
  check("silent without VERCEL_ENV", r.sent === false && r.reason === "not_production" && calls.length === 0, r);
  r = await pingIndexNow([url], { env: { VERCEL_ENV: "preview" }, fetchImpl: okFetch });
  check("silent on preview deployments", r.sent === false && calls.length === 0, r);
  r = await pingIndexNow([url, url, "https://evil.example/x", `${SITE}/channels/10`], { env: { VERCEL_ENV: "production" }, fetchImpl: okFetch });
  const body = JSON.parse(calls[0]?.init?.body || "{}");
  check("production: one POST to api.indexnow.org", r.sent === true && calls.length === 1 && calls[0].url === "https://api.indexnow.org/indexnow" && calls[0].init.method === "POST", calls);
  check("payload: host, key, keyLocation", body.host === "www.newsplatform.org" && body.key === INDEXNOW_KEY && body.keyLocation === `${SITE}/${INDEXNOW_KEY}.txt`, body);
  check("only our URLs, de-duplicated", JSON.stringify(body.urlList) === JSON.stringify([url, `${SITE}/channels/10`]), body.urlList);
  r = await pingIndexNow([], { env: { VERCEL_ENV: "production" }, fetchImpl: okFetch });
  check("no URLs: nothing sent", r.sent === false && calls.length === 1);
  r = await pingIndexNow([url], { env: { VERCEL_ENV: "production" }, fetchImpl: async () => { throw new Error("network down"); } });
  check("a network error never throws", r.sent === false && r.reason === "error", r);
  r = await pingIndexNow([url], { env: { VERCEL_ENV: "production" }, fetchImpl: () => { throw new Error("sync throw"); } });
  check("a synchronous throw never throws", r.sent === false, r);
  const t0 = Date.now();
  r = await pingIndexNow([url], { env: { VERCEL_ENV: "production" }, fetchImpl: () => new Promise(() => {}) });
  const waited = Date.now() - t0;
  check("a hanging endpoint is abandoned after 2 seconds", r.sent === false && r.reason === "timeout" && waited >= 1900 && waited < 2600, { r, waited });
}

section("IndexNow from the article routes");
{
  stub.reset(seed());
  indexNowCalls.length = 0;
  const owner = { authorization: `Bearer ${OWNER_TOKEN}` };
  const key = { "x-api-key": OWNER_KEY };
  // Outside production (VERCEL_ENV unset, as on every test run): silent.
  await api.request("PATCH", "/api/articles/1", { headers: owner, body: { content: "<p>Edited while published, long enough.</p>" } });
  await api.request("POST", "/api/v1/content/articles", { headers: key, body: { title: "New via API", content: "<p>Body long enough here.</p>", contentFormat: "html", channelId: 10 } });
  await api.request("DELETE", "/api/v1/content/articles/2", { headers: key });
  check("no ping outside production", indexNowCalls.length === 0, indexNowCalls);

  stub.reset(seed());
  process.env.VERCEL_ENV = "production";
  const pinged = async (label, fn, expectUrls) => {
    indexNowCalls.length = 0;
    const r = await fn();
    const urls = indexNowCalls.flatMap((c) => c.body.urlList || []);
    if (expectUrls === null) check(label, r.status < 300 && indexNowCalls.length === 0, { status: r.status, urls });
    else check(label, r.status < 300 && indexNowCalls.length === 1 && expectUrls.every((u) => urls.includes(u)), { status: r.status, urls });
    return r;
  };
  await pinged("session PATCH of a published article", () => api.request("PATCH", "/api/articles/1", { headers: owner, body: { content: "<p>Edited again, long enough.</p>" } }), [`${SITE}/articles/1/2026-01-01-story-1`, `${SITE}/channels/10`, `${SITE}/latest`]);
  await pinged("session PATCH of a draft that stays a draft: no ping", () => api.request("PATCH", "/api/articles/4", { headers: owner, body: { content: "<p>Draft edit.</p>" } }), null);
  await pinged("session PATCH with a new title: old and new URL", () => api.request("PATCH", "/api/articles/2", { headers: owner, body: { title: "Renamed story" } }), [`${SITE}/articles/2/2026-01-01-story-2`]);
  check("…and the new slug's URL", indexNowCalls[0]?.body.urlList.some((u) => /\/articles\/2\/\d{4}-\d\d-\d\d-renamed-story$/.test(u)), indexNowCalls[0]?.body.urlList);
  await pinged("toggle-status (unpublish)", () => api.request("POST", "/api/articles/3/toggle-status", { headers: owner }), [`${SITE}/articles/3/2026-01-01-story-3`]);
  await pinged("session POST of a published article", () => api.request("POST", "/api/articles", { headers: owner, body: { title: "Session new", content: "<p>Body.</p>", channelId: 10 } }), [`${SITE}/latest`]);
  await pinged("session POST of a draft: no ping", () => api.request("POST", "/api/articles", { headers: owner, body: { title: "Session draft", content: "<p>Body.</p>", channelId: 10, published: false } }), null);
  const created = await pinged("v1 POST (published)", () => api.request("POST", "/api/v1/content/articles", { headers: key, body: { title: "Via API", content: "<p>Body long enough here.</p>", contentFormat: "html", channelId: 10 } }), [`${SITE}/channels/10`]);
  check("…with the new article's URL", indexNowCalls[0]?.body.urlList.includes(`${SITE}/articles/${created.json?.id}/${created.json?.slug}`), indexNowCalls[0]?.body.urlList);
  await pinged("v1 PATCH published:false (unpublish)", () => api.request("PATCH", "/api/v1/content/articles/1", { headers: key, body: { published: false } }), [`${SITE}/articles/1/2026-01-01-story-1`]);
  await pinged("v1 PATCH published:true (publish)", () => api.request("PATCH", "/api/v1/content/articles/1", { headers: key, body: { published: true } }), [`${SITE}/articles/1/2026-01-01-story-1`]);
  await pinged("v1 DELETE (soft)", () => api.request("DELETE", "/api/v1/content/articles/1", { headers: key }), [`${SITE}/articles/1/2026-01-01-story-1`]);
  await pinged("v1 DELETE of a draft: no ping", () => api.request("DELETE", "/api/v1/content/articles/4", { headers: key }), null);
  stub.reset(seed());
  await pinged("v1 DELETE ?permanent=true", () => api.request("DELETE", "/api/v1/content/articles/1?permanent=true", { headers: key }), [`${SITE}/articles/1/2026-01-01-story-1`]);
  await pinged("session DELETE", () => api.request("DELETE", "/api/articles/2", { headers: owner }), [`${SITE}/articles/2/2026-01-01-story-2`]);
  delete process.env.VERCEL_ENV;
}

{
  section("escaping and long descriptions");
  check("XML text: escaped, characters XML forbids removed", xmlEscape("a\u0000\u000b & <b> \ud800\ufffe\t\n\u{1F600}'\"") === "a &amp; &lt;b&gt; \t\n\u{1F600}&apos;&quot;");
  check("the news sitemap has none of them", !/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(newsSitemapXml([{ id: 1, slug: "a", title: "A\u000b title", published_at: new Date().toISOString() }])));
  const started = Date.now();
  const html = renderChannelPage({ channel: { id: 1, name: "C", description: "<".repeat(200_000) }, articles: [] });
  check("a channel page with a very long description is quick", Date.now() - started < 1000 && html.length < 300_000, `${Date.now() - started} ms, ${html.length}`);
  check("a normal description is unchanged", renderChannelPage({ channel: { id: 1, name: "C", description: "<p>News , and <b>more</b> .</p>" }, articles: [] }).includes('<p class="np-lead">News, and more.</p>'));
}

/* ------------------------------------------------------------------ end */

await api.close();
await stub.close();
api.restoreConsole();
globalThis.fetch = realFetch;
console.log(out.join("\n"));
console.log("");
if (failures) {
  console.error(`test-seo-routes: ${failures} failure(s).\n`);
  if (!process.env.NP_TEST_VERBOSE) console.error("  (NP_TEST_VERBOSE=1 shows the API's own logs)\n");
  process.exit(1);
}
console.log("test-seo-routes: all checks passed.\n");
