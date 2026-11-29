import { useEffect, useId, useMemo, useState } from "react";
import { ArrowDownUp, Check, Filter, MapPin, Search, X } from "lucide-react";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Checkbox } from "@/components/ui/checkbox";
import { cn } from "@/lib/utils";
import {
  activeFilterCount,
  SORT_OPTIONS,
  sortLabel,
  useFeedChannels,
  useLocations,
  useTopics,
  type FeedDir,
  type FeedParams,
  type FeedSort,
} from "@/lib/feed";

const controlButton =
  "inline-flex h-10 items-center gap-2 rounded-full border border-[hsl(var(--edition-border))] bg-[hsl(var(--edition-bg))] px-3.5 text-[13px] font-semibold text-[hsl(var(--edition-text))] transition-colors hover:bg-[hsl(var(--edition-panel))] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[hsl(var(--edition-accent))] data-[state=open]:bg-[hsl(var(--edition-panel))]";

/** Sort field and direction. The button says what the order is ("Most read first"). */
export function SortMenu({ value, onChange }: { value: FeedParams; onChange: (p: FeedParams) => void }) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger className={controlButton} aria-label={`Sort: ${sortLabel(value)}`}>
        <ArrowDownUp className="h-4 w-4" aria-hidden />
        <span className="max-w-[9.5rem] truncate">{sortLabel(value)}</span>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-60">
        <DropdownMenuLabel>Sort stories by</DropdownMenuLabel>
        <DropdownMenuRadioGroup value={value.sort} onValueChange={(v) => onChange({ ...value, sort: v as FeedSort })}>
          {SORT_OPTIONS.map((o) => (
            <DropdownMenuRadioItem key={o.value} value={o.value}>
              {o.label}
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
        <DropdownMenuSeparator />
        <DropdownMenuLabel>Order</DropdownMenuLabel>
        <DropdownMenuRadioGroup value={value.dir} onValueChange={(v) => onChange({ ...value, dir: v as FeedDir })}>
          {(() => {
            const o = SORT_OPTIONS.find((s) => s.value === value.sort) ?? SORT_OPTIONS[0];
            return (
              <>
                <DropdownMenuRadioItem value="desc">{o.desc}</DropdownMenuRadioItem>
                <DropdownMenuRadioItem value="asc">{o.asc}</DropdownMenuRadioItem>
              </>
            );
          })()}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** Topics, channels and location. Lists load when the popover opens. */
export function FilterPopover({
  value,
  onChange,
  hideChannels = false,
  hideTopics = false,
}: {
  value: FeedParams;
  onChange: (p: FeedParams) => void;
  /** Channel pages filter one channel already. */
  hideChannels?: boolean;
  /** Topic pages filter one topic already. */
  hideTopics?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const count = activeFilterCount({ ...value, channels: hideChannels ? [] : value.channels, topics: hideTopics ? [] : value.topics });
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger className={controlButton} aria-label={count ? `Filter, ${count} active` : "Filter"}>
        <Filter className="h-4 w-4" aria-hidden />
        Filter
        {count > 0 && (
          <span className="inline-flex h-5 min-w-5 items-center justify-center rounded-full bg-[hsl(var(--edition-accent))] px-1.5 text-[11px] font-bold text-white">
            {count}
          </span>
        )}
      </PopoverTrigger>
      <PopoverContent align="end" className="w-[min(22rem,calc(100vw-2rem))] p-0">
        {open && <FilterPanel value={value} onChange={onChange} hideChannels={hideChannels} hideTopics={hideTopics} />}
      </PopoverContent>
    </Popover>
  );
}

function FilterPanel({
  value,
  onChange,
  hideChannels,
  hideTopics,
}: {
  value: FeedParams;
  onChange: (p: FeedParams) => void;
  hideChannels: boolean;
  hideTopics: boolean;
}) {
  const ids = useId();
  const topics = useTopics(!hideTopics);
  const channels = useFeedChannels(!hideChannels);
  const [topicQuery, setTopicQuery] = useState("");
  const [channelQuery, setChannelQuery] = useState("");

  const topicList = useMemo(() => {
    const all = topics.data?.topics ?? [];
    const q = topicQuery.trim().toLowerCase();
    const list = q ? all.filter((t) => t.name.toLowerCase().includes(q)) : all;
    // Chosen first, then by size.
    return [...list].sort((a, b) => Number(value.topics.includes(b.slug)) - Number(value.topics.includes(a.slug))).slice(0, 60);
  }, [topics.data, topicQuery, value.topics]);

  const channelList = useMemo(() => {
    const all = channels.data ?? [];
    const q = channelQuery.trim().toLowerCase();
    const list = q ? all.filter((c) => c.name.toLowerCase().includes(q)) : all;
    return [...list].sort((a, b) => Number(value.channels.includes(b.id)) - Number(value.channels.includes(a.id))).slice(0, 60);
  }, [channels.data, channelQuery, value.channels]);

  const toggle = <T,>(arr: T[], v: T) => (arr.includes(v) ? arr.filter((x) => x !== v) : [...arr, v]);
  const count = activeFilterCount({ ...value, channels: hideChannels ? [] : value.channels, topics: hideTopics ? [] : value.topics });

  return (
    <div className="max-h-[min(70vh,560px)] overflow-y-auto overscroll-contain">
      <div className="flex items-center justify-between border-b border-[hsl(var(--edition-border-hair))] px-4 py-3">
        <h2 className="text-[15px] font-semibold">Filter stories</h2>
        {count > 0 && (
          <button
            type="button"
            className="text-[13px] font-medium text-[hsl(var(--edition-accent))] hover:underline"
            onClick={() => onChange({ ...value, topics: hideTopics ? value.topics : [], channels: hideChannels ? value.channels : [], location: "" })}
          >
            Clear all
          </button>
        )}
      </div>

      {!hideTopics && (
      <fieldset className="border-b border-[hsl(var(--edition-border-hair))] px-4 py-3">
        <legend className="sr-only">Topics</legend>
        <p aria-hidden className="mb-2 text-[12px] font-semibold uppercase tracking-wide text-[hsl(var(--edition-text-muted))]">
          Topics
        </p>
        <SearchField id={`${ids}-tq`} value={topicQuery} onChange={setTopicQuery} placeholder="Find a topic" label="Find a topic" />
        <div className="mt-2 max-h-40 space-y-0.5 overflow-y-auto">
          {topics.isPending && <p className="py-2 text-sm text-[hsl(var(--edition-text-muted))]">Loading topics…</p>}
          {topics.isError && <p className="py-2 text-sm text-[hsl(var(--edition-text-muted))]">Topics are not available right now.</p>}
          {topicList.map((t) => (
            <CheckRow
              key={t.slug}
              id={`${ids}-t-${t.slug}`}
              checked={value.topics.includes(t.slug)}
              onChange={() => onChange({ ...value, topics: toggle(value.topics, t.slug) })}
              label={t.name}
              meta={t.count}
            />
          ))}
          {topics.data && !topicList.length && <p className="py-2 text-sm text-[hsl(var(--edition-text-muted))]">No topic matches.</p>}
        </div>
      </fieldset>
      )}

      {!hideChannels && (
        <fieldset className="border-b border-[hsl(var(--edition-border-hair))] px-4 py-3">
          <legend className="sr-only">Channels</legend>
          <p aria-hidden className="mb-2 text-[12px] font-semibold uppercase tracking-wide text-[hsl(var(--edition-text-muted))]">
            Channels
          </p>
          <SearchField id={`${ids}-cq`} value={channelQuery} onChange={setChannelQuery} placeholder="Find a channel" label="Find a channel" />
          <div className="mt-2 max-h-40 space-y-0.5 overflow-y-auto">
            {channels.isPending && <p className="py-2 text-sm text-[hsl(var(--edition-text-muted))]">Loading channels…</p>}
            {channels.isError && <p className="py-2 text-sm text-[hsl(var(--edition-text-muted))]">Channels are not available right now.</p>}
            {channelList.map((c) => (
              <CheckRow
                key={c.id}
                id={`${ids}-c-${c.id}`}
                checked={value.channels.includes(c.id)}
                onChange={() => onChange({ ...value, channels: toggle(value.channels, c.id) })}
                label={c.name}
                meta={c.articleCount}
              />
            ))}
          </div>
        </fieldset>
      )}

      <div className="px-4 py-3">
        <LocationField value={value.location} onChange={(location) => onChange({ ...value, location })} />
      </div>
    </div>
  );
}

function SearchField(props: { id: string; value: string; onChange: (v: string) => void; placeholder: string; label: string }) {
  return (
    <div className="relative">
      <Search className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[hsl(var(--edition-text-dim))]" aria-hidden />
      <input
        id={props.id}
        type="search"
        value={props.value}
        onChange={(e) => props.onChange(e.target.value)}
        placeholder={props.placeholder}
        aria-label={props.label}
        className="h-9 w-full rounded-lg border border-[hsl(var(--edition-border))] bg-transparent pl-8 pr-2 text-[14px] placeholder:text-[hsl(var(--edition-text-dim))] focus:outline-none focus:ring-2 focus:ring-[hsl(var(--edition-accent))]"
      />
    </div>
  );
}

function CheckRow({ id, checked, onChange, label, meta }: { id: string; checked: boolean; onChange: () => void; label: string; meta?: number }) {
  return (
    <label htmlFor={id} className="flex min-h-9 cursor-pointer items-center gap-2.5 rounded-md px-1 text-[14px] hover:bg-[hsl(var(--edition-panel))]">
      <Checkbox id={id} checked={checked} onCheckedChange={onChange} />
      <span className="min-w-0 flex-1 truncate">{label}</span>
      {typeof meta === "number" && <span className="text-[12px] tabular-nums text-[hsl(var(--edition-text-dim))]">{meta}</span>}
    </label>
  );
}

/** Location: free text (substring match on the server) with suggestions from the server. */
function LocationField({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  const id = useId();
  const [text, setText] = useState(value);
  const [showList, setShowList] = useState(false);
  const [active, setActive] = useState(-1);
  useEffect(() => setText(value), [value]);
  const suggestions = useLocations(showList ? text : "");
  const list = (suggestions.data?.locations ?? []).filter((l) => l.toLowerCase() !== value.toLowerCase());

  const commit = (v: string) => {
    setText(v);
    setShowList(false);
    setActive(-1);
    onChange(v.trim());
  };

  return (
    <div className="relative">
      <label htmlFor={id} className="mb-2 block text-[12px] font-semibold uppercase tracking-wide text-[hsl(var(--edition-text-muted))]">
        Location
      </label>
      <div className="relative">
        <MapPin className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[hsl(var(--edition-text-dim))]" aria-hidden />
        <input
          id={id}
          role="combobox"
          aria-expanded={showList && list.length > 0}
          aria-controls={`${id}-list`}
          aria-autocomplete="list"
          aria-activedescendant={active >= 0 ? `${id}-opt-${active}` : undefined}
          value={text}
          placeholder="City or country, e.g. Paris"
          onChange={(e) => {
            setText(e.target.value);
            setShowList(true);
            setActive(-1);
          }}
          onFocus={() => setShowList(true)}
          onBlur={() => setTimeout(() => setShowList(false), 150)}
          onKeyDown={(e) => {
            if (e.key === "ArrowDown") {
              e.preventDefault();
              setActive((a) => Math.min(a + 1, list.length - 1));
            } else if (e.key === "ArrowUp") {
              e.preventDefault();
              setActive((a) => Math.max(a - 1, -1));
            } else if (e.key === "Enter") {
              e.preventDefault();
              commit(active >= 0 && list[active] ? list[active] : text);
            } else if (e.key === "Escape" && showList) {
              e.stopPropagation();
              setShowList(false);
            }
          }}
          className="h-9 w-full rounded-lg border border-[hsl(var(--edition-border))] bg-transparent pl-8 pr-16 text-[14px] placeholder:text-[hsl(var(--edition-text-dim))] focus:outline-none focus:ring-2 focus:ring-[hsl(var(--edition-accent))]"
        />
        {text !== value && text.trim() && (
          <button
            type="button"
            onClick={() => commit(text)}
            className="absolute right-1 top-1/2 h-7 -translate-y-1/2 rounded-md bg-[hsl(var(--edition-text))] px-2.5 text-[12px] font-semibold text-[hsl(var(--edition-bg))]"
          >
            Apply
          </button>
        )}
        {value && text === value && (
          <button
            type="button"
            onClick={() => commit("")}
            aria-label="Clear location"
            className="absolute right-1 top-1/2 inline-flex h-7 w-7 -translate-y-1/2 items-center justify-center rounded-md hover:bg-[hsl(var(--edition-panel))]"
          >
            <X className="h-4 w-4" aria-hidden />
          </button>
        )}
      </div>
      {showList && list.length > 0 && (
        <ul
          id={`${id}-list`}
          role="listbox"
          className="absolute left-0 right-0 top-full z-50 mt-1 max-h-48 overflow-y-auto rounded-lg border border-[hsl(var(--edition-border))] bg-popover p-1 shadow-md"
        >
          {list.map((l, i) => (
            <li
              key={l}
              id={`${id}-opt-${i}`}
              role="option"
              aria-selected={i === active}
              onMouseDown={(e) => {
                e.preventDefault();
                commit(l);
              }}
              className={cn(
                "flex cursor-pointer items-center gap-2 rounded-md px-2 py-1.5 text-[14px]",
                i === active ? "bg-[hsl(var(--edition-panel))]" : "hover:bg-[hsl(var(--edition-panel))]"
              )}
            >
              <MapPin className="h-3.5 w-3.5 text-[hsl(var(--edition-text-dim))]" aria-hidden />
              {l}
            </li>
          ))}
        </ul>
      )}
      {value && <p className="mt-1.5 text-[12px] text-[hsl(var(--edition-text-muted))]">Showing stories from places matching “{value}”.</p>}
    </div>
  );
}

/** The active filters as removable chips, plus the sort when it is not the default. */
export function ActiveFilters({
  value,
  onChange,
  hideChannels = false,
  hideTopics = false,
}: {
  value: FeedParams;
  onChange: (p: FeedParams) => void;
  hideChannels?: boolean;
  hideTopics?: boolean;
}) {
  const topics = useTopics(!hideTopics && value.topics.length > 0);
  const channels = useFeedChannels(!hideChannels && value.channels.length > 0);
  const topicName = (slug: string) => topics.data?.topics.find((t) => t.slug === slug)?.name ?? slug.replace(/-/g, " ");
  const channelName = (id: number) => channels.data?.find((c) => c.id === id)?.name ?? `Channel ${id}`;
  const chips: { key: string; label: string; remove: () => void }[] = [];
  if (!hideTopics)
    value.topics.forEach((t) =>
    chips.push({ key: `t-${t}`, label: `Topic: ${topicName(t)}`, remove: () => onChange({ ...value, topics: value.topics.filter((x) => x !== t) }) })
  );
  if (!hideChannels)
    value.channels.forEach((c) =>
      chips.push({ key: `c-${c}`, label: `Channel: ${channelName(c)}`, remove: () => onChange({ ...value, channels: value.channels.filter((x) => x !== c) }) })
    );
  if (value.location) chips.push({ key: "loc", label: `Location: ${value.location}`, remove: () => onChange({ ...value, location: "" }) });
  const sorted = value.sort !== "newest" || value.dir !== "desc";
  if (!chips.length && !sorted) return null;

  return (
    <div className="flex flex-wrap items-center gap-2" aria-label="Active filters">
      {sorted && (
        <span className="inline-flex h-8 items-center gap-1.5 rounded-full bg-[hsl(var(--edition-panel))] px-3 text-[13px] text-[hsl(var(--edition-text-secondary))]">
          <Check className="h-3.5 w-3.5" aria-hidden /> Sorted: {sortLabel(value)}
          <button
            type="button"
            onClick={() => onChange({ ...value, sort: "newest", dir: "desc" })}
            aria-label="Reset sort to newest first"
            className="-mr-1 inline-flex h-6 w-6 items-center justify-center rounded-full hover:bg-[hsl(var(--edition-border))]"
          >
            <X className="h-3.5 w-3.5" aria-hidden />
          </button>
        </span>
      )}
      {chips.map((c) => (
        <span
          key={c.key}
          className="inline-flex h-8 max-w-full items-center gap-1.5 rounded-full bg-[hsl(var(--edition-accent))]/10 px-3 text-[13px] font-medium text-[hsl(var(--edition-text))]"
        >
          <span className="truncate">{c.label}</span>
          <button
            type="button"
            onClick={c.remove}
            aria-label={`Remove ${c.label}`}
            className="-mr-1 inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full hover:bg-[hsl(var(--edition-accent))]/20"
          >
            <X className="h-3.5 w-3.5" aria-hidden />
          </button>
        </span>
      ))}
      {chips.length + (sorted ? 1 : 0) > 1 && (
        <button
          type="button"
          onClick={() =>
            onChange({
              ...value,
              sort: "newest",
              dir: "desc",
              topics: hideTopics ? value.topics : [],
              channels: hideChannels ? value.channels : [],
              location: "",
            })
          }
          className="h-8 px-2 text-[13px] font-medium text-[hsl(var(--edition-accent))] hover:underline"
        >
          Clear all
        </button>
      )}
    </div>
  );
}
