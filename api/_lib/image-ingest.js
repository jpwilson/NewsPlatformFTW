/**
 * Downloading and re-hosting article images (Content API).
 *
 * - fetchRemoteImage: a guarded download. http/https only; localhost and
 *   private, loopback and link-local addresses refused (IP literals and DNS
 *   answers), and the connection goes to the address that was checked;
 *   redirects followed by hand, at most 5, each hop re-checked;
 *   8 s timeout; 10 MB cap; content type AND magic bytes must be
 *   jpeg/png/gif/webp.
 * - storeImageBuffer: content-addressed upload, `c/<sha256:32>.<ext>`; an
 *   object that already exists is success (same bytes, same name), so the
 *   same photo is stored once however many times it is sent.
 * - ingestArticleMedia: cover + gallery + external body images, grouped by
 *   imageKey so each photo is downloaded once, four at a time. Returns the
 *   rows to attach, the body with re-hosted src attributes, warnings, and
 *   per-image failures (the caller decides whether those are fatal).
 *
 * Plain ESM; node built-ins and the shared module only. Nothing is deleted.
 */

import { createHash } from "node:crypto";
import { lookup } from "node:dns/promises";
import http from "node:http";
import https from "node:https";
import { isIP } from "node:net";
import { pipeline } from "node:stream";
import { createBrotliDecompress, createGunzip, createInflate } from "node:zlib";

import {
  BUCKET,
  imageKey,
  joinCaptionCredit,
  storagePathFromUrl,
  toStoredUrl,
} from "../../shared/article-media.js";

export const MAX_IMAGE_BYTES = 10 * 1024 * 1024;
export const FETCH_TIMEOUT_MS = 8000;
export const MAX_REDIRECTS = 5;
const CONCURRENCY = 4;
const MAX_BODY_IMAGES = 20;
const USER_AGENT = "NewsPlatform-ContentAPI/1.1 (+https://www.newsplatform.org)";
const EXT = { "image/jpeg": "jpg", "image/png": "png", "image/gif": "gif", "image/webp": "webp" };

/* ------------------------------------------------------------ addresses */

function ipv4Private(ip) {
  const p = ip.split(".").map(Number);
  if (p.length !== 4 || p.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return true;
  const [a, b] = p;
  return (
    a === 0 ||
    a === 10 ||
    a === 127 ||
    (a === 100 && b >= 64 && b <= 127) ||
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 0 && p[2] === 0) ||
    (a === 192 && b === 168) ||
    (a === 198 && (b === 18 || b === 19)) ||
    a >= 224
  );
}

/** The eight 16-bit groups of a valid IPv6 address. */
function ipv6Groups(ip) {
  let s = ip;
  const v4 = s.match(/(\d+)\.(\d+)\.(\d+)\.(\d+)$/);
  if (v4) {
    const [a, b, c, d] = v4.slice(1).map(Number);
    s = s.slice(0, v4.index) + `${((a << 8) | b).toString(16)}:${((c << 8) | d).toString(16)}`;
  }
  const [head, tail] = s.split("::").map((part) => (part ? part.split(":") : []));
  const groups = tail ? [...head, ...Array(8 - head.length - tail.length).fill("0"), ...tail] : head;
  return groups.map((g) => parseInt(g, 16));
}

function ipv6Private(ip) {
  const g = ipv6Groups(ip.toLowerCase().replace(/^\[|\]$/g, "").split("%")[0]);
  if (g.slice(0, 5).every((n) => n === 0)) {
    // ::ffff:0:0/96 is an IPv4 address; ::/96 (unspecified, loopback, the old
    // IPv4-compatible form) and the rest of ::/80 are never public.
    return g[5] === 0xffff ? ipv4Private([g[6] >> 8, g[6] & 255, g[7] >> 8, g[7] & 255].join(".")) : true;
  }
  return (
    (g[0] & 0xfe00) === 0xfc00 || // fc00::/7 unique local
    (g[0] & 0xffc0) === 0xfe80 || // fe80::/10 link local
    (g[0] & 0xffc0) === 0xfec0 || // fec0::/10 site local (old)
    (g[0] & 0xff00) === 0xff00 || // multicast
    g[0] === 0x2002 || // 2002::/16 6to4 (carries an IPv4 address)
    (g[0] === 0x64 && g[1] === 0xff9b) // NAT64 (can reach IPv4 private space)
  );
}

