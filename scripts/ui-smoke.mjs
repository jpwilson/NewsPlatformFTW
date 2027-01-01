#!/usr/bin/env node
/**
 * UI smoke test against the offline stack (`npm run dev:offline`), at 390x844 (phone)
 * and 1440x900 (desktop). Checks the reader flows of round 2 and saves screenshots for a
 * person to look at.
 *
 *   node scripts/ui-smoke.mjs                         starts dev:offline itself, stops it after
 *   node scripts/ui-smoke.mjs --url=http://localhost:5001   uses a site that is already running
 *   node scripts/ui-smoke.mjs --only=counting         only the flows whose name contains this
 *   node scripts/ui-smoke.mjs --shots=<dir>           where screenshots go
 *                                                     (default: $NP_SHOTS_DIR or node_modules/.cache/np-shots/round2)
 *
 * Needs Playwright's Chromium (`npx playwright install chromium`); without it the script
 * says so and exits 0, so it never blocks a machine that cannot run a browser.
 * Never talks to production: the site is the offline stack (stub database, writes in memory).
 */
import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..");
const arg = (name) => process.argv.find((a) => a.startsWith(`--${name}=`))?.split("=").slice(1).join("=");
const shotsDir = path.resolve(arg("shots") || process.env.NP_SHOTS_DIR || path.join(root, "node_modules", ".cache", "np-shots", "round2"));

let chromium;
try {
  ({ chromium } = await import("playwright"));
} catch {
  console.log("ui-smoke: skipped (playwright is not installed).");
  process.exit(0);
}

/* ------------------------------------------------------------------ the site */

let server = null;
async function startOffline() {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [path.join(root, "scripts", "dev-offline.mjs"), "--port=3899"], {
      cwd: root,
      detached: true,
      stdio: ["ignore", "pipe", "pipe"],
      env: { ...process.env, FORCE_COLOR: "0", NO_COLOR: "1" },
    });
    server = child;
    let out = "";
    const timer = setTimeout(() => reject(new Error(`dev:offline did not start in 60 s:\n${out}`)), 60_000);
    const onData = (d) => {
      out += d.toString().replace(/\x1b\[[0-9;]*m/g, "");
      const m = out.match(/Local:\s+(http:\/\/\S+?)\/?\s/);
      if (m) {
        clearTimeout(timer);
        resolve(m[1].replace(/\/$/, ""));
      }
    };
    child.stdout.on("data", onData);
    child.stderr.on("data", onData);
    child.on("exit", (code) => reject(new Error(`dev:offline exited (${code}):\n${out}`)));
  });
}
function stopOffline() {
  if (!server) return;
  try {
    process.kill(-server.pid, "SIGTERM");
  } catch {
    /* already gone */
  }
}
process.on("exit", stopOffline);
process.on("SIGINT", () => process.exit(130));

const base = arg("url") || (await startOffline());

/* ------------------------------------------------------------------ helpers */

let browser;
try {
  browser = await chromium.launch().catch(() => chromium.launch({ channel: "chrome" }));
} catch (err) {
  console.log(`ui-smoke: skipped (Chromium is not available: ${String(err.message).split("\n")[0]}).`);
  process.exit(0);
}
fs.mkdirSync(shotsDir, { recursive: true });

const results = [];
const failures = [];
const notes = [];
function check(name, ok, detail = "") {
  results.push({ name, ok, detail });
  if (!ok) failures.push(`${name}${detail ? `: ${detail}` : ""}`);
  console.log(`  ${ok ? "ok  " : "FAIL"} ${name}${detail ? ` (${detail})` : ""}`);
}
const checkAs = (tag) => (name, ok, detail) => check(`${tag}: ${name}`, ok, detail);
const shot = async (page, name, opts = {}) => {
  const file = path.join(shotsDir, `${name}.png`);
  await page.screenshot({ path: file, ...opts });
  return file;
};
const settle = (page, ms = 600) => page.waitForLoadState("networkidle").catch(() => {}).then(() => page.waitForTimeout(ms));
const cardIds = (page) => page.locator("[data-card-id]").evaluateAll((els) => els.map((e) => e.getAttribute("data-card-id")));

async function newPage(vp, { dark = false, warm = true } = {}) {
  const context = await browser.newContext({
    viewport: vp,
    deviceScaleFactor: 2,
    colorScheme: dark ? "dark" : "light",
    reducedMotion: "reduce",
  });
  if (dark) await context.addInitScript(() => localStorage.setItem("newsPlatform-theme", "dark"));
  // Hide the market ticker's moving parts from screenshots only by waiting; nothing is stubbed.
  const page = await context.newPage();
  const errors = [];
  const authOnPublic = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("request", (r) => {
    const u = new URL(r.url());
    if (/^\/api\/(feed|home|topics|search)/.test(u.pathname) && r.headers().authorization) authOnPublic.push(u.pathname);
  });
  if (warm) {
    await page.goto(base + "/", { waitUntil: "domcontentloaded" });
  }
  return { page, context, errors, authOnPublic };
}

