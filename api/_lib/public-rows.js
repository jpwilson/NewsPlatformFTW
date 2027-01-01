/**
 * The columns of articles and channels that callers may see.
 *
 * Counts set in Admin are part of the totals shown on the site, and only the
 * totals are sent: the parts are read with the *_WITH_ADMIN lists and dropped
 * again with withoutAdminCounts() before the response.
 *
 * Plain ESM, no npm imports.
 */

const ARTICLE = [
  "id", "title", "content", "channel_id", "user_id", "category", "location", "location_name", "location_lat",
  "location_lng", "published", "status", "created_at", "published_at", "last_edited", "view_count", "slug",
];
const CHANNEL = [
  "id", "name", "description", "user_id", "category", "location", "location_id", "banner_image", "profile_image", "created_at", "slug",
];

export const ARTICLE_COLUMNS = ARTICLE.join(", ");
export const ARTICLE_COLUMNS_WITH_ADMIN = `${ARTICLE_COLUMNS}, admin_like_count, admin_dislike_count`;
export const CHANNEL_COLUMNS = CHANNEL.join(", ");
export const CHANNEL_COLUMNS_WITH_ADMIN = `${CHANNEL_COLUMNS}, admin_subscriber_count`;

const pick = (row, keys) => (row ? Object.fromEntries(keys.filter((k) => k in row).map((k) => [k, row[k]])) : row);

/** A whole row, as a write returns it, cut down to the public columns. */
export const publicArticle = (row) => pick(row, ARTICLE);
export const publicChannel = (row) => pick(row, CHANNEL);

/** A row that already carries its totals, without the parts set in Admin. */
export function withoutAdminCounts(row) {
  if (!row) return row;
  const { admin_like_count, admin_dislike_count, admin_subscriber_count, ...rest } = row;
  return rest;
}
