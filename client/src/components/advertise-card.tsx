import { Link } from "wouter";
import { cn } from "@/lib/utils";

/** House ad for the site's own sponsorship slots (/advertise). */
export function AdvertiseCard({ className }: { className?: string }) {
  return (
    <aside
      aria-label="Advertise on NewsPlatform"
      className={cn("rounded-xl border border-[hsl(var(--edition-border))] bg-[hsl(var(--edition-panel))] p-5", className)}
    >
      <p className="text-[11px] font-bold uppercase tracking-[0.12em] text-[hsl(var(--edition-text-muted))]">Advertise here</p>
      <p className="mt-2 font-display text-xl font-bold leading-snug">Put your story at the top of the front page</p>
      <p className="mt-1 text-sm text-[hsl(var(--edition-text-muted))]">Featured Lead, clearly labelled as sponsored.</p>
      <Link
        href="/advertise"
        className="mt-4 inline-flex h-10 items-center rounded-full bg-[hsl(var(--edition-text))] px-5 text-[13px] font-semibold text-[hsl(var(--edition-bg))] hover:opacity-90"
      >
        See placements and prices
      </Link>
    </aside>
  );
}
