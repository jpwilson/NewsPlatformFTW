/**
 * Build-time prerenderer for NewsPlatform's public marketing pages.
 *
 * Runs after `vite build` (see package.json). For each page defined in
 * client/src/content/marketing.ts it writes a real static HTML file into
 * dist/public containing the page's full text, head tags and JSON-LD — so
 * every crawler, including the AI fetchers that do not run JavaScript, gets
 * the content without any user-agent sniffing. The React app boots on top of
 * the same markup and takes over. The app pages in
 * client/src/content/app-pages.ts (/advertise, /pricing, /terms, /privacy, /api-docs) get the
 * same treatment, rendered from their own React components.
 *
 * Also emits: app.html (the plain SPA shell the catch-all rewrite serves),
 * site.css (the built stylesheet under a stable name), /llms.txt and
 * /llms-full.txt, /robots.txt and /sitemap-pages.xml.
 *
 *   npx tsx scripts/prerender.ts
 */

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import {
  LAST_UPDATED_ISO,
  MARKETING_PAGES,
  ONE_LINER,
  SITE_URL,
  pageJsonLd,
  pageToMarkdown,
  stripTags,
  type MarketingPage,
} from "../client/src/content/marketing";
import { API_PLANS, FREE_LIMITS } from "../client/src/content/plan-text";
import { PLANS } from "../shared/plans.js";
import { APP_PAGES, appPageJsonLd, type AppPage } from "../client/src/content/app-pages";
import { renderFooterHtml, renderHeaderHtml, renderShellHtml } from "../client/src/content/shell";
import { loadAppPageRenderer } from "./lib/render-app-page.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");
const OUT = path.join(ROOT, "dist", "public");

/** JSON-LD that cannot terminate its own <script> element. */
const jsonLdScript = (data: unknown) =>
  JSON.stringify(data)
    .replace(/</g, "\\u003c")
    .replace(/>/g, "\\u003e")
    .replace(/&/g, "\\u0026");

const esc = (s: string) =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/** Public pages that stay client-rendered but belong in the sitemap. */
const EXTRA_SITEMAP_PATHS = ["/channels", "/topics", "/api-docs", "/pricing", "/advertise", "/privacy", "/terms"];

function headTagsFor(page: Pick<MarketingPage, "path" | "title" | "description">, ld: unknown): string {
  const url = `${SITE_URL}${page.path === "/" ? "/" : page.path}`;
  const image = `${SITE_URL}/og-share.jpg`;
  // data-rh marks these as react-helmet-async-managed so the app replaces them
  // on mount rather than leaving a second copy behind.
  return [
    `<title data-rh="true">${esc(page.title)}</title>`,
    `<meta data-rh="true" name="description" content="${esc(page.description)}" />`,
    `<link data-rh="true" rel="canonical" href="${url}" />`,
    `<meta data-rh="true" property="og:type" content="website" />`,
    `<meta data-rh="true" property="og:site_name" content="NewsPlatform" />`,
    `<meta data-rh="true" property="og:title" content="${esc(page.title)}" />`,
    `<meta data-rh="true" property="og:description" content="${esc(page.description)}" />`,
    `<meta data-rh="true" property="og:url" content="${url}" />`,
    `<meta data-rh="true" property="og:image" content="${image}" />`,
    `<meta data-rh="true" property="og:image:width" content="1200" />`,
    `<meta data-rh="true" property="og:image:height" content="630" />`,
    `<meta data-rh="true" property="og:image:alt" content="NewsPlatform: real NewsPlatform article pages on glowing glass panels, showing stories on Nvidia earnings, the Dow sell-off, Trump, Xi and Putin in Shenzhen, and Russian drone strikes on Ukraine" />`,
    `<meta data-rh="true" name="twitter:card" content="summary_large_image" />`,
    `<meta data-rh="true" name="twitter:title" content="${esc(page.title)}" />`,
    `<meta data-rh="true" name="twitter:description" content="${esc(page.description)}" />`,
    `<meta data-rh="true" name="twitter:image" content="${image}" />`,
    `<meta data-rh="true" name="twitter:image:alt" content="NewsPlatform: real NewsPlatform article pages on glowing glass panels, showing stories on Nvidia earnings, the Dow sell-off, Trump, Xi and Putin in Shenzhen, and Russian drone strikes on Ukraine" />`,
    `<script data-rh="true" type="application/ld+json">${jsonLdScript(ld)}</script>`,
  ].join("\n    ");
}

