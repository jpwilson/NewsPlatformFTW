import { useEffect, useRef, useState } from "react";
import { useLocation } from "wouter";
import * as DialogPrimitive from "@radix-ui/react-dialog";
import { Command } from "cmdk";
import { ArrowRight, Clock, FileText, Hash, Loader2, Search, Users, X } from "lucide-react";
import { cn } from "@/lib/utils";
import { articleHref, channelHref, useTopics } from "@/lib/feed";
import {
  findTerms,
  forgetSearches,
  isSearchable,
  normaliseQuery,
  recentSearches,
  rememberSearch,
  useSearchDialog,
  useSearchSuggest,
} from "@/lib/search";
import { Highlight } from "./search-result-row";

const item =
  "flex min-h-11 cursor-pointer items-center gap-3 rounded-lg px-3 py-2 text-[14px] text-[hsl(var(--edition-text))] aria-selected:bg-[hsl(var(--edition-panel))] data-[selected=true]:bg-[hsl(var(--edition-panel))]";
const heading =
  "[&_[cmdk-group-heading]]:px-3 [&_[cmdk-group-heading]]:pb-1 [&_[cmdk-group-heading]]:pt-3 [&_[cmdk-group-heading]]:text-[11px] [&_[cmdk-group-heading]]:font-bold [&_[cmdk-group-heading]]:uppercase [&_[cmdk-group-heading]]:tracking-[0.12em] [&_[cmdk-group-heading]]:text-[hsl(var(--edition-text-muted))]";

/**
 * Site search as a dialog: a full-screen sheet on phones, a centred panel from 640 px.
 * Opened from the navbar ("Search stories" field or magnifier), by "/" or Cmd/Ctrl+K.
 * The first row is always "Search for …", so typing then Enter opens the results page;
 * arrows move through stories, channels and topics; Esc closes and focus returns.
 */
