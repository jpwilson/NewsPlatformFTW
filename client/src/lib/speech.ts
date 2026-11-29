/**
 * Helpers for "Listen to this story" (the browser's own speech, no key, no service).
 * The pure parts (sentence splitting, voice choice) are tested in client/tests; the DOM
 * walk is checked by the Playwright smoke on real article bodies.
 */

/** Desktop Chrome cuts off utterances longer than about 15 s, so pieces stay short. */
export const MAX_PIECE = 200;

/**
 * Splits text into sentence-sized pieces of at most `max` characters: at sentence ends
 * first, then at commas, semicolons or dashes, then at spaces.
 */
export function splitSentences(text: string, max = MAX_PIECE): string[] {
  const clean = text.replace(/\s+/g, " ").trim();
  if (!clean) return [];
  // A sentence ends at . ! ? or … (optionally followed by a closing quote or bracket)
  // and a space. Short abbreviations like "U.S." or "Dr." are not split, by requiring
  // the next piece to start with a capital, digit or quote.
  const sentences = clean
    .split(/(?<=[.!?…]["'”’)\]]?)\s+(?=["'“‘(\[]?[A-Z0-9À-Ý])/)
    .map((s) => s.trim())
    .filter(Boolean);
  const out: string[] = [];
  for (const s of sentences) out.push(...chunk(s, max));
  return out;
}

function chunk(sentence: string, max: number): string[] {
  if (sentence.length <= max) return [sentence];
  const pieces: string[] = [];
  let rest = sentence;
  while (rest.length > max) {
    const window = rest.slice(0, max + 1);
    let cut = Math.max(window.lastIndexOf(", "), window.lastIndexOf("; "), window.lastIndexOf(" – "), window.lastIndexOf(" — "));
    if (cut < max * 0.4) cut = window.lastIndexOf(" ");
    if (cut <= 0) cut = max;
    pieces.push(rest.slice(0, cut + 1).trim());
    rest = rest.slice(cut + 1).trim();
  }
  if (rest) pieces.push(rest);
  return pieces;
}

export interface VoiceLike {
  lang: string;
  localService: boolean;
  default?: boolean;
  name: string;
}

/**
 * The best English voice: same language and region as the reader (en-GB for en-GB),
 * then same language, then any English; on-device voices before network ones (network
 * voices stop when the connection drops and some never fire `onend`). Null when the
 * browser has no English voice at all; the caller then sets only `lang`.
 */
export function pickVoice<V extends VoiceLike>(voices: readonly V[], preferred = "en-US"): V | null {
  const norm = (l: string) => l.replace("_", "-").toLowerCase();
  const want = norm(preferred);
  const wantLang = want.startsWith("en") ? want : "en-us";
  const english = voices.filter((v) => norm(v.lang).startsWith("en"));
  if (!english.length) return null;
  const score = (v: V) => {
    const l = norm(v.lang);
    let s = 0;
    if (l === wantLang) s += 8;
    else if (l === "en-us" || l === "en-gb") s += 2;
    if (v.localService) s += 4;
    if (v.default) s += 1;
    return s;
  };
  return [...english].sort((a, b) => score(b) - score(a))[0];
}

/** Roughly how long the story takes to hear at normal speed (speech is slower than reading). */
export function listenMinutes(words: number): number {
  return Math.max(1, Math.round(words / 160));
}

// ---------------------------------------------------------------- DOM walk

/** Elements read aloud, as whole blocks. */
const READ = "p, h2, h3, h4, h5, h6, li, blockquote, .callout, .pull-quote";
/** Never read: photos and their captions, tables, charts, code, embeds, galleries. */
const SKIP =
  "figure, figcaption, table, .table-wrap, pre, code, [data-chart], .article-chart, .chart-title, .chart-source, .article-gallery, .video-embed, iframe, video, audio, script, style, nav, .article-dek, [aria-hidden='true']";

export interface SpeakableBlock {
  /** The element on the page (null for the title and standfirst, read from the header). */
  el: HTMLElement | null;
  text: string;
}

/**
 * The readable blocks of a rendered article body, in reading order. A quote or callout
 * is read as one block (its inner paragraphs are not read twice).
 */
export function collectSpeakable(root: ParentNode | null): SpeakableBlock[] {
  if (!root) return [];
  const out: SpeakableBlock[] = [];
  const taken = new Set<Element>();
  root.querySelectorAll<HTMLElement>(READ).forEach((el) => {
    if (el.closest(SKIP)) return;
    for (let p = el.parentElement; p && p !== root; p = p.parentElement) {
      if (taken.has(p)) return;
    }
    const text = (el.innerText ?? el.textContent ?? "").replace(/\s+/g, " ").trim();
    if (!text) return;
    taken.add(el);
    out.push({ el, text });
  });
  return out;
}

/** True when this browser can speak at all (the button is not shown otherwise). */
export function speechSupported(): boolean {
  return (
    typeof window !== "undefined" &&
    "speechSynthesis" in window &&
    typeof window.SpeechSynthesisUtterance === "function"
  );
}
