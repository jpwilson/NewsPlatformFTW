// Where a reader was before they went to sign in, so signing in brings them back.
// Kept for this browser tab only; it survives the trip to Google.
const KEY = "np_return_path";

/** Call on every page change. The sign-in pages themselves are never remembered. */
export function rememberPage(path: string) {
  if (/^\/auth(-callback)?$/.test(path)) return;
  const rest = window.location.pathname === path ? window.location.search + window.location.hash : "";
  try {
    sessionStorage.setItem(KEY, path + rest);
  } catch {
    /* storage is blocked: signing in goes to the home page */
  }
}

/** A path on this site, "/" when none is known. */
export function returnPath(): string {
  try {
    const path = sessionStorage.getItem(KEY);
    if (path && /^\/(?![/\\])/.test(path)) return path;
  } catch {
    /* as above */
  }
  return "/";
}
