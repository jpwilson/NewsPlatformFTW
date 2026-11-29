import { useCallback, useEffect, useRef, useState } from "react";
import { useLocation } from "wouter";
import {
  collectSpeakable,
  pickVoice,
  speechSupported,
  splitSentences,
  type SpeakableBlock,
} from "@/lib/speech";

export type ListenStatus = "idle" | "loading" | "playing" | "paused" | "novoice";

export const SPEEDS = [1, 1.25, 1.5, 2] as const;
const RATE_KEY = "np:listen-rate";
const NO_VOICE_WAIT = 1500;
const START_TIMEOUT = 4000;
const USER_SCROLL_GRACE = 4000;

function savedRate(): number {
  try {
    const n = Number(localStorage.getItem(RATE_KEY));
    return (SPEEDS as readonly number[]).includes(n) ? n : 1;
  } catch {
    return 1;
  }
}

function waitForVoices(): Promise<SpeechSynthesisVoice[]> {
  const synth = window.speechSynthesis;
  const now = synth.getVoices();
  if (now.length) return Promise.resolve(now);
  return new Promise((resolve) => {
    const done = () => {
      synth.removeEventListener?.("voiceschanged", done);
      clearTimeout(timer);
      resolve(synth.getVoices());
    };
    const timer = setTimeout(done, NO_VOICE_WAIT);
    synth.addEventListener?.("voiceschanged", done);
  });
}

interface WakeLockLike {
  release: () => Promise<void>;
}

/**
 * Reads the article aloud with the browser's speech engine, one short sentence at a
 * time (long utterances are cut off in desktop Chrome). Pause is "cancel and remember
 * where we were", because `pause()` is unreliable on Android. Never starts by itself:
 * only `start()` (a tap) begins speech. Stops on unmount, on route change and on
 * `pagehide`; pauses when the tab is hidden (phones stop speech on lock anyway).
 */
