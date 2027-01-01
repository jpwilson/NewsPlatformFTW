/**
 * Who counts as a new reader of an article.
 *
 * A signed-out reader is a hash of the address and the browser name, so
 * people who share an address (a home, an office, a mobile network) count
 * separately. One address adds at most READERS_PER_ADDRESS signed-out
 * readers to one article in 24 hours. Signed-in readers are not limited.
 *
 * No raw address is stored. The address part of the identifier is hashed with
 * the article's id, so it cannot be followed from one article to another.
 *
 * Plain ESM, no npm imports.
 */

import { createHash } from "node:crypto";
import { isIPv6 } from "node:net";

import { clientIp } from "./analytics.js";

export const READERS_PER_ADDRESS = 25;
const DAY_MS = 24 * 3600_000;

const sha = (s) => createHash("sha256").update(s).digest("hex");
const pepper = (secret) => sha(secret || "np");

/** An IPv6 connection owns a whole /64, so its first four groups are the address. */
export function addressOf(ip) {
  if (!isIPv6(ip)) return ip;
  const mapped = ip.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/i);
  if (mapped) return mapped[1];
  const [head, tail] = ip.toLowerCase().split("::");
  const groups = head ? head.split(":") : [];
  if (tail !== undefined) {
    const end = tail ? tail.split(":") : [];
    while (groups.length + end.length < 8) groups.push("0");
    groups.push(...end);
  }
  return groups.slice(0, 4).map((g) => parseInt(g, 16).toString(16)).join(":");
}

/**
 * { id, legacyId, address } of a signed-out reader. `legacyId` is how the
 * same reader was stored before addresses were part of the identifier.
 */
export function anonymousReader(req, articleId, secret) {
  const ip = clientIp(req) || "unknown";
  const ua = String(req.headers["user-agent"] || "");
  const legacyId = `anon-${sha(pepper(secret) + ip + ua).slice(0, 24)}`;
  const address = sha(`${pepper(secret)}:${articleId}:${addressOf(ip)}`).slice(0, 16);
  return { id: `${legacyId}-${address}`, legacyId, address };
}

/**
 * Store a reader of an article. True when this is a new reader to count.
 * The row goes in first and is taken out again when the address is over its
 * limit, so requests that arrive together cannot all slip under it.
 */
export async function recordReader(sb, { articleId, userId = null, reader, now = Date.now() }) {
  const ids = reader ? [reader.id, reader.legacyId] : [`user-${userId}`];
  const { data: known, error: knownError } = await sb
    .from("article_views").select("id").eq("article_id", articleId).in("client_identifier", ids).limit(1);
  if (knownError) throw knownError;
  if (known?.length) return false;

  const { data: row, error } = await sb
    .from("article_views")
    .insert({ article_id: articleId, user_id: userId, client_identifier: ids[0], viewed_at: new Date(now).toISOString() })
    .select("id")
    .single();
  if (error?.code === "23505") return false; // the same reader, stored by a request a moment earlier
  if (error) throw error;
  if (!reader) return true;

  const { data: sameAddress, error: countError } = await sb
    .from("article_views")
    .select("id")
    .eq("article_id", articleId)
    .like("client_identifier", `%-${reader.address}`)
    .gte("viewed_at", new Date(now - DAY_MS).toISOString())
    .order("id", { ascending: true })
    .limit(READERS_PER_ADDRESS);
  if (countError) throw countError;
  if (sameAddress.length < READERS_PER_ADDRESS || sameAddress.some((v) => v.id === row.id)) return true;
  await sb.from("article_views").delete().eq("id", row.id);
  return false;
}
