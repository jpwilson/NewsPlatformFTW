import assert from "node:assert/strict";
import {
  DEFAULT_PARAMS,
  dedupeById,
  feedApiParams,
  isDefaultView,
  parseFeedSearch,
  toFeedSearch,
} from "../src/lib/feed-params";
import { publicUrl } from "../src/lib/public-api";

type Test = [name: string, fn: () => void];
export const tests: Test[] = [];
const test = (name: string, fn: () => void) => tests.push([name, fn]);

test("URL state round-trips and drops bad values", () => {
  const p = parseFeedSearch("?sort=views&dir=asc&topics=technology,Science,bad%20slug&channel=4,x,9,4&location=Paris&ref=x");
  assert.deepEqual(p, { sort: "views", dir: "asc", topics: ["technology", "science"], channels: [4, 9], location: "Paris" });
  assert.equal(toFeedSearch(p), "?sort=views&dir=asc&topics=technology,science&channel=4,9&location=Paris");
  assert.deepEqual(parseFeedSearch(toFeedSearch(p)), p);
});

test("defaults leave the URL empty and keep unrelated keys", () => {
  assert.equal(toFeedSearch(DEFAULT_PARAMS), "");
  assert.equal(toFeedSearch(DEFAULT_PARAMS, "?utm_source=x&sort=views"), "?utm_source=x");
  assert.deepEqual(parseFeedSearch(""), DEFAULT_PARAMS);
  assert.deepEqual(parseFeedSearch("?sort=nonsense&dir=sideways"), DEFAULT_PARAMS);
  assert.ok(isDefaultView(parseFeedSearch("?utm_source=x")));
  assert.ok(!isDefaultView(parseFeedSearch("?dir=asc")));
});

test("feed API parameters are order-independent (one cache key per view)", () => {
  const a = feedApiParams(parseFeedSearch("?topics=b,a&channel=9,4"));
  const b = feedApiParams(parseFeedSearch("?channel=4,9&topics=a,b"));
  assert.deepEqual(a, b);
  assert.equal(publicUrl("/api/feed", { ...a, limit: 24 }), "/api/feed?channel=4,9&limit=24&topic=a,b");
});

test("publicUrl is stable and matches the boot-fetch strings in index.html", () => {
  assert.equal(publicUrl("/api/feed", { limit: 24, cursor: null, v: undefined }), "/api/feed?limit=24");
  assert.equal(publicUrl("/api/home", { v: undefined }), "/api/home");
  assert.equal(publicUrl("/api/feed/locations", { q: "São Paulo" }), "/api/feed/locations?q=S%C3%A3o%20Paulo");
});

test("dedupeById keeps first occurrence and can skip the hero", () => {
  const pages = [{ items: [{ id: 1 }, { id: 2 }] }, { items: [{ id: 2 }, { id: 3 }] }];
  assert.deepEqual(dedupeById(pages).map((c) => c.id), [1, 2, 3]);
  assert.deepEqual(dedupeById(pages, 2).map((c) => c.id), [1, 3]);
});

import { findTerms, splitMarks } from "../src/lib/search";

test("splitMarks draws ranges as pieces and survives bad ranges", () => {
  const text = "Online spending on Black Friday reached $9.7bn";
  const segs = splitMarks(text, [[19, 31], [25, 28], [100, 120], [5, 2]]);
  assert.equal(segs.map((s) => s.text).join(""), text);
  assert.deepEqual(segs.filter((s) => s.mark).map((s) => s.text), ["Black Friday"]);
  assert.deepEqual(splitMarks("", [[0, 1]]), []);
  assert.deepEqual(splitMarks("abc", undefined), [{ text: "abc", mark: false }]);
});

test("findTerms finds each word, case-insensitively, and ignores 1-letter words", () => {
  const r = findTerms("Black Friday: black boxes", "black a");
  assert.deepEqual(r, [[0, 5], [14, 19]]);
  // A hostile query cannot throw (no regex built from it).
  assert.deepEqual(findTerms("a (b) c", "(b) [x"), []);
});
