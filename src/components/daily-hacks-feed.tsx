import { Check, Copy, ExternalLink, Flame, Rss, Search, ShieldAlert, X } from "lucide-react";
import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import { CompanyLogo } from "@/components/company-logo";
import { feedLogo } from "@/lib/feed-logos";
import { IndustryFilterControl } from "@/components/industry-controls";
import { Badge } from "@/components/ui/badge";
import { displayDate } from "@/lib/display-date";
import type { PublicFeedRow } from "@/lib/feeds";
import { displayCompanyName } from "@/lib/company-display";
import { UNCATEGORIZED_LABEL } from "@/lib/industry";
import type { IndustryFilter } from "@/lib/industry-stats";
import { ALL_INDUSTRIES } from "@/lib/industry-stats";
import { cookedLevel, heat } from "@/lib/levels";
import { sanitizeText } from "@/lib/safe-text";
import { hostLabel } from "@/lib/url-host";

type RadarTab = "all" | "hack" | "cve";
const PAGE_SIZE = 12;

const TABS: Array<{ id: RadarTab; label: string }> = [
  { id: "all", label: "All" },
  { id: "hack", label: "Incident reports" },
  { id: "cve", label: "Exploited CVEs" },
];

function isRecentDay(dateIso: string, referenceIso: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}/.test(dateIso) || !/^\d{4}-\d{2}-\d{2}/.test(referenceIso)) {
    return false;
  }
  const dateMs = Date.parse(`${dateIso.slice(0, 10)}T00:00:00Z`);
  const refMs = Date.parse(`${referenceIso.slice(0, 10)}T00:00:00Z`);
  if (!Number.isFinite(dateMs) || !Number.isFinite(refMs)) return false;
  return refMs - dateMs <= 2 * 86_400_000 && dateMs <= refMs + 86_400_000;
}

function sourceBadgeClass(kind: "hack" | "cve", label: string): string {
  if (kind === "cve") return "bg-muted text-foreground";
  if (label === "SEC 8-K" || label === "HIBP Verified") {
    return "border border-cooked/35 bg-cooked/10 text-cooked";
  }
  return "border border-ember/35 bg-ember/10 text-ember";
}

function externalLinkLabel(item: PublicFeedRow, sourceLabel: string): string {
  if (item.cveId) {
    if (sourceLabel === "Cloudflare Zero Wire") return "Zero Wire";
    if (sourceLabel === "cve.now") return "cve.now";
    return "NVD";
  }
  if (sourceLabel === "SEC 8-K") return "SEC filing";
  if (sourceLabel === "HIBP Verified") return "HIBP";
  return hostLabel(item.sourceUrl);
}

function filterRadarItems(items: PublicFeedRow[], tab: RadarTab, search: string, limit: number) {
  const hackItems = items.filter((item) => (item.kind ?? (item.cveId ? "cve" : "hack")) === "hack");
  const cveItems = items.filter((item) => (item.kind ?? (item.cveId ? "cve" : "hack")) === "cve");
  const tabItems = tab === "hack" ? hackItems : tab === "cve" ? cveItems : items;
  const query = search.trim().toLowerCase();
  const filteredItems = query
    ? tabItems.filter(
        (item) =>
          item.companyName.toLowerCase().includes(query) ||
          (item.domain ?? "").toLowerCase().includes(query) ||
          item.headline.toLowerCase().includes(query) ||
          (item.cveId ?? "").toLowerCase().includes(query) ||
          (item.sourceLabel ?? "").toLowerCase().includes(query),
      )
    : tabItems;
  const visibleItems = query ? filteredItems : filteredItems.slice(0, limit);
  const remainingCount = query ? 0 : Math.max(0, filteredItems.length - visibleItems.length);
  return {
    hackItems,
    cveItems,
    counts: { all: items.length, hack: hackItems.length, cve: cveItems.length } as Record<
      RadarTab,
      number
    >,
    filteredItems,
    visibleItems,
    remainingCount,
    query,
  };
}

function radarEmptyMessage(query: string, industry: IndustryFilter, tab: RadarTab): string {
  if (query) return "No threat radar items match that filter.";
  if (industry !== ALL_INDUSTRIES) {
    return "No recent feed items match this filter and industry. Try All industries or All.";
  }
  if (tab === "hack") return "No incident reports recorded in the latest feed window yet.";
  if (tab === "cve") return "No CISA KEV items matched in the latest 90-day window.";
  return "Nothing mappable in the latest public feeds yet.";
}

