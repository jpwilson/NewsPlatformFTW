#!/usr/bin/env node
/**
 * The whole site on your machine with no production access: the real API
 * (api/index.ts, bundled as on Vercel) against the in-memory Supabase stub,
 * and Vite pointed at it.
 *
 *   npm run dev:offline                              snapshot seed (else synthetic 1,500), Vite on :5001
 *   npm run dev:offline -- --seed=synthetic:5000     deterministic synthetic site (also 50000)
 *   npm run dev:offline -- --seed=snapshot           public snapshot (npm run snapshot first)
 *   npm run dev:offline -- --user=demo               signed in as the seeded reader "demo"
 *   npm run dev:offline -- --no-fts                  no search_articles function (search engine "basic", as production today)
 *   npm run dev:offline -- --no-vite                 API only (for scripts and Playwright)
 *   npm run dev:offline -- --port=3999               API port (default 3999); the stub listens on port - 1
 *
 * What runs:
 *   - stub Supabase on 127.0.0.1:<port-1>: PostgREST, Auth, Storage, capped at
 *     1,000 rows a read like production; writes land in memory and are lost
 *     on exit. Photos it does not hold redirect to https://www.newsplatform.org/media/…
 *     (plain public GETs from the browser).
 *   - the API on http://localhost:<port>: every /api route, /sitemap.xml,
 *     /latest, /rss.xml; plus
 *       /__crawler/<path>   the crawler HTML (api/prerender-article.js) for
 *                           / (after `npm run build`), /articles/…, /channels, /channels/<id>, /topics, /topics/<slug>
 *       /api/__dev/login    (through Vite) signs the browser in as "demo"
 *       /api/__dev/logout   signs it out
 *   - Vite (`vite --mode production`) with NP_API_TARGET=http://localhost:<port>
 *     (local, so POSTs work) and VITE_SUPABASE_URL=<stub>, so the SPA's own
 *     Supabase client talks to the stub, never to production. VITE_* keys are
 *     overridden here, so whatever a local .env holds is not used for them.
 *
 * It warns when the browser sends Authorization to a public endpoint
 * (/api/feed, /api/home, /api/topics, /api/search): those must go through
 * publicFetch() so the CDN can share them.
 *
 * Ctrl+C stops everything.
 */

import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { spawn } from "node:child_process";
import { fileURLToPath, pathToFileURL } from "node:url";

import { startStubSupabase } from "./lib/stub-supabase.mjs";
import { loadApi } from "./lib/load-api.mjs";
import { DEMO, loadSnapshot, syntheticSeed, withDemoReader } from "./lib/seed-data.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const args = process.argv.slice(2);
const flag = (name) => args.includes(`--${name}`);
const opt = (name, dflt) => {
  const a = args.find((x) => x.startsWith(`--${name}=`));
  return a ? a.slice(name.length + 3) : dflt;
};

