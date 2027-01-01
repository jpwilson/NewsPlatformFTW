/**
 * Rules for what people type about themselves: lengths, usernames, channel
 * names and API key options. Every check returns a message for the person,
 * or null. A value that is already stored stays valid until it is changed.
 *
 * Plain ESM, no npm imports.
 */

import { randomBytes } from "node:crypto";

export const LIMITS = {
  channelName: 100,
  channelDescription: 2000,
  articleTitle: 300,
  articleCategories: 3,
  profileText: 1000,
  apiKeyName: 100,
  activeApiKeys: 10,
  apiKeyDays: 3650,
};

/**
 * `value` must be text of at most `max` characters. Omitted, null and
 * unchanged values pass.
 */
export function textProblem(label, value, max, current) {
  if (value === undefined || value === null || value === current) return null;
  if (typeof value !== "string") return `${label} must be text`;
  if (value.trim().length > max) return `${label} must be at most ${max.toLocaleString("en-US")} characters`;
  return null;
}

/* ------------------------------------------------------------- usernames */

const RESERVED_USERNAMES = new Set([
  "admin", "administrator", "admins", "support", "help", "helpdesk", "moderator", "moderators", "mod", "mods",
  "staff", "team", "official", "system", "root", "superuser", "security", "abuse", "postmaster", "webmaster",
  "contact", "info", "billing", "legal", "privacy", "press", "news", "editor", "api", "bot", "null", "undefined",
  "me", "you", "anonymous", "deleted",
]);

/** Lower case with only letters and digits left, so "News-Platform" equals "newsplatform". */
const plain = (s) => String(s).normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");

/** The problem with a username someone wants to take, or null. */
export function usernameProblem(name) {
  if (typeof name !== "string" || !/^[A-Za-z0-9._-]{3,30}$/.test(name)) {
    return "Username must be 3 to 30 characters: letters, numbers, dots, underscores and hyphens";
  }
  const key = plain(name);
  if (!key) return "Username needs at least one letter or number";
  if (RESERVED_USERNAMES.has(key) || key.includes("newsplatform")) return "That username is reserved. Please choose another";
  return null;
}

/** A neutral first username; it says nothing about the person. */
export const defaultUsername = () => `user_${randomBytes(4).toString("hex")}`;

/**
 * True when another account has this username, in any mix of capitals.
 * `\` keeps "_" from meaning "any character" in ILIKE.
 */
export async function usernameTaken(sb, name, exceptUserId) {
  const { data, error } = await sb.from("users").select("id").ilike("username", name.replace(/[\\%_]/g, "\\$&")).limit(2);
  if (error) throw error;
  return (data || []).some((u) => u.id !== exceptUserId);
}

/* --------------------------------------------------------- channel names */

/** The site's own name, alone or dressed up as an official channel. */
const SITE_NAME = /^(the|official)*newsplatform(org|com|official|support|admin|help|team|staff|news|editors?|security)*$/;

/** True for channel names only an admin may take. */
export const isReservedChannelName = (name) => SITE_NAME.test(plain(name));

/* -------------------------------------------------------------- API keys */

/** `expiresInDays`: a whole number of days, or nothing for a key that does not expire. */
export function expiryProblem(days) {
  if (days === undefined || days === null) return null;
  if (Number.isInteger(days) && days >= 1 && days <= LIMITS.apiKeyDays) return null;
  return `expiresInDays must be a whole number from 1 to ${LIMITS.apiKeyDays}, or left out for a key that does not expire`;
}

/** The account's usable keys (not revoked, not expired), oldest first. */
export async function activeApiKeys(sb, userId) {
  const { data, error } = await sb
    .from("api_keys")
    .select("id, expires_at, created_at")
    .eq("user_id", userId)
    .eq("is_revoked", false)
    .order("created_at", { ascending: true })
    .order("id", { ascending: true });
  if (error) throw error;
  return (data || []).filter((k) => !k.expires_at || new Date(k.expires_at) > new Date());
}