function nextRadarTab(key: string, index: number): RadarTab | null {
  let nextIndex = index;
  if (key === "ArrowRight") nextIndex = (index + 1) % TABS.length;
  else if (key === "ArrowLeft") nextIndex = (index - 1 + TABS.length) % TABS.length;
  else if (key === "Home") nextIndex = 0;
  else if (key === "End") nextIndex = TABS.length - 1;
  else return null;
  return TABS[nextIndex]?.id ?? null;
}

function RadarToolbar({
  tab,
  counts,
  hacks7d,
  hacks90d,
  cves90d,
  lastUpdatedAt,
  rssHref,
  jsonFeedHref,
  copiedFeed,
  onSelectTab,
  onCopySlack,
}: {
  tab: RadarTab;
  counts: Record<RadarTab, number>;
  hacks7d: number;
  hacks90d: number;
  cves90d: number;
  lastUpdatedAt?: string | null | undefined;
  rssHref: string;
  jsonFeedHref: string;
  copiedFeed: boolean;
  onSelectTab: (next: RadarTab) => void;
  onCopySlack: () => void;
}) {
  const handleTabKeyDown = (event: KeyboardEvent<HTMLButtonElement>, index: number) => {
    const target = nextRadarTab(event.key, index);
    if (!target) return;
    event.preventDefault();
    onSelectTab(target);
    document.getElementById(`radar-tab-${target}`)?.focus();
  };

  return (
    <div className="mt-4 flex flex-col gap-2.5 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between sm:gap-3">
      <div
        role="tablist"
        aria-label="Threat feed filter"
        className="paper-well grid w-full grid-cols-3 rounded-xl p-1 sm:inline-flex sm:w-auto"
      >
        {TABS.map((t, index) => {
          const active = tab === t.id;
          return (
            <button
              key={t.id}
              id={`radar-tab-${t.id}`}
              type="button"
              role="tab"
              aria-selected={active}
              tabIndex={active ? 0 : -1}
              onClick={() => onSelectTab(t.id)}
              onKeyDown={(e) => handleTabKeyDown(e, index)}
              className={`inline-flex min-h-10 items-center justify-center gap-1 rounded-lg px-1.5 py-1.5 text-center text-[11px] leading-tight font-semibold transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ember sm:min-h-9 sm:gap-1.5 sm:px-3 sm:text-xs ${
                active ? "paper-btn text-foreground" : "text-muted-foreground hover:text-foreground"
              }`}
            >
              {t.id === "hack" && (
                <Flame className="size-3.5 shrink-0 text-cooked" aria-hidden="true" />
              )}
              <span>{t.label}</span>
              <span className="font-mono text-[10px] opacity-80 tabular-nums sm:text-[11px]">
                ({counts[t.id]})
              </span>
            </button>
          );
        })}
      </div>

      <div className="flex flex-wrap items-center gap-2 font-mono text-xs text-muted-foreground">
        <Badge variant="destructive-outline" size="xs" className="font-mono">
          <ShieldAlert className="size-3" aria-hidden="true" />
          {hacks7d > 0 ? `${hacks7d} hacks (7d)` : `${hacks90d} hacks (90d)`}
        </Badge>
        <Badge variant="outline" size="xs" className="bg-card font-mono text-muted-foreground">
          {cves90d} exploited CVEs (90d)
        </Badge>
        {lastUpdatedAt && (
          <Badge variant="outline" size="xs" className="bg-card font-mono text-muted-foreground">
            Checked <time dateTime={lastUpdatedAt}>{displayDate(lastUpdatedAt)}</time>
          </Badge>
        )}
        <a
          href={rssHref}
          target="_blank"
          rel="noopener noreferrer"
          className="paper-btn inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-foreground transition"
        >
          <Rss className="size-3 text-ember" aria-hidden="true" />
          RSS XML
        </a>
        <a
          href={jsonFeedHref}
          target="_blank"
          rel="noopener noreferrer"
          className="paper-btn inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-foreground transition"
        >
          JSON Feed
        </a>
        <button
          type="button"
          onClick={onCopySlack}
          className="paper-btn inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-foreground transition"
        >
          {copiedFeed ? (
            <Check className="size-3 text-fresh" aria-hidden="true" />
          ) : (
            <Copy className="size-3" aria-hidden="true" />
          )}
          {copiedFeed ? "Copied Slack /feed" : "Slack /feed"}
        </button>
      </div>
    </div>
  );
}

