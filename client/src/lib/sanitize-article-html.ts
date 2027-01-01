/**
 * Browser-side article HTML sanitiser.
 *
 * Mirrors api/_lib/sanitize-article-html.js: both enforce the single allowlist
 * in shared/article-html-policy.js, so an article body renders identically —
 * and equally safely — in the SPA and in the prerendered crawler HTML.
 */

import DOMPurify from "dompurify";

import { bodyImageAttrs } from "@/lib/responsive-image";

import {
  ALLOWED_DATA_ATTRS,
  ALLOWED_STYLE_PROPS,
  ALLOWED_TAGS,
  allAllowedAttrs,
  isAllowedIframeUrl,
  isOutboundUrl,
  OUTBOUND_REL,
  scopeAttr,
} from "@shared/article-html-policy";

const ALLOWED_ATTR = allAllowedAttrs();
// DOMPurify's default pattern, narrowed to the schemes the policy allows:
// http(s), mailto, or a relative reference.
const ALLOWED_URI_REGEXP = /^(?:(?:https?|mailto):|[^a-z]|[a-z+.\-]+(?:[^a-z+.\-:]|$))/i;

let hooksInstalled = false;

/**
 * The style attribute reduced to the declarations the policy allows (today
 * only `text-align` with a fixed value), rebuilt as `prop:value;…`, or null
 * when nothing survives. Same result as sanitize-html's allowedStyles on the
 * server.
 */
export function filterStyle(style: string | null): string | null {
  if (!style) return null;
  const kept: string[] = [];
  for (const decl of style.split(";")) {
    const i = decl.indexOf(":");
    if (i < 0) continue;
    const prop = decl.slice(0, i).trim().toLowerCase();
    const value = decl.slice(i + 1).trim();
    const re = Object.prototype.hasOwnProperty.call(ALLOWED_STYLE_PROPS, prop) ? ALLOWED_STYLE_PROPS[prop] : null;
    if (re && re.test(value)) kept.push(`${prop}:${value}`);
  }
  return kept.length ? kept.join(";") : null;
}

/**
 * Lazy loading, async decoding and (for Wikimedia photos) `srcset` + `sizes`,
 * set on the element itself. An author's own `srcset` is not kept, as on the
 * server.
 */
function enhanceImage(img: Element) {
  img.removeAttribute("srcset");
  img.removeAttribute("sizes");
  const attrs = bodyImageAttrs(img.getAttribute("src") || "");
  for (const [name, value] of Object.entries(attrs)) {
    if (!img.hasAttribute(name)) img.setAttribute(name, value);
  }
}

function installHooks() {
  if (hooksInstalled) return;
  hooksInstalled = true;
  // Classes, ids and in-page links. Before DOMPurify's own check, which drops
  // an id that is also a DOM property ("part", "title"); with the prefix it is not.
  DOMPurify.addHook("uponSanitizeAttribute", (_node, data) => {
    const scoped = scopeAttr(data.attrName, data.attrValue);
    if (scoped === null) data.keepAttr = false;
    else data.attrValue = scoped;
  });
  // DOMPurify's allowlist is global rather than per-element, so restrict the
  // one element where the target host matters: video embeds.
  DOMPurify.addHook("afterSanitizeAttributes", (node) => {
    if (!(node instanceof Element)) return;
    if (node.tagName === "IMG") enhanceImage(node);
    // Inline styles: keep only allowlisted declarations (F-16), so the
    // browser matches the server sanitiser.
    if (node.hasAttribute("style")) {
      const style = filterStyle(node.getAttribute("style"));
      if (style) node.setAttribute("style", style);
      else node.removeAttribute("style");
    }
    if (node.tagName === "A" && isOutboundUrl(node.getAttribute("href"))) node.setAttribute("rel", OUTBOUND_REL);
    if (node.tagName !== "IFRAME") return;
    if (!isAllowedIframeUrl(node.getAttribute("src"))) node.remove();
  });
}

/**
 * Safe HTML for an article body, images already enhanced. It must be the last
 * step before the HTML reaches the page: nothing may edit the returned string.
 */
export function sanitizeArticleHtml(html: string): string {
  if (!html) return "";
  installHooks();
  return DOMPurify.sanitize(html, {
    ALLOWED_TAGS,
    ALLOWED_ATTR,
    ALLOW_DATA_ATTR: false,
    ADD_ATTR: ALLOWED_DATA_ATTRS,
    ALLOWED_URI_REGEXP,
  });
}
