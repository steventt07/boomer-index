import { Compass, GitCompareArrows, History, Monitor, Moon, Sparkles, Sun } from "lucide-react";
import { useEffect, useEffectEvent, useMemo, useState } from "react";
import { CompanyLogo } from "@/components/company-logo";
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
  CommandSeparator,
} from "@/components/ui/command";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { heat } from "@/lib/levels";
import type { RecentSearch } from "@/lib/recent-searches";
import { sanitizeText } from "@/lib/safe-text";
import {
  filterSearchSuggestions,
  pickQuickTryCompanies,
  type SearchCandidate,
} from "@/lib/search-suggestions";
import { setThemeMode } from "@/lib/theme";

const SECTION_JUMPS = [
  { id: "#rankings", label: "Jump to Company Rankings (AI Labs, YC, Fortune 500)" },
  { id: "#index", label: "Jump to Index over time & Biggest movers" },
  { id: "#board", label: "Jump to The board (Freshest / Most cooked / Industries)" },
  { id: "#feed", label: "Jump to Daily Hacks & Threat Radar" },
  { id: "#methodology", label: "Jump to How we score methodology" },
] as const;

export function CommandPalette({
  open,
  onOpenChange,
  searchIndex,
  recentSearches = [],
  onSelectCached,
  onLookup,
  onStartCompare,
  canCompare,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  searchIndex: readonly SearchCandidate[];
  recentSearches?: readonly RecentSearch[] | undefined;
  onSelectCached: (domain: string) => void;
  onLookup: (queryOrDomain: string) => void;
  onStartCompare?: (() => void) | undefined;
  canCompare: boolean;
}) {
  const [input, setInput] = useState("");

  const handleOpenChange = (next: boolean) => {
    if (!next) setInput("");
    onOpenChange(next);
  };

  const handleShortcut = useEffectEvent(() => {
    handleOpenChange(!open);
  });

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        handleShortcut();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  const companies = useMemo(
    () =>
      input.trim().length > 0
        ? filterSearchSuggestions(searchIndex, input, 8)
        : pickQuickTryCompanies(searchIndex, 6),
    [searchIndex, input],
  );

  const trimmed = input.trim();

  const pickCompany = (item: SearchCandidate) => {
    handleOpenChange(false);
    if (item.hasLookup) onSelectCached(item.domain);
    else onLookup(item.domain);
  };

  const jumpTo = (hash: string) => {
    handleOpenChange(false);
    const el = document.querySelector(hash);
    if (el) el.scrollIntoView({ behavior: "smooth", block: "start" });
  };

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent className="top-3 translate-y-0 overflow-hidden bg-popover p-0 text-popover-foreground sm:top-[50%] sm:-translate-y-1/2">
        <DialogTitle className="sr-only">Command palette</DialogTitle>
        <DialogDescription className="sr-only">
          Search companies, run live lookups, jump to page sections, or change theme.
        </DialogDescription>
        <Command
          shouldFilter={false}
          className="[&_[cmdk-group-heading]]:px-2 [&_[cmdk-group-heading]]:font-medium [&_[cmdk-group-heading]]:text-muted-foreground [&_[cmdk-group]:not([hidden])_~[cmdk-group]]:pt-0 [&_[cmdk-group]]:px-2 [&_[cmdk-input-wrapper]_svg]:h-5 [&_[cmdk-input-wrapper]_svg]:w-5 [&_[cmdk-input]]:h-12 [&_[cmdk-item]]:px-2 [&_[cmdk-item]]:py-2.5"
        >
          <CommandInput
            value={input}
            onValueChange={setInput}
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            placeholder="Search any company, domain, batch, or command…"
          />
          <CommandList>
            <CommandEmpty>
              No matching saved companies. Press Enter or type 2+ characters to live lookup.
            </CommandEmpty>

            {!trimmed && recentSearches.length > 0 && (
              <CommandGroup heading="Recent lookups">
                {recentSearches.map((item) => (
                  <CommandItem
                    key={`recent-${item.domain}`}
                    value={`recent ${item.name} ${item.domain}`}
                    onSelect={() => {
                      handleOpenChange(false);
                      onSelectCached(item.domain);
                    }}
                    className="flex cursor-pointer items-center justify-between gap-3"
                  >
                    <div className="flex min-w-0 items-center gap-2.5">
                      <History
                        className="size-4 shrink-0 text-muted-foreground"
                        aria-hidden="true"
                      />
                      <div className="min-w-0">
                        <p className="truncate text-sm font-medium text-foreground">
                          {sanitizeText(item.name, 120)}
                        </p>
                        <p className="truncate font-mono text-xs text-muted-foreground">
                          {sanitizeText(item.domain, 253)}
                        </p>
                      </div>
                    </div>
                    {!item.incomplete && item.score !== null ? (
                      <span
                        className="shrink-0 font-mono text-xs font-bold tabular-nums"
                        style={{ color: heat(item.score) }}
                      >
                        {item.score}%
                      </span>
                    ) : (
                      <span className="shrink-0 text-xs text-muted-foreground">Incomplete</span>
                    )}
                  </CommandItem>
                ))}
              </CommandGroup>
            )}

            {companies.length > 0 && (
              <CommandGroup heading={trimmed ? "Matching companies" : "Featured companies"}>
                {companies.map((item) => (
                  <CommandItem
                    key={item.domain}
                    value={`${item.name} ${item.domain}`}
                    onSelect={() => pickCompany(item)}
                    className="flex cursor-pointer items-center justify-between gap-3"
                  >
                    <div className="flex min-w-0 items-center gap-2.5">
                      <CompanyLogo src={item.logo} name={item.name} size="sm" />
                      <div className="min-w-0">
                        <p className="truncate text-sm font-medium text-foreground">
                          {sanitizeText(item.name, 120)}
                        </p>
                        <p className="truncate font-mono text-xs text-muted-foreground">
                          {sanitizeText(item.domain, 253)} · {sanitizeText(item.tag, 80)}
                        </p>
                      </div>
                    </div>
                    {item.hasLookup && !item.incomplete && item.score !== null ? (
                      <span
                        className="shrink-0 font-mono text-xs font-bold tabular-nums"
                        style={{ color: heat(item.score) }}
                      >
                        {item.score}% · Instant
                      </span>
                    ) : item.hasLookup ? (
                      <span className="shrink-0 text-xs text-muted-foreground">Incomplete</span>
                    ) : (
                      <span className="inline-flex shrink-0 items-center gap-1 text-xs text-muted-foreground">
                        <Sparkles className="size-3 text-ember" aria-hidden="true" />
                        Live ~30s
                      </span>
                    )}
                  </CommandItem>
                ))}
              </CommandGroup>
            )}

            {trimmed.length >= 2 && (
              <CommandGroup heading="Live research">
                <CommandItem
                  value={`live-lookup-${trimmed}`}
                  onSelect={() => {
                    handleOpenChange(false);
                    onLookup(trimmed);
                  }}
                  className="cursor-pointer"
                >
                  <Sparkles className="mr-2 size-4 text-ember" aria-hidden="true" />
                  <span>
                    Run live lookup for <strong>&ldquo;{trimmed}&rdquo;</strong>
                  </span>
                </CommandItem>
              </CommandGroup>
            )}

            <CommandSeparator />

            <CommandGroup heading="Navigation & actions">
              {canCompare && onStartCompare && (
                <CommandItem
                  value="compare-companies"
                  onSelect={() => {
                    handleOpenChange(false);
                    onStartCompare();
                  }}
                  className="cursor-pointer"
                >
                  <GitCompareArrows className="mr-2 size-4" aria-hidden="true" />
                  <span>Compare current company with another…</span>
                </CommandItem>
              )}
              {SECTION_JUMPS.map((item) => (
                <CommandItem
                  key={item.id}
                  value={item.label}
                  onSelect={() => jumpTo(item.id)}
                  className="cursor-pointer"
                >
                  <Compass className="mr-2 size-4 text-muted-foreground" aria-hidden="true" />
                  <span>{item.label}</span>
                </CommandItem>
              ))}
            </CommandGroup>

            <CommandSeparator />

            <CommandGroup heading="Theme">
              <CommandItem
                value="theme-light"
                onSelect={() => {
                  setThemeMode("light");
                  handleOpenChange(false);
                }}
                className="cursor-pointer"
              >
                <Sun className="mr-2 size-4" aria-hidden="true" />
                <span>Switch to Light theme</span>
              </CommandItem>
              <CommandItem
                value="theme-dark"
                onSelect={() => {
                  setThemeMode("dark");
                  handleOpenChange(false);
                }}
                className="cursor-pointer"
              >
                <Moon className="mr-2 size-4" aria-hidden="true" />
                <span>Switch to Dark theme</span>
              </CommandItem>
              <CommandItem
                value="theme-system"
                onSelect={() => {
                  setThemeMode("system");
                  handleOpenChange(false);
                }}
                className="cursor-pointer"
              >
                <Monitor className="mr-2 size-4" aria-hidden="true" />
                <span>Use System theme</span>
              </CommandItem>
            </CommandGroup>
          </CommandList>
        </Command>
      </DialogContent>
    </Dialog>
  );
}