/** Strip the template's generic head tags so the per-page ones are the only ones. */
function stripTemplateHead(html: string): string {
  return html
    .replace(/<title>[\s\S]*?<\/title>/, "")
    .replace(/<meta name="description"[^>]*>/, "")
    .replace(/<meta property="og:[^"]*"[^>]*>/g, "")
    .replace(/<meta name="twitter:[^"]*"[^>]*>/g, "")
    .replace(/<script type="application\/ld\+json">[\s\S]*?<\/script>/g, "")
    .replace(/<!-- Social sharing[^>]*-->/g, "")
    .replace(/<!-- Canonical site name[^>]*-->/g, "");
}

/** The app template with this head and this markup in #root (function replacers: `$` in the text is literal). */
function fillTemplate(template: string, head: string, body: string): string {
  return stripTemplateHead(template)
    .replace("</head>", () => `  ${head}\n  </head>`)
    .replace('<div id="root"></div>', () => `<div id="root">${body}</div>`);
}

const buildPage = (template: string, page: MarketingPage) =>
  fillTemplate(template, headTagsFor(page, pageJsonLd(page)), renderShellHtml(page));

const buildAppPage = (template: string, page: AppPage, markup: string) =>
  fillTemplate(
    template,
    headTagsFor(page, appPageJsonLd(page)),
    `<div class="min-h-screen bg-background">${renderHeaderHtml(page.path)}<main>${markup}</main>${renderFooterHtml()}</div>`
  );

function writeFile(relPath: string, contents: string) {
  const full = path.join(OUT, relPath);
  fs.mkdirSync(path.dirname(full), { recursive: true });
  fs.writeFileSync(full, contents);
  return full;
}

function wordCount(html: string): number {
  const body = html
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<noscript[\s\S]*?<\/noscript>/gi, " ")
    .replace(/<svg[\s\S]*?<\/svg>/gi, " ")
    .replace(/<[^>]+>/g, " ");
  return body.split(/\s+/).filter(Boolean).length;
}

/* ------------------------------------------------------------------ llms */

function buildLlmsTxt(): string {
  const lines: string[] = [];
  lines.push("# NewsPlatform");
  lines.push("");
  lines.push(`> ${ONE_LINER}`);
  lines.push("");
  lines.push(
    "NewsPlatform is a publishing platform, not a news aggregator: every article on the site was written and published to the site by the channel it appears under. Nothing is scraped or syndicated from other news sites, and outlets are not scored for political bias."
  );
  lines.push("");
  lines.push("## Facts");
  lines.push("");
  lines.push("- Site: " + SITE_URL + "/");
  lines.push("- Reading is free and requires no account.");
  lines.push(
    `- Creating an account, creating a channel and publishing are free to start. ${FREE_LIMITS}`
  );
  lines.push(
    `- Paid plans: ${[PLANS.pro, PLANS.agency]
      .map((p) => `${p.name} ($${p.price.week} a week, $${p.price.month} a month or $${p.price.year} a year; ${p.channels} channels, unlimited articles)`)
      .join(" and ")}. ${API_PLANS}. See ${SITE_URL}/pricing.`
  );
  lines.push(
    "- There are no paid reader subscriptions, no paywall and no revenue share for writers."
  );
  lines.push(
    "- The homepage lists stories from channels NewsPlatform has reviewed, newest first (by article creation time), and is not personalised per reader. Every published article from every channel is on " + SITE_URL + "/latest. The lead story at the top is chosen by a platform setting \u2014 by default the most-read article from the most recent day of content, preferring one with a photo, optionally the newest article, the most-read of all time, or an article pinned by the editor (sponsored pins are labelled) \u2014 and a 'Most read' rail ranks by view count."
  );
  lines.push(
    "- Articles are filed under Politics, Business, Tech, AI, Science, Sports, Culture, Lifestyle, Education, Environment, Opinion and Law."
  );
  lines.push("- Article URLs look like " + SITE_URL + "/articles/<id>/<slug>.");
  lines.push(
    "- Advertising is sold as clearly labelled sponsorship: a homepage Featured Lead at $99/day and channel sponsorships from $299/month (see /advertise)."
  );
  lines.push("");
  lines.push("## Key pages");
  lines.push("");
  for (const p of MARKETING_PAGES) {
    lines.push(
      `- [${p.h1}](${SITE_URL}${p.path === "/" ? "/" : p.path}): ${stripTags(p.description)}`
    );
  }
  lines.push(`- [Channel directory](${SITE_URL}/channels): every channel that has published a story.`);
  lines.push(
    `- [Latest stories](${SITE_URL}/latest): every published article, newest first, 50 to a page, as plain HTML links.`
  );
  lines.push(
    `- [Topics](${SITE_URL}/topics): every topic with its stories (${SITE_URL}/topics/<topic>, for example ${SITE_URL}/topics/technology), newest first, as plain HTML links.`
  );
  lines.push(
    `- [Content API documentation](${SITE_URL}/api-docs): public read-only JSON endpoint for recent articles, plus an authenticated write API. ${API_PLANS}.`
  );
  lines.push(`- [Pricing](${SITE_URL}/pricing): the Free, Pro and Agency plans, what each includes, and free trials.`);
  lines.push(`- [Advertise](${SITE_URL}/advertise): sponsorship placements and published rates.`);
  lines.push("");
  lines.push("## Feeds");
  lines.push("");
  lines.push(`- Sitemap: ${SITE_URL}/sitemap.xml`);
  lines.push(`- News sitemap (articles from the last 48 hours): ${SITE_URL}/news-sitemap.xml`);
  lines.push(`- RSS (whole site): ${SITE_URL}/rss.xml`);
  lines.push(`- RSS (per channel): ${SITE_URL}/channels/<id>/rss.xml`);
  lines.push(`- Full text of these pages: ${SITE_URL}/llms-full.txt`);
  lines.push("");
  lines.push(`Last updated: ${LAST_UPDATED_ISO}`);
  lines.push("");
  return lines.join("\n");
}

