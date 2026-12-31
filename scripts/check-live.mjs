#!/usr/bin/env node
/**
 * Live smoke check: do crawlers actually get article pages?
 *
 * Fetches the newest article URLs from the sitemap and requests each one the
 * way Google, an AI answer engine and a social scraper would. Fails (exit 1)
 * if any of them gets an error, an empty page, or a page without the
 * NewsArticle structured data, or if the page's og:image is not a working,
 * permanent image. Then checks that the feeds and crawl pages answer:
 * /sitemap.xml, /news-sitemap.xml, /rss.xml, /latest, and a channel page as
 * a crawler sees it.
 *
 * This exists because the unit test (scripts/test-prerender-article.mjs) runs
 * on the local Node, while the page is served by Vercel's function runtime.
 * In October 2026 a dependency that loaded fine locally crashed there, and
 * every article answered crawlers with HTTP 500 for three weeks without
 * anything noticing. Run this after every deploy;
 * .github/workflows/site-health.yml also runs it every six hours.
 *
 *   node scripts/check-live.mjs                          # production
 *   node scripts/check-live.mjs https://<preview-url>    # any deployment
 *   VERCEL_AUTOMATION_BYPASS_SECRET=… node scripts/check-live.mjs https://<preview>   # a preview behind Vercel login
 *   node scripts/check-live.mjs --baseline               # a deployment from
 *        before the SEO branch: skips the checks for what that branch added
 *        (/news-sitemap.xml, /latest, channel crawler pages, permanent
 *        og:image URLs). Also CHECK_BASELINE=1. See SEO.md.
 *   node scripts/check-live.mjs --before-round2          # skip the round 2
 *        checks (feed, topics, search) on a deployment that predates them
 *   CHECK_ARTICLES=5 node scripts/check-live.mjs
 *
 * Round 2 (feed, topics, search): proves on the real PostgREST what the
 * offline stub only emulates. It walks /api/feed to the end (every article
 * once, strictly newest first, ties by id; the count equals `total` and the
 * sum of articleCount over /api/feed/channels), walks one topic against its
 * count, runs one search, checks the shared-cache headers (and that a token
 * changes nothing), and the topic crawler pages, /search and the sitemap.
 */

const args = process.argv.slice(2);
const BASELINE = args.includes("--baseline") || process.env.CHECK_BASELINE === "1";
const BEFORE_ROUND2 = args.includes("--before-round2");
const BASE = (args.find((a) => !a.startsWith("--")) || "https://www.newsplatform.org").replace(/\/$/, "");
const ARTICLE_COUNT = Number(process.env.CHECK_ARTICLES || 3);
const TIMEOUT_MS = 30_000;

const CRAWLERS = [
  ["Googlebot", "Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)"],
  ["GPTBot", "Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; GPTBot/1.2; +https://openai.com/gptbot)"],
  ["Twitterbot", "Twitterbot/1.0"],
];
const GOOGLEBOT = CRAWLERS[0][1];

const failures = [];
let checks = 0;
const skipped = [];

function report(label, problems) {
  checks++;
  if (problems.length) failures.push(`${label} → ${problems.join(", ")}`);
  console.log(`${problems.length ? "✗" : "✓"} ${label}${problems.length ? "  — " + problems.join(", ") : ""}`);
}

/** Runs a check introduced by the SEO branch, unless --baseline. */
async function newCheck(label, fn) {
  if (BASELINE) {
    skipped.push(label);
    console.log(`- ${label}  (skipped: --baseline)`);
    return;
  }
  await fn();
}

/**
 * Preview deployments sit behind Vercel login. With
 * VERCEL_AUTOMATION_BYPASS_SECRET set, the bypass header is sent, but only to
 * the deployment under test: never to any other host a check touches (photo
 * URLs point at the production site and at storage).
 */
const BYPASS = process.env.VERCEL_AUTOMATION_BYPASS_SECRET || "";
const withBypass = (url, headers = {}) =>
  BYPASS && String(url).startsWith(BASE + "/") ? { ...headers, "x-vercel-protection-bypass": BYPASS } : headers;

