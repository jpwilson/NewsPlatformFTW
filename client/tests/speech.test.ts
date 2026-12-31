import assert from "node:assert/strict";
import { listenMinutes, MAX_PIECE, pickVoice, splitSentences } from "../src/lib/speech";

type Test = [name: string, fn: () => void];
export const tests: Test[] = [];
const test = (name: string, fn: () => void) => tests.push([name, fn]);

test("splitSentences splits at sentence ends and keeps abbreviations", () => {
  const parts = splitSentences("The U.S. economy grew 2.1% in May. Prices rose! Did wages? “Yes,” he said.");
  assert.deepEqual(parts, ["The U.S. economy grew 2.1% in May.", "Prices rose!", "Did wages?", "“Yes,” he said."]);
});

test("splitSentences keeps every piece at or under the limit and loses no words", () => {
  const long =
    "Officials said the agreement, which was negotiated over eleven months in Geneva, Brussels and Nairobi, would cut tariffs on more than four hundred categories of goods, including steel, aluminium, textiles and processed food, while setting up a joint panel to settle disputes within ninety days of a complaint being lodged by either side.";
  const parts = splitSentences(long);
  assert.ok(parts.length > 1);
  for (const p of parts) assert.ok(p.length <= MAX_PIECE + 1, `${p.length}: ${p}`);
  assert.equal(parts.join(" ").replace(/\s+/g, " "), long);
});

test("splitSentences ignores empty text and collapses whitespace", () => {
  assert.deepEqual(splitSentences("   \n "), []);
  assert.deepEqual(splitSentences("One  line\nhere."), ["One line here."]);
});

const v = (name: string, lang: string, localService: boolean, def = false) => ({ name, lang, localService, default: def });

test("pickVoice prefers the reader's English, then on-device voices", () => {
  const voices = [v("Google US", "en-US", false), v("Daniel", "en-GB", true), v("Amélie", "fr-CA", true), v("Samantha", "en-US", true)];
  assert.equal(pickVoice(voices, "en-US")?.name, "Samantha");
  assert.equal(pickVoice(voices, "en-GB")?.name, "Daniel");
  // A French reader still hears an English voice (the stories are in English).
  assert.equal(pickVoice(voices, "fr-FR")?.name, "Samantha");
});

test("pickVoice returns null when there is no English voice", () => {
  assert.equal(pickVoice([v("Amélie", "fr-CA", true)], "en-US"), null);
  assert.equal(pickVoice([], "en-US"), null);
  assert.equal(pickVoice([v("Karen", "en_AU", true)], "en-AU")?.name, "Karen");
});

test("listenMinutes is at least one minute", () => {
  assert.equal(listenMinutes(0), 1);
  assert.equal(listenMinutes(800), 5);
});
