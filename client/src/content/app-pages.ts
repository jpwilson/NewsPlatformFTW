/**
 * App pages that are also prerendered: scripts/prerender.ts renders the React page itself
 * to static markup at build time, so the text has one source (the page component). Only
 * the head tags live here, shared by the prerenderer and the app (App.tsx). No runtime
 * imports beyond ./site, so this adds next to nothing to the main bundle.
 */

import { SITE_URL } from "./site";

export interface AppPage {
  path: string;
  /** The prerendered file under dist/public; vercel.json rewrites `path` to it. */
  file: string;
  title: string;
  description: string;
  /** Short name for the breadcrumb. */
  name: string;
}

export const APP_PAGES: AppPage[] = [
  {
    path: "/advertise",
    file: "advertise/index.html",
    title: "Advertise on NewsPlatform — sponsorship and pricing",
    description:
      "Sponsorship on NewsPlatform: a featured lead story on the homepage, channel sponsorship and content partnerships, clearly labelled, with launch pricing.",
    name: "Advertise",
  },
  {
    path: "/pricing",
    file: "pricing/index.html",
    title: "Pricing: Free, Pro and Agency plans — NewsPlatform",
    description:
      "NewsPlatform plans for businesses and agencies that publish news: start free, or move to Pro or Agency for more channels, unlimited articles and the publishing API.",
    name: "Pricing",
  },
  {
    path: "/terms",
    file: "terms/index.html",
    title: "Terms of Service — NewsPlatform",
    description:
      "The terms for using NewsPlatform: accounts, who owns what you publish, acceptable use, copyright complaints, liability, termination and contact.",
    name: "Terms of Service",
  },
  {
    path: "/privacy",
    file: "privacy/index.html",
    title: "Privacy Policy — NewsPlatform",
    description:
      "What information NewsPlatform collects, how it is used, the services it relies on, how long data is kept, and how to have your data deleted.",
    name: "Privacy Policy",
  },
  {
    // Not /api: Vercel gives that address to the serverless function before any
    // rewrite applies. vercel.json redirects it here.
    path: "/api-docs",
    file: "api-docs/index.html",
    title: "Content API documentation — NewsPlatform",
    description:
      "How to create, read, edit and delete NewsPlatform articles over HTTP: API keys, every endpoint with example requests and responses, error codes and limits.",
    name: "Content API",
  },
];

export function appPageJsonLd(page: AppPage): Record<string, unknown> {
  const url = `${SITE_URL}${page.path}`;
  return {
    "@context": "https://schema.org",
    "@graph": [
      {
        "@type": "WebPage",
        "@id": `${url}#webpage`,
        url,
        name: page.title,
        description: page.description,
        inLanguage: "en",
        isPartOf: { "@id": `${SITE_URL}/#website` },
      },
      {
        "@type": "BreadcrumbList",
        "@id": `${url}#breadcrumb`,
        itemListElement: [
          { "@type": "ListItem", position: 1, name: "Home", item: `${SITE_URL}/` },
          { "@type": "ListItem", position: 2, name: page.name, item: url },
        ],
      },
    ],
  };
}