export default function SearchDialog() {
  const { open, setOpen } = useSearchDialog();
  const [, navigate] = useLocation();
  const [q, setQ] = useState("");
  const returnTo = useRef<HTMLElement | null>(null);
  const [recent, setRecent] = useState<string[]>([]);

  useEffect(() => {
    if (open) {
      returnTo.current = document.activeElement as HTMLElement | null;
      setRecent(recentSearches());
    }
  }, [open]);

  const suggest = useSearchSuggest(open ? q : "");
  const topics = useTopics(open);
  const term = normaliseQuery(q);
  const searchable = isSearchable(term);
  const data = searchable ? suggest.data : undefined;
  const stale = searchable && normaliseQuery(suggest.data?.q ?? "").toLowerCase() !== term.toLowerCase();

  const go = (href: string, remember = true) => {
    if (remember) rememberSearch(term);
    setOpen(false);
    navigate(href);
  };
  const seeAll = (query = term) => {
    rememberSearch(query);
    setOpen(false);
    navigate(`/search?q=${encodeURIComponent(query)}`);
  };

  return (
    <DialogPrimitive.Root
      open={open}
      onOpenChange={(o) => {
        setOpen(o);
        if (!o) setQ("");
      }}
    >
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay className="fixed inset-0 z-[70] bg-black/40 backdrop-blur-[2px] motion-safe:data-[state=open]:animate-in motion-safe:data-[state=open]:fade-in-0" />
        <DialogPrimitive.Content
          aria-describedby={undefined}
          onCloseAutoFocus={(e) => {
            const el = returnTo.current;
            if (el && document.contains(el)) {
              e.preventDefault();
              el.focus();
            }
          }}
          className="fixed inset-0 z-[71] flex h-[100dvh] flex-col bg-[hsl(var(--edition-bg))] shadow-2xl focus:outline-none sm:inset-auto sm:left-1/2 sm:top-[9vh] sm:h-auto sm:max-h-[78vh] sm:w-[min(640px,calc(100vw-2rem))] sm:-translate-x-1/2 sm:rounded-2xl sm:border sm:border-[hsl(var(--edition-border))]"
        >
          <DialogPrimitive.Title className="sr-only">Search stories</DialogPrimitive.Title>
          <Command shouldFilter={false} loop label="Search stories" className="flex min-h-0 flex-1 flex-col">
            <div className="flex items-center gap-2 border-b border-[hsl(var(--edition-border))] px-3 sm:px-4" style={{ paddingTop: "env(safe-area-inset-top)" }}>
              <Search className="h-5 w-5 shrink-0 text-[hsl(var(--edition-text-muted))]" aria-hidden />
              <Command.Input
                autoFocus
                value={q}
                onValueChange={setQ}
                ref={(el) => {
                  // cmdk renders type="text"; a search field gets the phone's search keyboard
                  // and is announced as a search box.
                  if (el && el.type !== "search") el.type = "search";
                }}
                placeholder="Search stories, channels and topics"
                enterKeyHint="search"
                maxLength={80}
                className="h-14 min-w-0 flex-1 bg-transparent text-[16px] placeholder:text-[hsl(var(--edition-text-dim))] focus:outline-none [&::-webkit-search-cancel-button]:hidden"
              />
              {suggest.isFetching && searchable && (
                <Loader2 className="h-4 w-4 shrink-0 text-[hsl(var(--edition-text-muted))] motion-safe:animate-spin" aria-label="Searching" />
              )}
              {q && (
                <button
                  type="button"
                  onClick={() => setQ("")}
                  aria-label="Clear search"
                  className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full hover:bg-[hsl(var(--edition-panel))]"
                >
                  <X className="h-4 w-4" aria-hidden />
                </button>
              )}
              <DialogPrimitive.Close className="h-9 shrink-0 rounded-full px-2 text-[14px] font-medium text-[hsl(var(--edition-accent))] sm:hidden">
                Cancel
              </DialogPrimitive.Close>
              <DialogPrimitive.Close
                className="hidden h-7 shrink-0 items-center rounded-md border border-[hsl(var(--edition-border))] px-1.5 text-[11px] font-medium text-[hsl(var(--edition-text-muted))] sm:inline-flex"
                aria-label="Close search"
              >
                Esc
              </DialogPrimitive.Close>
            </div>

            <Command.List className={cn("min-h-0 flex-1 overflow-y-auto overscroll-contain p-2", heading)}>
              {!searchable && (
                <>
                  {recent.length > 0 && (
                    <Command.Group heading="Recent searches">
                      {recent.map((r) => (
                        <Command.Item key={r} value={`recent:${r}`} onSelect={() => seeAll(r)} className={item}>
                          <Clock className="h-4 w-4 shrink-0 text-[hsl(var(--edition-text-dim))]" aria-hidden />
                          <span className="truncate">{r}</span>
                        </Command.Item>
                      ))}
                      <Command.Item
                        value="recent:clear"
                        onSelect={() => {
                          forgetSearches();
                          setRecent([]);
                        }}
                        className={cn(item, "text-[13px] text-[hsl(var(--edition-text-muted))]")}
                      >
                        Clear recent searches
                      </Command.Item>
                    </Command.Group>
                  )}
                  {topics.data && (
                    <Command.Group heading="Popular topics">
                      {topics.data.topics
                        .filter((t) => !t.parent)
                        .slice(0, 6)
                        .map((t) => (
                          <Command.Item key={t.slug} value={`topic:${t.slug}`} onSelect={() => go(`/topics/${t.slug}`, false)} className={item}>
                            <Hash className="h-4 w-4 shrink-0 text-[hsl(var(--edition-text-dim))]" aria-hidden />
                            <span className="flex-1 truncate">{t.name}</span>
                            <span className="text-[12px] tabular-nums text-[hsl(var(--edition-text-dim))]">{t.count}</span>
                          </Command.Item>
                        ))}
                    </Command.Group>
                  )}
                  <p className="px-3 py-3 text-[12px] text-[hsl(var(--edition-text-muted))]">
                    Type at least two letters. Press <kbd className="rounded border px-1">/</kbd> or{" "}
                    <kbd className="rounded border px-1">Ctrl K</kbd> to search from anywhere.
                  </p>
                </>
              )}

              {searchable && (
                <>
                  <Command.Item value="see-all" onSelect={() => seeAll()} className={item}>
                    <Search className="h-4 w-4 shrink-0 text-[hsl(var(--edition-text-dim))]" aria-hidden />
                    <span className="min-w-0 flex-1 truncate">
                      Search for <span className="font-semibold">“{term}”</span>
                    </span>
                    {data && (
                      <span className="shrink-0 text-[12px] text-[hsl(var(--edition-text-muted))]">
                        {data.articles.total.toLocaleString()} {data.articles.total === 1 ? "story" : "stories"}
                      </span>
                    )}
                    <ArrowRight className="h-4 w-4 shrink-0 text-[hsl(var(--edition-text-dim))]" aria-hidden />
                  </Command.Item>

                  {suggest.isError && (
                    <div role="alert" className="px-3 py-4 text-[14px] text-[hsl(var(--edition-text-muted))]">
                      Search is not available right now.{" "}
                      <button type="button" className="font-semibold text-[hsl(var(--edition-accent))] hover:underline" onClick={() => suggest.refetch()}>
                        Try again
                      </button>
                    </div>
                  )}

                  {data && data.articles.items.length > 0 && (
                    <Command.Group heading="Stories" className={cn(stale && "opacity-60")}>
                      {data.articles.items.slice(0, 6).map((c) => (
                        <Command.Item key={c.id} value={`story:${c.id}`} onSelect={() => go(articleHref(c))} className={cn(item, "items-start")}>
                          <FileText className="mt-0.5 h-4 w-4 shrink-0 text-[hsl(var(--edition-text-dim))]" aria-hidden />
                          <span className="min-w-0 flex-1">
                            <Highlight text={c.title} marks={findTerms(c.title, term)} className="line-clamp-2 font-medium leading-snug" />
                            <span className="mt-0.5 block truncate text-[12px] text-[hsl(var(--edition-text-muted))]">
                              {[c.channel?.name, c.topic?.name].filter(Boolean).join(" · ")}
                            </span>
                          </span>
                        </Command.Item>
                      ))}
                    </Command.Group>
                  )}

                  {data && data.channels.length > 0 && (
                    <Command.Group heading="Channels">
                      {data.channels.slice(0, 3).map((c) => (
                        <Command.Item key={c.id} value={`channel:${c.id}`} onSelect={() => go(channelHref(c))} className={item}>
                          <Users className="h-4 w-4 shrink-0 text-[hsl(var(--edition-text-dim))]" aria-hidden />
                          <span className="min-w-0 flex-1 truncate">{c.name}</span>
                          <span className="shrink-0 text-[12px] text-[hsl(var(--edition-text-dim))]">{c.articleCount} stories</span>
                        </Command.Item>
                      ))}
                    </Command.Group>
                  )}

                  {data && data.topics.length > 0 && (
                    <Command.Group heading="Topics">
                      {data.topics.slice(0, 3).map((t) => (
                        <Command.Item key={t.slug} value={`topic:${t.slug}`} onSelect={() => go(`/topics/${t.slug}`)} className={item}>
                          <Hash className="h-4 w-4 shrink-0 text-[hsl(var(--edition-text-dim))]" aria-hidden />
                          <span className="min-w-0 flex-1 truncate">{t.name}</span>
                          <span className="shrink-0 text-[12px] tabular-nums text-[hsl(var(--edition-text-dim))]">{t.count}</span>
                        </Command.Item>
                      ))}
                    </Command.Group>
                  )}

                  {data && !stale && !data.articles.items.length && !data.channels.length && !data.topics.length && (
                    <p className="px-3 py-6 text-center text-[14px] text-[hsl(var(--edition-text-muted))]">
                      No stories match “{term}”. Try fewer or different words.
                    </p>
                  )}
                  {!data && suggest.isFetching && (
                    <p className="px-3 py-6 text-center text-[14px] text-[hsl(var(--edition-text-muted))]">Searching…</p>
                  )}
                </>
              )}
            </Command.List>
            <div className="hidden items-center gap-4 border-t border-[hsl(var(--edition-border-hair))] px-4 py-2 text-[11px] text-[hsl(var(--edition-text-muted))] sm:flex">
              <span>↑ ↓ to move</span>
              <span>Enter to open</span>
              <span>Esc to close</span>
            </div>
          </Command>
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}
