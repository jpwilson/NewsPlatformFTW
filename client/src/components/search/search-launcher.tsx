import { lazy, Suspense, useEffect, useState } from "react";
import { Search } from "lucide-react";
import { cn } from "@/lib/utils";
import { useSearchDialog } from "@/lib/search";

const SearchDialog = lazy(() => import("./search-dialog"));

function typingInField(target: EventTarget | null): boolean {
  const el = target as HTMLElement | null;
  if (!el) return false;
  const tag = el.tagName;
  return tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || el.isContentEditable;
}

/**
 * Mounted once (App): "/" and Cmd/Ctrl+K open search from any page (not while typing in
 * a field); the dialog's code is downloaded the first time it is needed.
 */
export function SearchLauncher() {
  const { open, setOpen } = useSearchDialog();
  const [loaded, setLoaded] = useState(false);
  useEffect(() => {
    if (open) setLoaded(true);
  }, [open]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented) return;
      const k = e.key.toLowerCase();
      if ((e.metaKey || e.ctrlKey) && k === "k" && !e.altKey && !e.shiftKey) {
        e.preventDefault();
        setOpen(!useSearchDialog.getState().open);
      } else if (e.key === "/" && !e.metaKey && !e.ctrlKey && !e.altKey && !typingInField(e.target)) {
        e.preventDefault();
        setOpen(true);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [setOpen]);
  if (!loaded) return null;
  return (
    <Suspense fallback={null}>
      <SearchDialog />
    </Suspense>
  );
}

/** Starts downloading the dialog when the reader shows intent (hover or focus on the trigger). */
const warm = () => void import("./search-dialog");

/** Desktop: a field-shaped button that says what it does, with the shortcut. */
export function SearchField({ className }: { className?: string }) {
  const setOpen = useSearchDialog((s) => s.setOpen);
  const mac = typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform);
  return (
    <button
      type="button"
      onClick={() => setOpen(true)}
      onPointerEnter={warm}
      onFocus={warm}
      className={cn(
        "group inline-flex h-10 w-full max-w-[22rem] items-center gap-2.5 rounded-full border border-[hsl(var(--edition-border))] bg-[hsl(var(--edition-panel))] px-3.5 text-left text-[14px] text-[hsl(var(--edition-text-muted))] transition-colors hover:border-[hsl(var(--edition-border-strong))] hover:text-[hsl(var(--edition-text-secondary))] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[hsl(var(--edition-accent))]",
        className
      )}
    >
      <Search className="h-4 w-4 shrink-0" aria-hidden />
      <span className="flex-1 truncate">Search stories</span>
      <kbd className="hidden shrink-0 rounded border border-[hsl(var(--edition-border))] bg-[hsl(var(--edition-bg))] px-1.5 py-0.5 font-sans text-[11px] font-medium lg:inline" aria-hidden>
        {mac ? "⌘K" : "Ctrl K"}
      </kbd>
    </button>
  );
}

/** Phones: a 44 px magnifier button in the header. */
export function SearchIconButton({ className }: { className?: string }) {
  const setOpen = useSearchDialog((s) => s.setOpen);
  return (
    <button
      type="button"
      onClick={() => setOpen(true)}
      onTouchStart={warm}
      aria-label="Search stories"
      className={cn(
        "inline-flex h-11 w-11 items-center justify-center rounded-full text-[hsl(var(--edition-text))] hover:bg-[hsl(var(--edition-panel))] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[hsl(var(--edition-accent))]",
        className
      )}
    >
      <Search className="h-5 w-5" aria-hidden />
    </button>
  );
}