/** Signs the browser in as the offline "demo" reader and waits until the app knows it. */
async function signIn(page) {
  const user = page.waitForResponse((r) => r.url().endsWith("/api/user") && r.ok(), { timeout: 20_000 }).catch(() => null);
  await page.goto(base + "/api/__dev/login", { waitUntil: "domcontentloaded" });
  await page.waitForURL((u) => u.pathname === "/");
  if (!(await user)) throw new Error("ui-smoke: the offline sign-in did not reach the app (/api/user never answered 200)");
  await page.waitForTimeout(500);
}

/* ------------------------------------------------------------------ the run */

const viewports = [
  { tag: "phone", vp: { width: 390, height: 844 } },
  { tag: "desktop", vp: { width: 1440, height: 900 } },
];

let searchAvailable = true;
let searchFor = "black friday";
{
  const r = await fetch(`${base}/api/search?q=news&limit=1`).catch(() => null);
  searchAvailable = !!r && r.ok && (r.headers.get("content-type") || "").includes("json");
  // A phrase the data has: a snapshot of the live site has Black Friday stories,
  // the synthetic seed has elections.
  const found = searchAvailable ? await fetch(`${base}/api/search?q=${encodeURIComponent(searchFor)}&limit=1`).then((x) => x.json()).catch(() => null) : null;
  if (searchAvailable && !found?.articles?.items?.length) searchFor = "election";
  if (!searchAvailable) notes.push("GET /api/search is not available on this server yet: search checks are skipped, screenshots still taken.");
}

// New Article opened directly, with the channel list slow: it must wait for the list,
// not send a writer who has a channel to Create Channel.
async function newArticle() {
  const { page, context } = await newPage(viewports[1].vp);
  await signIn(page);
  await page.route("**/api/user/channels*", async (r) => {
    await new Promise((ok) => setTimeout(ok, 1500));
    await r.continue();
  });
  await page.goto(base + "/articles/new", { waitUntil: "domcontentloaded" });
  const opened = await page.getByRole("heading", { name: "Create Article" }).waitFor({ timeout: 15_000 }).then(() => true, () => false);
  check("new article: opens the editor when the channel list is slow", opened && new URL(page.url()).pathname === "/articles/new", page.url());
  await context.close();
}

// A page that a script opens is not a visit; one with a person in front of it is.
async function countsPeople() {
  const check = checkAs("counting");
  const open = async (path, { scripted = false } = {}) => {
    const { page, context } = await newPage(viewports[1].vp, { warm: false });
    // Playwright's browser says it is scripted, and then never counts; the "people" here do not.
    if (!scripted) await context.addInitScript(() => Object.defineProperty(Navigator.prototype, "webdriver", { get: () => false }));
    await context.addInitScript(() => {
      const send = navigator.sendBeacon.bind(navigator);
      window.beacons = [];
      navigator.sendBeacon = (url, body) => (body.text().then((t) => window.beacons.push(t)), send(url, body));
    });
    const sent = [];
    page.on("request", (r) => r.method() === "POST" && /^\/api\/(t|articles\/[^/]+\/view)$/.test(new URL(r.url()).pathname) && sent.push(new URL(r.url()).pathname));
    await page.goto(base + path, { waitUntil: "domcontentloaded" });
    return { page, context, sent };
  };
  const home = await open("/");
  await home.page.locator("[data-card-id]").first().waitFor({ timeout: 20_000 });
  const href = await home.page.locator("[data-card-id] h2 a").first().getAttribute("href");
  const [moved, stayed, scripted] = await Promise.all([open(href), open(href), open(href, { scripted: true })]);
  await Promise.all([moved, stayed, scripted].map((v) => v.page.getByRole("button", { name: /Listen to this story/ }).waitFor({ timeout: 20_000 })));
  await moved.page.waitForTimeout(1500);
  check("nothing is counted on load", moved.sent.length === 0 && home.sent.length === 0, [...home.sent, ...moved.sent].join(", "));
  await Promise.all([moved, home, scripted].map((v) => v.page.mouse.move(300, 300)));
  await moved.page.waitForTimeout(800);
  check("the first mouse move counts the article once, and the front page", moved.sent.filter((p) => p.endsWith("/view")).length === 1 && home.sent.join() === "/api/t", [...home.sent, ...moved.sent].join(", "));
  // Back, not the logo: the logo loads a new page, where window.beacons starts empty.
  await home.page.locator("[data-card-id] h2 a").first().click();
  await home.page.getByRole("button", { name: /Listen to this story/ }).waitFor({ timeout: 20_000 });
  await home.page.waitForTimeout(1500);
  await home.page.goBack();
  await home.page.waitForTimeout(300);
  const left = (await home.page.evaluate(() => window.beacons)).map((t) => JSON.parse(t));
  check("leaving an article sends the time spent on it", left.length === 1 && left[0].kind === "read" && left[0].engagedMs >= 1000 && left[0].scrollPct > 0, JSON.stringify(left));
  await stayed.page.waitForTimeout(9_000);
  check("so does staying 10 seconds", stayed.sent.filter((p) => p.endsWith("/view")).length === 1, stayed.sent.join(", "));
  check("a browser that says it is scripted never counts", scripted.sent.length === 0, scripted.sent.join(", "));
  await Promise.all([home, moved, stayed, scripted].map((v) => v.context.close()));
}