function RadarSearchInput({
  search,
  onChange,
  onClear,
}: {
  search: string;
  onChange: (next: string) => void;
  onClear: () => void;
}) {
  return (
    <div className="relative mt-4">
      <label htmlFor="radar-search" className="sr-only">
        Filter daily hacks and CVEs
      </label>
      <Search
        className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground"
        aria-hidden="true"
      />
      <input
        id="radar-search"
        type="search"
        inputMode="search"
        enterKeyHint="search"
        value={search}
        onChange={(e) => onChange(e.target.value)}
        placeholder="Filter by company, domain, CVE, or source…"
        className="paper-well h-11 w-full rounded-xl pl-9 pr-11 text-base outline-hidden transition focus:border-foreground focus:ring-2 focus:ring-ember/30 sm:h-10 sm:text-sm"
      />
      {search.length > 0 && (
        <button
          type="button"
          onClick={onClear}
          aria-label="Clear radar filter"
          className="absolute right-1.5 top-1/2 inline-flex size-9 -translate-y-1/2 items-center justify-center rounded-lg text-muted-foreground hover:bg-muted hover:text-foreground"
        >
          <X className="size-4" aria-hidden="true" />
        </button>
      )}
    </div>
  );
}

export function DailyHacksFeed({
  items,
  stats,
  lastUpdatedAt,
  onSelect,
  onLookup,
  loading,
  industry,
  industries,
  onIndustryChange,
  filterPending,
  embedded = false,
}: {
  items: PublicFeedRow[];
  stats?: { hacksLast7d: number; hacksLast90d: number; cvesLast90d: number } | undefined;
  lastUpdatedAt?: string | null | undefined;
  onSelect: (domain: string) => void;
  onLookup?: ((domain: string) => void) | undefined;
  loading: boolean;
  industry: IndustryFilter;
  industries: string[];
  onIndustryChange: (value: IndustryFilter) => void;
  filterPending: boolean;
  embedded?: boolean;
}) {
  const [tab, setTab] = useState<RadarTab>("all");
  const [search, setSearch] = useState("");
  const [limit, setLimit] = useState(PAGE_SIZE);
  const [copiedFeed, setCopiedFeed] = useState(false);
  const copyFeedTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (copyFeedTimerRef.current) clearTimeout(copyFeedTimerRef.current);
    };
  }, []);

  const origin =
    typeof window !== "undefined"
      ? window.location.origin.replace(/\/+$/, "")
      : "https://boomerindex.com";
  const industryQuery =
    industry !== ALL_INDUSTRIES ? `?industry=${encodeURIComponent(industry)}` : "";
  const rssHref = `/api/public/feed.xml${industryQuery}`;
  const jsonFeedHref = `/api/public/feed.json${industryQuery}`;

  const copySlackFeed = async () => {
    try {
      await navigator.clipboard?.writeText(`/feed subscribe ${origin}${rssHref}`);
      setCopiedFeed(true);
      if (copyFeedTimerRef.current) clearTimeout(copyFeedTimerRef.current);
      copyFeedTimerRef.current = setTimeout(() => setCopiedFeed(false), 2000);
    } catch {
      // Clipboard unavailable.
    }
  };

  const { hackItems, cveItems, counts, filteredItems, visibleItems, remainingCount, query } =
    filterRadarItems(items, tab, search, limit);
  const referenceDay = lastUpdatedAt ?? items[0]?.date ?? "";
  const sectionClass = embedded
    ? "mt-6 scroll-mt-24"
    : "mt-14 scroll-mt-28 border-t border-foreground/20 pt-8 md:scroll-mt-24";

  return (
    <section id="feed" className={sectionClass} aria-labelledby="feed-title">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h2 id="feed-title" className="font-display text-2xl font-bold sm:text-3xl">
            Daily hacks &amp; live threat radar
          </h2>
          <p className="mt-1 text-sm text-muted-foreground">
            Continuously updated from SEC Form 8-K Item 1.05 filings, Have I Been Pwned verified
            breaches, security press RSS, breaking news, and CISA KEV. New reports can trigger a
            priority refresh. Review the sources to check whether a company was directly affected.
          </p>
        </div>
        <IndustryFilterControl
          label="Feed industry"
          value={industry}
          options={industries}
          onChange={onIndustryChange}
          pending={filterPending}
        />
      </div>

      <RadarToolbar
        tab={tab}
        counts={counts}
        hacks7d={stats?.hacksLast7d ?? 0}
        hacks90d={stats?.hacksLast90d ?? hackItems.length}
        cves90d={stats?.cvesLast90d ?? cveItems.length}
        lastUpdatedAt={lastUpdatedAt}
        rssHref={rssHref}
        jsonFeedHref={jsonFeedHref}
        copiedFeed={copiedFeed}
        onSelectTab={(next) => {
          setTab(next);
          setLimit(PAGE_SIZE);
        }}
        onCopySlack={() => void copySlackFeed()}
      />

      {items.length > 0 && (
        <RadarSearchInput
          search={search}
          onChange={(next) => {
            setSearch(next);
            setLimit(PAGE_SIZE);
          }}
          onClear={() => {
            setSearch("");
            setLimit(PAGE_SIZE);
          }}
        />
      )}

      {visibleItems.length === 0 ? (
        <div className="paper-sheet mt-5 rounded-xl border-dashed p-6 text-center text-sm text-muted-foreground">
          {radarEmptyMessage(query, industry, tab)}
        </div>
      ) : (
        <>
          <ul
            className={`mt-4 grid grid-cols-1 gap-3 md:grid-cols-2 transition-opacity ${
              filterPending ? "opacity-60" : ""
            }`}
          >
            {visibleItems.map((item) => (
              <li
                key={`${item.domain ?? item.companyName}:${item.cveId ?? item.sourceUrl}`}
                className="min-w-0"
              >
                <RadarCard
                  item={item}
                  referenceDay={referenceDay}
                  onSelect={onSelect}
                  onLookup={onLookup}
                  loading={loading}
                />
              </li>
            ))}
          </ul>
          {remainingCount > 0 && (
            <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
              <button
                type="button"
                onClick={() => setLimit((prev) => prev + PAGE_SIZE)}
                className="inline-flex min-h-10 flex-1 items-center justify-center rounded-lg border border-border bg-card px-4 py-1.5 text-xs font-semibold text-foreground transition hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ember sm:flex-initial"
              >
                Show {Math.min(PAGE_SIZE, remainingCount)} more ({remainingCount} remaining)
              </button>
              {remainingCount > PAGE_SIZE && (
                <button
                  type="button"
                  onClick={() => setLimit(filteredItems.length)}
                  className="inline-flex min-h-10 flex-1 items-center justify-center rounded-lg border border-border bg-background px-3 py-1.5 text-xs font-medium text-muted-foreground transition hover:text-foreground sm:flex-initial"
                >
                  Show all ({filteredItems.length})
                </button>
              )}
            </div>
          )}
        </>
      )}
    </section>
  );
}