/** True for an address no server-side fetch may reach. */
export function isPrivateAddress(ip) {
  const kind = isIP(String(ip).replace(/^\[|\]$/g, ""));
  if (kind === 4) return ipv4Private(ip);
  if (kind === 6) return ipv6Private(ip);
  return true;
}

/**
 * Test-only escape hatch: `NP_INGEST_ALLOW_HOSTS=127.0.0.1:1234,…` lets the
 * offline tests fetch from local stub servers. Ignored on Vercel.
 */
function allowedForTests(url) {
  if (process.env.VERCEL) return false;
  const list = String(process.env.NP_INGEST_ALLOW_HOSTS || "").split(",").map((s) => s.trim()).filter(Boolean);
  return list.includes(url.host);
}

/**
 * The parsed URL and the addresses its host was checked at, or a coded error
 * unless it is a public http(s) URL. `addresses` is null for an IP literal and
 * for the tests' own servers: there is no name to resolve again.
 * @returns {Promise<{ url: URL, addresses: { address: string, family: number }[] | null }>}
 */
async function resolvePublicUrl(rawUrl) {
  let url;
  try {
    url = new URL(rawUrl);
  } catch {
    throw ingestError("invalid_url", "Not a valid URL");
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") throw ingestError("invalid_url", "Only http and https URLs");
  if (url.username || url.password) throw ingestError("blocked_url", "Credentials in URL");
  if (allowedForTests(url)) return { url, addresses: null };
  const host = url.hostname.replace(/^\[|\]$/g, "").replace(/\.$/, "").toLowerCase();
  if (!host || host === "localhost" || host.endsWith(".localhost") || host.endsWith(".internal") || host.endsWith(".local")) {
    throw ingestError("blocked_url", "Host not allowed");
  }
  if (isIP(host)) {
    if (isPrivateAddress(host)) throw ingestError("blocked_url", "Private address not allowed");
    return { url, addresses: null };
  }
  let addresses;
  try {
    addresses = await lookup(host, { all: true, verbatim: true });
  } catch {
    throw ingestError("download_failed", "Host did not resolve");
  }
  if (!addresses.length || addresses.some((a) => isPrivateAddress(a.address))) {
    throw ingestError("blocked_url", "Host resolves to a private address");
  }
  return { url, addresses };
}

/** Throws a coded error unless `url` is a public http(s) URL. */
export async function assertPublicUrl(rawUrl) {
  return (await resolvePublicUrl(rawUrl)).url;
}

function ingestError(reason, message) {
  const err = new Error(message);
  err.reason = reason;
  return err;
}

/* ------------------------------------------------------------- download */

/** The image type its first bytes prove, or null. */
export function sniffImageType(b) {
  if (!b || b.length < 12) return null;
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return "image/jpeg";
  if (b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return "image/png";
  if (b[0] === 0x47 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x38) return "image/gif";
  if (b.subarray(0, 4).toString("latin1") === "RIFF" && b.subarray(8, 12).toString("latin1") === "WEBP") return "image/webp";
  return null;
}

/* ----------------------------------------------------------- dimensions */

const SOF = new Set([0xc0, 0xc1, 0xc2, 0xc3, 0xc5, 0xc6, 0xc7, 0xc9, 0xca, 0xcb, 0xcd, 0xce, 0xcf]);

/** EXIF orientation (1-8) from a JPEG APP1 segment body, or 1. */
function exifOrientation(b, start, end) {
  if (b.subarray(start, start + 6).toString("latin1") !== "Exif\0\0") return 1;
  const tiff = start + 6;
  if (tiff + 8 > end) return 1;
  const le = b.subarray(tiff, tiff + 2).toString("latin1") === "II";
  const u16 = (o) => (le ? b.readUInt16LE(o) : b.readUInt16BE(o));
  const u32 = (o) => (le ? b.readUInt32LE(o) : b.readUInt32BE(o));
  const ifd = tiff + u32(tiff + 4);
  if (ifd + 2 > end) return 1;
  const n = u16(ifd);
  for (let k = 0; k < n; k++) {
    const e = ifd + 2 + k * 12;
    if (e + 12 > end) break;
    if (u16(e) === 0x0112) return u16(e + 8) || 1;
  }
  return 1;
}

/**
 * Pixel size from the header of a JPEG, PNG, GIF or WebP, as displayed (a
 * JPEG's EXIF rotation by 90 degrees swaps the two). Pure JS, no decoding.
 * @param {Uint8Array} bytes
 * @returns {{ width: number, height: number } | null}
 */
export function imageSize(bytes) {
  const b = Buffer.isBuffer(bytes) ? bytes : Buffer.from(bytes || []);
  const ok = (width, height) =>
    Number.isInteger(width) && Number.isInteger(height) && width > 0 && height > 0 && width <= 50000 && height <= 50000 ? { width, height } : null;
  try {
    const type = sniffImageType(b);
    if (type === "image/png") {
      if (b.subarray(12, 16).toString("latin1") !== "IHDR") return null;
      return ok(b.readUInt32BE(16), b.readUInt32BE(20));
    }
    if (type === "image/gif") return ok(b.readUInt16LE(6), b.readUInt16LE(8));
    if (type === "image/webp") {
      const chunk = b.subarray(12, 16).toString("latin1");
      if (chunk === "VP8 ") return ok(b.readUInt16LE(26) & 0x3fff, b.readUInt16LE(28) & 0x3fff);
      if (chunk === "VP8L") {
        return ok(1 + (((b[22] & 0x3f) << 8) | b[21]), 1 + (((b[24] & 0x0f) << 10) | (b[23] << 2) | ((b[22] & 0xc0) >> 6)));
      }
      if (chunk === "VP8X") return ok(1 + b.readUIntLE(24, 3), 1 + b.readUIntLE(27, 3));
      return null;
    }
    if (type === "image/jpeg") {
      let i = 2;
      let orientation = 1;
      while (i + 4 <= b.length) {
        if (b[i] !== 0xff) return null;
        const marker = b[i + 1];
        if (marker === 0xff) {
          i++;
          continue;
        }
        if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
          i += 2;
          continue;
        }
        if (marker === 0xd9 || marker === 0xda) return null;
        const len = b.readUInt16BE(i + 2);
        if (marker === 0xe1) orientation = exifOrientation(b, i + 4, Math.min(b.length, i + 2 + len));
        if (SOF.has(marker)) {
          const h = b.readUInt16BE(i + 5);
          const w = b.readUInt16BE(i + 7);
          return orientation >= 5 && orientation <= 8 ? ok(h, w) : ok(w, h);
        }
        i += 2 + len;
      }
    }
  } catch {
    return null;
  }
  return null;
}

/** The body as bytes; leaving the loop early closes the connection. */
async function readCapped(response, limit) {
  const len = Number(response.headers.get("content-length"));
  if (Number.isFinite(len) && len > limit) {
    discard(response);
    throw ingestError("too_large", "Image larger than 10 MB");
  }
  const chunks = [];
  let size = 0;
  for await (const chunk of response.body || []) {
    size += chunk.length;
    if (size > limit) throw ingestError("too_large", "Image larger than 10 MB");
    chunks.push(Buffer.from(chunk));
  }
  return Buffer.concat(chunks);
}

/** Drop a response body nobody will read (a node stream, or a fetch body). */
function discard({ body }) {
  if (body?.destroy) body.destroy();
  else body?.cancel?.().catch(() => {});
}

const DECODERS = new Map([
  ["gzip", createGunzip],
  ["x-gzip", createGunzip],
  ["deflate", createInflate],
  ["br", createBrotliDecompress],
]);

/**
 * One GET, connected to one of `addresses`: the name is not resolved a second
 * time. The host name is still what TLS verifies and what the Host header says.
 * Redirects are returned, not followed.
 * @returns {Promise<{ status: number, headers: { get(name: string): string | null }, body: import("node:stream").Readable }>}
 */
export function pinnedGet(url, addresses, { headers, signal } = {}) {
  return new Promise((resolve, reject) => {
    const req = (url.protocol === "https:" ? https : http).get(
      url,
      {
        agent: false,
        headers: { ...headers, "Accept-Encoding": "identity" },
        signal,
        ...(addresses && {
          lookup: (_host, options, callback) =>
            options?.all ? callback(null, addresses) : callback(null, addresses[0].address, addresses[0].family),
        }),
      },
      (res) => {
        const decoder = DECODERS.get(String(res.headers["content-encoding"] || "").trim().toLowerCase())?.();
        const body = decoder ? pipeline(res, decoder, () => {}) : res;
        // A broken download is reported to whoever reads the body, if anyone does.
        body.on("error", () => {});
        resolve({
          status: res.statusCode || 0,
          headers: {
            get: (name) => {
              const value = res.headers[name.toLowerCase()];
              return value === undefined ? null : String(value);
            },
          },
          body,
        });
      }
    );
    req.on("error", reject);
  });
}

/**
 * Download one image with every guard on. Resolves to
 * `{ buffer, contentType, finalUrl }` or rejects with `err.reason` set to
 * invalid_url | blocked_url | download_failed | timeout | too_large |
 * unsupported_type.
 */
export async function fetchRemoteImage(rawUrl, { timeoutMs = FETCH_TIMEOUT_MS, fetchImpl } = {}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    let current = rawUrl;
    for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
      const { url, addresses } = await resolvePublicUrl(current);
      let response;
      try {
        const init = {
          signal: controller.signal,
          headers: { "User-Agent": USER_AGENT, Accept: "image/jpeg,image/png,image/gif,image/webp;q=0.9,*/*;q=0.1" },
        };
        response = fetchImpl ? await fetchImpl(url.href, { redirect: "manual", ...init }) : await pinnedGet(url, addresses, init);
      } catch (err) {
        if (controller.signal.aborted) throw ingestError("timeout", "Download timed out");
        throw ingestError("download_failed", "Download failed");
      }
      if (response.status >= 300 && response.status < 400) {
        const location = response.headers.get("location");
        discard(response);
        if (!location) throw ingestError("download_failed", "Redirect without a location");
        if (hop === MAX_REDIRECTS) throw ingestError("download_failed", "Too many redirects");
        current = new URL(location, url).href;
        continue;
      }
      if (response.status !== 200) {
        discard(response);
        throw ingestError("download_failed", `HTTP ${response.status}`);
      }
      const declared = (response.headers.get("content-type") || "").split(";")[0].trim().toLowerCase();
      if (!EXT[declared]) {
        discard(response);
        throw ingestError("unsupported_type", `Unsupported type ${declared || "(none)"}`);
      }
      let buffer;
      try {
        buffer = await readCapped(response, MAX_IMAGE_BYTES);
      } catch (err) {
        if (err.reason) throw err;
        if (controller.signal.aborted) throw ingestError("timeout", "Download timed out");
        throw ingestError("download_failed", "Download failed");
      }
      // Both the declared type and the bytes must be a supported image; the
      // bytes decide the stored type.
      const actual = sniffImageType(buffer);
      if (!actual) throw ingestError("unsupported_type", "Content is not a supported image");
      return { buffer, contentType: actual, finalUrl: url.href };
    }
    throw ingestError("download_failed", "Too many redirects");
  } finally {
    clearTimeout(timer);
  }
}

