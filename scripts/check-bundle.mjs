#!/usr/bin/env node
/**
 * Bundle gate (run after `npm run build`): fails when the main JavaScript chunk, the code
 * every first visit downloads, is above 850 KB raw. Round 2 took it from 1,252,320 bytes
 * to under 700 KB by loading routes, analytics, the comment form and the home About copy
 * on demand; this keeps it from creeping back.
 *
 *   node scripts/check-bundle.mjs [--max=850]
 */
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..");
const assets = path.join(root, "dist", "public", "assets");
const maxKb = Number((process.argv.find((a) => a.startsWith("--max=")) || "--max=850").slice(6));

if (!fs.existsSync(assets)) {
  console.error(`check-bundle: ${assets} not found. Run \`npm run build\` first.`);
  process.exit(1);
}

const files = fs.readdirSync(assets);
const mains = files.filter((f) => /^main-[\w-]+\.js$/.test(f));
if (mains.length !== 1) {
  console.error(`check-bundle: expected one main-*.js chunk, found ${mains.length}: ${mains.join(", ")}`);
  process.exit(1);
}

const kb = (n) => `${(n / 1024).toFixed(1)} KB`;
const size = (f) => {
  const buf = fs.readFileSync(path.join(assets, f));
  return { raw: buf.length, gzip: zlib.gzipSync(buf, { level: 9 }).length };
};

const main = size(mains[0]);
const css = files.filter((f) => /^main-[\w-]+\.css$/.test(f)).map(size)[0];
const lazy = files.filter((f) => f.endsWith(".js") && !mains.includes(f)).map((f) => ({ f, ...size(f) }));
lazy.sort((a, b) => b.raw - a.raw);

console.log(`main JS   ${kb(main.raw).padStart(10)} raw  ${kb(main.gzip).padStart(9)} gzip   (limit ${maxKb} KB raw)`);
if (css) console.log(`main CSS  ${kb(css.raw).padStart(10)} raw  ${kb(css.gzip).padStart(9)} gzip`);
console.log(`${lazy.length} chunks load on demand; largest:`);
for (const c of lazy.slice(0, 6)) console.log(`  ${c.f.padEnd(44)} ${kb(c.raw).padStart(10)}`);

if (main.raw > maxKb * 1024) {
  console.error(`\ncheck-bundle: FAIL: the main chunk is ${kb(main.raw)}, above ${maxKb} KB. Load the new code on demand (lazy route, dynamic import).`);
  process.exit(1);
}
console.log("\ncheck-bundle: ok");