function RadarCardScoreStatus({ item, canLookup }: { item: PublicFeedRow; canLookup: boolean }) {
  if (item.rescorePending) {
    return (
      <span className="shrink-0 text-right">
        {item.score !== null && (
          <span
            className="block font-mono text-base font-semibold tabular-nums opacity-60"
            style={{ color: heat(item.score) }}
          >
            {item.score}%
          </span>
        )}
        <Badge variant="destructive-outline" size="xs" radius="full" className="mt-0.5">
          Refresh queued
        </Badge>
      </span>
    );
  }
  if (item.score !== null) {
    const level = cookedLevel(item.score);
    return (
      <span className="shrink-0 text-right">
        <span
          className="block font-mono text-lg font-semibold tabular-nums"
          style={{ color: heat(item.score) }}
        >
          {item.score}%
        </span>
        <span className="block text-xs text-muted-foreground">
          <span aria-hidden="true" className="mr-1">
            {level.emoji}
          </span>
          {level.name}
        </span>
      </span>
    );
  }
  if (canLookup) {
    return (
      <Badge variant="warning-outline" size="sm" radius="full" className="shrink-0">
        Queued · Click to score
      </Badge>
    );
  }
  return (
    <Badge variant="secondary" size="sm" radius="full" className="shrink-0 text-muted-foreground">
      Not scored yet
    </Badge>
  );
}

