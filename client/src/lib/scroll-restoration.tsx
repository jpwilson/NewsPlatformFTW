import { useEffect, useLayoutEffect, useRef } from "react";
import { useLocation, useSearch } from "wouter";

import { ID_PREFIX } from "@shared/article-html-policy";

/**
 * Scroll handling for the single-page app (the browser's own restoration cannot know
 * when a client-rendered page is tall enough):
 *  - a new page (link, navigate) starts at the top, or at its #hash target;
 *  - Back and Forward return to where the reader was on that history entry, waiting
 *    up to 1.5 s for the page to grow tall enough (feeds render from the query cache);
 *  - a change of only the query string (a filter or sort) keeps the position.
 * Positions are kept per history entry in sessionStorage, so they survive a reload.
 */

const STORE = "np:scroll";
const MAX_ENTRIES = 60;
const KEY_FIELD = "__npScrollKey";

type Positions = Record<string, number>;

function readPositions(): Positions {
  try {
    return JSON.parse(sessionStorage.getItem(STORE) || "{}") as Positions;
  } catch {
    return {};
  }
}

function writePosition(key: string, y: number) {
  try {
    const all = readPositions();
    delete all[key];
    all[key] = Math.max(0, Math.round(y));
    const keys = Object.keys(all);
    for (const k of keys.slice(0, Math.max(0, keys.length - MAX_ENTRIES))) delete all[k];
    sessionStorage.setItem(STORE, JSON.stringify(all));
  } catch {
    /* storage full or blocked: restoration is a convenience */
  }
}

function entryKey(): string | null {
  const state = history.state as Record<string, unknown> | null;
  const key = state && typeof state === "object" ? state[KEY_FIELD] : null;
  return typeof key === "string" ? key : null;
}

/** Gives the current history entry a key (keeping any state wouter or others put there). */
function ensureEntryKey(): string {
  const existing = entryKey();
  if (existing) return existing;
  const key = Math.random().toString(36).slice(2, 10);
  const state = history.state && typeof history.state === "object" ? history.state : {};
  try {
    history.replaceState({ ...state, [KEY_FIELD]: key }, "");
  } catch {
    /* some embedded browsers refuse replaceState; fall back to no restoration */
  }
  return key;
}

function findHashTarget(hash: string): HTMLElement | null {
  if (!hash || hash === "#") return null;
  let id = hash.slice(1);
  try {
    id = decodeURIComponent(id);
  } catch {
    /* keep it raw */
  }
  // Ids inside an article carry a prefix; a link shared with the plain id still works.
  return document.getElementById(id) || document.getElementById(ID_PREFIX + id);
}

/**
 * Scrolls to the #hash target, waiting up to 2 s for it to render (article comments
 * arrive after the story). Returns false when there is no hash at all.
 */
function scrollToHash(hash: string): boolean {
  if (!hash || hash === "#") return false;
  const started = performance.now();
  const tick = () => {
    const el = findHashTarget(hash);
    if (el) return el.scrollIntoView();
    if (performance.now() - started < 2000) requestAnimationFrame(tick);
  };
  tick();
  return true;
}

export function ScrollManager() {
  const [path] = useLocation();
  const search = useSearch();
  const popped = useRef(false);
  const restoring = useRef(false);
  const lastPath = useRef<string | null>(null);

  useLayoutEffect(() => {
    if ("scrollRestoration" in history) history.scrollRestoration = "manual";
    ensureEntryKey();
    const onPop = () => {
      popped.current = true;
      restoring.current = true;
    };
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, []);

  // Remember the position of the current entry while the reader scrolls.
  useEffect(() => {
    let frame = 0;
    const onScroll = () => {
      if (restoring.current || frame) return;
      frame = requestAnimationFrame(() => {
        frame = 0;
        const key = entryKey();
        if (key && !restoring.current) writePosition(key, window.scrollY);
      });
    };
    const onHide = () => {
      const key = entryKey();
      if (key && !restoring.current) writePosition(key, window.scrollY);
    };
    window.addEventListener("scroll", onScroll, { passive: true });
    window.addEventListener("pagehide", onHide);
    return () => {
      window.removeEventListener("scroll", onScroll);
      window.removeEventListener("pagehide", onHide);
      if (frame) cancelAnimationFrame(frame);
    };
  }, []);

  useLayoutEffect(() => {
    const key = ensureEntryKey();
    const pathChanged = lastPath.current !== null && lastPath.current !== path;
    const first = lastPath.current === null;
    lastPath.current = path;

    if (popped.current) {
      popped.current = false;
      const target = readPositions()[key];
      if (target === undefined) {
        restoring.current = false;
        if (pathChanged) window.scrollTo(0, 0);
        return;
      }
      return restoreTo(target, () => (restoring.current = false));
    }

    restoring.current = false;
    if (first) {
      // A reload: return to the saved spot for this entry, if any.
      const target = readPositions()[key];
      if (target) return restoreTo(target, () => {});
      scrollToHash(window.location.hash);
      return;
    }
    if (!pathChanged) return; // a filter or sort change keeps the reader's place
    window.scrollTo(0, 0);
    scrollToHash(window.location.hash);
  }, [path, search]);

  return null;
}

/**
 * Scrolls to `y` once the document is tall enough, giving up after 1.5 s or as soon as
 * the reader scrolls by hand. Returns a cleanup that cancels the wait.
 */
function restoreTo(y: number, done: () => void): () => void {
  const started = performance.now();
  let frame = 0;
  let cancelled = false;
  const stop = () => {
    cancelled = true;
    if (frame) cancelAnimationFrame(frame);
    window.removeEventListener("wheel", stop);
    window.removeEventListener("touchstart", stop);
    window.removeEventListener("keydown", stop);
    done();
  };
  window.addEventListener("wheel", stop, { passive: true });
  window.addEventListener("touchstart", stop, { passive: true });
  window.addEventListener("keydown", stop);

  const tick = () => {
    if (cancelled) return;
    const maxY = document.documentElement.scrollHeight - window.innerHeight;
    if (maxY >= y || performance.now() - started > 1500) {
      window.scrollTo(0, Math.min(y, Math.max(0, maxY)));
      stop();
      return;
    }
    window.scrollTo(0, Math.max(0, maxY));
    frame = requestAnimationFrame(tick);
  };
  tick();
  return () => {
    if (!cancelled) stop();
  };
}