function buildLlmsFullTxt(): string {
  const parts = [
    "# NewsPlatform — full text of the public pages",
    "",
    `Source: ${SITE_URL}/ — generated at build time from the site's own content.`,
    `Last updated: ${LAST_UPDATED_ISO}`,
    "",
    "---",
    "",
  ];
  for (const p of MARKETING_PAGES) {
    parts.push(pageToMarkdown(p), "---", "");
  }
  return parts.join("\n");
}

/* --------------------------------------------------------------- sitemap */

/**
 * Static list of the marketing URLs. The live /sitemap.xml is generated by the
 * API (it also contains every article and channel); this file is a build-time
 * fallback and lets scripts/check-seo.mjs verify the page list offline.
 */
function buildPagesSitemap(): string {
  const paths = [...MARKETING_PAGES.map((p) => p.path), ...EXTRA_SITEMAP_PATHS];
  const urls = paths
    .map(
      (p) =>
        `<url><loc>${SITE_URL}${p === "/" ? "/" : p}</loc><lastmod>${LAST_UPDATED_ISO}</lastmod></url>`
    )
    .join("");
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${urls}</urlset>\n`;
}

/* ------------------------------------------------------------------ main */

/**
 * The homepage is home.html, not index.html: Vercel serves a file that matches
 * the URL before it looks at any rewrite, so with an index.html the crawler
 * rewrite for / would never fire. vercel.json rewrites / to it for people.
 */
const HOME_FILE = "home.html";

async function main() {
  // Vite's index.html, or on a second run its copy (index.html is removed below).
  const templatePath = ["index.html", "app.html"].map((f) => path.join(OUT, f)).find((f) => fs.existsSync(f));
  if (!templatePath) {
    throw new Error(`${OUT}/index.html not found — run \`vite build\` first.`);
  }
  const template = fs.readFileSync(templatePath, "utf8");

  // The plain SPA shell, served by the vercel.json catch-all for every route
  // that is not a prerendered file (channels, articles, profile, admin…).
  writeFile("app.html", template);

  // A stable-named copy of the built stylesheet, for the HTML the serverless
  // functions render (/latest, channel pages for crawlers): they cannot know
  // the hashed asset name. See api/_lib/site-shell.js.
  const cssHref = template.match(/<link[^>]+rel="stylesheet"[^>]+href="(\/assets\/[^"]+\.css)"/)?.[1];
  if (!cssHref) throw new Error("prerender: no built stylesheet link in index.html");
  fs.copyFileSync(path.join(OUT, cssHref), path.join(OUT, "site.css"));

  const report: { url: string; words: number; bytes: number }[] = [];

  for (const page of MARKETING_PAGES) {
    const html = buildPage(template, page);
    const rel = page.path === "/" ? HOME_FILE : `${page.path.replace(/^\//, "")}/index.html`;
    writeFile(rel, html);
    report.push({ url: page.path, words: wordCount(html), bytes: html.length });
  }

  fs.rmSync(path.join(OUT, "index.html"), { force: true });

  const renderAppPage = await loadAppPageRenderer();
  for (const page of APP_PAGES) {
    const html = buildAppPage(template, page, renderAppPage(page.path));
    writeFile(page.file, html);
    report.push({ url: page.path, words: wordCount(html), bytes: html.length });
  }

  writeFile("llms.txt", buildLlmsTxt());
  writeFile("llms-full.txt", buildLlmsFullTxt());
  writeFile("sitemap-pages.xml", buildPagesSitemap());

  console.log(`\nPrerendered ${report.length} pages into dist/public:`);
  for (const r of report) {
    console.log(`  ${r.url.padEnd(20)} ${String(r.words).padStart(5)} words  ${r.bytes} bytes`);
  }
  console.log("  + app.html, site.css, llms.txt, llms-full.txt, sitemap-pages.xml\n");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
