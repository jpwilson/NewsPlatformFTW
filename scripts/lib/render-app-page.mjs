/**
 * Renders the pages of client/src/content/app-pages.ts to static markup at
 * build time, from the React components the browser uses.
 *
 * esbuild (already part of the build) bundles the page components with one
 * substitution: NavigationBar becomes nothing. It needs the signed-in app
 * (session, queries, storage); the prerenderer adds the static header instead.
 *
 *   const renderAppPage = await loadAppPageRenderer();
 *   renderAppPage("/terms") // "<div class=…>…</div>"
 */

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { build } from "esbuild";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");

const ENTRY = `
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { Router } from "wouter";
import Advertise from "@/pages/advertise-page";
import ApiDocs from "@/pages/api-docs-page";
import Pricing from "@/pages/pricing-page";
import Privacy from "@/pages/privacy-page";
import Terms from "@/pages/terms-page";
const PAGES = { "/advertise": Advertise, "/api-docs": ApiDocs, "/pricing": Pricing, "/privacy": Privacy, "/terms": Terms };
export function renderAppPage(path) {
  if (!PAGES[path]) throw new Error("render-app-page: no component for " + path);
  return renderToStaticMarkup(createElement(Router, { ssrPath: path }, createElement(PAGES[path])));
}
`;

const withoutNavigationBar = {
  name: "without-navigation-bar",
  setup(b) {
    b.onResolve({ filter: /^@\/components\/navigation-bar$/ }, () => ({ path: "navigation-bar", namespace: "empty" }));
    b.onLoad({ filter: /.*/, namespace: "empty" }, () => ({ contents: "export const NavigationBar = () => null;" }));
  },
};

export async function loadAppPageRenderer() {
  // Under node_modules, so the bundle's external packages resolve.
  const outfile = path.join(ROOT, "node_modules", ".cache", "np-prerender", `app-pages-${process.pid}.mjs`);
  await build({
    stdin: { contents: ENTRY, resolveDir: ROOT, loader: "js" },
    outfile,
    bundle: true,
    packages: "external",
    platform: "node",
    format: "esm",
    jsx: "automatic",
    tsconfig: path.join(ROOT, "tsconfig.json"), // the "@/…" paths
    plugins: [withoutNavigationBar],
    logLevel: "error",
  });
  try {
    return (await import(pathToFileURL(outfile).href)).renderAppPage;
  } finally {
    fs.rmSync(outfile, { force: true });
  }
}