export function useArticleSpeech(opts: {
  title: string;
  dek: string | null;
  /** Finds the rendered article body when playback starts. */
  getRoot: () => ParentNode | null;
}) {
  const supported = speechSupported();
  const [status, setStatus] = useState<ListenStatus>("idle");
  const [index, setIndex] = useState(0);
  const [total, setTotal] = useState(0);
  const [rate, setRateState] = useState<number>(() => (typeof window === "undefined" ? 1 : savedRate()));

  const blocks = useRef<SpeakableBlock[]>([]);
  const position = useRef({ block: 0, sentence: 0 });
  const generation = useRef(0);
  const voice = useRef<SpeechSynthesisVoice | null>(null);
  const startTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const wakeLock = useRef<WakeLockLike | null>(null);
  const lastUserScroll = useRef(0);
  const rateRef = useRef(rate);
  rateRef.current = rate;
  const optsRef = useRef(opts);
  optsRef.current = opts;

  const mark = useCallback((i: number | null) => {
    blocks.current.forEach((b) => b.el?.removeAttribute("data-speaking"));
    if (i === null) return;
    const el = blocks.current[i]?.el;
    if (!el) return;
    el.setAttribute("data-speaking", "true");
    if (Date.now() - lastUserScroll.current > USER_SCROLL_GRACE) {
      const reduce = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
      el.scrollIntoView({ block: "center", behavior: reduce ? "auto" : "smooth" });
    }
  }, []);

  const releaseWakeLock = useCallback(() => {
    wakeLock.current?.release().catch(() => {});
    wakeLock.current = null;
  }, []);

  const holdWakeLock = useCallback(async () => {
    const nav = navigator as Navigator & { wakeLock?: { request: (t: "screen") => Promise<WakeLockLike> } };
    if (!nav.wakeLock || wakeLock.current) return;
    try {
      wakeLock.current = await nav.wakeLock.request("screen");
    } catch {
      /* not allowed (battery saver, iframe): playback works without it */
    }
  }, []);

  const clearStartTimer = () => {
    if (startTimer.current) clearTimeout(startTimer.current);
    startTimer.current = null;
  };

  /** Stops the engine; `generation` makes late events from old utterances harmless. */
  const silence = useCallback(() => {
    generation.current++;
    clearStartTimer();
    if (supported) window.speechSynthesis.cancel();
  }, [supported]);

  const speakFrom = useCallback(
    (blockIndex: number, sentenceIndex = 0) => {
      silence();
      const gen = generation.current;
      const list = blocks.current;
      if (blockIndex >= list.length) {
        position.current = { block: 0, sentence: 0 };
        setIndex(0);
        mark(null);
        releaseWakeLock();
        setStatus("idle");
        return;
      }
      const pieces = splitSentences(list[blockIndex].text);
      if (sentenceIndex >= pieces.length) return speakFrom(blockIndex + 1, 0);
      position.current = { block: blockIndex, sentence: sentenceIndex };
      setIndex(blockIndex);
      if (sentenceIndex === 0) mark(blockIndex);

      const u = new SpeechSynthesisUtterance(pieces[sentenceIndex]);
      u.rate = rateRef.current;
      if (voice.current) {
        u.voice = voice.current;
        u.lang = voice.current.lang;
      } else {
        u.lang = "en-US";
      }
      u.onstart = () => {
        if (gen !== generation.current) return;
        clearStartTimer();
        setStatus("playing");
      };
      u.onend = () => {
        if (gen !== generation.current) return;
        speakFrom(blockIndex, sentenceIndex + 1);
      };
      u.onerror = (e) => {
        if (gen !== generation.current) return;
        if (e.error === "interrupted" || e.error === "canceled") return;
        // A piece the engine cannot say is skipped rather than stopping the story,
        // unless nothing has been said yet (then there is no usable voice).
        if (startTimer.current) {
          silence();
          releaseWakeLock();
          setStatus("novoice");
          return;
        }
        speakFrom(blockIndex, sentenceIndex + 1);
      };
      window.speechSynthesis.speak(u);
    },
    [silence, mark, releaseWakeLock]
  );

  const start = useCallback(async () => {
    if (!supported) return;
    const { title, dek, getRoot } = optsRef.current;
    if (!blocks.current.length) {
      const head: SpeakableBlock[] = [{ el: null, text: title }];
      if (dek) head.push({ el: null, text: dek });
      blocks.current = [...head, ...collectSpeakable(getRoot())];
      setTotal(blocks.current.length);
    }
    setStatus("loading");
    const voices = await waitForVoices();
    voice.current = pickVoice(voices, navigator.language || "en-US");
    holdWakeLock();
    const { block, sentence } = position.current;
    speakFrom(block, sentence);
    // No `onstart` at all within 4 s: this browser has no working voice.
    startTimer.current = setTimeout(() => {
      silence();
      releaseWakeLock();
      setStatus("novoice");
    }, START_TIMEOUT);
  }, [supported, speakFrom, silence, holdWakeLock, releaseWakeLock]);

  const pause = useCallback(() => {
    silence();
    releaseWakeLock();
    setStatus("paused");
  }, [silence, releaseWakeLock]);

  const toggle = useCallback(() => {
    if (status === "playing" || status === "loading") pause();
    else void start();
  }, [status, pause, start]);

  const jump = useCallback(
    (delta: number) => {
      const list = blocks.current;
      if (!list.length) return;
      const next = Math.min(Math.max(position.current.block + delta, 0), list.length - 1);
      position.current = { block: next, sentence: 0 };
      setIndex(next);
      if (status === "playing" || status === "loading") speakFrom(next, 0);
      else mark(next);
    },
    [status, speakFrom, mark]
  );

  const setRate = useCallback(
    (r: number) => {
      setRateState(r);
      rateRef.current = r;
      try {
        localStorage.setItem(RATE_KEY, String(r));
      } catch {
        /* the choice lasts for this page */
      }
      // Restart the current sentence at the new speed.
      if (status === "playing") speakFrom(position.current.block, position.current.sentence);
    },
    [status, speakFrom]
  );

  const close = useCallback(() => {
    silence();
    releaseWakeLock();
    mark(null);
    position.current = { block: 0, sentence: 0 };
    setIndex(0);
    setStatus("idle");
  }, [silence, releaseWakeLock, mark]);

  // The reader scrolling by hand stops the auto-scroll for a few seconds.
  useEffect(() => {
    const onUser = () => (lastUserScroll.current = Date.now());
    const onKey = (e: KeyboardEvent) => {
      if (["ArrowUp", "ArrowDown", "PageUp", "PageDown", "Home", "End", " "].includes(e.key)) onUser();
    };
    window.addEventListener("wheel", onUser, { passive: true });
    window.addEventListener("touchmove", onUser, { passive: true });
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("wheel", onUser);
      window.removeEventListener("touchmove", onUser);
      window.removeEventListener("keydown", onKey);
    };
  }, []);

  // Hidden tab or locked phone: show "Paused" and keep the place.
  useEffect(() => {
    const onVisibility = () => {
      if (document.visibilityState === "hidden" && (status === "playing" || status === "loading")) pause();
    };
    document.addEventListener("visibilitychange", onVisibility);
    return () => document.removeEventListener("visibilitychange", onVisibility);
  }, [status, pause]);

  // Leaving the page (route change, unmount, closing the tab) always stops speech.
  const [path] = useLocation();
  const firstPath = useRef(path);
  useEffect(() => {
    if (path !== firstPath.current) close();
  }, [path, close]);
  useEffect(() => {
    const onHide = () => {
      if (supported) window.speechSynthesis.cancel();
    };
    window.addEventListener("pagehide", onHide);
    return () => {
      window.removeEventListener("pagehide", onHide);
      generation.current++;
      if (startTimer.current) clearTimeout(startTimer.current);
      if (supported) window.speechSynthesis.cancel();
      wakeLock.current?.release().catch(() => {});
      blocks.current.forEach((b) => b.el?.removeAttribute("data-speaking"));
    };
  }, [supported]);

  return {
    supported,
    status,
    active: status !== "idle",
    index,
    total,
    rate,
    start,
    pause,
    toggle,
    next: () => jump(1),
    previous: () => jump(-1),
    setRate,
    close,
  };
}

export type ArticleSpeech = ReturnType<typeof useArticleSpeech>;