/* ---------------------------------------------------------------- store */

/** `c/<first 32 hex of sha256>.<ext>` */
export function contentPath(buffer, contentType) {
  const hash = createHash("sha256").update(buffer).digest("hex").slice(0, 32);
  return `c/${hash}.${EXT[contentType] || "jpg"}`;
}

/**
 * Upload by content; "already exists" counts as success.
 * @returns {Promise<string>} the public URL (the stored form)
 */
export async function storeImageBuffer(sb, buffer, contentType) {
  const path = contentPath(buffer, contentType);
  const bucket = sb.storage.from(BUCKET);
  const { error } = await bucket.upload(path, buffer, { contentType, upsert: false, cacheControl: "31536000" });
  if (error) {
    const status = String(error.statusCode ?? error.status ?? "");
    if (!(status === "409" || /already exists|duplicate/i.test(String(error.message || error.error || "")))) {
      const err = ingestError("upload_failed", "Upload failed");
      err.cause = error;
      throw err;
    }
  }
  return bucket.getPublicUrl(path).data.publicUrl;
}

/* --------------------------------------------------------------- ingest */

/** `"url"` or `{ url, caption?, credit? }` -> `{ url, caption }`, or null. */
export function normalizeImageInput(input) {
  if (typeof input === "string") return input.trim() ? { url: input.trim(), caption: "" } : null;
  if (!input || typeof input !== "object") return null;
  const url = typeof input.url === "string" ? input.url.trim() : typeof input.image_url === "string" ? input.image_url.trim() : "";
  if (!url) return null;
  return { url, caption: joinCaptionCredit(input.caption, input.credit) };
}

