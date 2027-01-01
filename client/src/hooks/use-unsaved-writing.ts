import { useCallback, useEffect, useRef, useState } from "react";

export type Writing = { title: string; content: string };
const DELAY_MS = 500;
const isEmpty = (w: Writing) => !w.title.trim() && !w.content.replace(/<(?!img|iframe|figure|table)[^>]*>/gi, "").trim();

function load(key: string, original: Writing): Writing | null {
  try {
    const saved = JSON.parse(localStorage.getItem(key) || "null");
    // Changes to an older version of the story are not put over a newer one.
    const sameStory = saved?.from?.title === original.title && saved?.from?.content === original.content;
    return sameStory && typeof saved.title === "string" && typeof saved.content === "string" && !isEmpty(saved) ? { title: saved.title, content: saved.content } : null;
  } catch {
    return null;
  }
}

/**
 * Keeps a story that is being written in this browser until it is saved on the site.
 * `restored` is what was left from last time, or null. Call `keep` on every change a
 * person makes and `forget` once the story is saved or thrown away.
 */
export function useUnsavedWriting(userId: number | undefined, articleId: number | undefined, original: Writing) {
  const key = `np_writing:${userId ?? "unknown"}:${articleId ?? "new"}`;
  const from = useRef(original).current;
  const [restored] = useState(() => load(key, from));
  const pending = useRef<Writing | null>(null);
  const timer = useRef<number>();

  const write = useCallback(() => {
    window.clearTimeout(timer.current);
    const now = pending.current;
    pending.current = null;
    if (!now) return;
    try {
      if (isEmpty(now)) localStorage.removeItem(key);
      else localStorage.setItem(key, JSON.stringify({ ...now, from }));
    } catch {
      /* storage is full or blocked: the editor works as before */
    }
  }, [key, from]);

  const keep = useCallback(
    (now: Writing) => {
      pending.current = now;
      window.clearTimeout(timer.current);
      timer.current = window.setTimeout(write, DELAY_MS);
    },
    [write]
  );

  const forget = useCallback(() => {
    window.clearTimeout(timer.current);
    pending.current = null;
    try {
      localStorage.removeItem(key);
    } catch {
      /* as above */
    }
  }, [key]);

  // Leaving within the delay must not lose the last words.
  useEffect(() => {
    window.addEventListener("pagehide", write);
    return () => {
      window.removeEventListener("pagehide", write);
      write();
    };
  }, [write]);

  return { restored, keep, forget };
}
