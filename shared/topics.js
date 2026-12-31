/**
 * Topic slugs, shared by the server (api/_lib/topics.js, crawler pages,
 * sitemap) and the client (`@shared/topics`: ribbon links, kickers).
 *
 * A topic is every category whose name gives the same slug, plus all their
 * sub-categories, so duplicate category rows ("Adult Education" twice) are one
 * topic page. Plain ESM with no imports (see SEO.md, "The October 2026
 * crawler outage"). Types: topics.d.ts.
 */

/**
 * "Business & Finance" -> "business-finance", "Café Culture" -> "cafe-culture".
 * Unicode NFKD, accents removed, lower case, runs of anything other than
 * a-z0-9 become "-", no leading or trailing "-". "" for an empty name.
 * @param {unknown} name
 * @returns {string}
 */
export function topicSlug(name) {
  return String(name ?? "")
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

/** `/topics/<slug>` for a category or topic name. */
export const topicPath = (name) => `/topics/${topicSlug(name)}`;

/** Topics with at least this many published articles are indexable. */
export const TOPIC_INDEXABLE_MIN = 3;
