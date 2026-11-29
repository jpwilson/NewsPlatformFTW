import { useState } from "react";
import { Newspaper } from "lucide-react";
import { cn } from "@/lib/utils";
import { responsiveImage } from "@/lib/responsive-image";

/**
 * A card photo inside a box that already has its size (the caller's fixed-ratio
 * wrapper), so nothing shifts when it arrives.
 *  - lazy and async-decoded, except the first-screen hero (`eager`), which is fetched
 *    at high priority because it is the page's largest paint;
 *  - Wikimedia photos get a `srcset`, so a phone fetches a 500 px copy;
 *  - if a resized copy fails it falls back to the original once, and if that fails
 *    too, a neutral placeholder replaces the broken image.
 */
export function CardImage({
  url,
  alt,
  sizes,
  eager = false,
  className,
}: {
  url: string | null | undefined;
  alt: string;
  /** How wide the photo is drawn, e.g. "116px" or "(min-width: 1024px) 640px, 100vw". */
  sizes: string;
  eager?: boolean;
  className?: string;
}) {
  const [useSrcSet, setUseSrcSet] = useState(true);
  const [failed, setFailed] = useState(false);

  if (!url || failed) return <CardImagePlaceholder />;

  const img = responsiveImage(url, sizes);
  const hasSet = useSrcSet && !!img.srcSet;
  return (
    <img
      src={img.src}
      srcSet={hasSet ? img.srcSet : undefined}
      sizes={hasSet ? img.sizes : undefined}
      alt={alt}
      loading={eager ? "eager" : "lazy"}
      decoding="async"
      {...(eager ? { fetchpriority: "high" } : {})}
      onError={() => (hasSet ? setUseSrcSet(false) : setFailed(true))}
      className={cn("absolute inset-0 h-full w-full object-cover object-[50%_25%]", className)}
    />
  );
}

export function CardImagePlaceholder() {
  return (
    <div className="absolute inset-0 flex items-center justify-center bg-[hsl(var(--edition-panel))] text-[hsl(var(--edition-text-dim))]/40">
      <Newspaper className="h-8 w-8" aria-hidden />
    </div>
  );
}
