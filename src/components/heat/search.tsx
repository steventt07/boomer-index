import { ADDRESS_NOTICE } from "@/lib/visitor-data";
import {
  useId,
  useMemo,
  useState,
  type KeyboardEvent,
  type ReactNode,
  type RefObject,
} from "react";
import { normalizePublicDomain } from "@/lib/manifest.mjs";
import type { RecentSearch } from "@/lib/recent-searches";
import { sanitizeText } from "@/lib/safe-text";
import { filterSearchSuggestions, type SearchCandidate } from "@/lib/search-suggestions";
import { HeatLogo } from "./parts";

/**
 * Finds a saved company, or looks up a new one. Saved companies cost nothing; a new lookup only
 * runs when someone asks for it, exactly as before.
 */
export function Search({
  index,
  recent,
  query,
  busy,
  inputRef,
  onQueryChange,
  onPick,
  viewControls,
  directoryUnavailable,
  onOpen,
  onLookup,
  onClearRecent,
}: {
  index: readonly SearchCandidate[];
  recent: readonly RecentSearch[];
  query: string;
  busy: boolean;
  inputRef: RefObject<HTMLInputElement | null>;
  onQueryChange: (next: string) => void;
  viewControls: ReactNode;
  directoryUnavailable: boolean;
  onOpen: (domain: string) => void;
  onPick: (item: SearchCandidate, from: DOMRect | null) => void;
  onLookup: (query: string) => void;
  onClearRecent: () => void;
}) {
  const id = useId();
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const typed = query.trim();
  const byDomain = useMemo(() => new Map(index.map((item) => [item.domain, item])), [index]);
  const domain = normalizePublicDomain(typed);
  const candidate = domain ? byDomain.get(domain) : undefined;
  const saved = candidate?.hasLookup;
  const direct = domain && (saved || directoryUnavailable) ? domain : null;
  const showingRecent = typed === "";
  const matches = useMemo(() => {
    if (typed) return filterSearchSuggestions(index, typed, 6);
    return recent.map(
      (row): SearchCandidate =>
        byDomain.get(row.domain) ?? { ...row, logo: null, tag: "", hasLookup: true },
    );
  }, [index, typed, recent, byDomain]);
  const listed = open && !busy ? matches : [];

  const pick = (item: SearchCandidate) => {
    const from = inputRef.current?.getBoundingClientRect() ?? null;
    onQueryChange(sanitizeText(item.name, 80));
    setOpen(false);
    inputRef.current?.blur();
    if (item.hasLookup) onPick(item, from);
    else onLookup(item.domain);
  };

  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key === "Escape") setOpen(false);
    if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
    event.preventDefault();
    if (!open) setOpen(true);
    if (!matches.length) return;
    const step = event.key === "ArrowDown" ? 1 : -1;
    setActive((active + step + matches.length + (active < 0 && step < 0 ? 1 : 0)) % matches.length);
  };

  const onSubmit = () => {
    const chosen = listed[active];
    if (chosen) return pick(chosen);
    if (direct) {
      setOpen(false);
      onOpen(direct);
      return;
    }
    const same = typed.toLowerCase().replace(/^www\./, "");
    const exact = matches.find((m) => m.domain === same || m.name.toLowerCase() === same);
    if (typed && exact) return pick(exact);
    if (typed.length >= 2) {
      setOpen(false);
      onLookup(typed);
    }
  };

  return (
    <form
      role="search"
      className="bi-search"
      onSubmit={(event) => {
        event.preventDefault();
        if (!busy) onSubmit();
      }}
    >
      <div className="bi-search-heading">
        <label htmlFor={`${id}-field`}>Find a company</label>
        {viewControls}
      </div>
      <div className="bi-search-row">
        <input
          ref={inputRef}
          id={`${id}-field`}
          type="text"
          role="combobox"
          inputMode="search"
          aria-expanded={listed.length > 0}
          aria-controls={`${id}-list`}
          aria-autocomplete="list"
          aria-activedescendant={listed[active] ? `${id}-${active}` : undefined}
          autoComplete="off"
          autoCapitalize="none"
          autoCorrect="off"
          spellCheck={false}
          enterKeyHint="search"
          maxLength={200}
          placeholder="Name or website"
          value={query}
          onChange={(event) => {
            onQueryChange(event.target.value);
            setOpen(true);
            setActive(-1);
          }}
          onFocus={(event) => {
            event.target.select();
            setActive(-1);
            setOpen(true);
          }}
          onBlur={() => setOpen(false)}
          onKeyDown={onKeyDown}
        />
        <button type="submit" disabled={busy}>
          {busy ? "Checking" : "Check"}
        </button>
      </div>
      {direct && (
        <a href={"/c/" + direct} className="bi-direct bi-link">
          {saved && (
            <HeatLogo
              src={candidate.logo}
              domain={direct}
              name={candidate.name}
              score={candidate.score}
            />
          )}
          <span>
            {saved ? "Open full report for " : "Check for a saved report for "}
            {direct}
          </span>
        </a>
      )}
      <div
        className="bi-search-list"
        hidden={!listed.length && !(open && !busy && !direct && typed.length > 1)}
      >
        {showingRecent && listed.length > 0 && (
          <p>
            You looked at these
            <button
              type="button"
              className="bi-textbutton"
              onPointerDown={(event) => event.preventDefault()}
              onClick={() => {
                setOpen(false);
                onClearRecent();
              }}
            >
              Clear
            </button>
          </p>
        )}
        <ul id={`${id}-list`} role="listbox" aria-label="Companies">
          {listed.map((item, i) => (
            <li
              key={item.domain}
              id={`${id}-${i}`}
              role="option"
              aria-selected={i === active}
              onPointerDown={(event) => event.preventDefault()}
              onPointerMove={() => i !== active && setActive(i)}
              onClick={() => pick(item)}
            >
              <HeatLogo src={item.logo} domain={item.domain} name={item.name} score={item.score} />
              <span>
                {sanitizeText(item.name, 80)} <small>{item.domain}</small>
              </span>
              <span>
                {item.score !== null
                  ? `${item.score}% cooked`
                  : item.hasLookup
                    ? item.tag === "Saved · unranked"
                      ? item.tag
                      : "No score yet"
                    : "New: about 30 seconds"}
              </span>
            </li>
          ))}
        </ul>
        {typed.length > 1 && !listed.length && (
          <p>
            Press Check to look up this company. A new lookup takes about 30 seconds.{" "}
            {ADDRESS_NOTICE}
          </p>
        )}
      </div>
    </form>
  );
}
