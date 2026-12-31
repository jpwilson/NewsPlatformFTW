/**
 * Prerender for crawlers (search engines + social scrapers).
 * Serves complete, indexable article HTML — full body, OG/Twitter tags, and
 * NewsArticle JSON-LD — to bot user-agents (rewritten here via vercel.json),
 * and the same for channel pages (/channels/<id>: name, description, the
 * latest 50 articles, ItemList JSON-LD), the channel directory (/channels)
 * and topic pages (/topics and /topics/<slug>, round 2). For / they get the
 * static homepage plus the latest stories.
 * Humans never see this; they get the SPA.
 */

import { createClient } from '@supabase/supabase-js';

import { sanitizeArticleHtml } from './_lib/sanitize-article-html.js';
import { recordPageEvent } from './_lib/analytics.js';
import {
  LIST_COLUMNS,
  PAGE_SIZE,
  crawlerName,
  latestStories,
  loadChannelDirectory,
  renderChannelPage,
  renderChannelsIndexPage,
  renderTopicPage,
  renderTopicsIndexPage,
  topicIndexGroups,
  withLatestStories,
  withTimeout,
} from './_lib/crawler-pages.js';
import { frontChannelIds, REVIEWED_USER_IDS } from './_lib/feed.js';
import { loadTopicIndex } from './_lib/topics.js';
import { topicSlug } from '../shared/topics.js';
import { isSafeUrl } from '../shared/article-html-policy.js';
import {
  LAST_EDITED_IS_TRUSTWORTHY,
  composeArticleMedia,
  deriveExcerpt,
  sortImages,
  toMediaUrl,
} from '../shared/article-media.js';

/** Permanent, publicly fetchable image URLs always use the production host. */
const SITE = 'https://www.newsplatform.org';
// Articles with no photo share the branded card (PR #8), never the bare logo.
const FALLBACK_IMAGE = `${SITE}/og-share.jpg`;

const supabaseUrl = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL;
// Service key (bypasses RLS) with anon fallback
const supabaseKey =
  process.env.SUPABASE_SERVICE_KEY || process.env.VITE_SUPABASE_ANON_KEY;
const supabase = createClient(supabaseUrl, supabaseKey);

/**
 * Crawler hits go to page_events (analytics module; never throws). Awaited,
 * because a Vercel function may be frozen once the response is sent, but for
 * at most 250 ms.
 */
const logBotHit = (req, bot, fields) =>
  bot ? withTimeout(recordPageEvent(supabase, req, { kind: 'bot', bot, ...fields }), 250) : Promise.resolve();

/**
 * Extract article id or slug from the path.
 * IMPORTANT: slugs are dated (e.g. "2026-06-24-title"), so the numeric-id
 * match must be anchored — `\d+` alone would swallow the year as an "id".
 */