async function get(url, userAgent, { text = true } = {}) {
  const res = await fetch(url, {
    headers: withBypass(url, userAgent ? { "user-agent": userAgent } : {}),
    redirect: "follow",
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  const body = text ? await res.text() : (await res.arrayBuffer(), "");
  return { status: res.status, type: res.headers.get("content-type") || "", body, url: res.url, headers: res.headers };
}

/** Problems with a response that should be `status` 200 of a given type. */
async function expectResponse(label, url, { type, userAgent, body: bodyTest } = {}) {
  let problems = [];
  try {
    const r = await get(url, userAgent);
    if (r.status !== 200) problems.push(`HTTP ${r.status}`);
    else {
      if (type && !type.test(r.type)) problems.push(`content-type "${r.type}"`);
      if (bodyTest) problems.push(...bodyTest(r.body));
    }
  } catch (error) {
    problems = [`request failed: ${error.message}`];
  }
  report(label, problems);
}

function jsonLdNodes(body) {
  const nodes = [];
  let broken = false;
  for (const [, json] of body.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)) {
    try {
      nodes.push(...[JSON.parse(json)].flat().flatMap((n) => n["@graph"] || n));
    } catch {
      broken = true;
    }
  }
  return { nodes, broken };
}

const hasType = (nodes, type) => nodes.some((n) => [n["@type"]].flat().includes(type));

/** Returns the reasons a crawler response is not a usable article page. */
function problemsWith({ status, type, body }) {
  const problems = [];
  if (status !== 200) problems.push(`HTTP ${status}`);
  if (!type.includes("text/html")) problems.push(`content-type "${type}"`);
  if (problems.length) return problems;

  const words = body.replace(/<script[\s\S]*?<\/script>/g, " ").replace(/<[^>]+>/g, " ").split(/\s+/).filter(Boolean);
  if (words.length < 80) problems.push(`only ${words.length} words of text`);
  if (!/<meta[^>]+property="og:image"/.test(body)) problems.push("no og:image");
  if (!/<link[^>]+rel="canonical"/.test(body)) problems.push("no canonical link");

  const { nodes, broken } = jsonLdNodes(body);
  if (broken) problems.push("structured data does not parse");
  if (!hasType(nodes, "NewsArticle")) problems.push("no NewsArticle structured data");
  return problems;
}

const ogImageOf = (body) =>
  (body.match(/<meta[^>]+property="og:image"[^>]+content="([^"]+)"/) || [])[1]?.replace(/&amp;/g, "&") || null;

/** A signed (expiring) Supabase storage URL: what took article photos down. */
const isSignedUrl = (url) => /\/storage\/v1\/object\/sign\//.test(url) || /[?&]token=/.test(url);

const PRODUCTION = "https://www.newsplatform.org";

/**
 * Crawler pages always point og:image at the production host. When testing
 * another deployment, fetch our /media/ photos from that deployment instead:
 * that tests its media function, and production may not have it yet.
 */
const imageFetchUrl = (url) =>
  BASE !== PRODUCTION && url.startsWith(`${PRODUCTION}/media/`) ? BASE + url.slice(PRODUCTION.length) : url;

/** The og:image must be a working image at a permanent URL. */
async function checkOgImage(path, imageUrl) {
  const label = `og:image   ${path}`;
  if (!imageUrl) return report(label, ["missing"]);
  const problems = [];
  if (isSignedUrl(imageUrl)) problems.push(`signed (expiring) URL ${imageUrl.slice(0, 100)}…`);
  try {
    const r = await get(imageFetchUrl(imageUrl), CRAWLERS[2][1], { text: false });
    if (r.status !== 200) problems.push(`HTTP ${r.status} for ${imageUrl}`);
    else if (!/^image\//i.test(r.type)) problems.push(`content-type "${r.type}" for ${imageUrl}`);
  } catch (error) {
    problems.push(`request failed: ${error.message}`);
  }
  report(label, problems);
}

/* ---------------------------------------------------------- the sitemap */

const sitemap = await get(`${BASE}/sitemap.xml`);
if (sitemap.status !== 200) {
  console.error(`✗ ${BASE}/sitemap.xml → HTTP ${sitemap.status}`);
  process.exit(1);
}
// The sitemap always lists canonical production URLs; test them on BASE.
const articlePaths = [...sitemap.body.matchAll(/<loc>https?:\/\/[^/<]+(\/articles\/[^<]+)<\/loc>/g)]
  .map((m) => m[1])
  .slice(0, ARTICLE_COUNT);
const channelPath = (sitemap.body.match(/<loc>https?:\/\/[^/<]+(\/channels\/[^/<]+)<\/loc>/) || [])[1] || null;
if (articlePaths.length === 0) {
  console.error("✗ sitemap lists no article URLs");
  process.exit(1);
}

/* ---------------------------------------------------- article pages */

for (const path of articlePaths) {
  let ogImage = null;
  for (const [name, userAgent] of CRAWLERS) {
    let problems;
    try {
      const page = await get(BASE + path, userAgent);
      problems = problemsWith(page);
      if (name === "Googlebot" && !problems.length) ogImage = ogImageOf(page.body);
    } catch (error) {
      problems = [`request failed: ${error.message}`];
    }
    report(`${name.padEnd(10)} ${path}`, problems);
  }
  if (ogImage) {
    if (BASELINE) {
      // Before the branch, og:image may still be a signed URL; it must load.
      await expectResponse(`og:image   ${path}`, imageFetchUrl(ogImage), { type: /^image\//i, userAgent: CRAWLERS[2][1] });
    } else {
      await checkOgImage(path, ogImage);
    }
  }
}

/* ------------------------------------------------- feeds and crawl pages */

const xmlRoot = (root) => (body) => (body.includes(`<${root}`) ? [] : [`no <${root}> element`]);

await expectResponse("sitemap    /sitemap.xml", `${BASE}/sitemap.xml`, { type: /xml/i, body: xmlRoot("urlset") });
await expectResponse("rss        /rss.xml", `${BASE}/rss.xml`, { type: /(rss\+xml|xml)/i, body: xmlRoot("rss") });
await newCheck("news       /news-sitemap.xml", () =>
  expectResponse("news       /news-sitemap.xml", `${BASE}/news-sitemap.xml`, {
    type: /xml/i,
    body: (b) => (b.includes("sitemap-news/0.9") ? [] : ["not a Google News sitemap"]),
  })
);
await newCheck("latest     /latest", () =>
  expectResponse("latest     /latest", `${BASE}/latest`, {
    type: /text\/html/i,
    body: (b) => {
      const problems = [];
      if (!/<link[^>]+rel="canonical"[^>]+\/latest"/.test(b)) problems.push("no /latest canonical");
      if (!/href="[^"]*\/articles\/\d+/.test(b)) problems.push("no article links");
      return problems;
    },
  })
);
if (channelPath) {
  await newCheck(`Googlebot  ${channelPath}`, () =>
    expectResponse(`Googlebot  ${channelPath}`, BASE + channelPath, {
      type: /text\/html/i,
      userAgent: GOOGLEBOT,
      body: (b) => {
        const problems = [];
        const { nodes, broken } = jsonLdNodes(b);
        if (broken) problems.push("structured data does not parse");
        if (!JSON.stringify(nodes).includes('"ItemList"')) problems.push("no ItemList structured data");
        if (!/<link[^>]+rel="canonical"/.test(b)) problems.push("no canonical link");
        return problems;
      },
    })
  );
}

/* ---------------------------------------------- round 2: feed, topics, search */

const BROWSER = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36";

async function getJson(url, headers = {}) {
  const res = await fetch(url, { headers: withBypass(url, headers), signal: AbortSignal.timeout(TIMEOUT_MS) });
  const text = await res.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {}
  return { status: res.status, json, text, headers: res.headers };
}

/** Walks a feed URL to the end; problems if anything is duplicated or out of order. */
async function walkFeed(url) {
  const problems = [];
  const seen = new Set();
  let cursor = null;
  let total = null;
  let prev = null;
  let pages = 0;
  for (; pages < 2000; pages++) {
    const r = await getJson(`${url}${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ""}`);
    if (r.status !== 200 || !r.json) {
      problems.push(`page ${pages + 1}: HTTP ${r.status}`);
      break;
    }
    if (pages === 0) total = r.json.total;
    for (const c of r.json.items) {
      if (seen.has(c.id)) problems.push(`duplicate id ${c.id}`);
      seen.add(c.id);
      const t = Date.parse(c.createdAt);
      if (prev && (t > prev.t || (t === prev.t && c.id >= prev.id))) problems.push(`order broken at id ${c.id}`);
      prev = { t, id: c.id };
    }
    cursor = r.json.nextCursor;
    if (!cursor) break;
  }
  if (typeof total !== "number") problems.push("no total on the first page");
  else if (total !== seen.size) problems.push(`walked ${seen.size} articles, total says ${total}`);
  return { problems: problems.slice(0, 5), count: seen.size, total, pages: pages + 1 };
}

if (BEFORE_ROUND2) {
  console.log("- round 2 checks (feed, topics, search)  (skipped: --before-round2)");
} else {
  // The whole feed, newest first.
  {
    const w = await walkFeed(`${BASE}/api/feed?limit=50`);
    const ch = await getJson(`${BASE}/api/feed/channels`);
    const sum = Array.isArray(ch.json) ? ch.json.reduce((s, c) => s + (c.articleCount || 0), 0) : null;
    const problems = [...w.problems];
    if (sum === null) problems.push(`/api/feed/channels HTTP ${ch.status}`);
    else if (sum !== w.count) problems.push(`sum of channel articleCount ${sum} ≠ ${w.count} walked`);
    report(`feed       /api/feed walked to the end (${w.count} articles, ${w.pages} pages)`, problems);
  }
  // Shared cache: public headers, a token changes nothing, the second hit is cached.
  {
    const url = `${BASE}/api/feed?limit=24`;
    const a = await getJson(url);
    const b = await getJson(url);
    const withToken = await getJson(url, { authorization: "Bearer not-a-real-token" });
    const problems = [];
    // Vercel's CDN consumes `s-maxage` and passes on only `public, max-age=0`,
    // so behind it the proof of sharing is the cache status of the second
    // request; `s-maxage` is only visible when talking to the function itself.
    const cc = a.headers.get("cache-control") || "";
    const cdn = b.headers.get("x-vercel-cache");
    if (!/public/.test(cc) || /private|no-store/.test(cc)) problems.push(`cache-control "${cc}"`);
    else if (!cdn && !/s-maxage=60/.test(cc)) problems.push(`cache-control "${cc}" has no s-maxage`);
    if (withToken.status !== 200 || JSON.stringify(withToken.json?.items?.map((c) => c.id)) !== JSON.stringify(a.json?.items?.map((c) => c.id))) problems.push("a token changes the response");
    if (/userReaction|user_reaction/.test(a.text)) problems.push("per-reader field in a public response");
    const cache = b.headers.get("x-vercel-cache");
    if (cache && !/HIT|STALE|PRERENDER/.test(cache)) problems.push(`second request x-vercel-cache ${cache}`);
    report(`cache      /api/feed public, shared (x-vercel-cache on 2nd: ${cache || "none"})`, problems);
  }
  // One topic, walked against its count.
  const topics = await getJson(`${BASE}/api/topics`);
  const topic = (topics.json?.topics || []).find((t) => t.indexable);
  if (!topic) report("topics     /api/topics", [`HTTP ${topics.status} or no indexable topic`]);
  else {
    const w = await walkFeed(`${BASE}/api/feed?limit=50&topic=${encodeURIComponent(topic.slug)}`);
    const problems = [...w.problems];
    if (w.count !== topic.count) problems.push(`walked ${w.count}, topic count ${topic.count}`);
    report(`topic      /api/feed?topic=${topic.slug} (${w.count} articles)`, problems);
    await expectResponse(`Googlebot  /topics/${topic.slug}`, `${BASE}/topics/${topic.slug}`, {
      type: /text\/html/i,
      userAgent: GOOGLEBOT,
      body: (b) => {
        const problems = [];
        const { nodes, broken } = jsonLdNodes(b);
        if (broken) problems.push("structured data does not parse");
        if (!JSON.stringify(nodes).includes('"ItemList"')) problems.push("no ItemList structured data");
        if (!b.includes(`rel="canonical" href="https://www.newsplatform.org/topics/${topic.slug}"`)) problems.push("no topic canonical");
        if (!/href="[^"]*\/articles\/\d+/.test(b)) problems.push("no article links");
        return problems;
      },
    });
    await expectResponse(`browser    /topics/${topic.slug} gets the app shell`, `${BASE}/topics/${topic.slug}`, {
      type: /text\/html/i,
      userAgent: BROWSER,
      body: (b) => (b.includes('<div id="root"></div>') && !/rel="canonical"/.test(b) ? [] : ["not the SPA shell"]),
    });
  }
  await expectResponse("Googlebot  / has the latest stories", `${BASE}/`, {
    type: /text\/html/i,
    userAgent: GOOGLEBOT,
    body: (b) => {
      const links = new Set([...b.matchAll(/href="[^"]*\/articles\/(\d+)/g)].map((m) => m[1])).size;
      const problems = links >= 10 ? [] : [`only ${links} story links (the static page without stories?)`];
      if (!b.includes('rel="canonical" href="https://www.newsplatform.org/"')) problems.push("no homepage canonical");
      return problems;
    },
  });
  await expectResponse("browser    / is the static homepage with the app", `${BASE}/`, {
    type: /text\/html/i,
    userAgent: BROWSER,
    body: (b) => (b.includes('rel="canonical" href="https://www.newsplatform.org/"') && /<script type="module"[^>]+src="\/assets\/main-/.test(b) ? [] : ["not the homepage"]),
  });
  await expectResponse("Googlebot  /channels", `${BASE}/channels`, {
    type: /text\/html/i,
    userAgent: GOOGLEBOT,
    body: (b) => {
      const problems = [];
      if (!/href="[^"]*\/channels\/\d+"/.test(b)) problems.push("no channel links");
      if (!JSON.stringify(jsonLdNodes(b).nodes).includes('"ItemList"')) problems.push("no ItemList structured data");
      return problems;
    },
  });
  // Pages whose text is in the HTML. The old /api address must lead to the API docs.
  for (const [asked, page, words] of [
    ["/advertise", "/advertise", 200],
    ["/pricing", "/pricing", 300],
    ["/terms", "/terms", 300],
    ["/privacy", "/privacy", 300],
    ["/api-docs", "/api-docs", 300],
    ["/api", "/api-docs", 300],
  ]) {
    await expectResponse(`browser    ${asked}${asked === page ? "" : ` leads to ${page}`}`, `${BASE}${asked}`, {
      type: /text\/html/i,
      userAgent: BROWSER,
      body: (b) => {
        const text = b.replace(/<(script|style|svg)[\s\S]*?<\/\1>/gi, " ").replace(/<[^>]+>/g, " ");
        const n = text.split(/\s+/).filter(Boolean).length;
        const problems = n >= words ? [] : [`only ${n} words of text`];
        if (!b.includes(`rel="canonical" href="https://www.newsplatform.org${page}"`)) problems.push(`canonical is not ${page}`);
        return problems;
      },
    });
  }
  await expectResponse("Googlebot  /topics", `${BASE}/topics`, {
    type: /text\/html/i,
    userAgent: GOOGLEBOT,
    body: (b) => (/href="[^"]*\/topics\/[a-z0-9-]+"/.test(b) ? [] : ["no topic links"]),
  });
  {
    const r = await get(`${BASE}/topics/no-such-topic-${Date.now()}`, GOOGLEBOT);
    report("Googlebot  unknown topic is a 404", r.status === 404 ? [] : [`HTTP ${r.status}`]);
  }
  {
    const r = await get(`${BASE}/search?q=news`, BROWSER);
    const problems = [];
    if (r.status !== 200) problems.push(`HTTP ${r.status}`);
    if (!/noindex/i.test(r.headers.get("x-robots-tag") || "")) problems.push("no X-Robots-Tag: noindex");
    report("search     /search page (shell, noindex)", problems);
  }
  // One search, for a word from the newest headline.
  {
    const first = await getJson(`${BASE}/api/feed?limit=1`);
    const card = first.json?.items?.[0];
    const word = String(card?.title || "news").split(/[^\p{L}\p{N}]+/u).filter((w) => w.length >= 4).sort((a, b) => b.length - a.length)[0] || "news";
    const r = await getJson(`${BASE}/api/search?q=${encodeURIComponent(word)}`);
    const problems = [];
    if (r.status !== 200 || !r.json) problems.push(`HTTP ${r.status}`);
    else {
      if (!["basic", "fts"].includes(r.json.engine)) problems.push(`engine ${r.json.engine}`);
      if (card && !r.json.articles.items.some((c) => c.id === card.id)) problems.push(`newest article not found by "${word}"`);
      if (!r.json.articles.items.every((c) => typeof c.snippet === "string" && Array.isArray(c.marks))) problems.push("hits without snippet/marks");
    }
    report(`search     /api/search?q=${word} (engine ${r.json?.engine || "?"}, ${r.json?.articles?.total ?? "?"} hits)`, problems);
  }
  {
    const sm = await get(`${BASE}/sitemap.xml`);
    report("sitemap    lists /topics", sm.body.includes("/topics</loc>") ? [] : ["no /topics in the sitemap"]);
  }
}

/* ------------------------------------------------------------------ end */

const note = skipped.length ? ` (${skipped.length} skipped with --baseline)` : "";
if (failures.length) {
  console.error(`\ncheck-live: ${failures.length} of ${checks} checks failed on ${BASE}${note}`);
  process.exit(1);
}
console.log(`\ncheck-live: all ${checks} checks passed on ${BASE}${note}`);