if (flag("help") || flag("h")) {
  const src = await import("node:fs").then((fs) => fs.readFileSync(fileURLToPath(import.meta.url), "utf8"));
  console.log(src.split("*/")[0].replace(/^#!.*\n\/\*\*?/, "").replace(/^ \* ?/gm, ""));
  process.exit(0);
}

const PORT = Number(opt("port", 3999));
const STUB_PORT = PORT - 1;
const seedOpt = opt("seed", "auto");
const user = opt("user", null);
const PUBLIC_PATHS = /^\/api\/(feed|home|topics|search)(\/|$|\?)/;

/* ---------------------------------------------------------------- seed */

let tables;
let seedLabel;
const synth = seedOpt.match(/^synthetic(?::(\d+))?$/);
if (synth) {
  const n = Number(synth[1] || 1500);
  tables = syntheticSeed(n, { supabaseUrl: `http://127.0.0.1:${STUB_PORT}` }).tables;
  seedLabel = `synthetic, ${n} articles`;
} else {
  const snap = loadSnapshot();
  if (snap) {
    tables = withDemoReader(snap.tables).tables;
    seedLabel = `snapshot of ${snap.source} taken ${snap.takenAt} (${snap.tables.articles.length} articles)`;
  } else if (seedOpt === "snapshot") {
    console.error("No snapshot yet: run `npm run snapshot` first, or use --seed=synthetic:1500.");
    process.exit(1);
  } else {
    tables = syntheticSeed(1500, { supabaseUrl: `http://127.0.0.1:${STUB_PORT}` }).tables;
    seedLabel = "synthetic, 1500 articles (no snapshot found; `npm run snapshot` takes one)";
  }
}

/* ---------------------------------------------------------- stub + API */

const stub = await startStubSupabase({
  tables,
  tokens: { [DEMO.token]: DEMO.uid },
  port: STUB_PORT,
  mediaFallback: "https://www.newsplatform.org/media/",
  quietLog: true,
  cors: true,
});
if (flag("no-fts")) stub.state.missingRpc = ["search_articles"];

const api = await loadApi({ supabaseUrl: stub.url });
// The crawler pages are a separate Vercel function; load it against the stub too.
const prerender = (await import(pathToFileURL(path.join(ROOT, "api", "prerender-article.js")).href)).default;
// loadApi keeps the API's verbose request logging out of the terminal
// (NP_TEST_VERBOSE=1 shows it); this script writes its own lines directly.
const log = (...a) => process.stdout.write(a.join(" ") + "\n");
const warn = (...a) => process.stderr.write(a.join(" ") + "\n");

/** Minimal Vercel-style req/res for api/prerender-article.js. */
async function crawlerPage(req, res, pagePath) {
  const vreq = { ...req, headers: { ...req.headers, "x-forwarded-proto": "http", "user-agent": req.headers["user-agent"] || "Googlebot/2.1" }, query: { path: pagePath, forcePrerender: "true" }, url: req.url };
  const vres = {
    setHeader: (k, v) => res.setHeader(k, v),
    status(code) {
      res.statusCode = code;
      return vres;
    },
    send(body) {
      res.end(body);
      return vres;
    },
    end(body) {
      res.end(body);
      return vres;
    },
  };
  await prerender(vreq, vres);
}

const SESSION_KEY = `sb-${new URL(stub.url).hostname.split(".")[0]}-auth-token`;
function loginPage() {
  const now = Math.floor(Date.now() / 1000);
  const session = {
    access_token: DEMO.token,
    token_type: "bearer",
    expires_in: 31536000,
    expires_at: now + 31536000,
    refresh_token: "offline-refresh",
    user: { id: DEMO.uid, aud: "authenticated", role: "authenticated", email: "demo@example.test", app_metadata: {}, user_metadata: { name: "Demo Reader" } },
  };
  return `<!doctype html><meta charset="utf-8"><title>Offline sign-in</title><p>Signing in as demo…</p><script>localStorage.setItem(${JSON.stringify(SESSION_KEY)}, ${JSON.stringify(JSON.stringify(session))});location.replace("/");</script>`;
}
const logoutPage = () =>
  `<!doctype html><meta charset="utf-8"><title>Offline sign-out</title><script>localStorage.removeItem(${JSON.stringify(SESSION_KEY)});location.replace("/");</script>`;

const warned = new Set();
const front = http.createServer(async (req, res) => {
  try {
    const u = new URL(req.url, "http://localhost");
    if (u.pathname === "/api/__dev/login") return res.writeHead(200, { "content-type": "text/html; charset=utf-8" }).end(loginPage());
    if (u.pathname === "/api/__dev/logout") return res.writeHead(200, { "content-type": "text/html; charset=utf-8" }).end(logoutPage());
    // The static homepage, which the crawler homepage (/__crawler/) reads over HTTP.
    if (u.pathname === "/home.html") {
      const file = path.join(ROOT, "dist", "public", "home.html");
      return fs.existsSync(file) ? res.writeHead(200, { "content-type": "text/html; charset=utf-8" }).end(fs.readFileSync(file)) : res.writeHead(404).end("run npm run build first");
    }
    if (u.pathname.startsWith("/__crawler/")) return await crawlerPage(req, res, u.pathname.slice("/__crawler".length));

    const headers = { ...req.headers };
    if (PUBLIC_PATHS.test(u.pathname) && headers.authorization) {
      const key = u.pathname.split("/").slice(0, 3).join("/");
      if (!warned.has(key)) {
        warned.add(key);
        warn(`⚠ ${req.method} ${u.pathname} was sent WITH Authorization. Public endpoints must use publicFetch() (no token) or the CDN cannot share them.`);
      }
    }
    if (user === "demo" && !headers.authorization && u.pathname.startsWith("/api/") && !PUBLIC_PATHS.test(u.pathname)) {
      headers.authorization = `Bearer ${DEMO.token}`;
    }
    const upstream = http.request(api.base + req.url, { method: req.method, headers }, (up) => {
      res.writeHead(up.statusCode || 502, up.headers);
      up.pipe(res);
    });
    upstream.on("error", (err) => res.writeHead(502).end(String(err)));
    req.pipe(upstream);
  } catch (err) {
    res.writeHead(500).end(String(err && err.stack));
  }
});
await new Promise((r, j) => front.once("error", j).listen(PORT, "127.0.0.1", r));
// Also answer on ::1 so http://localhost works whichever address it resolves to.
const front6 = http.createServer((req, res) => front.emit("request", req, res));
await new Promise((r) => front6.once("error", () => r()).listen(PORT, "::1", r));

log(`
NewsPlatform offline
  seed      ${seedLabel}
  stub      ${stub.url}  (Supabase stand-in, 1,000 rows a read)
  API       http://localhost:${PORT}   e.g. curl -s 'http://localhost:${PORT}/api/feed?limit=2'
  crawler   http://localhost:${PORT}/__crawler/topics   (/__crawler/articles/<id>/<slug>, /__crawler/channels/<id>)
  search    ${flag("no-fts") ? 'engine "basic" (search_articles hidden)' : 'engine "fts" (stub search_articles; --no-fts for basic)'}
  user      ${user === "demo" ? `private /api routes act as "demo" when no token is sent` : "anonymous (--user=demo to act as the seeded reader)"}
  sign in   open <site>/api/__dev/login (out: /api/__dev/logout)`);

/* ---------------------------------------------------------------- vite */

let vite = null;
if (!flag("no-vite")) {
  vite = spawn(process.platform === "win32" ? "npx.cmd" : "npx", ["vite", "--mode", "production"], {
    cwd: ROOT,
    stdio: "inherit",
    detached: true, // own process group, so shutdown stops npx and vite together
    env: {
      ...process.env,
      NP_API_TARGET: `http://localhost:${PORT}`,
      VITE_SUPABASE_URL: stub.url,
      VITE_SUPABASE_ANON_KEY: "offline-anon-key",
      VITE_POSTHOG_KEY: "",
      VITE_POSTHOG_HOST: "",
      VITE_MAPBOX_TOKEN: "",
      NODE_ENV: "development",
    },
  });
  log(`  site      Vite prints its URL below (http://localhost:5001 unless that port is taken)\n`);
  vite.on("exit", (code) => {
    log(`Vite exited (${code}); stopping.`);
    shutdown(code || 0);
  });
} else {
  log("  site      (no Vite: --no-vite)\n");
}

let stopping = false;
async function shutdown(code = 0) {
  if (stopping) return;
  stopping = true;
  if (vite && vite.exitCode === null) {
    try {
      process.kill(-vite.pid, "SIGTERM");
    } catch {
      vite.kill("SIGTERM");
    }
  }
  // Never hang on keep-alive sockets: close them, and exit after 2 s regardless.
  setTimeout(() => process.exit(code), 2000).unref();
  for (const srv of [front, front6]) srv.closeAllConnections?.();
  await Promise.allSettled([new Promise((r) => front.close(r)), new Promise((r) => front6.close(r)), api.close(), stub.close()]);
  process.exit(code);
}
process.on("SIGINT", () => shutdown(0));
process.on("SIGTERM", () => shutdown(0));
