import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, ReactNode } from "react";
import type { PostHog } from "posthog-js";

/**
 * Product analytics. `posthog-js` (about 150 KB) is downloaded when the browser is idle
 * after the first paint, not with the app; events sent before it arrives are queued and
 * replayed in order.
 */

interface PostHogContextType {
  posthog: PostHog | null;
  trackEvent: (eventName: string, properties?: Record<string, any>) => void;
  identify: (userId: string | number, properties?: Record<string, any>) => void;
}

const PostHogContext = createContext<PostHogContextType>({
  posthog: null,
  trackEvent: () => {},
  identify: () => {},
});

type Queued = (ph: PostHog) => void;

function onIdle(fn: () => void): () => void {
  const w = window as Window & {
    requestIdleCallback?: (cb: () => void, o?: { timeout: number }) => number;
    cancelIdleCallback?: (id: number) => void;
  };
  if (w.requestIdleCallback) {
    const id = w.requestIdleCallback(fn, { timeout: 4000 });
    return () => w.cancelIdleCallback?.(id);
  }
  const id = window.setTimeout(fn, 2000);
  return () => window.clearTimeout(id);
}

export function PostHogProvider({ children }: { children: ReactNode }) {
  const posthogKey = import.meta.env.VITE_POSTHOG_KEY;
  const posthogHost = import.meta.env.VITE_POSTHOG_HOST || "https://us.i.posthog.com";
  const [instance, setInstance] = useState<PostHog | null>(null);
  const queue = useRef<Queued[]>([]);
  const ready = useRef<PostHog | null>(null);

  useEffect(() => {
    if (!posthogKey) return;
    let cancelled = false;
    const cancelIdle = onIdle(() => {
      import("posthog-js").then(({ default: posthog }) => {
        if (cancelled) return;
        posthog.init(posthogKey, {
          api_host: posthogHost,
          capture_pageview: false, // pageviews are sent by PageViewTracker in App.tsx
          capture_pageleave: true,
          autocapture: false,
        });
        ready.current = posthog;
        queue.current.splice(0).forEach((fn) => fn(posthog));
        setInstance(posthog);
      });
    });
    return () => {
      cancelled = true;
      cancelIdle();
      ready.current?.reset();
    };
  }, [posthogKey, posthogHost]);

  const run = useCallback(
    (fn: Queued) => {
      if (!posthogKey) return;
      if (ready.current) fn(ready.current);
      else if (queue.current.length < 100) queue.current.push(fn);
    },
    [posthogKey]
  );

  const value = useMemo<PostHogContextType>(
    () => ({
      posthog: instance,
      trackEvent: (eventName, properties) => run((ph) => ph.capture(eventName, properties)),
      identify: (userId, properties) => run((ph) => ph.identify(String(userId), properties)),
    }),
    [instance, run]
  );

  return <PostHogContext.Provider value={value}>{children}</PostHogContext.Provider>;
}

export function usePostHog() {
  return useContext(PostHogContext);
}