function extractArticleRef(path) {
  if (!path) return null;
  const cleanPath = path.startsWith('/') ? path : `/${path}`;
  // ID-based format: /articles/{id} or /articles/{id}/{slug}
  const idMatch = cleanPath.match(/^\/articles\/(\d+)(?:\/|$)/);
  if (idMatch) return { id: idMatch[1] };
  // Slug-based format: /articles/{slug}
  const slugMatch = cleanPath.match(/^\/articles\/([^\/?#]+)/);
  if (slugMatch) return { slug: decodeURIComponent(slugMatch[1]) };
  return null;
}

const escapeHtml = (text) =>
  String(text || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');

/**
 * JSON-LD safe for a <script> element: escaping `<`, `>` and `&` keeps a
 * payload such as a headline containing `</script><script>` from breaking out
 * of the element. The escapes are valid JSON, so parsers are unaffected.
 */
const jsonLdScript = (data) =>
  JSON.stringify(data)
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
    .replace(/&/g, '\\u0026');

/** Attribute value: escaped, and only if the URL scheme is safe. */
const safeUrlAttr = (url, fallback = '') =>
  escapeHtml(isSafeUrl(url) ? url : fallback);

/**
 * Whether a failed read only means the address cannot exist (an id that is out
 * of range or not a number). Any other failure is ours: see `unavailable`.
 */
const isImpossibleId = (error) => ['22003', '22P02'].includes(error?.code);

/** Responses that must never be cached by the CDN (404s, drafts, errors). */
const noStore = (res) => {
  res.setHeader('Cache-Control', 'no-store, max-age=0, must-revalidate');
  return res;
};

/** The database did not answer. 503 tells a crawler to come back; a 404 would say the page is gone. */
async function unavailable(req, res, { path, bot }) {
  await logBotHit(req, bot, { path, article_id: null, status: 503 });
  res.setHeader('Retry-After', '120');
  return noStore(res).status(503).end('Temporarily unavailable');
}

/**
 * A channel page for crawlers. Published articles only: the service key
 * bypasses RLS, so `.eq('published', true)` is the only guard.
 */
async function channelPage(req, res, { key, bot }) {
  const path = `/channels/${key}`;
  let query = supabase.from('channels').select('id, name, slug, description, profile_image').limit(1);
  query = /^\d+$/.test(key) ? query.eq('id', parseInt(key, 10)) : query.eq('slug', key);
  const { data: channels, error } = await query;
  if (error && !isImpossibleId(error)) {
    console.error('Prerender: error fetching channel:', error);
    return unavailable(req, res, { path, bot });
  }
  const channel = !error && Array.isArray(channels) ? channels[0] : null;
  if (!channel) {
    await logBotHit(req, bot, { path, article_id: null, status: 404 });
    return noStore(res).status(404).end('Channel not found');
  }
  const { data: articles, count, error: listError } = await supabase
    .from('articles')
    .select(LIST_COLUMNS, { count: 'exact' })
    .eq('channel_id', channel.id)
    .eq('published', true)
    .order('created_at', { ascending: false })
    .order('id', { ascending: false })
    .limit(PAGE_SIZE);
  if (listError) throw listError;
  const html = renderChannelPage({ channel, articles: Array.isArray(articles) ? articles : [], total: count ?? undefined });
  await logBotHit(req, bot, { path, article_id: null, status: 200 });
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.setHeader('Cache-Control', 'public, s-maxage=600, stale-while-revalidate=3600');
  return res.status(200).send(html);
}

/** Longest wait for the homepage's stories, and for one read of its static file. */
const HOME_STORIES_MS = 2500;
const HOME_FILE_MS = 3000;
/** The last static homepage this instance read, for when a read fails. */
let lastHome = null;

/** One read of the static homepage people get (/home.html on the CDN; functions do not have it on disk). */
async function readHomeFile(req) {
  // Production always reads the canonical host, never one named by the request.
  // A preview reads itself, passing on what lets the caller through Vercel's login.
  const headers = {};
  let origin = SITE;
  if (process.env.VERCEL_ENV !== 'production') {
    origin = `${req.headers['x-forwarded-proto'] || 'https'}://${req.headers['x-forwarded-host'] || req.headers.host}`;
    for (const h of ['cookie', 'x-vercel-protection-bypass']) if (req.headers[h]) headers[h] = req.headers[h];
  }
  const r = await fetch(`${origin}/home.html`, { headers, redirect: 'manual', signal: AbortSignal.timeout(HOME_FILE_MS) });
  const html = r.status === 200 ? await r.text() : '';
  if (!html.includes(`rel="canonical" href="${SITE}/"`)) throw new Error(`static homepage: HTTP ${r.status}`);
  return html;
}

/** The newest stories of the channels the front page lists, as people see it (feed.js). */
async function frontPageStories() {
  const { data, error } = await supabase.from('homepage_settings').select('*').eq('id', 1).maybeSingle();
  if (error) throw error;
  const channelIds = await frontChannelIds(supabase, { frontPageUserIds: data?.front_page_user_ids ?? REVIEWED_USER_IDS });
  return latestStories(supabase, { channelIds });
}

/**
 * The homepage for crawlers: the static page people get, plus the latest
 * stories as links. The stories are an extra: if they fail or are slow, the
 * answer is exactly the static page, with status 200. If the static file itself
 * cannot be read (twice, and never before by this instance), the crawler is
 * sent to it.
 */
async function homePage(req, res, { bot }) {
  const [page, articles] = await Promise.all([
    readHomeFile(req)
      .catch(() => readHomeFile(req))
      .then((html) => (lastHome = html))
      .catch((err) => {
        console.error('Prerender: static homepage unavailable:', err);
        return lastHome;
      }),
    withTimeout(
      frontPageStories().catch((err) => console.error('Prerender: homepage stories failed:', err)),
      HOME_STORIES_MS
    ),
  ]);
  await logBotHit(req, bot, { path: '/', article_id: null, status: page ? 200 : 302 });
  if (!page) {
    res.setHeader('Location', '/home.html');
    return noStore(res).status(302).end();
  }
  let html = page;
  try {
    html = withLatestStories(page, articles);
  } catch (err) {
    console.error('Prerender: homepage stories failed to render:', err);
  }
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  // Without the stories, try again after a minute.
  res.setHeader('Cache-Control', html === page ? 'public, s-maxage=60' : 'public, s-maxage=300, stale-while-revalidate=3600');
  return res.status(200).send(html);
}

/** The channel directory for crawlers (/channels). */
async function channelsIndexPage(req, res, { bot }) {
  const html = renderChannelsIndexPage({ channels: await loadChannelDirectory(supabase) });
  await logBotHit(req, bot, { path: '/channels', article_id: null, status: 200 });
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.setHeader('Cache-Control', 'public, s-maxage=600, stale-while-revalidate=3600');
  return res.status(200).send(html);
}

/**
 * Topic pages for crawlers: /topics (every indexable topic) and
 * /topics/<slug> (newest 50 articles). Published only: the topic counts and
 * the article list both filter `published = true` (the service key bypasses
 * RLS). Unknown or empty topics are a 404 with no-store.
 */
async function topicPage(req, res, { slug, bot }) {
  const path = slug ? `/topics/${slug}` : '/topics';
  const index = await loadTopicIndex(supabase);
  let html;
  if (!slug) {
    html = renderTopicsIndexPage({ groups: topicIndexGroups(index) });
  } else {
    const topic = index.get(slug);
    if (!topic) {
      await logBotHit(req, bot, { path, article_id: null, status: 404 });
      return noStore(res).status(404).end('Topic not found');
    }
    const { data: articles, count, error } = await supabase
      .from('articles')
      .select(`${LIST_COLUMNS}, channel:channels ( id, name, slug ), tf:article_categories!inner ( category_id )`, { count: 'exact' })
      .eq('published', true)
      .in('tf.category_id', [...topic.ids])
      .order('created_at', { ascending: false, nullsFirst: false })
      .order('id', { ascending: false })
      .limit(PAGE_SIZE);
    if (error) throw error;
    html = renderTopicPage({
      topic,
      parents: index.parentsOf(topic.slug),
      children: index.childrenOf(topic.slug),
      articles: Array.isArray(articles) ? articles : [],
      total: count ?? undefined,
    });
  }
  await logBotHit(req, bot, { path, article_id: null, status: 200 });
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.setHeader('Cache-Control', 'public, s-maxage=600, stale-while-revalidate=3600');
  return res.status(200).send(html);
}

/**
 * The article's topic (primary category first) as { slug, name }, or null.
 * One small read: the topic of a published, tagged article always has at
 * least one article, so the whole topic index is not needed here.
 */
async function articleTopic(articleId) {
  try {
    const { data } = await supabase
      .from('article_categories')
      .select('category_id, is_primary, categories:category_id ( name )')
      .eq('article_id', articleId)
      .order('is_primary', { ascending: false, nullsFirst: false })
      .order('category_id', { ascending: true })
      .limit(5);
    const row = (Array.isArray(data) ? data : []).find((r) => r && r.categories && topicSlug(r.categories.name));
    return row ? { slug: topicSlug(row.categories.name), name: String(row.categories.name) } : null;
  } catch (err) {
    console.error('Prerender: topic lookup failed:', err);
    return null;
  }
}

export default async function handler(req, res) {
  try {
    // Resolve the requested path
    let path;
    if (req.query && req.query.path) {
      path = req.query.path;
    } else if (req.url) {
      const urlObj = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
      path = urlObj.pathname;
    } else {
      path = req.path || '';
    }

    const userAgent = req.headers['user-agent'] || '';
    const isDev = process.env.NODE_ENV !== 'production';
    const isTestMode = req.query && req.query.forcePrerender === 'true';
    // The crawler list lives in api/_lib/crawler-pages.js (CRAWLER_TOKENS);
    // check-seo keeps vercel.json's user-agent rewrites in sync with it.
    const bot = crawlerName(userAgent);
    const isCrawler = bot !== null;
    const shouldProcess = isDev || isTestMode || isCrawler;

    if (!shouldProcess) return noStore(res).status(404).end();

    if (path === '/') return await homePage(req, res, { bot });

    if (/^\/?channels\/?$/.test(String(path))) return await channelsIndexPage(req, res, { bot });

    const channelRef = String(path).match(/^\/?channels\/([^/?#]+)\/?$/);
    if (channelRef) {
      let key;
      try {
        key = decodeURIComponent(channelRef[1]);
      } catch {
        return noStore(res).status(404).end();
      }
      return await channelPage(req, res, { key, bot });
    }

    const topicRef = String(path).match(/^\/?topics(?:\/([^/?#]+))?\/?$/);
    if (topicRef) {
      let slug = '';
      try {
        slug = topicRef[1] ? decodeURIComponent(topicRef[1]).toLowerCase() : '';
      } catch {
        return noStore(res).status(404).end();
      }
      return await topicPage(req, res, { slug, bot });
    }

    if (!path.includes('/articles/')) {
      return noStore(res).status(404).end();
    }

    const ref = extractArticleRef(path);
    if (!ref) return noStore(res).status(404).end();

    const selectStatement = `
      *,
      channel:channels ( id, name, slug ),
      images:article_images ( id, image_url, caption, order )
    `;

    // Published only. The Supabase client here uses the service key, which
    // bypasses RLS, so the filter is the only thing keeping drafts and
    // unpublished articles out of a public, CDN-cached response.
    let query = supabase
      .from('articles')
      .select(selectStatement)
      .eq('published', true)
      .limit(1);
    query = ref.id ? query.eq('id', ref.id) : query.eq('slug', ref.slug);
    const { data: rows, error } = await query;

    if (error && !isImpossibleId(error)) {
      console.error('Prerender: error fetching article:', error);
      return await unavailable(req, res, { path, bot });
    }
    if (error || !rows || rows.length === 0) {
      await logBotHit(req, bot, { path, article_id: null, status: 404 });
      return noStore(res).status(404).end('Article not found');
    }
    const article = rows[0];

    const articlePath = `/articles/${encodeURIComponent(article.id)}${
      article.slug ? `/${encodeURIComponent(article.slug)}` : ''
    }`;
    // One canonical address, whichever host served the request.
    const articleUrl = `${SITE}${articlePath}`;
    const articleUrlAttr = escapeHtml(articleUrl);

    // Author-supplied body HTML, reduced to the shared allowlist, then the
    // same cover/duplicate decision the SPA makes: the hero shows once, a
    // body copy of it is removed, storage URLs become permanent /media URLs.
    const safeContent = sanitizeArticleHtml(article.content);
    const media = composeArticleMedia({ images: article.images, html: safeContent, origin: SITE });

    // composeArticleMedia edits the HTML as text, so it is sanitised once more:
    // what is sent is always the sanitiser's own output.
    const bodyHtml = sanitizeArticleHtml(media.bodyHtml);

    // Cards and social previews use the attached cover (lowest order, id).
    const isHttp = (u) => typeof u === 'string' && /^https?:\/\//i.test(u);
    const cover = sortImages(article.images).find((img) => img && (img.image_url || img.imageUrl));
    const coverUrl = cover ? toMediaUrl(cover.image_url || cover.imageUrl, SITE) : null;
    const bodyFirst = media.slides.find((sl) => sl.origin !== 'gallery' && isHttp(sl.src));
    const primaryImage = isHttp(coverUrl) ? coverUrl : bodyFirst ? bodyFirst.src : null;
    const primaryAlt =
      (media.hero && (media.hero.alt || media.hero.caption)) || (bodyFirst && bodyFirst.alt) || article.title || '';
    const ldImages = [...new Set([primaryImage, ...media.slides.map((sl) => sl.src)].filter(isHttp))].slice(0, 3);

    const description = deriveExcerpt(safeContent, 160);
    const title = escapeHtml(article.title || 'News Article');
    const escapedDescription = escapeHtml(description);
    const channel = article.channel || null;
    const channelName = channel?.name || 'NewsPlatform';
    const channelUrl = channel?.id ? `${SITE}/channels/${encodeURIComponent(channel.id)}` : null;
    const publishedAt = article.published_at || article.created_at || null;
    // last_edited is bumped by every view (see shared/article-media.js).
    const modifiedAt = LAST_EDITED_IS_TRUSTWORTHY ? article.last_edited || publishedAt : publishedAt;

    // The article's topic page (a crawl path into /topics/<slug>).
    const topic = await articleTopic(article.id);
    const topicUrl = topic ? `${SITE}/topics/${encodeURIComponent(topic.slug)}` : null;
    const section = topic ? topic.name : article.category || null;

    // Other stories from the channel: real links for crawlers to follow.
    let moreFromChannel = [];
    if (channel?.id) {
      const { data: more } = await supabase
        .from('articles')
        .select('id, slug, title, created_at')
        .eq('published', true)
        .eq('channel_id', channel.id)
        .neq('id', article.id)
        .order('created_at', { ascending: false })
        .limit(5);
      moreFromChannel = (Array.isArray(more) ? more : []).filter((a) => a && a.id !== article.id).slice(0, 5);
    }

    // NewsArticle structured data
    const jsonLd = {
      '@context': 'https://schema.org',
      '@type': 'NewsArticle',
      headline: article.title || '',
      description,
      image: ldImages.length ? ldImages : [FALLBACK_IMAGE],
      datePublished: publishedAt,
      dateModified: modifiedAt,
      author: { '@type': 'Organization', name: channelName, ...(channelUrl ? { url: channelUrl } : {}) },
      publisher: {
        '@type': 'Organization',
        name: 'NewsPlatform',
        logo: {
          '@type': 'ImageObject',
          url: `${SITE}/logo-mark.png`,
        },
      },
      mainEntityOfPage: { '@type': 'WebPage', '@id': articleUrl },
      isAccessibleForFree: true,
      ...(section ? { articleSection: section } : {}),
    };
    const breadcrumbs = {
      '@context': 'https://schema.org',
      '@type': 'BreadcrumbList',
      itemListElement: [
        { '@type': 'ListItem', position: 1, name: 'NewsPlatform', item: `${SITE}/` },
        ...(channelUrl ? [{ '@type': 'ListItem', position: 2, name: channelName, item: channelUrl }] : []),
        { '@type': 'ListItem', position: channelUrl ? 3 : 2, name: article.title || '', item: articleUrl },
      ],
    };

    const figure = (slide, extraClass = '') => {
      const caption = slide.caption ? escapeHtml(slide.caption) : '';
      const credit = slide.credit ? `<small class="credit">${escapeHtml(slide.credit)}</small>` : '';
      return `<figure${extraClass ? ` class="${extraClass}"` : ''}><img src="${safeUrlAttr(slide.src)}" alt="${escapeHtml(
        slide.alt || slide.caption || ''
      )}"${extraClass === 'hero' ? '' : ' loading="lazy"'}>${
        caption || credit ? `<figcaption>${caption}${caption && credit ? ' ' : ''}${credit}</figcaption>` : ''
      }</figure>`;
    };
    const heroHtml = media.hero && isSafeUrl(media.hero.src) ? figure(media.hero, 'hero') : '';
    const dekHtml = media.dek ? `<p class="dek">${escapeHtml(media.dek)}</p>` : '';
    const galleryHtml = media.gallery.length
      ? `<section class="photos"><h2>Photos</h2>${media.gallery.map((sl) => figure(sl)).join('')}</section>`
      : '';
    const moreHtml = moreFromChannel.length
      ? `<section><h2>More from ${escapeHtml(channelName)}</h2><ul>${moreFromChannel
          .map(
            (a) =>
              `<li><a href="${escapeHtml(
                `${SITE}/articles/${encodeURIComponent(a.id)}${a.slug ? `/${encodeURIComponent(a.slug)}` : ''}`
              )}">${escapeHtml(a.title || '')}</a></li>`
          )
          .join('')}</ul></section>`
      : '';

    // Search engines get the full page with NO redirect (dynamic rendering);
    // humans who land here (dev/test) get a fast redirect to the SPA.
    const refreshTag = isCrawler
      ? ''
      : `<meta http-equiv="refresh" content="1;url=${escapeHtml(articlePath)}" />`;

    const html = `<!DOCTYPE html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>${title} — NewsPlatform</title>
    <meta name="description" content="${escapedDescription}" />
    <link rel="canonical" href="${articleUrlAttr}" />
    <link rel="icon" href="/favicon.ico" sizes="48x48" />

    <!-- Open Graph / Facebook -->
    <meta property="og:type" content="article" />
    <meta property="og:url" content="${articleUrlAttr}" />
    <meta property="og:title" content="${title}" />
    <meta property="og:description" content="${escapedDescription}" />
    <meta property="og:image" content="${safeUrlAttr(primaryImage || FALLBACK_IMAGE)}" />
    ${primaryImage ? `<meta property="og:image:alt" content="${escapeHtml(primaryAlt)}" />` : ''}
    <meta property="og:site_name" content="NewsPlatform" />
    <meta name="robots" content="max-image-preview:large" />
    ${publishedAt ? `<meta property="article:published_time" content="${escapeHtml(publishedAt)}" />` : ''}
    ${modifiedAt ? `<meta property="article:modified_time" content="${escapeHtml(modifiedAt)}" />` : ''}
    ${section ? `<meta property="article:section" content="${escapeHtml(section)}" />` : ''}

    <!-- Twitter -->
    <meta name="twitter:card" content="summary_large_image" />
    <meta name="twitter:title" content="${title}" />
    <meta name="twitter:description" content="${escapedDescription}" />
    <meta name="twitter:image" content="${safeUrlAttr(primaryImage || FALLBACK_IMAGE)}" />
    ${primaryImage ? `<meta name="twitter:image:alt" content="${escapeHtml(primaryAlt)}" />` : ''}

    <script type="application/ld+json">${jsonLdScript(jsonLd)}</script>
    <script type="application/ld+json">${jsonLdScript(breadcrumbs)}</script>
    ${refreshTag}
    <style>
      body { font-family: Georgia, serif; max-width: 44rem; margin: 2rem auto; padding: 0 1rem; line-height: 1.7; color: #1a1a1a; }
      img { max-width: 100%; height: auto; }
      figure { margin: 1.5rem 0; }
      figcaption { font-size: 0.85rem; color: #666; }
      figcaption .credit { text-transform: uppercase; font-size: 0.7rem; letter-spacing: 0.04em; }
      .dek { font-size: 1.2rem; color: #444; }
      .byline { color: #666; font-size: 0.9rem; }
    </style>
  </head>
  <body>
    <article>
      ${topicUrl ? `<p class="kicker"><a href="${escapeHtml(topicUrl)}">${escapeHtml(topic.name)}</a></p>` : ''}
      <h1>${title}</h1>
      ${dekHtml}
      <p class="byline">By ${
        channelUrl ? `<a href="${escapeHtml(channelUrl)}">${escapeHtml(channelName)}</a>` : escapeHtml(channelName)
      }${publishedAt ? ` · <time datetime="${escapeHtml(publishedAt)}">${new Date(publishedAt).toDateString()}</time>` : ''}</p>
      ${heroHtml}
      ${bodyHtml || `<p>${escapedDescription}</p>`}
      ${galleryHtml}
    </article>
    <nav>
      ${moreHtml}
      <p><a href="${articleUrlAttr}">Read on NewsPlatform</a> · ${
        channelUrl ? `<a href="${escapeHtml(channelUrl)}">${escapeHtml(channelName)}</a> · ` : ''
      }${topicUrl ? `<a href="${escapeHtml(topicUrl)}">More on ${escapeHtml(topic.name)}</a> · ` : ''}<a href="${SITE}/latest">Latest stories</a> · <a href="${SITE}/topics">Topics</a> · <a href="${SITE}/">More stories</a></p>
    </nav>
  </body>
</html>`;

    await logBotHit(req, bot, { path, article_id: article.id, status: 200 });
    res.setHeader('Content-Type', 'text/html');
    res.setHeader(
      'Cache-Control',
      'public, s-maxage=600, stale-while-revalidate=3600'
    );
    return res.status(200).send(html);
  } catch (err) {
    console.error('Error in prerender middleware:', err);
    return noStore(res)
      .status(500)
      .send(
        '<html><body><h1>Something went wrong</h1><p>Please try again in a minute.</p></body></html>'
      );
  }
}