function radarCardAction(
  item: PublicFeedRow,
  onSelect: (domain: string) => void,
  onLookup?: (domain: string) => void,
): { onClick: () => void; ariaLabel: string } | null {
  const domain = item.domain;
  if (!domain) return null;
  const safeName = sanitizeText(item.companyName, 160);
  if (item.score !== null) {
    return {
      onClick: () => onSelect(domain),
      ariaLabel: `${safeName}, ${item.score}% cooked. Open saved breakdown.`,
    };
  }
  if (onLookup) {
    return {
      onClick: () => onLookup(domain),
      ariaLabel: `${safeName} (${sanitizeText(domain, 253)}). Score company now.`,
    };
  }
  return null;
}

function RadarCard({
  item,
  referenceDay,
  onSelect,
  onLookup,
  loading,
}: {
  item: PublicFeedRow;
  referenceDay: string;
  onSelect: (domain: string) => void;
  onLookup?: ((domain: string) => void) | undefined;
  loading: boolean;
}) {
  const kind = item.kind ?? (item.cveId ? "cve" : "hack");
  const sourceLabel = sanitizeText(
    item.sourceLabel ?? (kind === "cve" ? "CISA KEV" : "Public news"),
    80,
  );
  const safeCompanyName = sanitizeText(item.companyName, 160);
  const displayName = sanitizeText(displayCompanyName(safeCompanyName), 160);
  const safeHeadline = sanitizeText(item.headline, 400);
  const safeCveId = item.cveId ? sanitizeText(item.cveId, 60) : null;
  const safeIndustry =
    item.industry && item.industry !== UNCATEGORIZED_LABEL
      ? sanitizeText(item.industry, 100)
      : null;
  const isNew = isRecentDay(item.date, referenceDay);
  const date = displayDate(item.date);
  const action = radarCardAction(item, onSelect, onLookup);

  const cardBody = (
    <>
      <span className="flex items-start gap-2.5 sm:items-center sm:gap-3">
        <CompanyLogo src={feedLogo(item)} domain={item.domain} name={safeCompanyName} size="md" />
        <span className="min-w-0 flex-1">
          <span className="block break-words font-semibold leading-tight sm:truncate">
            {displayName}
          </span>
          <span className="mt-1 flex flex-wrap items-center gap-1.5 font-mono text-xs text-muted-foreground">
            <span
              className={`rounded px-1.5 py-0.5 text-[10px] font-semibold ${sourceBadgeClass(kind, sourceLabel)}`}
            >
              {sourceLabel}
            </span>
            {safeCveId && <span>{safeCveId}</span>}
            {isNew && (
              <Badge variant="destructive-light" size="xs" radius="full" className="font-bold">
                NEW
              </Badge>
            )}
          </span>
          {safeIndustry && (
            <span className="mt-0.5 block text-xs text-muted-foreground">{safeIndustry}</span>
          )}
        </span>
        <RadarCardScoreStatus item={item} canLookup={Boolean(item.domain && onLookup)} />
      </span>
      <span className="mt-3 block break-words text-sm font-medium leading-snug">
        {safeHeadline}
      </span>
    </>
  );

  return (
    <article
      role="listitem"
      className="paper-clipping flex min-w-0 flex-col justify-between rounded-xl p-4 transition hover:border-foreground/45"
    >
      {action ? (
        <button
          type="button"
          disabled={loading}
          onClick={action.onClick}
          aria-label={action.ariaLabel}
          className="block w-full text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ember disabled:cursor-wait disabled:opacity-60"
        >
          {cardBody}
        </button>
      ) : (
        <div>{cardBody}</div>
      )}

      <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
        <span className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <time dateTime={item.date}>{date}</time>
          {item.moreCount > 0 && <span>{item.moreCount} more in the last 90 days</span>}
        </span>
        <a
          href={item.sourceUrl}
          target="_blank"
          rel="noopener noreferrer"
          className="-mr-2 inline-flex min-h-9 items-center gap-1 rounded-md px-2 font-mono text-xs text-ember underline-offset-2 hover:underline"
        >
          {externalLinkLabel(item, sourceLabel)} <ExternalLink className="size-3" />
        </a>
      </div>
    </article>
  );
}
