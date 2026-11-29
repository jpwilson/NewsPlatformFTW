/**
 * Right-sized photos without a resizing service.
 *
 * Wikimedia serves fixed thumbnail widths for every file, so a hot-linked Wikimedia
 * photo can carry a `srcset` and a phone downloads a 500 px copy instead of a 1920 px
 * one. Our own `/media` photos are stored at one size and are left untouched (the
 * owner option for resized renditions is described in docs/feed-api.md).
 *
 * Widths checked with plain GETs on 2026-11-28 against three real files from the live
 * site, in both URL forms (Special:FilePath?width= and /thumb/…/<N>px-): 250, 330, 500,
 * 960, 1280 and 1920 all answer 200. (640 and 800 are rounded up to 960 by Wikimedia,
 * so they would only waste a request.)
 *
 * `src` is never changed: the photo viewer matches slides by `src`.
 */

export const WIKIMEDIA_WIDTHS = [250, 330, 500, 960, 1280, 1920] as const;

export interface ResponsiveImage {
  src: string;
  srcSet?: string;
  sizes?: string;
}

const FILEPATH_RE = /^(https?:)?\/\/commons\.wikimedia\.org\/wiki\/Special:FilePath\//i;
const THUMB_RE =
  /^((?:https?:)?\/\/(?:upload|thumb)\.wikimedia\.org\/wikipedia\/[a-z-]+\/thumb\/(?:[0-9a-f]\/[0-9a-f]{2}\/)?[^/]+\/)(\d+)px-([^/?#]+)(.*)$/i;

/** The widths at or below `max`, so we never ask for more than the page already did. */
function widthsUpTo(max: number): number[] {
  return WIKIMEDIA_WIDTHS.filter((w) => w <= max);
}

/**
 * `srcset` candidates for a Wikimedia URL, or null for anything else.
 * Exported for tests.
 */
export function wikimediaSrcSet(url: string): string | null {
  if (!url) return null;
  if (FILEPATH_RE.test(url)) {
    let parsed: URL;
    try {
      parsed = new URL(url.startsWith("//") ? `https:${url}` : url);
    } catch {
      return null;
    }
    const asked = Number(parsed.searchParams.get("width") || 0);
    const widths = widthsUpTo(asked > 0 ? asked : 1920);
    if (widths.length < 2) return null;
    return widths
      .map((w) => {
        const u = new URL(parsed.toString());
        u.searchParams.set("width", String(w));
        // Keep the original scheme-relative form when the source used one.
        const out = url.startsWith("//") ? u.toString().replace(/^https:/, "") : u.toString();
        return `${out} ${w}w`;
      })
      .join(", ");
  }
  const m = url.match(THUMB_RE);
  if (m) {
    const [, base, size, name, rest] = m;
    const widths = widthsUpTo(Number(size));
    if (widths.length < 2) return null;
    return widths.map((w) => `${base}${w}px-${name}${rest} ${w}w`).join(", ");
  }
  return null;
}

/**
 * Attributes for an <img>: `src` unchanged, plus `srcSet` and `sizes` when the source
 * can be resized. `sizes` describes how wide the image is drawn on the page.
 */
export function responsiveImage(url: string, sizes: string): ResponsiveImage {
  const srcSet = wikimediaSrcSet(url);
  return srcSet ? { src: url, srcSet, sizes } : { src: url };
}

/** Body images are drawn at most 720 px wide (the reading column). */
export const BODY_IMAGE_SIZES = "(max-width: 752px) 100vw, 720px";

const decodeAttr = (s: string) =>
  s.replace(/&amp;/g, "&").replace(/&quot;/g, '"').replace(/&#39;/g, "'");
const encodeAttr = (s: string) => s.replace(/&/g, "&amp;").replace(/"/g, "&quot;");

/**
 * Adds lazy loading, async decoding and (for Wikimedia photos) `srcset` + `sizes` to
 * every <img> in already-sanitised article HTML. Only these attributes are added, never
 * changed or removed, so running it twice gives the same result.
 */
export function enhanceBodyImages(html: string): string {
  if (!html || html.indexOf("<img") === -1) return html;
  return html.replace(/<img\b([^>]*?)(\s*\/?)>/gi, (tag, attrs: string, close: string) => {
    const has = (name: string) => new RegExp(`\\s${name}\\s*=`, "i").test(attrs);
    let extra = "";
    if (!has("loading")) extra += ' loading="lazy"';
    if (!has("decoding")) extra += ' decoding="async"';
    if (!has("srcset")) {
      const src = attrs.match(/\ssrc\s*=\s*("([^"]*)"|'([^']*)')/i);
      const raw = src ? decodeAttr(src[2] ?? src[3] ?? "") : "";
      const set = wikimediaSrcSet(raw);
      if (set) {
        extra += ` srcset="${encodeAttr(set)}"`;
        if (!has("sizes")) extra += ` sizes="${BODY_IMAGE_SIZES}"`;
      }
    }
    return extra ? `<img${attrs}${extra}${close}>` : tag;
  });
}
