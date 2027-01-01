/**
 * Tests for the client's pure helpers. Run with: npx tsx client/tests/client-lib.test.ts
 * (no DOM, no network). Each section adds its checks to `tests`.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { ID_PREFIX, scopeAttr } from "../../shared/article-html-policy.js";
import {
  bodyImageAttrs,
  responsiveImage,
  wikimediaSrcSet,
  WIKIMEDIA_WIDTHS,
} from "../src/lib/responsive-image";

type Test = [name: string, fn: () => void];
export const tests: Test[] = [];
const test = (name: string, fn: () => void) => tests.push([name, fn]);

// ---------------------------------------------------------------- responsive images
const FILEPATH =
  "https://commons.wikimedia.org/wiki/Special:FilePath/Tokyo%20Stock%20Exchange%20%289366361966%29.jpg?width=1920";
const THUMB =
  "https://upload.wikimedia.org/wikipedia/commons/thumb/0/04/Tokyo_Stock_Exchange_%289366361966%29.jpg/1280px-Tokyo_Stock_Exchange_%289366361966%29.jpg";

test("Special:FilePath gets every standard width up to the one asked for", () => {
  const set = wikimediaSrcSet(FILEPATH)!;
  const widths = set.split(", ").map((c) => Number(c.split(" ")[1].replace("w", "")));
  assert.deepEqual(widths, [...WIKIMEDIA_WIDTHS]);
  assert.ok(set.includes("?width=500 500w"));
  assert.ok(set.includes("Tokyo%20Stock%20Exchange%20%289366361966%29.jpg"));
});

test("/thumb/ URLs never ask for more than the original thumb", () => {
  const set = wikimediaSrcSet(THUMB)!;
  assert.ok(set.includes("/500px-Tokyo_Stock_Exchange_%289366361966%29.jpg 500w"));
  assert.ok(set.endsWith("1280w"));
  assert.ok(!set.includes("1920px"));
});

test("a small Wikimedia thumb (one width) gets no srcset", () => {
  assert.equal(wikimediaSrcSet(THUMB.replace(/1280px/, "300px")), null);
});

test("/media and other hosts are untouched", () => {
  assert.deepEqual(responsiveImage("/media/api_1282_0.jpg", "100vw"), { src: "/media/api_1282_0.jpg" });
  assert.deepEqual(responsiveImage("https://example.com/a.jpg", "100vw"), { src: "https://example.com/a.jpg" });
  assert.equal(wikimediaSrcSet(""), null);
});

test("responsiveImage keeps src exactly as given", () => {
  const r = responsiveImage(FILEPATH, "116px");
  assert.equal(r.src, FILEPATH);
  assert.equal(r.sizes, "116px");
  assert.ok(r.srcSet);
});

test("bodyImageAttrs: lazy and async for every photo, srcset and sizes for Wikimedia", () => {
  assert.deepEqual(bodyImageAttrs("/media/a.jpg"), { loading: "lazy", decoding: "async" });
  assert.deepEqual(bodyImageAttrs(""), { loading: "lazy", decoding: "async" });
  assert.deepEqual(bodyImageAttrs(THUMB), {
    loading: "lazy",
    decoding: "async",
    srcset: wikimediaSrcSet(THUMB),
    sizes: "(max-width: 752px) 100vw, 720px",
  });
});

// ---------------------------------------------------------------- article HTML policy
test("scopeAttr keeps the format's classes and gives ids the article's prefix", () => {
  assert.equal(scopeAttr("class", " callout  flex callout-key "), "callout callout-key");
  assert.equal(scopeAttr("class", "text-primary underline"), null);
  assert.equal(scopeAttr("id", "root"), `${ID_PREFIX}root`);
  assert.equal(scopeAttr("id", `${ID_PREFIX}root`), `${ID_PREFIX}root`);
  assert.equal(scopeAttr("id", "a b"), null);
  assert.equal(scopeAttr("href", "#root"), `#${ID_PREFIX}root`);
  for (const same of ["#", "/a#b", "https://example.com/#c"]) assert.equal(scopeAttr("href", same), same);
  assert.equal(scopeAttr("title", "x"), "x");
});

// ---------------------------------------------------------------- sign-in pages
test("the sign-in callback pages write no address, session or reply to the console", () => {
  for (const file of ["../src/pages/auth-callback.tsx", "../auth-callback.html"]) {
    const source = readFileSync(new URL(file, import.meta.url), "utf8");
    for (const [call] of source.matchAll(/console\.\w+\([^;]*;/g)) {
      assert.ok(!/location|hash\b(?!:)|token|session[,)]|user[,)]|result|response/i.test(call.replace(/"[^"]*"/g, "")), `${file}: ${call}`);
    }
  }
});

// ---------------------------------------------------------------- runner
const isMain = process.argv[1] && /client-lib\.test\.ts$/.test(process.argv[1]);
if (isMain) {
  const { existsSync } = await import("node:fs");
  for (const file of ["./speech.test.ts", "./feed.test.ts"]) {
    if (!existsSync(new URL(file, import.meta.url))) continue;
    const mod = (await import(file)) as { tests?: Test[] };
    if (mod.tests) tests.push(...mod.tests);
  }
  let failed = 0;
  for (const [name, fn] of tests) {
    try {
      fn();
      console.log(`  ok  ${name}`);
    } catch (err) {
      failed++;
      console.error(`  FAIL ${name}\n${(err as Error).stack}`);
    }
  }
  console.log(`\n${tests.length - failed} of ${tests.length} client checks passed`);
  if (failed) process.exit(1);
}
