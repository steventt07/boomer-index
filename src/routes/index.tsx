import { createFileRoute } from "@tanstack/react-router";
import { queryOptions, useMutation, useQuery, useQueryClient, useSuspenseQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { useCallback, useEffect, useMemo, useRef, useState, useTransition, type FormEvent } from "react";
import { ChevronDown, ExternalLink, Loader2, Sparkles } from "lucide-react";
import {
  boomerScore,
  getCachedLookup,
  getCohorts,
  getFortune500,
  getLeaderboard,
  getSecuritySummary,
  getVulnerabilityFeed,
  maintainFeeds,
  refreshSecuritySummary,
} from "@/lib/boomer.functions";
import { COOKED_LEVELS, cookedLevel, heat, type CookedLevel } from "@/lib/levels";
import type { PublicFeedRow } from "@/lib/feeds";
import { UNCATEGORIZED_LABEL } from "@/lib/industry";
import { sendFeedback } from "@/lib/feedback.functions";
import { ALL_INDUSTRIES, availableIndustries, type IndustryFilter } from "@/lib/industry-stats";
import { IndustryFilterControl } from "@/components/industry-controls";
import { displayDate } from "@/lib/display-date";
import { BiggestMovers, CompositeHistory, MethodologyChangelog } from "@/components/leaderboard-history";
import { CompanyLogo } from "@/components/company-logo";
import { CohortRankings } from "@/components/cohort-rankings";
import { TopNav } from "@/components/top-nav";
import { CompanySearch } from "@/components/company-search";
import { LookupProgress } from "@/components/lookup-progress";
import { ResultView } from "@/components/result-view";
import { CompareView } from "@/components/compare-view";
import { UnifiedLeaderboard } from "@/components/unified-leaderboard";
import { CommandPalette } from "@/components/command-palette";
import { BackToTop } from "@/components/back-to-top";
import { buildSearchIndex } from "@/lib/search-suggestions";
import { hostLabel } from "@/lib/url-host";

const DOMAIN_PARAM = /^(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/;

function parseDomainParam(value: unknown): string | undefined {
  const raw = typeof value === "string" ? value.trim().toLowerCase() : "";
  const cleaned = raw.replace(/^[a-z]+:\/\//, "").replace(/^www\./, "").split(/[/?#]/)[0] ?? "";
  return DOMAIN_PARAM.test(cleaned) ? cleaned : undefined;
}

const leaderboardQueryOptions = (industry: IndustryFilter = ALL_INDUSTRIES) =>
  queryOptions({
    queryKey: ["leaderboard", industry],
    queryFn: () => getLeaderboard({ data: { industry } }),
    staleTime: 60_000,
  });

const vulnerabilityFeedQueryOptions = (industry: IndustryFilter = ALL_INDUSTRIES) =>
  queryOptions({
    queryKey: ["vulnerability-feed", industry],
    queryFn: () => getVulnerabilityFeed({ data: { industry } }),
    staleTime: 60_000,
  });

const fortune500QueryOptions = () =>
  queryOptions({
    queryKey: ["fortune500"],
    queryFn: () => getFortune500(),
    staleTime: 60_000,
  });

const cohortsQueryOptions = () =>
  queryOptions({
    queryKey: ["cohorts"],
    queryFn: () => getCohorts(),
    staleTime: 60_000,
  });

export const Route = createFileRoute("/")({
  staticData: { sitemap: true },
  validateSearch: (search: Record<string, unknown>): { company?: string; compare?: string } => {
    const company = parseDomainParam(search["company"]);
    const compare = parseDomainParam(search["compare"]);
    return {
      ...(company ? { company } : {}),
      ...(compare && compare !== company ? { compare } : {}),
    };
  },
  loader: async ({ context }) => {
    await Promise.all([
      context.queryClient.ensureQueryData(leaderboardQueryOptions()),
      context.queryClient.ensureQueryData(vulnerabilityFeedQueryOptions()),
      context.queryClient.ensureQueryData(fortune500QueryOptions()),
      context.queryClient.ensureQueryData(cohortsQueryOptions()),
    ]);
  },
  head: () => ({
    meta: [
      { title: "Boomer Index — how cooked is their stack?" },
      {
        name: "description",
        content: "Type a company, get a sourced 0–100 score of how cooked its software stack is. Public signals only.",
      },
      { property: "og:title", content: "Boomer Index" },
      { property: "og:description", content: "How cooked is their stack? Public signals, real sources." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
  }),
  component: Index,
});

function Index() {
  const { company: searchCompany, compare: searchCompare } = Route.useSearch();
  const navigate = Route.useNavigate();
  const [query, setQuery] = useState("");
  const [pendingLabel, setPendingLabel] = useState<string | undefined>(undefined);
  const [compareOpen, setCompareOpen] = useState(Boolean(searchCompare));
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [boardIndustry, setBoardIndustry] = useState<IndustryFilter>(ALL_INDUSTRIES);
  const [feedIndustry, setFeedIndustry] = useState<IndustryFilter>(ALL_INDUSTRIES);
  const [boardSelection, setBoardSelection] = useState<IndustryFilter>(ALL_INDUSTRIES);
  const [feedSelection, setFeedSelection] = useState<IndustryFilter>(ALL_INDUSTRIES);
  const [boardPending, transitionBoard] = useTransition();
  const [feedPending, transitionFeed] = useTransition();
  const queryClient = useQueryClient();
  const resultRef = useRef<HTMLElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const loadedDomainRef = useRef<string | null>(null);
  const loadedCompareRef = useRef<string | null>(null);
  const shouldScrollCachedRef = useRef(false);

  const { data: board } = useSuspenseQuery(leaderboardQueryOptions(boardIndustry));
  const { data: feed } = useSuspenseQuery(vulnerabilityFeedQueryOptions(feedIndustry));
  const { data: fortune500 } = useSuspenseQuery(fortune500QueryOptions());
  const { data: cohorts } = useSuspenseQuery(cohortsQueryOptions());
  const lookup = useServerFn(boomerScore);
  const cachedLookup = useServerFn(getCachedLookup);
  const maintain = useServerFn(maintainFeeds);

  const searchIndex = useMemo(
    () => buildSearchIndex(board, cohorts, fortune500),
    [board, cohorts, fortune500],
  );

  const totalScoredCompanies = useMemo(
    () => board.industryAverages.reduce((sum, group) => sum + group.count, 0),
    [board.industryAverages],
  );

  const refreshBoard = useCallback(() => {
    void queryClient.invalidateQueries({ queryKey: ["leaderboard"] });
    void queryClient.invalidateQueries({ queryKey: ["vulnerability-feed"] });
    void queryClient.invalidateQueries({ queryKey: ["fortune500"] });
    void queryClient.invalidateQueries({ queryKey: ["cohorts"] });
    void queryClient.invalidateQueries({ queryKey: ["history-composite"] });
    void queryClient.invalidateQueries({ queryKey: ["history-movers"] });
  }, [queryClient]);

  const syncSearchParams = useCallback(
    (company?: string, compare?: string) => {
      void navigate({
        to: "/",
        search: {
          ...(company ? { company } : {}),
          ...(compare && compare !== company ? { compare } : {}),
        },
        replace: true,
        resetScroll: false,
      });
    },
    [navigate],
  );

  useEffect(() => {
    let active = true;
    maintain()
      .then((result) => {
        if (active && result.ok && (result.ingested || result.drained > 0)) refreshBoard();
      })
      .catch((error: unknown) => console.error("Feed refresh failed", error));
    return () => {
      active = false;
    };
  }, [maintain, refreshBoard]);

  const m = useMutation({
    mutationFn: ({ q, refreshStale }: { q: string; refreshStale?: boolean }) =>
      lookup({ data: { query: q, ...(refreshStale ? { refreshStale: true } : {}) } }),
    onSuccess: (data) => {
      if (!data.ok) return;
      loadedDomainRef.current = data.result.company.domain;
      void refreshBoard();
      syncSearchParams(data.result.company.domain, compareOpen ? loadedCompareRef.current ?? undefined : undefined);
    },
  });

  const cached = useMutation({
    mutationFn: (domain: string) => cachedLookup({ data: { domain } }),
    onSuccess: (data) => {
      if (!data.ok) return;
      loadedDomainRef.current = data.result.company.domain;
      syncSearchParams(data.result.company.domain, compareOpen ? loadedCompareRef.current ?? undefined : undefined);
      if (shouldScrollCachedRef.current) {
        shouldScrollCachedRef.current = false;
        requestAnimationFrame(() =>
          resultRef.current?.scrollIntoView({ behavior: "smooth", block: "start" }),
        );
      }
    },
  });

  const compareLive = useMutation({
    mutationFn: (q: string) => lookup({ data: { query: q } }),
    onSuccess: (data) => {
      if (!data.ok) return;
      loadedCompareRef.current = data.result.company.domain;
      void refreshBoard();
      syncSearchParams(loadedDomainRef.current ?? searchCompany, data.result.company.domain);
    },
  });

  const compareCached = useMutation({
    mutationFn: (domain: string) => cachedLookup({ data: { domain } }),
    onSuccess: (data) => {
      if (!data.ok) return;
      loadedCompareRef.current = data.result.company.domain;
      syncSearchParams(loadedDomainRef.current ?? searchCompany, data.result.company.domain);
    },
  });

  const triggerCached = cached.mutate;
  const resetLookup = m.reset;
  useEffect(() => {
    if (!searchCompany || searchCompany === loadedDomainRef.current) return;
    loadedDomainRef.current = searchCompany;
    shouldScrollCachedRef.current = false;
    resetLookup();
    triggerCached(searchCompany);
  }, [searchCompany, resetLookup, triggerCached]);

  const triggerCompareCached = compareCached.mutate;
  const resetCompareLive = compareLive.reset;
  useEffect(() => {
    if (!searchCompare || searchCompare === loadedCompareRef.current) return;
    loadedCompareRef.current = searchCompare;
    setCompareOpen(true);
    resetCompareLive();
    triggerCompareCached(searchCompare);
  }, [searchCompare, resetCompareLive, triggerCompareCached]);

  const busy = m.isPending || cached.isPending;

  const focusSearch = useCallback(() => {
    window.scrollTo({ top: 0, behavior: "smooth" });
    searchInputRef.current?.focus();
    searchInputRef.current?.select();
  }, []);

  const openCached = (domain: string) => {
    if (busy) return;
    loadedDomainRef.current = domain;
    shouldScrollCachedRef.current = true;
    m.reset();
    cached.mutate(domain);
    requestAnimationFrame(() =>
      resultRef.current?.scrollIntoView({ behavior: "smooth", block: "start" }),
    );
  };

  const lookupCompany = (rawQuery: string, opts?: { refreshStale?: boolean }) => {
    const trimmed = rawQuery.trim();
    if (busy || trimmed.length < 2) return;
    setQuery(trimmed);
    setPendingLabel(trimmed);
    cached.reset();
    m.mutate({ q: trimmed, ...(opts?.refreshStale ? { refreshStale: true } : {}) });
    requestAnimationFrame(() =>
      resultRef.current?.scrollIntoView({ behavior: "smooth", block: "start" }),
    );
  };

  const clearResult = () => {
    loadedDomainRef.current = null;
    loadedCompareRef.current = null;
    setCompareOpen(false);
    m.reset();
    cached.reset();
    compareLive.reset();
    compareCached.reset();
    syncSearchParams();
  };

  const toggleCompare = () => {
    setCompareOpen((prev) => {
      const next = !prev;
      if (!next) {
        loadedCompareRef.current = null;
        compareLive.reset();
        compareCached.reset();
        syncSearchParams(loadedDomainRef.current ?? searchCompany);
      }
      return next;
    });
  };

  const swapComparison = () => {
    const first = res?.ok ? res.result.company.domain : null;
    const second = compareRes?.ok ? compareRes.result.company.domain : null;
    if (!first || !second) return;
    loadedDomainRef.current = second;
    loadedCompareRef.current = first;
    shouldScrollCachedRef.current = false;
    m.reset();
    compareLive.reset();
    cached.mutate(second);
    compareCached.mutate(first);
    syncSearchParams(second, first);
  };

  const res = cached.data ?? m.data;
  const compareRes = compareCached.data ?? compareLive.data;
  const compareBusy = compareCached.isPending || compareLive.isPending;
  const compareError = compareLive.isError || compareCached.isError
    ? "Couldn't load comparison target. Please try again."
    : compareRes && !compareRes.ok
      ? compareRes.message
      : null;

  return (
    <div id="top" className="min-h-screen flex flex-col">
      <TopNav onSearchFocus={focusSearch} onOpenPalette={() => setPaletteOpen(true)} />
      <CommandPalette
        open={paletteOpen}
        onOpenChange={setPaletteOpen}
        searchIndex={searchIndex}
        onSelectCached={openCached}
        onLookup={(domain) => lookupCompany(domain)}
        canCompare={Boolean(res?.ok)}
        onStartCompare={() => {
          setCompareOpen(true);
          requestAnimationFrame(() =>
            resultRef.current?.scrollIntoView({ behavior: "smooth", block: "start" }),
          );
        }}
      />

      <main className="relative flex-1 mx-auto w-full max-w-4xl px-4 pt-8 pb-16 sm:px-6 sm:pt-14 sm:pb-20">
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-0 top-0 -z-10 h-80"
          style={{ background: "var(--hero-glow)" }}
        />

        <header className="text-center">
          <img
            src="/favicon.svg"
            alt=""
            width={52}
            height={52}
            className="mx-auto mb-3.5 size-11 sm:size-13"
          />
          <p className="font-mono text-xs uppercase tracking-[0.25em] text-muted-foreground">
            In an era of mass breaches
          </p>
          <h1 className="mt-3 font-display text-5xl font-bold tracking-tight text-foreground sm:text-7xl">
            Boomer <span className="text-ember">Index</span>
          </h1>
          <p className="mt-3.5 text-base text-muted-foreground sm:text-lg">
            How cooked is their stack? Public signals, real sources.
          </p>
          <div className="mx-auto mt-7 max-w-xl">
            <CookedScale />
          </div>
        </header>

        <CompanySearch
          query={query}
          onQueryChange={setQuery}
          onSubmitQuery={lookupCompany}
          onSelectCached={openCached}
          busy={busy}
          pendingLive={m.isPending}
          searchIndex={searchIndex}
          inputRef={searchInputRef}
        />

        <p className="mt-3 text-center font-mono text-[11px] text-muted-foreground tabular-nums">
          {totalScoredCompanies} scored companies · {cohorts.aiLabs.coverage.scored}/
          {cohorts.aiLabs.coverage.total} AI Labs · {cohorts.yc.coverage.scored}/
          {cohorts.yc.coverage.total} YC · {fortune500.coverage.scored}/
          {fortune500.coverage.total} Fortune 500 · 100% public sources
        </p>

        <section ref={resultRef} className="mt-10 scroll-mt-24" aria-live="polite">
          {busy && (
            <LookupProgress
              mode={m.isPending ? "fresh" : "cached"}
              label={m.isPending ? pendingLabel : undefined}
            />
          )}
          {!busy && (m.isError || cached.isError) && (
            <ErrorBox message="Something went wrong reaching the server. Please try again." />
          )}
          {res && !res.ok && !busy && <ErrorBox message={res.message} />}
          {res && res.ok && !busy && compareOpen && (
            <div className="mb-6">
              <CompareView
                primary={res.result}
                secondary={compareRes?.ok ? compareRes.result : null}
                loadingSecondary={compareBusy}
                errorSecondary={compareError}
                searchIndex={searchIndex}
                onPickCandidate={({ domain, hasLookup }) => {
                  loadedCompareRef.current = domain;
                  compareLive.reset();
                  compareCached.reset();
                  if (hasLookup) compareCached.mutate(domain);
                  else compareLive.mutate(domain);
                }}
                onSubmitQuery={(q) => {
                  compareCached.reset();
                  compareLive.mutate(q);
                }}
                onSwap={swapComparison}
                onClearSecondary={() => {
                  loadedCompareRef.current = null;
                  compareLive.reset();
                  compareCached.reset();
                  syncSearchParams(res.result.company.domain);
                }}
                onCloseCompare={toggleCompare}
              />
            </div>
          )}
          {res && res.ok && !busy && !(compareOpen && compareRes?.ok) && (
            <ResultView
              key={res.result.company.domain}
              r={res.result}
              onSelect={openCached}
              loading={busy}
              onClear={clearResult}
              onCompare={toggleCompare}
              onRefreshStale={(domain) => lookupCompany(domain, { refreshStale: true })}
              comparing={compareOpen}
            />
          )}
        </section>

        <CohortRankings
          aiLabs={cohorts.aiLabs}
          yc={cohorts.yc}
          fortune500={fortune500}
          fortune500Summary={<SecuritySummaryCard />}
          onSelect={openCached}
          onLookup={lookupCompany}
          loading={busy}
        />

        <CompositeHistory />
        <BiggestMovers onSelect={openCached} loading={busy} />

        <UnifiedLeaderboard
          board={board}
          industry={boardSelection}
          pending={boardPending}
          filtered={boardIndustry !== ALL_INDUSTRIES}
          onIndustryChange={(value) => {
            setBoardSelection(value);
            transitionBoard(() => setBoardIndustry(value));
          }}
          onSelect={openCached}
          loading={busy}
        />

        <VulnerabilityFeed
          items={feed.items}
          onSelect={openCached}
          loading={busy || feedPending}
          industry={feedSelection}
          filterPending={feedPending}
          industries={availableIndustries([...board.industries, ...feed.industries])}
          onIndustryChange={(value) => {
            setFeedSelection(value);
            transitionFeed(() => setFeedIndustry(value));
          }}
        />

        <MethodologyChangelog />
        <HowWeScore />
        <FeedbackForm />
      </main>

      <BackToTop />

      <footer className="border-t border-border py-6 px-5 text-center text-sm text-muted-foreground">
        Public signals only. Not a security audit. We never scan or probe anyone's infrastructure.
      </footer>
    </div>
  );
}

function ErrorBox({ message }: { message: string }) {
  return (
    <div
      role="alert"
      className="mx-auto max-w-xl rounded-xl border-2 border-cooked/40 bg-card p-5 text-center text-foreground"
    >
      {message}
    </div>
  );
}

function VulnerabilityFeed({
  items,
  onSelect,
  loading,
  industry,
  industries,
  onIndustryChange,
  filterPending,
}: {
  items: PublicFeedRow[];
  onSelect: (domain: string) => void;
  loading: boolean;
  industry: IndustryFilter;
  industries: string[];
  onIndustryChange: (value: IndustryFilter) => void;
  filterPending: boolean;
}) {
  return (
    <section id="feed" className="mt-12 scroll-mt-24" aria-labelledby="feed-title">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h2 id="feed-title" className="font-display text-3xl font-bold">
            Recently breached / vulnerable
          </h2>
          <p className="mt-1 text-sm text-muted-foreground">
            From CISA’s Known Exploited Vulnerabilities catalog and public news. Based on lookups
            and public feeds, not a complete list.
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
      {items.length === 0 ? (
        <div className="mt-5 rounded-xl border border-dashed border-border bg-card p-6 text-center text-sm text-muted-foreground">
          {industry === ALL_INDUSTRIES
            ? "Nothing mappable in the latest public feeds yet."
            : "No recent feed items in this industry. Choose another industry or All industries."}
        </div>
      ) : (
        <div className="mt-5 grid grid-cols-1 gap-3 md:grid-cols-2">
          {items.map((item) => (
            <FeedItem
              key={`${item.domain ?? item.companyName}:${item.cveId ?? item.sourceUrl}`}
              item={item}
              onSelect={onSelect}
              loading={loading}
            />
          ))}
        </div>
      )}
    </section>
  );
}

function FeedItem({
  item,
  onSelect,
  loading,
}: {
  item: PublicFeedRow;
  onSelect: (domain: string) => void;
  loading: boolean;
}) {
  const date = displayDate(item.date);
  const content = (
    <>
      <span className="flex items-center gap-3">
        <CompanyLogo src={item.logo} name={item.companyName} size="md" />
        <span className="min-w-0 flex-1">
          <span className="block break-words font-semibold leading-tight sm:truncate">
            {item.companyName}
          </span>
          <span className="mt-0.5 flex flex-wrap items-center gap-1.5 font-mono text-xs text-muted-foreground">
            <span className="rounded bg-muted px-1.5 py-0.5 text-[10px] font-semibold text-foreground">
              {item.cveId ? "CISA KEV" : "Public news"}
            </span>
            {item.cveId && <span>{item.cveId}</span>}
          </span>
          <span className="mt-0.5 block text-xs text-muted-foreground">
            {item.industry ?? UNCATEGORIZED_LABEL}
          </span>
        </span>
        {item.score === null ? (
          <span className="shrink-0 rounded-full bg-muted px-2.5 py-1 text-xs font-semibold text-muted-foreground">
            Not scored yet
          </span>
        ) : (
          <span className="shrink-0 text-right">
            <span
              className="block font-mono text-lg font-semibold tabular-nums"
              style={{ color: heat(item.score) }}
            >
              {item.score}
            </span>
            <span className="block text-xs text-muted-foreground">
              <LevelLabel level={cookedLevel(item.score)} />
            </span>
          </span>
        )}
      </span>
      <span className="mt-3 block break-words text-sm font-medium leading-snug">
        {item.headline}
      </span>
      <span className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
        <time dateTime={item.date}>{date}</time>
        {item.moreCount > 0 && <span>{item.moreCount} more in the last 90 days</span>}
      </span>
    </>
  );

  return (
    <article className="min-w-0 rounded-xl border border-border bg-card p-4 transition hover:border-foreground/25">
      {item.score === null ? (
        <div>{content}</div>
      ) : (
        <button
          type="button"
          disabled={loading}
          onClick={() => onSelect(item.domain!)}
          aria-label={`${item.companyName}, score ${item.score}. Open saved breakdown.`}
          className="block w-full text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ember disabled:cursor-wait disabled:opacity-60"
        >
          {content}
        </button>
      )}
      <a
        href={item.sourceUrl}
        target="_blank"
        rel="noopener noreferrer"
        className="mt-3 inline-flex items-center gap-1 font-mono text-xs text-ember underline-offset-2 hover:underline"
      >
        {item.cveId ? "NVD" : hostLabel(item.sourceUrl)} <ExternalLink className="size-3" />
      </a>
    </article>
  );
}

function LevelLabel({ level }: { level: CookedLevel }) {
  return (
    <>
      <span aria-hidden="true" className="mr-1">
        {level.emoji}
      </span>
      {level.name}
    </>
  );
}

function CookedScale({ score }: { score?: number | null }) {
  const active = typeof score === "number" ? cookedLevel(score) : null;
  return (
    <div>
      <ol className="grid grid-cols-5 gap-1.5" aria-label="Cooked levels">
        {COOKED_LEVELS.map((l) => {
          const isActive = active?.name === l.name;
          return (
            <li key={l.name} className="min-w-0">
              <span aria-hidden="true" className="mb-1 block text-center text-sm leading-none">
                {l.emoji}
              </span>
              <div
                className={isActive ? "h-3 rounded-full" : "h-2 rounded-full"}
                style={{
                  backgroundColor: heat((l.min + l.max) / 2),
                  opacity: active && !isActive ? 0.3 : 1,
                  outline: isActive ? "2px solid var(--color-foreground)" : "none",
                  outlineOffset: "2px",
                }}
              />
              <p
                className={`mt-1.5 break-words text-[10px] font-semibold leading-tight sm:text-[11px] ${
                  isActive ? "text-foreground" : "text-muted-foreground"
                }`}
                title={l.name}
              >
                {l.name}
              </p>
              <p className="truncate font-mono text-[10px] text-muted-foreground">
                {l.min}–{l.max}
              </p>
            </li>
          );
        })}
      </ol>
      {active && <p className="mt-3 text-center text-sm text-muted-foreground">{active.blurb}</p>}
    </div>
  );
}

function SecuritySummaryCard() {
  const qc = useQueryClient();
  const fetchSummary = useServerFn(getSecuritySummary);
  const refresh = useServerFn(refreshSecuritySummary);
  const { data, isPending, isError } = useQuery({
    queryKey: ["security-summary"],
    queryFn: () => fetchSummary(),
  });
  const m = useMutation({
    mutationFn: () => refresh(),
    onSuccess: (res) => {
      if (res.ok) qc.setQueryData(["security-summary"], res.state);
    },
  });
  const summary = data?.summary ?? null;
  const date = summary ? displayDate(summary.generatedAt) : null;

  return (
    <section
      className="mt-4 rounded-xl border-2 border-foreground bg-card p-5"
      aria-labelledby="f500-summary-title"
      aria-busy={m.isPending}
    >
      <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-start">
        <div className="min-w-0">
          <h3 id="f500-summary-title" className="flex items-center gap-2 font-display text-xl font-bold">
            <Sparkles className="size-4 shrink-0 text-ember" aria-hidden="true" /> What the security
            signals say
          </h3>
          <p className="mt-1 text-xs text-muted-foreground">
            AI summary of the sourced security signals across scored Fortune 500 companies. Every
            point links its sources.
          </p>
        </div>
        {data && data.companyCount > 0 && (data.stale || !summary) && (
          <button
            type="button"
            onClick={() => m.mutate()}
            disabled={m.isPending}
            className="inline-flex shrink-0 items-center justify-center gap-2 rounded-lg bg-primary px-3 py-2.5 text-sm font-semibold text-primary-foreground transition hover:bg-ember disabled:opacity-50 sm:py-2"
          >
            {m.isPending ? <Loader2 className="size-4 animate-spin" /> : <Sparkles className="size-4" />}
            {summary ? "Update summary" : "Summarize"}
          </button>
        )}
      </div>

      {isPending && <p className="mt-4 text-sm text-muted-foreground">Loading…</p>}
      {isError && (
        <p className="mt-4 text-sm text-muted-foreground">The summary isn't available right now.</p>
      )}
      {m.isPending && (
        <p className="mt-4 text-sm text-muted-foreground">
          Reading every sourced signal… this takes up to a minute.
        </p>
      )}
      {m.data && !m.data.ok && <p className="mt-4 text-sm text-destructive">{m.data.message}</p>}
      {m.isError && (
        <p className="mt-4 text-sm text-destructive">
          Something went wrong reaching the server. Please try again.
        </p>
      )}
      {data && data.companyCount === 0 && (
        <p className="mt-4 text-sm text-muted-foreground">
          No scored Fortune 500 company has sourced security signals yet. Check back as scores
          land.
        </p>
      )}
      {data && data.companyCount > 0 && !summary && !m.isPending && (
        <p className="mt-4 text-sm text-muted-foreground">
          No summary yet for the {data.companyCount} scored companies.
        </p>
      )}

      {summary && (
        <div className="mt-4">
          <p className="font-medium">{summary.headline}</p>
          <ul className="mt-3 space-y-3">
            {summary.themes.map((theme) => (
              <li key={theme.title} className="rounded-lg border border-border bg-background p-3">
                <p className="font-semibold">{theme.title}</p>
                <p className="mt-1 text-sm text-muted-foreground">{theme.summary}</p>
                <ul className="mt-2 flex flex-wrap gap-x-3 gap-y-1">
                  {theme.sources.map((url) => (
                    <li key={url}>
                      <a
                        href={url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 font-mono text-xs text-ember underline-offset-2 hover:underline"
                      >
                        {hostLabel(url)} <ExternalLink className="size-3" aria-hidden="true" />
                      </a>
                    </li>
                  ))}
                </ul>
              </li>
            ))}
          </ul>
          <p className="mt-3 text-xs text-muted-foreground">
            Covers {summary.companyCount} companies and {summary.signalCount} sourced signals ·
            written {date}
            {data?.stale ? " · newer scores have landed since" : ""}. AI-written; check the sources.
          </p>
        </div>
      )}
    </section>
  );
}

function HowWeScore() {
  return (
    <details id="methodology" className="group mt-10 scroll-mt-24 rounded-xl border border-border bg-card p-5">
      <summary className="flex cursor-pointer list-none items-center justify-between font-display text-xl font-bold">
        How we score
        <ChevronDown className="size-5 transition group-open:rotate-180" />
      </summary>
      <div className="mt-4 space-y-3 text-sm text-muted-foreground">
        <p>Higher = more cooked. Every signal must link to a public source, or we drop it.</p>
        <p>The scale: {COOKED_LEVELS.map((l) => `${l.emoji} ${l.name} ${l.min}–${l.max}`).join(" · ")}.</p>
        <ul className="list-disc space-y-1 pl-5">
          <li>
            <b className="text-foreground">Security posture — 45%.</b> Broken into four additive
            sub-pillars (0–100): incident history (0–65 pts: +22 within 12m, +15 for 12–36m, +8 for
            36–60m, max across web/news/SEC, plus +5 for SEC 8-K Item 1.05), disclosure &amp; bounty
            (0–13 pts: 0 verified paid bounty/full safe harbor on Disclose.io, 4 basic VDP/bounty,
            13 otherwise), certifications &amp; audits (0–14 pts: −5 SOC 2, −4 ISO 27001, −8 FedRAMP
            Authorized, max 14 pts credit), and trust transparency (0–8 pts: 0 with a public
            trust/security center). Any confirmed security breach/hack or SEC 8-K Item 1.05
            cybersecurity incident in the last 5 years triggers an automatic{" "}
            <b className="text-foreground">🔥 Fully cooked (81–100)</b> floor on both Security and
            the overall score, preserving relative ordering within 81–100 based on severity, security
            controls, and other metrics (availability-only outages remain in Reliability).
          </li>
          <li>
            <b className="text-foreground">Vulnerabilities fixed — 15%.</b> Combines the unpatched
            CVE share from the last 3 years with a graduated median fix-speed curve (up to 7 days 0,
            30 days 10, 60 days 25, 90 days 40, longer 60). Candidates are prioritized via CISA
            KEV and FIRST EPSS exploitation probability, with dated fix evidence from CVE.org
            timelines, GitHub commits/PRs/releases, OSV.dev fix links, GitHub Security Advisories,
            vendor CSAF feeds, or MITRE CNA-verified NVD records (at least 3 official dated fixes
            needed). CISA KEV membership, due dates, and EPSS percentages stay context-only.
          </li>
          <li>
            <b className="text-foreground">Time to deployment — 15%.</b> Release cadence: daily 10,
            weekly 20, biweekly 30, monthly 40, quarterly 65, annual 85. Measured first per active
            public GitHub repo, declared changelog Atom/RSS feed, or public changelog page
            (excluding boilerplate dates; median gap in the last 180 days, at least 3 releases
            needed) — up to 3 days 10, 10 days 20, 21 days 30, 45 days 40, 120 days 65, longer 85.
          </li>
          <li>
            <b className="text-foreground">Reliability — 15%.</b> Starts at 30. +15 per deduplicated
            notable outage in 2 years (combining research, availability reports, and declared public
            status-page feeds, max +60), −15 for a public status page.
          </li>
          <li>
            <b className="text-foreground">Agentic readiness — 10%.</b> 100, minus 35 for a public
            API, 25 for OpenAPI docs (including APIs.guru &amp; verified GitHub org repos), 40 for an
            official MCP server (including the MCP Registry &amp; verified GitHub org repos). Claims
            require public source URLs.
          </li>
        </ul>
        <p>
          For Vulnerabilities fixed, “No data” means no dated fix record was found in the sources
          checked; official-only scoring needs at least 3.
        </p>
        <p>
          Weights are fixed (45% / 15% / 15% / 15% / 10%). If any non-security metric has no public
          data, the weights of all remaining available metrics (including security) are scaled up
          proportionally to sum to 100%. No security data means no score at all.
        </p>
        <p>
          Results are cached for 7 days. Scores saved before a rule change keep the old rules until
          they're re-researched.
        </p>
      </div>
    </details>
  );
}

function FeedbackForm() {
  const send = useServerFn(sendFeedback);
  const [message, setMessage] = useState("");
  const [email, setEmail] = useState("");
  const m = useMutation({
    mutationFn: send,
    onSuccess: (r) => {
      if (r.ok) {
        setMessage("");
        setEmail("");
      }
    },
  });
  const submit = (e: FormEvent) => {
    e.preventDefault();
    m.mutate({ data: { message, email } });
  };
  return (
    <section
      aria-labelledby="feedback-title"
      className="mx-auto mt-12 max-w-xl rounded-2xl border border-border bg-card p-5"
    >
      <h2 id="feedback-title" className="font-display text-2xl font-bold">
        Got feedback?
      </h2>
      <p className="mt-1 text-sm text-muted-foreground">
        Ideas, bugs, wrong data — tell us and we'll cook up a fix.
      </p>
      <form onSubmit={submit} className="mt-4 space-y-3">
        <label className="block text-sm font-medium">
          Your feedback
          <textarea
            required
            minLength={5}
            maxLength={2000}
            rows={4}
            value={message}
            onChange={(e) => setMessage(e.target.value)}
            className="mt-1 w-full rounded-lg border border-input bg-background p-3 text-sm"
          />
        </label>
        <label className="block text-sm font-medium">
          Email (optional)
          <input
            type="email"
            maxLength={200}
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            className="mt-1 w-full rounded-lg border border-input bg-background p-3 text-sm"
          />
        </label>
        <button
          type="submit"
          disabled={m.isPending}
          className="inline-flex items-center gap-2 rounded-lg bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground disabled:opacity-60"
        >
          {m.isPending && <Loader2 className="h-4 w-4 animate-spin" />}Send feedback
        </button>
        {m.data?.ok && (
          <p role="status" className="text-sm">
            Thanks — got it! 🙌
          </p>
        )}
        {m.data && !m.data.ok && <p role="alert" className="text-sm text-cooked">{m.data.message}</p>}
        {m.isError && (
          <p role="alert" className="text-sm text-cooked">
            Couldn't send that. Please try again.
          </p>
        )}
      </form>
    </section>
  );
}