async function mapLimit(items, limit, fn) {
  const results = new Array(items.length);
  let next = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) {
      const i = next++;
      results[i] = await fn(items[i], i);
    }
  });
  await Promise.all(workers);
  return results;
}

const IMG_TAG = /<img\b(?:[^>"']|"[^"]*"|'[^']*')*>/gi;
const SRC_ATTR = /(\ssrc\s*=\s*)(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+))/i;

const decodeAttr = (v) => v.replace(/&amp;/g, "&").replace(/&quot;/g, '"').replace(/&#39;/g, "'");
const encodeAttr = (v) => v.replace(/&/g, "&amp;").replace(/"/g, "&quot;");

/** External http(s) `<img src>` values in document order (decoded). */
export function bodyImageUrls(html) {
  const out = [];
  for (const tag of String(html || "").match(IMG_TAG) || []) {
    const m = tag.match(SRC_ATTR);
    if (!m) continue;
    const src = decodeAttr(m[2] ?? m[3] ?? m[4] ?? "");
    if (/^https?:\/\//i.test(src)) out.push(src);
  }
  return out;
}

/**
 * Replace `<img src>` values whose decoded URL is in `map`. With `sizes`
 * (original URL -> { width, height }), a rewritten tag that has neither a
 * width nor a height attribute also gets both, so the browser reserves the
 * box before the photo loads.
 */
export function rewriteBodySrc(html, map, sizes = null) {
  if (!map.size) return html;
  return String(html || "").replace(IMG_TAG, (tag) => {
    let size = null;
    const next = tag.replace(SRC_ATTR, (whole, prefix, dq, sq, bare) => {
      const src = decodeAttr(dq ?? sq ?? bare ?? "");
      const url = map.get(src);
      if (!url) return whole;
      size = sizes ? sizes.get(src) || null : null;
      return `${prefix}"${encodeAttr(url)}"`;
    });
    if (!size || /\s(width|height)\s*=/i.test(next)) return next;
    return next.replace(/(\s*\/?>)$/, ` width="${size.width}" height="${size.height}"$1`);
  });
}

/**
 * Download and re-host the attached images and the external body images.
 *
 * @param {any} sb
 * @param {{
 *   attached: { url: string, caption: string, field: string }[],
 *   html?: string,
 *   supabaseUrl: string,
 *   rehostBody?: boolean,
 *   fetchImpl?: typeof fetch,
 * }} input  attached[0] is the cover.
 * @returns {Promise<{
 *   rows: { image_url: string, caption: string, field: string }[],
 *   html: string,
 *   warnings: { field: string, url: string, reason: string }[],
 *   failures: { field: string, url: string, reason: string }[],
 * }>}
 *   rows: attached images that succeeded, in input order. failures: attached
 *   images that failed (the caller is lenient or strict). Body images that
 *   failed keep their URL and are reported in warnings only.
 */
export async function ingestArticleMedia(sb, { attached = [], html = "", supabaseUrl, rehostBody = true, fetchImpl } = {}) {
  const warnings = [];
  const failures = [];
  const groups = new Map(); // key -> { url, stored?, error? }

  const keyFor = (url) => {
    const key = imageKey(url);
    if (!groups.has(key)) groups.set(key, { url });
    return key;
  };

  const attachedKeys = attached.map((img) => keyFor(img.url));
  const bodyUrls = rehostBody ? bodyImageUrls(html).filter((u) => !storagePathFromUrl(u)) : [];
  const bodyKeys = [];
  for (const u of bodyUrls) {
    const key = imageKey(u);
    if (groups.has(key) || bodyKeys.length < MAX_BODY_IMAGES) bodyKeys.push(keyFor(u));
    else warnings.push({ field: "content", url: u, reason: "too_many_images" });
  }

  await mapLimit([...groups.entries()], CONCURRENCY, async ([, group]) => {
    if (storagePathFromUrl(group.url)) {
      // One of ours (a /media or storage URL returned earlier): no download.
      group.stored = toStoredUrl(group.url, supabaseUrl);
      return;
    }
    try {
      const { buffer, contentType } = await fetchRemoteImage(group.url, fetchImpl ? { fetchImpl } : undefined);
      group.stored = await storeImageBuffer(sb, buffer, contentType);
      group.size = imageSize(buffer);
    } catch (err) {
      group.error = err.reason || "download_failed";
      if (!err.reason) console.error("Image ingest failed:", group.url, err);
    }
  });

  const rows = [];
  attached.forEach((img, i) => {
    const group = groups.get(attachedKeys[i]);
    if (group.stored) rows.push({ image_url: group.stored, caption: img.caption || "", field: img.field });
    else failures.push({ field: img.field, url: img.url, reason: group.error || "download_failed" });
  });

  const srcMap = new Map();
  const sizes = new Map();
  bodyUrls.forEach((u) => {
    const group = groups.get(imageKey(u));
    if (!group) return;
    if (group.stored) {
      srcMap.set(u, group.stored);
      if (group.size) sizes.set(u, group.size);
    }
    else if (!warnings.some((w) => w.field === "content" && w.url === u)) {
      warnings.push({ field: "content", url: u, reason: group.error || "download_failed" });
    }
  });

  return { rows, html: rewriteBodySrc(html, srcMap, sizes), warnings, failures };
}

/* ------------------------------------------------------- request fields */

/**
 * The image fields of a Content API body, validated and normalised.
 *
 *   images      legacy full list, first = cover (cannot be combined)
 *   coverImage  Image | null
 *   gallery     Image[]
 *
 * An Image is `"url"` or `{ url, caption?, credit? }`; credit is folded into
 * the caption as "… Photo: <credit>". Legacy entries that are not images are
 * skipped with a warning (as before); new-style ones are a 400.
 *
 * @returns {{ error: string } | {
 *   legacy?: { url: string, caption: string, field: string, order?: number }[],
 *   cover?: { url: string, caption: string, field: string } | null,
 *   gallery?: { url: string, caption: string, field: string }[],
 *   warnings: { field: string, url: string, reason: string }[],
 * }}
 */
export function parseImageFields(body) {
  const { images, coverImage, gallery } = body || {};
  const warnings = [];
  if (images !== undefined && (coverImage !== undefined || gallery !== undefined)) {
    return { error: "Use either images or coverImage/gallery, not both" };
  }
  const out = { warnings };
  if (images !== undefined && images !== null) {
    if (!Array.isArray(images)) return { error: "images must be an array" };
    if (images.length > 5) return { error: "Maximum 5 images allowed" };
    out.legacy = [];
    images.forEach((raw, i) => {
      const img = normalizeImageInput(raw);
      if (!img) {
        warnings.push({ field: `images[${i}]`, url: "", reason: "invalid_url" });
        return;
      }
      const order = raw && typeof raw === "object" && Number.isFinite(raw.order) ? raw.order : i;
      out.legacy.push({ ...img, field: `images[${i}]`, order });
    });
  }
  if (coverImage !== undefined) {
    if (coverImage === null) out.cover = null;
    else {
      const img = normalizeImageInput(coverImage);
      if (!img) return { error: "coverImage must be a URL string or { url, caption?, credit? }" };
      out.cover = { ...img, field: "coverImage" };
    }
  }
  if (gallery !== undefined) {
    if (!Array.isArray(gallery)) return { error: "gallery must be an array" };
    out.gallery = [];
    for (let i = 0; i < gallery.length; i++) {
      const img = normalizeImageInput(gallery[i]);
      if (!img) return { error: `gallery[${i}] must be a URL string or { url, caption?, credit? }` };
      out.gallery.push({ ...img, field: `gallery[${i}]` });
    }
  }
  const explicitCount = (out.cover ? 1 : 0) + (out.gallery ? out.gallery.length : 0);
  if (explicitCount > 5) return { error: "Maximum 5 images allowed (cover included)" };
  return out;
}
