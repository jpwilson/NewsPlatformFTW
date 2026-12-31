/**
 * Server-side article HTML sanitiser, used by the crawler prerenderer.
 *
 * Article bodies are author-supplied, so they are never interpolated into a
 * response raw: this strips everything outside the shared allowlist in
 * shared/article-html-policy.js (same policy the browser renderer uses).
 */

import sanitizeHtml from "sanitize-html";

import {
  ALLOWED_IFRAME_HOSTS,
  ALLOWED_STYLE_PROPS,
  ALLOWED_TAGS,
  ALLOWED_URL_SCHEMES,
  GLOBAL_ATTRS,
  isOutboundUrl,
  OUTBOUND_REL,
  scopeAttr,
  TAG_ATTRS,
} from "../../shared/article-html-policy.js";

const allowedStyles = {
  "*": Object.fromEntries(
    Object.entries(ALLOWED_STYLE_PROPS).map(([prop, re]) => [prop, [re]])
  ),
};

/** Only the article format's classes; ids and links to them in the article's own namespace. */
function scopeAttribs(attribs) {
  const out = {};
  for (const [name, value] of Object.entries(attribs)) {
    const scoped = scopeAttr(name, value);
    if (scoped !== null) out[name] = scoped;
  }
  return out;
}

const OPTIONS = {
  allowedTags: ALLOWED_TAGS,
  allowedAttributes: { "*": GLOBAL_ATTRS, ...TAG_ATTRS, a: [...TAG_ATTRS.a, "rel"] },
  // `rel` is ours alone: an author's own value is always replaced or dropped.
  transformTags: {
    "*": (tagName, attribs) => ({ tagName, attribs: scopeAttribs(attribs) }),
    a: (tagName, { rel: _rel, ...attribs }) => ({
      tagName,
      attribs: isOutboundUrl(attribs.href) ? { ...attribs, rel: OUTBOUND_REL } : attribs,
    }),
  },
  allowedSchemes: ALLOWED_URL_SCHEMES,
  allowedSchemesAppliedToAttributes: ["href", "src", "srcset"],
  allowProtocolRelative: false,
  allowedIframeHostnames: ALLOWED_IFRAME_HOSTS,
  allowIframeRelativeUrls: false,
  allowedStyles,
  // Drop these elements *and* their text, so a stray </script> payload cannot
  // leak through as visible content.
  nonTextTags: ["script", "style", "textarea", "option", "noscript", "template"],
  disallowedTagsMode: "discard",
  enforceHtmlBoundary: true,
};

/** @param {unknown} html @returns {string} sanitised HTML, safe to embed */
export function sanitizeArticleHtml(html) {
  if (typeof html !== "string" || !html) return "";
  return sanitizeHtml(html, OPTIONS);
}
