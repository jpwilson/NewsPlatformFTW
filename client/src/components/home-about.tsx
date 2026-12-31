import { SeoHead } from "@/components/seo-head";
import { PAGES_BY_PATH, renderPageHtml } from "@/content/marketing";

/**
 * The crawler-visible "What is NewsPlatform?" copy under the home feed, and the home
 * page's full head tags. Loaded on demand so the 70 KB of marketing copy is not in the
 * main bundle; the prerendered static homepage already carries the same head and text.
 */
export default function HomeAbout() {
  const page = PAGES_BY_PATH["/"];
  return (
    <>
      <SeoHead page={page} />
      <section className="mt-12 border-t border-[hsl(var(--edition-border-hair))]">
        <div className="container mx-auto max-w-3xl px-4 py-10">
          <div dangerouslySetInnerHTML={{ __html: renderPageHtml(page, { demoteH1: true }) }} />
        </div>
      </section>
    </>
  );
}