/** A signed-out reader's page; close() also checks what must hold on every page. */
async function readerPage(check, vp) {
  const { page, context, errors, authOnPublic } = await newPage(vp);
  const close = async () => {
    check("no page errors", errors.length === 0, errors.slice(0, 3).join(" | "));
    check("public endpoints called without a token", authOnPublic.length === 0, authOnPublic.slice(0, 3).join(", "));
    await context.close();
  };
  return { page, close };
}

async function homeFlow({ tag, vp }) {
  const check = checkAs(`${tag}, home`);
  const { page, close } = await readerPage(check, vp);

  // 1. Home, first screen.
  await page.goto(base + "/", { waitUntil: "domcontentloaded" });
  await page.locator("[data-card-id]").first().waitFor({ timeout: 20_000 });
  await settle(page, 1200);
  const eager = await page.locator('main img[loading="eager"]').count();
  const lazyImgs = await page.locator('main img[loading="lazy"]').count();
  check("home: one eager image (the lead), the rest lazy", eager <= 1 && lazyImgs > 0, `eager ${eager}, lazy ${lazyImgs}`);
  check("home: Sort and Filter controls are labelled", (await page.getByRole("button", { name: /^Sort:/ }).count()) === 1 && (await page.getByRole("button", { name: /^Filter/ }).count()) === 1);
  check(
    tag === "phone" ? "home: magnifier search button" : "home: 'Search stories' field",
    (await page.getByRole("button", { name: "Search stories" }).count()) >= 1
  );
  await shot(page, `home-first-${tag}`);

  // 2. Three pages by scrolling, then the button.
  for (let i = 0; i < 40; i++) {
    const n = (await cardIds(page)).length;
    if (n >= 72 || (await page.getByRole("button", { name: "Load more stories" }).count())) break;
    await page.mouse.wheel(0, 3000);
    await page.waitForTimeout(350);
  }
  await settle(page, 500);
  const ids = await cardIds(page);
  const more = page.getByRole("button", { name: "Load more stories" });
  check("home: scrolling loads three pages, each story once", ids.length >= 48 && new Set(ids).size === ids.length, `${ids.length} cards, ${new Set(ids).size} unique`);
  check("home: then a 'Load more stories' button (footer reachable)", (await more.count()) === 1);
  await more.scrollIntoViewIfNeeded().catch(() => {});
  await page.waitForTimeout(300);
  await shot(page, `home-scrolled-${tag}`);

  // 3. Open a story deep in the list, then Back lands in the same place.
  const target = page.locator("[data-card-id]").nth(Math.min(40, ids.length - 1));
  await target.scrollIntoViewIfNeeded();
  await page.waitForTimeout(300);
  const yBefore = await page.evaluate(() => Math.round(scrollY));
  await target.locator("h2 a, h3 a").first().click();
  await page.waitForURL(/\/articles\//, { timeout: 10_000 });
  await page.waitForTimeout(800);
  const yArticle = await page.evaluate(() => Math.round(scrollY));
  check("article opens at the top", yArticle < 50, `scrollY ${yArticle}`);
  await page.goBack();
  await page.waitForTimeout(1600);
  const yAfter = await page.evaluate(() => Math.round(scrollY));
  check("Back restores the scroll position", Math.abs(yAfter - yBefore) <= 8, `before ${yBefore}, after ${yAfter}`);

  await close();
}

async function browseFlow({ tag, vp }) {
  const check = checkAs(`${tag}, browsing`);
  const { page, close } = await readerPage(check, vp);

  // 4. Sort and filter through the UI; state lands in the URL.
  await page.goto(base + "/", { waitUntil: "domcontentloaded" });
  await page.locator("[data-card-id]").first().waitFor();
  await page.getByRole("button", { name: /^Sort:/ }).click();
  await page.getByRole("menuitemradio", { name: "Most read" }).click();
  await page.waitForURL(/sort=views/);
  await page.keyboard.press("Escape").catch(() => {});
  await page.getByRole("button", { name: /^Filter/ }).click();
  const firstTopic = page.locator('[role="dialog"] label').filter({ has: page.locator('button[role="checkbox"]') }).first();
  await firstTopic.waitFor({ timeout: 10_000 });
  await firstTopic.click();
  await page.waitForURL(/topics=/);
  await page.keyboard.press("Escape");
  await settle(page, 800);
  const url = page.url();
  check("filter and sort are in the URL", /sort=views/.test(url) && /topics=/.test(url), url.replace(base, ""));
  check("filtered view shows its count", /stor(y|ies)/.test(await page.locator("main h1 + p").innerText()));
  const viewsOrder = await page.locator("[data-card-id]").count();
  check("filtered view has stories", viewsOrder > 0, `${viewsOrder} cards`);
  await page.evaluate(() => scrollTo(0, 0));
  await shot(page, `home-filtered-sorted-${tag}`);
  await page.goBack();
  await page.waitForTimeout(600);
  check("Back undoes the last filter", !/topics=/.test(page.url()) && /sort=views/.test(page.url()));

  // 5. Ribbon item is a link to a topic page.
  await page.goto(base + "/", { waitUntil: "domcontentloaded" });
  const ribbonLink = page.locator('nav[aria-label="Sections"] a[href^="/topics/"]').first();
  await ribbonLink.waitFor();
  const ribbonHref = await ribbonLink.getAttribute("href");
  await ribbonLink.click();
  await page.waitForURL((u) => u.pathname === ribbonHref);
  await page.locator("main h1").waitFor();
  check("ribbon opens a topic page", (await page.locator(`nav[aria-label="Sections"] a[aria-current="page"]`).getAttribute("href")) === ribbonHref, ribbonHref);

  // 6. Topic page.
  await page.goto(base + "/topics/technology", { waitUntil: "domcontentloaded" });
  await page.locator("[data-card-id]").first().waitFor({ timeout: 15_000 });
  await settle(page);
  check("topic page: heading and stories", (await page.locator("main h1").innerText()).length > 0 && (await page.locator("[data-card-id]").count()) > 0);
  await shot(page, `topic-${tag}`);

  // 7. Topics index.
  await page.goto(base + "/topics", { waitUntil: "domcontentloaded" });
  await page.locator('main section a[href^="/topics/"]').first().waitFor();
  await settle(page);
  check("topics index lists topics", (await page.locator('main a[href^="/topics/"]').count()) > 5);
  await shot(page, `topics-index-${tag}`);

  // 8. Channel page.
  await page.goto(base + "/channels/4", { waitUntil: "domcontentloaded" });
  await page.locator("[data-card-id]").first().waitFor({ timeout: 15_000 });
  await settle(page);
  check("channel page: stories from the feed", (await page.locator("[data-card-id]").count()) > 0);
  await shot(page, `channel-${tag}`);

  await close();
}

async function searchFlow({ tag, vp }) {
  const check = checkAs(`${tag}, search`);
  const { page, close } = await readerPage(check, vp);

  // 9. Search: dialog by keyboard, then the results page.
  await page.goto(base + "/", { waitUntil: "domcontentloaded" });
  await page.locator("[data-card-id]").first().waitFor();
  await page.keyboard.press("/");
  const input = page.getByRole("combobox").or(page.locator('[cmdk-input]')).first();
  await input.waitFor({ timeout: 10_000 });
  check("'/' opens search with the field focused", await input.evaluate((el) => el === document.activeElement));
  await page.keyboard.type(searchFor, { delay: 30 });
  await page.waitForTimeout(1500);
  if (searchAvailable) {
    check("search dialog shows stories", (await page.locator('[cmdk-item][data-value^="story:"]').count()) > 0);
  }
  await shot(page, `search-dialog-${tag}`);
  await page.keyboard.press("Enter");
  await page.waitForURL(/\/search\?q=/, { timeout: 10_000 });
  await page.waitForTimeout(1500);
  if (searchAvailable) {
    check("search page: results with highlights", (await page.locator("main article").count()) > 0 && (await page.locator("main mark").count()) > 0);
  }
  await shot(page, `search-page-${tag}`);
  await page.keyboard.press(process.platform === "darwin" ? "Meta+k" : "Control+k");
  const opened = await page
    .locator("[cmdk-input]")
    .waitFor({ state: "visible", timeout: 5000 })
    .then(() => true)
    .catch(() => false);
  check("Cmd/Ctrl+K opens search", opened);
  await page.waitForTimeout(300);
  await page.keyboard.press("Escape");
  const closed = await page
    .locator("[cmdk-input]")
    .waitFor({ state: "hidden", timeout: 3000 })
    .then(() => true)
    .catch(() => false);
  check("Esc closes search", closed);

  await close();
}

async function listenFlow({ tag, vp }) {
  const check = checkAs(`${tag}, listening`);
  const { page, close } = await readerPage(check, vp);

  // 10. Article: Listen opens the player (speech or the no-voice note), never by itself.
  await page.goto(base + "/", { waitUntil: "domcontentloaded" });
  await page.locator("[data-card-id]").first().waitFor();
  const href = await page.locator("[data-card-id] h2 a").first().getAttribute("href");
  await page.goto(base + href, { waitUntil: "domcontentloaded" });
  const listen = page.getByRole("button", { name: /Listen to this story/ });
  await listen.waitFor({ timeout: 15_000 });
  await settle(page);
  check("Listen does not auto-play", (await page.locator('[role="region"][aria-label="Listen to this story"]').count()) === 0);
  await listen.click();
  const player = page.locator('[role="region"][aria-label="Listen to this story"]');
  await player.waitFor();
  await page.waitForTimeout(2500);
  const playerText = await player.innerText();
  check("Listen opens the player", /Listening|Paused|Starting|No reading voice/.test(playerText), playerText.split("\n")[0]);
  await shot(page, `article-listen-${tag}`);
  await page.getByRole("button", { name: "Close the player and stop listening" }).click();
  check("player closes", (await player.count()) === 0);

  await close();
}

async function darkFlow({ tag, vp }) {
  const check = checkAs(`${tag}, dark`);
  // 11. Dark mode: home and search. (Dark mode is a signed-in feature of the site: the
  // theme toggle is only offered to signed-in readers, so the offline demo reader is used.)
  const dark = await newPage(vp, { dark: true, warm: false });
  await signIn(dark.page);
  await dark.page.locator("[data-card-id]").first().waitFor();
  await settle(dark.page, 1000);
  check("dark mode is applied", await dark.page.evaluate(() => document.documentElement.classList.contains("dark")));
  await shot(dark.page, `home-dark-${tag}`);
  await dark.page.keyboard.press("/");
  await dark.page.locator("[cmdk-input]").waitFor();
  await dark.page.keyboard.type(searchFor, { delay: 30 });
  await dark.page.waitForTimeout(1500);
  await shot(dark.page, `search-dark-${tag}`);
  await dark.context.close();
}

// The offline reader changes their username, on a phone and on a desktop. One flow,
// because both are the same account; the first name is put back at the end.
async function usernameFlow() {
  const first = "demo";
  for (const { tag, vp } of viewports) {
    const check = checkAs(`${tag}, username`);
    const { page, context, errors } = await newPage(vp, { warm: false });
    await signIn(page);
    const go = (to) => page.evaluate((p) => window.history.pushState(null, "", p), to);
    const heading = (name) => page.getByRole("heading", { level: 1, name, exact: true }).waitFor({ timeout: 15_000 }).then(() => true, () => false);
    const change = page.getByRole("button", { name: "Change username" });
    const input = page.getByLabel("New username");
    const save = async (name) => {
      await input.fill(name);
      await page.getByRole("button", { name: "Save username" }).click();
    };
    const refused = async (name, text) => {
      await save(name);
      return page.getByRole("alert").filter({ hasText: text }).waitFor({ timeout: 10_000 }).then(() => true, () => false);
    };

    await go("/profile");
    await change.click();
    check("a taken name is refused with the reason", await refused("Writer2", "That username is taken"));
    await shot(page, `username-taken-${tag}`);
    check("a reserved name is refused with the reason", await refused("support", "That username is reserved"));
    check("an invalid name is refused with the reason", await refused("a b", "Username must be 3 to 30 characters"));
    await save("user_0a1b2c3d");
    check("the profile shows the new name", await heading("user_0a1b2c3d"));
    check("a name picked by the site invites a change", await page.getByText("Readers see user_0a1b2c3d on your comments").isVisible());
    await settle(page);
    await shot(page, `username-default-${tag}`);
    const box = await change.locator("..").boundingBox();
    check("the control fits the screen", !!box && box.x >= 0 && box.x + box.width <= vp.width);

    await go("/users/user_0a1b2c3d");
    await change.click();
    await save("Demo.Reader");
    check("the profile address follows the name", (await heading("Demo.Reader")) && new URL(page.url()).pathname === "/users/Demo.Reader", page.url());
    check("the invitation is gone", (await page.getByText("was picked for you").count()) === 0);
    await settle(page);
    await shot(page, `username-changed-${tag}`);
    await go("/users/writer2");
    check("not offered on someone else's profile", (await heading("writer2")) && (await change.count()) === 0);

    await go("/profile");
    await change.click();
    await save(first);
    check("the signed-in user is refreshed", await heading(first));
    check("no page errors", errors.length === 0, errors.slice(0, 3).join(" | "));
    await context.close();
  }
}

// 12. Signed in (offline "demo" reader): a like from a card survives a reload.
async function signedInFlow() {
  const { page, context, errors, authOnPublic } = await newPage({ width: 1440, height: 900 }, { warm: false });
  await signIn(page);
  await page.locator("[data-card-id]").first().waitFor();
  for (let i = 0; i < 6 && !(await page.locator('button[aria-pressed][aria-label*="this story"]').count()); i++) {
    await page.mouse.wheel(0, 2000);
    await page.waitForTimeout(400);
  }
  const like = page.locator('button[aria-pressed][aria-label*="this story"]').first();
  const card = await like.evaluate((el) => el.closest("[data-card-id]")?.getAttribute("data-card-id"));
  const was = (await like.getAttribute("aria-pressed")) === "true";
  await like.click();
  await page.waitForTimeout(1200);
  const sel = `[data-card-id="${card}"] button[aria-pressed][aria-label*="this story"]`;
  check("like from a card toggles", ((await page.locator(sel).getAttribute("aria-pressed")) === "true") !== was);
  await page.reload({ waitUntil: "domcontentloaded" });
  await page.locator("[data-card-id]").first().waitFor();
  for (let i = 0; i < 8 && !(await page.locator(sel).count()); i++) {
    await page.mouse.wheel(0, 2500);
    await page.waitForTimeout(400);
  }
  check("the like survives a reload", ((await page.locator(sel).getAttribute("aria-pressed").catch(() => null)) === "true") !== was);
  // Put it back as it was (in-memory stub, but keep runs repeatable).
  await page.locator(sel).click().catch(() => {});
  await page.waitForTimeout(800);
  check("signed in: public endpoints still called without a token", authOnPublic.length === 0, authOnPublic.slice(0, 3).join(", "));
  check("signed in: no page errors", errors.length === 0, errors.slice(0, 3).join(" | "));
  await context.close();
}

// 13. Plans, trials and limits, signed in. The plan endpoints are answered here, so every
// state can be shown whatever the server and today's date say.
const FREE = { channels: 1, articles: 10, api: false };
const planState = (over = {}) => ({
  plan: "free", source: "none", endsAt: null, limits: FREE, usage: { channels: 1, articles: 4 },
  activeChannelId: null, activeChannelChosen: false, trialUsed: false, exempt: false,
  limitsStartAt: "2027-02-01T06:00:00Z", limitsActive: true, ...over,
});
const FULL = { usage: { channels: 1, articles: 10 } };
const TRIAL = { plan: "pro", source: "trial", trialUsed: true, limits: { channels: 5, articles: null, api: true }, endsAt: "2027-02-15T06:00:00Z" };

async function plansFlow({ tag, vp }) {
  const check = checkAs(`${tag}, plans`);
  const { page, context, errors } = await newPage(vp, { warm: false });
  let state = planState();
  await page.route("**/api/user/plan", (r) => (state ? r.fulfill({ json: state }) : r.fulfill({ status: 500, json: { error: "down" } })));
  const notice = page.locator("[data-plan-notice]");
  /** Opens a page on a given day with a given plan, and answers with the notice's words ("" for none). */
  const open = async (path, day, next) => {
    state = next;
    await page.clock.setFixedTime(new Date(`${day}T18:00:00Z`));
    const answered = page.waitForResponse((r) => r.url().endsWith("/api/user/plan"), { timeout: 20_000 });
    await page.goto(base + path, { waitUntil: "domcontentloaded" });
    await answered;
    await settle(page);
    return (await notice.count()) ? (await notice.innerText()).replace(/\s+/g, " ") : "";
  };
  await page.clock.setFixedTime(new Date("2027-01-01T18:00:00Z"));
  await signIn(page);

  // The notice: which message on which day.
  const soon = planState({ limitsActive: false });
  check("no word of the limits before 2 January", (await open("/", "2027-01-01", soon)) === "");
  check("then: when they start", /From 1 February 2027/.test(await open("/", "2027-01-02", soon)));
  check("a trial says when it ends", /ends in 10 days, on 15 February 2027/.test(await open("/", "2027-02-05", planState(TRIAL))));
  await page.getByRole("button", { name: "Dismiss this message" }).click();
  check("a dismissed message stays away", (await open("/", "2027-02-05", planState(TRIAL))) === "");
  check("the last days have a message of their own", /ends in 2 days/.test(await open("/", "2027-02-13", planState(TRIAL))));
  await shot(page, `plan-trial-last-days-${tag}`);
  check("after the trial: back on Free", /back on Free/.test(await open("/", "2027-02-20", planState({ trialUsed: true }))));
  check("nothing for an account that is never limited", (await open("/", "2027-02-05", planState({ exempt: true }))) === "");
  check("nothing when the plan cannot be read", (await open("/channels/new", "2027-02-05", null)) === "" && (await page.getByRole("button", { name: "Create Channel", exact: true }).isEnabled()));

  // A trial chosen on the pricing page starts with a click, never by itself.
  const started = [];
  await page.route("**/api/user/trial", (r) => {
    started.push(r.request().postDataJSON());
    state = planState(TRIAL);
    return r.fulfill({ status: 201, json: { state } });
  });
  const savedChoice = () => page.evaluate(() => localStorage.getItem("np_trial_choice"));
  await page.evaluate(() => localStorage.setItem("np_trial_choice", JSON.stringify({ plan: "pro", weeks: 2 })));
  const offer = await open("/", "2027-02-01", planState({ usage: { channels: 0, articles: 0 } }));
  check("a saved trial choice is offered, not started", /You chose a 2-week Pro trial/.test(offer) && started.length === 0, offer);
  await notice.getByRole("button", { name: "Start my 2-week Pro trial" }).click();
  await page.waitForTimeout(500);
  check("one click starts it and forgets the choice", JSON.stringify(started) === '[{"plan":"pro","weeks":2}]' && (await savedChoice()) === null, JSON.stringify(started));
  await page.evaluate(() => localStorage.setItem("np_trial_choice", JSON.stringify({ plan: "pro", weeks: 2 })));
  await open("/profile", "2027-02-05", planState({ trialUsed: true }));
  check("a choice that is no longer possible is forgotten", (await savedChoice()) === null);
  await page.getByRole("heading", { name: "Your plan: Free" }).waitFor();
  await shot(page, `plan-profile-${tag}`);

  // Publishing over the limit: said early, and nothing written is lost.
  const posts = [];
  await page.route(/\/api\/articles$/, (r) => {
    posts.push(r.request().postDataJSON());
    return posts.length === 1
      ? r.fulfill({ status: 403, json: { error: "The sentence from the server.", code: "plan_article_limit" } })
      : r.fulfill({ status: 201, json: { id: 1 } });
  });
  await open("/articles/new", "2027-02-05", planState(FULL));
  check("the editor says early that publishing would be refused", (await page.getByText("You have 10 articles published. Your plan allows 10 at one time.").count()) === 1);
  await page.getByPlaceholder("Article title").fill("Kept story");
  await page.locator(".ProseMirror").first().click();
  await page.keyboard.type("Every word of it.");
  await page.getByRole("button", { name: "Publish", exact: true }).click();
  const dialog = page.getByRole("alertdialog");
  await dialog.waitFor();
  check("a refusal shows the server's sentence", (await dialog.innerText()).includes("The sentence from the server."));
  await page.waitForTimeout(500);
  await shot(page, `plan-refused-${tag}`);
  await dialog.getByRole("button", { name: "Save as draft" }).click();
  await page.waitForTimeout(2500); // the editor opens what it saved, after 1.5 s
  check(
    "and saves the same story as a draft",
    posts.length === 2 && posts[1].published === false && posts[1].status === "draft" && posts[1].title === posts[0].title && posts[1].content === posts[0].content && posts[1].content.includes("Every word of it."),
    JSON.stringify(posts.map((p) => [p.published, p.status, p.content]))
  );

  // The owner's own story: unpublishing asks first when it could not be published again.
  // (The offline reader has no story, so one is made theirs on the way in.)
  const story = (await fetch(`${base}/api/feed?limit=1`).then((r) => r.json())).items[0];
  const me = page.waitForResponse((r) => r.url().endsWith("/api/user") && r.ok(), { timeout: 20_000 });
  await open("/", "2027-02-05", planState());
  const { id: userId } = await (await me).json();
  await page.route(`**/api/articles/${story.id}`, async (r) => {
    const response = await r.fetch();
    return r.fulfill({ response, json: { ...(await response.json()), user_id: userId } });
  });
  let toggled = 0;
  await page.route("**/toggle-status", (r) => (toggled++, r.fulfill({ status: 403, json: { error: "The sentence from the server.", code: "plan_article_limit" } })));
  await open(`/articles/${story.id}`, "2027-02-05", planState({ usage: { channels: 1, articles: 14 } }));
  await page.getByRole("button", { name: "Move to Drafts" }).click();
  await dialog.waitFor();
  check("unpublishing asks first when there is no way back", toggled === 0 && /10 articles published at one time/.test(await dialog.innerText()));
  await page.waitForTimeout(500);
  await shot(page, `plan-unpublish-${tag}`);
  await dialog.getByRole("button", { name: "Move to Drafts" }).click();
  const sentence = page.getByText("The sentence from the server.", { exact: true });
  await sentence.waitFor({ timeout: 5000 }).catch(() => {});
  check("the owner's toolbar shows the server's sentence", toggled === 1 && (await sentence.count()) === 1);
  await page.waitForTimeout(500);
  await shot(page, `plan-toolbar-refused-${tag}`);

  check("no page errors", errors.length === 0, errors.slice(0, 3).join(" | "));
  await context.close();
}

// 14. An article's HTML in the page: only the format's classes, its own ids, enhanced photos.
async function articleHtmlFlow() {
  const { page, context, errors } = await newPage({ width: 1100, height: 800 }, { warm: false });
  const photo = "https://upload.wikimedia.org/wikipedia/commons/thumb/a/a9/Example.jpg/960px-Example.jpg";
  const content = `<p class="fixed inset-0 z-50" id="comments">Intro <a id="jump" href="#part">to the part</a></p><aside class="callout callout-key flex" data-callout="key"><div class="callout-title">Key</div><div class="callout-body"><p>Body</p></div></aside>${"<p>Text.</p>".repeat(60)}<h2 id="part">Part</h2><figure class="article-figure"><img src="${photo}" alt="A" srcset="https://example.com/x.jpg 9w"></figure><p>End.</p>`;
  const feed = await fetch(`${base}/api/feed?limit=1`).then((r) => r.json());
  const id = (feed.items || feed.articles?.items || feed.articles)[0].id;
  await page.route(new RegExp(`/api/articles/${id}(\\?|$)`), async (route) => {
    const real = await route.fetch();
    await route.fulfill({ response: real, json: { ...(await real.json()), content, images: [] } });
  });
  await page.goto(`${base}/articles/${id}`, { waitUntil: "domcontentloaded" });
  const body = page.locator(".article-content");
  await body.locator("h2").waitFor();
  const seen = await body.evaluate((el) => {
    const probe = document.createElement("div");
    probe.style.cssText = "position:fixed;inset:0";
    el.append(probe);
    const [a, b] = [probe, el].map((n) => n.getBoundingClientRect());
    probe.remove();
    const img = el.querySelector("img");
    return {
      classes: [...new Set([...el.querySelectorAll("[class]")].flatMap((n) => [...n.classList]))].sort(),
      ids: [...el.querySelectorAll("[id]")].map((n) => n.id),
      img: Object.fromEntries(["loading", "decoding", "srcset", "sizes"].map((n) => [n, img.getAttribute(n)])),
      inside: Math.abs(a.top - b.top) < 1 && Math.abs(a.height - b.height) < 1 && Math.abs(a.width - b.width) < 1,
    };
  });
  check("article: only the format's classes", seen.classes.join(" ") === "article-figure callout callout-body callout-key callout-title", seen.classes.join(" "));
  check("article: ids carry the prefix", seen.ids.join(" ") === "user-content-comments user-content-jump user-content-part", seen.ids.join(" "));
  check("article: photos get lazy loading and Wikimedia sizes", seen.img.loading === "lazy" && seen.img.decoding === "async" && /500px-Example/.test(seen.img.srcset) && !/example\.com/.test(seen.img.srcset) && !!seen.img.sizes, JSON.stringify(seen.img));
  check("article: positioned content stays inside the article", seen.inside);
  const atPart = () => page.waitForFunction(() => { const y = document.querySelector("#user-content-part")?.getBoundingClientRect().top; return y >= -5 && y < 700; }, null, { timeout: 4000 }).then(() => true, () => false);
  await page.locator("#user-content-jump").click();
  check("article: an in-page link scrolls to its heading", await atPart());
  await page.goto("about:blank");
  await page.goto(`${base}/articles/${id}#part`, { waitUntil: "domcontentloaded" });
  check("article: a link shared with the plain id still works", await atPart());
  check("article: no page errors", errors.length === 0, errors.slice(0, 3).join(" | "));
  await context.close();
}

// Side by side, each in browser contexts of its own (one after the other took over 3 minutes).
const flows = { "new article": newArticle, "signed in": signedInFlow, counting: countsPeople, "article html": articleHtmlFlow };
for (const v of viewports) for (const run of [homeFlow, browseFlow, searchFlow, listenFlow, darkFlow, plansFlow]) flows[`${v.tag} ${run.name}`] = () => run(v);
await Promise.all(Object.entries(flows).filter(([name]) => name.includes(arg("only") || "")).map(([name, run]) => run().catch((err) => check(`${name}: ran to the end`, false, String(err.message).split("\n")[0]))));

// On its own: it renames the reader the flows above are signed in as.
if ("username".includes(arg("only") || "")) await usernameFlow().catch((err) => check("username: ran to the end", false, String(err.message).split("\n")[0]));

await browser.close();
stopOffline();

console.log(`\nScreenshots: ${shotsDir}`);
for (const n of notes) console.log(`note: ${n}`);
if (failures.length) {
  console.error(`\nui-smoke: ${failures.length} of ${results.length} checks failed:\n  - ${failures.join("\n  - ")}`);
  process.exit(1);
}
console.log(`ui-smoke: all ${results.length} checks passed.`);
