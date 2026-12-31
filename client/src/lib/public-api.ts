/**
 * Requests to the public, CDN-cached endpoints (docs/feed-api.md): never with a login
 * token, because Vercel does not serve a cached copy to a request that carries one.
 * The reader's own data (reactions, subscriptions) comes from separate private calls.
 */

export type Params = Record<string, string | number | boolean | null | undefined | readonly (string | number)[]>;

/**
 * A stable URL for a path and parameters: keys sorted, empty values left out, lists
 * joined with commas. The same view always gives the same string, so it is a good
 * cache key for the browser, the CDN and react-query alike.
 */
export function publicUrl(path: string, params: Params = {}): string {
  const parts: string[] = [];
  for (const key of Object.keys(params).sort()) {
    const raw = params[key];
    if (raw === undefined || raw === null || raw === "" || raw === false) continue;
    const value = Array.isArray(raw) ? raw.join(",") : String(raw);
    if (!value) continue;
    parts.push(`${encodeURIComponent(key)}=${encodeURIComponent(value).replace(/%2C/g, ",")}`);
  }
  return parts.length ? `${path}?${parts.join("&")}` : path;
}

export class ApiError extends Error {
  constructor(
    public status: number,
    public code: string | null,
    message: string
  ) {
    super(message);
  }
}

declare global {
  interface Window {
    /** Requests started by the inline script in index.html before the app loads. */
    __npBoot?: Record<string, Promise<unknown> | undefined>;
  }
}

/** Takes a response the boot script already started for exactly this URL (once). */
function takeBoot<T>(url: string): Promise<T | null> | null {
  const boot = typeof window !== "undefined" ? window.__npBoot : undefined;
  const p = boot?.[url];
  if (!p) return null;
  delete boot![url];
  return p as Promise<T | null>;
}

/** GET a public endpoint as JSON, with no Authorization header. */
export async function publicFetch<T>(url: string, init: { signal?: AbortSignal } = {}): Promise<T> {
  const booted = takeBoot<T>(url);
  if (booted) {
    const data = await booted.catch(() => null);
    if (data) return data;
  }
  const res = await fetch(url, { signal: init.signal, headers: { Accept: "application/json" } });
  if (!res.ok) {
    let code: string | null = null;
    let message = `Request failed (${res.status})`;
    try {
      const body = await res.json();
      code = body?.code ?? null;
      message = body?.error || message;
    } catch {
      /* not JSON */
    }
    throw new ApiError(res.status, code, message);
  }
  return res.json() as Promise<T>;
}
