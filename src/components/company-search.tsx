import { Flame, History, Loader2, Search, Sparkles, X } from "lucide-react";
import {
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent,
  type RefObject,
} from "react";
import { CompanyLogo } from "@/components/company-logo";
import { LevelArtwork } from "@/components/level-artwork";
import { cookedLevel, heat } from "@/lib/levels";
import type { RecentSearch } from "@/lib/recent-searches";
import { sanitizeText } from "@/lib/safe-text";
import {
  filterSearchSuggestions,
  pickQuickTryCompanies,
  type SearchCandidate,
} from "@/lib/search-suggestions";

function SearchSuggestionScore({ item }: { item: SearchCandidate }) {
  if (item.hasLookup && !item.incomplete && item.score !== null) {
    return (
      <span className="inline-flex items-center gap-1.5 rounded-full border border-border bg-background px-2 py-0.5 font-mono text-xs font-semibold tabular-nums">
        <LevelArtwork level={cookedLevel(item.score)} size="xs" className="[&_img]:size-4" />
        <span style={{ color: heat(item.score) }}>{item.score}</span>
        <span className="text-[10px] font-normal text-muted-foreground">Instant</span>
      </span>
    );
  }
  if (item.hasLookup) {
    return (
      <span className="rounded-full bg-muted px-2 py-0.5 text-[11px] font-medium text-muted-foreground">
        Saved · Incomplete
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1 rounded-full border border-border px-2 py-0.5 text-[11px] text-muted-foreground">
      <Sparkles className="size-2.5 text-ember" aria-hidden="true" />
      Live ~30s
    </span>
  );
}

function SearchSuggestionsDropdown({
  listboxId,
  suggestions,
  activeIdx,
  onHoverIdx,
  onChoose,
}: {
  listboxId: string;
  suggestions: readonly SearchCandidate[];
  activeIdx: number;
  onHoverIdx: (idx: number) => void;
  onChoose: (item: SearchCandidate) => void;
}) {
  return (
    <div className="paper-sheet absolute left-0 right-0 top-[calc(100%+0.4rem)] z-30 overflow-hidden rounded-xl bg-popover shadow-xl">
      <ul
        id={listboxId}
        role="listbox"
        aria-label="Matching companies"
        className="max-h-[min(22rem,48dvh)] divide-y divide-border/60 overflow-y-auto overscroll-contain p-1.5"
      >
        {suggestions.map((item, idx) => {
          const active = idx === activeIdx;
          return (
            <li
              key={item.domain}
              id={`${listboxId}-option-${idx}`}
              role="option"
              aria-selected={active}
              onMouseDown={(event) => {
                event.preventDefault();
                onChoose(item);
              }}
              onMouseEnter={() => onHoverIdx(idx)}
              className={`flex min-h-12 cursor-pointer items-center gap-3 rounded-lg px-2.5 py-2 text-left transition ${
                active ? "bg-muted text-foreground" : "hover:bg-muted/70"
              }`}
            >
              <CompanyLogo src={item.logo} name={item.name} size="sm" />
              <span className="min-w-0 flex-1">
                <span className="flex flex-wrap items-center gap-1.5">
                  <span className="truncate text-sm font-semibold text-foreground">
                    {sanitizeText(item.name, 120)}
                  </span>
                  <span className="rounded bg-muted px-1.5 py-0.5 font-mono text-[10px] text-muted-foreground">
                    {sanitizeText(item.tag, 80)}
                  </span>
                </span>
                <span className="block truncate font-mono text-xs text-muted-foreground">
                  {sanitizeText(item.domain, 253)}
                </span>
              </span>
              <span className="shrink-0 text-right">
                <SearchSuggestionScore item={item} />
              </span>
            </li>
          );
        })}
      </ul>
      <div
        aria-hidden="true"
        className="hidden items-center justify-between border-t border-border/70 bg-muted/40 px-3 py-1.5 font-mono text-[10px] text-muted-foreground sm:flex"
      >
        <span>↑↓ navigate · ↵ open · Esc close</span>
        <span>
          {suggestions.length} match{suggestions.length === 1 ? "" : "es"}
        </span>
      </div>
    </div>
  );
}

function QuickTryRow({
  quickTry,
  busy,
  onChoose,
}: {
  quickTry: readonly SearchCandidate[];
  busy: boolean;
  onChoose: (item: SearchCandidate) => void;
}) {
  if (quickTry.length === 0) return null;
  return (
    <div className="no-scrollbar mt-3 flex flex-nowrap items-center justify-start gap-1.5 overflow-x-auto overscroll-x-contain pb-0.5 text-xs sm:flex-wrap sm:justify-center sm:overflow-visible sm:pb-0">
      <span className="mr-1 shrink-0 text-muted-foreground">Try:</span>
      {quickTry.map((item) => {
        const scored = item.hasLookup && !item.incomplete && item.score !== null;
        return (
          <button
            key={item.domain}
            type="button"
            disabled={busy}
            onClick={() => onChoose(item)}
            className="paper-btn inline-flex min-h-9 shrink-0 items-center gap-1.5 rounded-full px-3 py-1 font-medium text-foreground transition disabled:opacity-50"
          >
            <span className="font-mono text-[11px]">{sanitizeText(item.domain, 253)}</span>
            {scored && (
              <span
                className="inline-flex items-center gap-1 font-mono text-[11px] font-semibold tabular-nums"
                style={{ color: heat(item.score!) }}
              >
                <span
                  aria-hidden="true"
                  className="size-1.5 rounded-full"
                  style={{ backgroundColor: heat(item.score!) }}
                />
                {item.score}
              </span>
            )}
          </button>
        );
      })}
    </div>
  );
}

function RecentSearchesRow({
  recentSearches,
  busy,
  onQueryChange,
  onSelectCached,
  onClearRecent,
}: {
  recentSearches: readonly RecentSearch[];
  busy: boolean;
  onQueryChange: (value: string) => void;
  onSelectCached: (domain: string) => void;
  onClearRecent?: (() => void) | undefined;
}) {
  if (recentSearches.length === 0) return null;
  return (
    <div className="no-scrollbar mt-2.5 flex flex-nowrap items-center justify-start gap-1.5 overflow-x-auto overscroll-x-contain pb-0.5 text-xs sm:flex-wrap sm:justify-center sm:overflow-visible sm:pb-0">
      <span className="inline-flex shrink-0 items-center gap-1 text-muted-foreground">
        <History className="size-3" aria-hidden="true" />
        <span>Recent:</span>
      </span>
      {recentSearches.map((item) => (
        <button
          key={item.domain}
          type="button"
          disabled={busy}
          onClick={() => {
            onQueryChange(item.domain);
            onSelectCached(item.domain);
          }}
          className="inline-flex min-h-9 shrink-0 items-center gap-1.5 rounded-full border border-border/80 bg-background px-2.5 py-1 text-foreground transition hover:border-foreground/35 hover:bg-muted disabled:opacity-50"
        >
          <span className="font-mono text-[11px]">{item.domain}</span>
          {!item.incomplete && item.score !== null && (
            <span
              className="font-mono text-[11px] font-semibold tabular-nums"
              style={{ color: heat(item.score) }}
            >
              {item.score}
            </span>
          )}
        </button>
      ))}
      {onClearRecent && (
        <button
          type="button"
          onClick={onClearRecent}
          aria-label="Clear recent searches"
          className="inline-flex min-h-9 shrink-0 items-center px-2 py-1 text-[11px] text-muted-foreground transition hover:text-foreground"
        >
          Clear
        </button>
      )}
    </div>
  );
}

export function CompanySearch({
  query,
  onQueryChange,
  onSubmitQuery,
  onSelectCached,
  busy,
  pendingLive,
  searchIndex,
  recentSearches = [],
  onClearRecent,
  inputRef,
}: {
  query: string;
  onQueryChange: (value: string) => void;
  onSubmitQuery: (queryOrDomain: string) => void;
  onSelectCached: (domain: string) => void;
  busy: boolean;
  pendingLive: boolean;
  searchIndex: readonly SearchCandidate[];
  recentSearches?: readonly RecentSearch[] | undefined;
  onClearRecent?: (() => void) | undefined;
  inputRef: RefObject<HTMLInputElement | null>;
}) {
  const [focused, setFocused] = useState(false);
  const [selection, setSelection] = useState<{ query: string; index: number }>({
    query: "",
    index: -1,
  });
  const activeIdx = selection.query === query ? selection.index : -1;
  const containerRef = useRef<HTMLDivElement>(null);
  const listboxId = useId();

  const suggestions = useMemo(
    () => filterSearchSuggestions(searchIndex, query, 7),
    [searchIndex, query],
  );
  const quickTry = useMemo(() => pickQuickTryCompanies(searchIndex, 4), [searchIndex]);
  const showDropdown = focused && !busy && query.trim().length > 0 && suggestions.length > 0;

  useEffect(() => {
    const onPointerDown = (event: PointerEvent) => {
      if (!containerRef.current?.contains(event.target as Node)) {
        setFocused(false);
      }
    };
    document.addEventListener("pointerdown", onPointerDown);
    return () => document.removeEventListener("pointerdown", onPointerDown);
  }, []);

  const choose = (item: SearchCandidate) => {
    setFocused(false);
    setSelection({ query: item.domain, index: -1 });
    onQueryChange(item.domain);
    if (item.hasLookup) onSelectCached(item.domain);
    else onSubmitQuery(item.domain);
  };

  const handleSubmit = (event: FormEvent) => {
    event.preventDefault();
    if (busy || query.trim().length < 2) return;
    setFocused(false);
    onSubmitQuery(query.trim());
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (!showDropdown) return;
    if (event.key === "ArrowDown") {
      event.preventDefault();
      setSelection((prev) => {
        const cur = prev.query === query ? prev.index : -1;
        return { query, index: cur + 1 >= suggestions.length ? 0 : cur + 1 };
      });
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      setSelection((prev) => {
        const cur = prev.query === query ? prev.index : -1;
        return { query, index: cur <= 0 ? suggestions.length - 1 : cur - 1 };
      });
    } else if (event.key === "Escape") {
      event.preventDefault();
      setFocused(false);
      setSelection({ query, index: -1 });
    } else if (event.key === "Enter" && activeIdx >= 0 && suggestions[activeIdx]) {
      event.preventDefault();
      choose(suggestions[activeIdx]!);
    }
  };

  return (
    <div
      id="search"
      ref={containerRef}
      className="mx-auto mt-6 max-w-xl scroll-mt-28 sm:mt-10 md:scroll-mt-24"
    >
      <form onSubmit={handleSubmit} className="relative flex flex-col gap-2 sm:flex-row">
        <label htmlFor="q" className="sr-only">
          Company name or domain
        </label>
        <div className="relative flex-1">
          <Search
            className="pointer-events-none absolute left-3.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground"
            aria-hidden="true"
          />
          <input
            ref={inputRef}
            id="q"
            role="combobox"
            inputMode="search"
            enterKeyHint="search"
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            aria-autocomplete="list"
            aria-expanded={showDropdown}
            aria-controls={showDropdown ? listboxId : undefined}
            aria-activedescendant={
              showDropdown && activeIdx >= 0 ? `${listboxId}-option-${activeIdx}` : undefined
            }
            value={query}
            onFocus={() => setFocused(true)}
            onChange={(event) => {
              onQueryChange(event.target.value);
              setFocused(true);
            }}
            onKeyDown={handleKeyDown}
            placeholder="Company or domain, e.g. okta.com"
            autoComplete="off"
            className="paper-well h-12 w-full rounded-xl pl-10 pr-11 text-base outline-hidden transition focus:border-ember/60 focus:bg-card focus:ring-4 focus:ring-ember/15"
          />
          {query.length === 0 && !busy && (
            <kbd
              aria-hidden="true"
              className="pointer-events-none absolute right-3 top-1/2 hidden -translate-y-1/2 rounded border border-border bg-muted px-1.5 py-0.5 font-mono text-[10px] text-muted-foreground sm:inline-block"
            >
              /
            </kbd>
          )}
          {query.length > 0 && !busy && (
            <button
              type="button"
              onClick={() => {
                onQueryChange("");
                inputRef.current?.focus();
              }}
              aria-label="Clear search query"
              className="absolute right-1.5 top-1/2 inline-flex size-9 -translate-y-1/2 items-center justify-center rounded-md text-muted-foreground transition hover:bg-muted hover:text-foreground"
            >
              <X className="size-4" aria-hidden="true" />
            </button>
          )}

          {showDropdown && (
            <SearchSuggestionsDropdown
              listboxId={listboxId}
              suggestions={suggestions}
              activeIdx={activeIdx}
              onHoverIdx={(idx) => setSelection({ query, index: idx })}
              onChoose={choose}
            />
          )}
        </div>

        <button
          type="submit"
          disabled={busy || query.trim().length < 2}
          className="paper-btn-ink inline-flex h-12 items-center justify-center gap-2 rounded-xl px-6 font-semibold transition disabled:opacity-50"
        >
          {pendingLive ? (
            <Loader2 className="size-4 animate-spin" aria-hidden="true" />
          ) : (
            <Flame className="size-4" aria-hidden="true" />
          )}
          Check
        </button>
      </form>

      <QuickTryRow quickTry={quickTry} busy={busy} onChoose={choose} />
      <RecentSearchesRow
        recentSearches={recentSearches}
        busy={busy}
        onQueryChange={onQueryChange}
        onSelectCached={onSelectCached}
        onClearRecent={onClearRecent}
      />
    </div>
  );
}
