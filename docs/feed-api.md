# Feed, topics and search API (round 2)

The JSON the home, topic, channel and search pages read. Every endpoint here
is served by `api/index.ts` (modules `api/_lib/feed.js`, `api/_lib/topics.js`,
`api/_lib/search.js`). This file is the contract between the server and the
client: when a shape changes, it changes here first.

Contents: [Rules for every public endpoint](#rules-for-every-public-endpoint) ·
[FeedCard](#the-feedcard) · [`GET /api/feed`](#get-apifeed) ·
[`GET /api/home`](#get-apihome) · [`GET /api/feed/channels`](#get-apifeedchannels) ·
[`GET /api/feed/locations`](#get-apifeedlocations) ·
[`GET /api/me/reactions`](#get-apimereactions) · [`GET /api/topics`](#get-apitopics) ·
[`GET /api/topics/:slug`](#get-apitopicsslug) · [`GET /api/search`](#get-apisearch) ·
[Changed legacy routes](#changed-legacy-routes) · [Crawler pages](#crawler-pages) ·
[Offline development](#offline-development) · [What changed for readers](#what-changed-for-readers)

---

## Rules for every public endpoint

- **Nothing per reader.** `/api/feed`, `/api/home`, `/api/feed/*`,
  `/api/topics*` and `/api/search` never read `Authorization` and never return a
  field that depends on who asks (`userReaction` does not exist here). The body
  is identical for everyone, so the CDN may share it.
- **Call them without a token.** Use `publicFetch()` (no `Authorization`
  header). Vercel does not serve a cached copy to a request that carries one.
- **Cache headers** (success only; errors are `no-store`):

  | Endpoint | `Cache-Control` |
  |---|---|
  | `/api/feed`, `/api/home`, `/api/feed/channels`, `/api/feed/locations` | `public, max-age=0, s-maxage=60, stale-while-revalidate=300` |
  | `/api/topics`, `/api/topics/:slug` | `public, max-age=0, s-maxage=600, stale-while-revalidate=3600` |
  | `/api/search` | `public, max-age=0, s-maxage=120, stale-while-revalidate=600` |
  | `/api/me/reactions` | `private, no-store` |

- **Published only.** Drafts and unpublished articles never appear in any of
  these responses (the server uses the service key, so the `published = true`
  filter is the only guard; the offline tests assert it).
- **Errors** are `{ "error": "<human text>", "code": "<machine code>" }` with
  a 4xx status. Codes: `bad_cursor`, `bad_sort`, `bad_query`,
  `topic_not_found`, `unauthorized`. A 5xx is `{ "error", "code": "server_error" }`.
- **Images** are permanent site-relative `/media/<path>` URLs for our own
  photos; external photos (Wikimedia) keep their URL.
- **The body never leaves the server** in these responses: cards carry an
  excerpt (`deriveExcerpt(content, 200)`: the standfirst, else the first real
  paragraph) and `minutes` (`readMinutes`, 225 words a minute).

## The FeedCard

One story in any list. About 500 bytes.

```json
{
  "id": 1282,
  "slug": "2026-11-28-us-black-friday-online-spending-reaches-9-7bn",
  "title": "US Black Friday online spending reaches $9.7bn by evening, Adobe says",
  "excerpt": "At most 200 characters: the standfirst, else the first paragraph.",
  "createdAt": "2026-11-28T17:36:57.4+00:00",
  "minutes": 4,
  "views": 37,
  "likes": 12,
  "dislikes": 0,
  "comments": 1,
  "location": "New York, United States",
  "topic": { "slug": "business-finance", "name": "Business & Finance" },
  "channel": { "id": 4, "name": "Business & Technology Global", "slug": "business---technology-global" },
  "image": { "url": "/media/api_1282_1795868217419_0.jpg", "alt": "Shoppers on Fifth Avenue" }
}
```

| Field | Meaning |
|---|---|
| `createdAt` | The timestamp exactly as the database returns it (do not reformat it before comparing). |
| `views` | `view_count` (an admin may set it). |
| `likes`, `dislikes` | Real reactions (`user_id > 0`) plus the admin counts. |
| `comments` | Exact comment count. |
| `location` | Free text or `null`. |
| `topic` | The article's primary category (else its first), as a topic (see [topics](#get-apitopics)); `null` when it has none. Link it to `/topics/<slug>`. |
| `channel` | `null` only for an orphaned article. |
| `image` | The cover (lowest `(order, id)` attached image); `alt` is its caption without the "Photo:" credit, or `""`. `null` when there is no photo. |

The URL of an article page is `/articles/<id>/<slug>`.

---

## `GET /api/feed`

Cards for home, topic and channel pages: filtered, sorted and paged on the
server.

| Parameter | Values | Default |
|---|---|---|
| `limit` | 1 to 50 (out of range is clamped) | 24 |
| `cursor` | `nextCursor` from the previous page, unchanged | (first page) |
| `sort` | `newest`, `views`, `comments`, `likes`, `dislikes`, `title`, `category` | `newest` |
| `dir` | `desc`, `asc` | `desc` |
| `topic` | `slug[,slug…]` (at most 20): OR-ed, each including its sub-topics | (all) |
| `channel` | `id[,id…]` (at most 50): OR-ed | (all) |
| `location` | Case-insensitive substring, 1 to 80 characters | (all) |

Anything else in the query string (for example `v=<ts>` to bust the cache
after the reader's own publish) is ignored.

```
GET /api/feed?topic=technology&sort=views&limit=2
```
```json
{
  "items": [ { "id": 1201, "…": "FeedCard" }, { "id": 1187, "…": "FeedCard" } ],
  "nextCursor": "eyJzIjoidmlld3MiLCJvIjoyfQ",
  "total": 134
}
```

- `items` are in the requested order. `sort=newest` orders by `createdAt`
  then `id`; every other sort orders by its value, then `createdAt`, then
  `id`, the same direction. `title` and `category` (the legacy category text,
  empty for most articles) sort alphabetically; `desc` is Z to A. Missing
  values sort last in both directions.
- `nextCursor` is `null` on the last page. Treat it as opaque. It is only
  valid with the same `sort`, `dir` and filters.
- `total` (exact number of matching articles) is sent on the **first page
  only**; later pages omit the key.
- Errors: `400 bad_cursor` (malformed, or from another sort), `400 bad_sort`
  (unknown `sort` or `dir`), `404 topic_not_found` (a `topic` slug that is
  unknown or has no published article).
- An empty result is `200 { "items": [], "nextCursor": null, "total": 0 }`.

`front=1` asks for the edited front page: with `sort=newest` it returns only
stories from the accounts approved for it (see `settings` under
`GET /api/home`). The home page sends it on its default view. Other sorts ignore it, and
`topic`, `channel` and `location` still work with it.

Paging is a keyset for `newest` (new stories arriving while a reader scrolls
do not shift the pages) and an offset for the other sorts.

## `GET /api/home`

Everything the home page needs besides the feed, in one small request.

```json
{
  "settings": {
    "heroMode": "recency_most_read",
    "heroRecencyHours": 24,
    "featuredArticleId": null,
    "mostReadWindow": "7d",
    "showReadingNow": true
  },
  "hero": { "id": 1280, "…": "FeedCard" },
  "heroSponsored": false,
  "mostRead": [ { "id": 1279, "…": "FeedCard" } ],
  "channels": [
    {
      "id": 4, "name": "Business & Technology Global", "slug": "business---technology-global",
      "profileImage": "/media/c/3fa9….jpg", "subscribers": 603, "articleCount": 243, "userId": 12,
      "description": "At most 160 characters of the channel description, as plain text."
    }
  ],
  "total": 1101
}
```

- `settings`: as `GET /api/homepage/settings`. `hero`, `mostRead` and
  `channels` come only from the channels of the accounts approved for the front
  page: `homepage_settings.front_page_user_ids`, set in Admin → Homepage, or
  `REVIEWED_USER_IDS` in `api/_lib/feed.js` while nothing is saved. An empty
  list means everyone. Admins get the list as `frontPageUsernames`.
- `hero` (`null` when nothing is published), by `settings.heroMode`, the
  same rules the home page used to apply in the browser:
  - `manual`, `manual_sponsored`: the featured article, if it is published;
    otherwise as `recency_most_read`. It may come from any account.
  - `newest`: the newest article.
  - `most_read_all_time`: the most viewed article (ties: the newer).
  - `recency_most_read` (default): the most viewed article created within
    `heroRecencyHours` of the newest article (ties: the newer), taking the
    first of the top 20 that has a photo, because the lead is a photo slot.
- `heroSponsored`: `true` only when `heroMode` is `manual_sponsored` and the
  hero is the featured article (show the "Sponsored" disclosure).
- `mostRead`: up to 5 cards, most viewed first (ties: the newer), created
  within `mostReadWindow` (`24h`, `7d`, `30d` before now; `all` = no window);
  all-time when the window has none. It may contain the hero: the client
  drops the hero and shows 4.
- `channels`: the 12 channels with the most subscribers that have at least one
  published article (same objects as `/api/feed/channels`, plus
  `description`). The client removes the reader's own and followed channels.
- `total`: the number of published articles.

## `GET /api/feed/channels`

Every channel with at least one published article, most subscribers first
(ties: more articles, then lower id). For the Filter popover (load it when
the popover opens) and the navbar's popular channels.

```json
[
  {
    "id": 4, "name": "Business & Technology Global", "slug": "business---technology-global",
    "profileImage": "/media/c/3fa9….jpg", "subscribers": 603, "articleCount": 243, "userId": 12
  }
]
```

`subscribers` = real subscriptions plus the admin count. `profileImage` may
be `null`.

## `GET /api/feed/locations`

Location typeahead.

```
GET /api/feed/locations?q=joh
```
```json
{ "locations": ["Johannesburg, South Africa", "Johor Bahru, Malaysia"] }
```

At most 8 distinct values (case-insensitive) that contain `q`, from published
articles, most used first. `q` shorter than 2 characters (or longer than 80)
returns `{ "locations": [] }`.

## `GET /api/me/reactions`

The signed-in reader's own reactions. The only endpoint in this file that
needs a token.

```
GET /api/me/reactions
Authorization: Bearer <supabase access token>
```
```json
{ "reactions": { "1282": true, "1201": false } }
```

- `true` = liked, `false` = disliked; articles the reader has not reacted to
  are absent. The newest 2,000 reactions at most.
- `Cache-Control: private, no-store`. `401 { "error", "code": "unauthorized" }`
  without a valid token.
- Fetch it once per session and overlay it on cards by `id`. After a like, use
  the `POST /api/articles/:idOrSlug/reactions` response (below) for that card
  instead of refetching.

## `GET /api/topics`

Every topic with at least one published article.

```json
{
  "topics": [
    { "slug": "technology", "name": "Technology", "count": 134, "parent": null, "indexable": true },
    { "slug": "artificial-intelligence", "name": "Artificial Intelligence", "count": 33, "parent": "technology", "indexable": true }
  ]
}
```

- A **topic** is every category whose name gives the same slug, plus all their
  sub-categories. This merges the duplicate category rows (for example two
  "Adult Education" rows) with no database change.
- Slug rule (`topicSlug` in `shared/topics.js`, import it as
  `@shared/topics`): Unicode NFKD, accents removed, lower case, every run of
  characters other than `a-z0-9` becomes `-`, no leading or trailing `-`.
  "Business & Finance" is `business-finance`.
- `count`: distinct published articles tagged with the topic or any of its
  sub-topics (an article tagged with both a parent and its child counts once).
- `parent`: the slug of the parent topic, or `null` for a top-level topic.
- `indexable`: `count >= 3`. Only indexable topics are in the sitemap and the
  crawler index page; thinner topic pages carry `noindex,follow`.
- Order: `count` descending, then `name`.

## `GET /api/topics/:slug`

```
GET /api/topics/technology
```
```json
{
  "slug": "technology",
  "name": "Technology",
  "count": 134,
  "indexable": true,
  "parents": [],
  "children": [ { "slug": "artificial-intelligence", "name": "Artificial Intelligence", "count": 33 } ]
}
```

- `parents`: the chain from the top-level topic down to this one's parent,
  as `{ slug, name }`, for the breadcrumb.
- `children`: direct sub-topics with at least one article, `count` descending.
- `404 topic_not_found` for an unknown slug or one with no published article.
- The articles come from `GET /api/feed?topic=<slug>`; its `total` equals `count`.

## `GET /api/search`

Site search over published articles, plus matching channels and topics.

| Parameter | Values | Default |
|---|---|---|
| `q` | 2 to 80 characters after trimming; at most 6 words are used | (required) |
| `limit` | 1 to 50 | 20 |
| `cursor` | `articles.nextCursor` from the previous page | (first page) |

```
GET /api/search?q=black+friday&limit=20
```
```json
{
  "q": "black friday",
  "engine": "basic",
  "articles": {
    "items": [
      {
        "id": 1282, "…": "FeedCard",
        "snippet": "… online spending on Black Friday reached $9.7bn by the evening …",
        "marks": [[19, 31]]
      }
    ],
    "nextCursor": "eyJvIjoyMH0",
    "total": 37,
    "capped": false
  },
  "channels": [
    { "id": 4, "name": "…", "slug": "…", "profileImage": "/media/…", "subscribers": 603, "articleCount": 243 }
  ],
  "topics": [ { "slug": "retail", "name": "Retail", "count": 12 } ]
}
```

- Words keep letters, digits, `'` and `-`; every other character is a
  separator. Every word must match (AND). Fewer than 2 characters left is
  `400 bad_query`; a malformed `cursor` is `400 bad_cursor`. Errors are
  `no-store`.
- `snippet` is **plain text** (never HTML) of at most about 200 characters;
  `marks` are `[start, end)` character ranges inside `snippet` to highlight.
  Draw them by slicing the string into `<mark>` elements, never with
  `innerHTML`.
- `channels` (up to 5) and `topics` (up to 5) are filled on the first page
  only; later pages return `[]`.
- `engine`:
  - `"basic"` (no database change): substring match. Title hits rank above
    body-only hits (the whole phrase in the title first), then newest first.
    At most 100 candidates; `capped: true` when that limit was reached
    (show "Showing the best 100 matches").
  - `"fts"` (after the director applies
    `supabase/migrations/20261129000000_round2_search_and_indexes.sql`):
    English stemming, `"quoted phrases"` and `-exclusions`, title weighted
    above body, a recency boost, exact `total` (every match is counted; the
    newest 1,000 matches are ranked), `capped: false`. When it finds fewer
    than 5 stories, title substring hits are appended (so "nvid" finds
    "Nvidia"). If the function is missing the API uses `"basic"` and checks
    again after 10 minutes.
- The page `/search` is `noindex,follow`, and `robots.txt` disallows
  `/search` for every crawler.

---

## Changed legacy routes

| Route | Change |
|---|---|
| `GET /api/articles` | **Unchanged** (still the newest 1,000 at most). Deprecated: no page of the site calls it after round 2. Use `/api/feed`. |
| `GET /api/channels/:id/articles` | **Unchanged.** Deprecated; use `/api/feed?channel=<id>`. |
| `POST /api/articles/:idOrSlug/reactions` | Accepts a numeric id or a slug (cards used to get a 404). Body `{ "isLike": true }`. Response `{ "like_count", "dislike_count", "user_reaction": true \| false \| null, "articleId" }`, where the counts are real plus admin (the numbers cards show) and `user_reaction` is the reader's reaction after the request (`null` = removed, also after a like-to-dislike switch it is the new value). |
| `GET /api/channels` | Same objects plus `userId` (the owner's user id, same as `user_id`). Counts come from two narrow scans cached for 5 minutes instead of two queries per channel. |
| `GET /api/articles/:id` | `Cache-Control: public, s-maxage=60, stale-while-revalidate=300` and `Vary: Authorization` when the article is published, the request has no token and no `preview` parameter; otherwise as before. |
| `GET /api/categories` | `Cache-Control: public, max-age=0, s-maxage=3600, stale-while-revalidate=86400`. |
| `GET /api/articles/:id/comments` | Reads every comment (was cut at 1,000). |
| `GET /api/ai/latest-stories?category=` | Matches through the article's categories (by topic slug or category name, including sub-categories) instead of the legacy text column; a value that is no topic still matches the legacy column. |
| `GET /api/user/channels` | Same rows plus `userId`; `Cache-Control: private, no-store`; no longer logs other users. |
| Content API and editor writes | Body photos re-hosted at ingest get `width` and `height` attributes (read from the image header), so the page reserves their box. |

## Crawler pages

Served to crawler user agents by `api/prerender-article.js` (same rewrite as
channel pages; people get the SPA):

- `/topics`: every indexable topic, grouped under its top-level topic, as links.
- `/topics/<slug>`: name, breadcrumb, sub-topic links, the newest 50 articles,
  `CollectionPage` + `ItemList` + `BreadcrumbList` JSON-LD, canonical.
  `noindex,follow` when the topic has 1 or 2 articles; 404 (`no-store`) when it
  has none or the slug is unknown.
- `/sitemap.xml` lists `/topics` and every indexable topic.
- The article crawler page links its topic.

## Offline development

Both builders see the real API working with no production access:

```bash
npm run dev:offline                         # API on :3999 + Vite on :5001, seeded from the snapshot (else synthetic)
npm run dev:offline -- --seed=synthetic:5000
npm run dev:offline -- --seed=synthetic:50000
npm run dev:offline -- --user=demo          # private API routes act as the seeded reader "demo"
npm run dev:offline -- --no-fts             # search without the search_articles function (engine "basic")
npm run snapshot                            # refresh node_modules/.cache/np-snapshot/tables.json (plain GETs)
```

- Ports: API `http://localhost:3999` (`--port=N`), the Supabase stand-in on
  the port below it, Vite on 5001 (or the next free port; it prints it).
  `--no-vite` runs the API only. Ctrl+C stops everything.
- The stand-in caps every read at 1,000 rows like production. Writes (likes,
  comments, new articles) work and are kept in memory until exit.
- The SPA's own Supabase client is pointed at the stand-in, never at
  production. Photos not held in memory are fetched from the live
  `https://www.newsplatform.org/media/…` (plain GETs).
- Signed in: open `<site>/api/__dev/login` to sign the browser in as the
  seeded reader "demo" (it has reactions, follows two channels and, in the
  synthetic seed, owns channel 2); `<site>/api/__dev/logout` signs out.
  `--user=demo` also makes private API calls sent without a token act as
  "demo" (handy for curl).
- Crawler HTML: `http://localhost:3999/__crawler/topics`,
  `/__crawler/topics/<slug>`, `/__crawler/channels/<id>`,
  `/__crawler/articles/<id>/<slug>`.
- It warns on the terminal when a public endpoint (`/api/feed`, `/api/home`,
  `/api/topics`, `/api/search`) is called with an `Authorization` header.
- Tests: `npm run test:feed` (`-- --quick` skips the 50,000-article walk),
  `npm run test:search`. On a deployment: `node scripts/check-live.mjs
  https://<preview>` walks the real feed, one topic and one search.

## What changed for readers

Deliberate behaviour changes in round 2:

- The Filter popover's text box ("Search in title or content", which only
  searched the 1,000 stories already loaded) is replaced by site search.
- Ribbon items are links to topic pages (`/topics/<slug>`) instead of filters
  on the home page.
- The feed loads three pages automatically as the reader scrolls, then shows a
  "Load more stories" button so the footer stays reachable.
- The channel owner's article table sorts on the server, 50 rows a page.
