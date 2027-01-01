/**
 * The console api/index.ts writes to. Logs say what happened, never who:
 * emails, IP addresses, tokens, API keys and preview links are masked in
 * every line, an error is reduced to its code and message, and any other
 * object to the names of its fields.
 *
 * Plain ESM, no npm imports.
 */

const MASKS = [
  [/[^\s@"'<>()=,;:]+@[^\s@"'<>()=,;:]+\.[a-z]{2,}/gi, "[email]"],
  [/\beyJ[\w-]+(?:\.[\w-]+)*/g, "[token]"],
  [/\bBearer\s+\S+/gi, "Bearer [token]"],
  [/\bnk_[0-9a-z]+/gi, "[api key]"],
  [/([?&]preview=)[^\s&"']+/gi, "$1[hidden]"],
  [/\b\d{1,3}(?:\.\d{1,3}){3}\b/g, "[ip]"],
  [/\b(?:[0-9a-f]{1,4}:){4,7}[0-9a-f]{0,4}\b/gi, "[ip]"],
];

export function maskText(text) {
  return MASKS.reduce((s, [re, to]) => s.replace(re, to), String(text));
}

function describe(value) {
  if (value === null || typeof value !== "object") return typeof value === "string" ? maskText(value) : value;
  if (value instanceof Error || typeof value.message === "string") {
    const at = value instanceof Error && value.stack ? value.stack.split("\n").find((l) => /^\s+at /.test(l)) : "";
    return maskText([value.code, value.message, at && at.trim()].filter(Boolean).join(" "));
  }
  if (Array.isArray(value)) return `[${value.length} items]`;
  return `{${Object.keys(value).join(", ")}}`;
}

const line = (method) => (...args) => globalThis.console[method](...args.map(describe));

export const safeConsole = { log: line("log"), info: line("info"), warn: line("warn"), error: line("error") };

/** One line per request: method, path (no query), status and duration. */
export function logRequest(req, res) {
  const started = Date.now();
  const path = String(req.url || "").split("?")[0];
  res.on("finish", () => {
    globalThis.console.log(`${req.method} ${maskText(path)} ${res.statusCode} ${Date.now() - started}ms`);
  });
}
