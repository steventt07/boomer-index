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
import { COOKED_LEVELS, cookedLevel, heat } from "@/lib/levels";
import { sendFeedback } from "@/lib/feedback.functions";
import { CURRENT_METHOD_VERSION } from "@/lib/history";
import { ALL_INDUSTRIES, availableIndustries, type IndustryFilter } from "@/lib/industry-stats";
import { displayDate } from "@/lib/display-date";
import {
  clearRecentSearches,
  readRecentSearches,
  recordRecentSearch,
  type RecentSearch,
} from "@/lib/recent-searches";
import { BiggestMovers, CompositeHistory, MethodologyChangelog } from "@/components/leaderboard-history";
import { CohortRankings } from "@/components/cohort-rankings";
import { DailyHacksBanner } from "@/components/daily-hacks-banner";
import { DailyHacksFeed } from "@/components/daily-hacks-feed";
import { DeepResearchSection } from "@/components/deep-research-section";
import { DeepScanModal } from "@/components/deep-scan-modal";
import { DeveloperEcosystemSection } from "@/components/developer-ecosystem";
import { SupplyChainRadar } from "@/components/supply-chain-radar";
import { TopNav } from "@/components/top-nav";
import { CompanySearch } from "@/components/company-search";
import { LookupProgress } from "@/components/lookup-progress";
import { ResultView } from "@/components/result-view";
import { CompareView } from "@/components/compare-view";
import { UnifiedLeaderboard } from "@/components/unified-leaderboard";
import { CommandPalette } from "@/components/command-palette";
import { BackToTop } from "@/components/back-to-top";
import { buildSearchIndex } from "@/lib/search-suggestions";
import { isMonetizationEnabled } from "@/lib/deep-scan";
import { parseStackDomains } from "@/lib/stack-audit";
import type { BoomerResult } from "@/lib/scoring";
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
  validateSearch: (
    search: Record<string, unknown>,
  ): { company?: string; compare?: string; stack?: string } => {
    const company = parseDomainParam(search["company"]);
    const compare = parseDomainParam(search["compare"]);
    const rawStack = typeof search["stack"] === "string" ? search["stack"] : "";
    const parsedStack = rawStack ? parseStackDomains(rawStack) : [];
    const stack = parsedStack.length ? parsedStack.join(",") : undefined;
    return {
      ...(company ? { company } : {}),
      ...(compare && compare !== company ? { compare } : {}),
      ...(stack ? { stack } : {}),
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
  const { company: searchCompany, compare: searchCompare, stack: searchStack } = Route.useSearch();
  const navigate = Route.useNavigate();
  const [query, setQuery] = useState("");
  const [pendingLabel, setPendingLabel] = useState<string | undefined>(undefined);
  const [compareOpen, setCompareOpen] = useState(Boolean(searchCompare));
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [deepScanTarget, setDeepScanTarget] = useState<BoomerResult | null>(null);
  const [stackAddSignal, setStackAddSignal] = useState<
    { domain: string; nonce: number } | undefined
  >(undefined);
  const monetizationEnabled = isMonetizationEnabled(import.meta.env["VITE_ENABLE_MONETIZATION"]);
  const [boardIndustry, setBoardIndustry] = useState<IndustryFilter>(ALL_INDUSTRIES);
  const [feedIndustry, setFeedIndustry] = useState<IndustryFilter>(ALL_INDUSTRIES);
  const [boardSelection, setBoardSelection] = useState<IndustryFilter>(ALL_INDUSTRIES);
  const [feedSelection, setFeedSelection] = useState<IndustryFilter>(ALL_INDUSTRIES);
  const [recentSearches, setRecentSearches] = useState<RecentSearch[]>([]);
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
    () => buildSearchIndex(board, cohorts, fortune500, feed.items),
    [board, cohorts, fortune500, feed.items],
  );

  useEffect(() => {
    setRecentSearches(readRecentSearches());
  }, []);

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
      setRecentSearches(
        recordRecentSearch({
          domain: data.result.company.domain,
          name: data.result.company.name,
          score: data.result.score,
          incomplete: data.result.incomplete,
        }),
      );
      void refreshBoard();
      syncSearchParams(data.result.company.domain, compareOpen ? loadedCompareRef.current ?? undefined : undefined);
    },
  });

  const cached = useMutation({
    mutationFn: (domain: string) => cachedLookup({ data: { domain } }),
    onSuccess: (data) => {
      if (!data.ok) return;
      loadedDomainRef.current = data.result.company.domain;
      setRecentSearches(
        recordRecentSearch({
          domain: data.result.company.domain,
          name: data.result.company.name,
          score: data.result.score,
          incomplete: data.result.incomplete,
        }),
      );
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

  const deepScanPreview = useMutation({
    mutationFn: (domain: string) => cachedLookup({ data: { domain } }),
    onSuccess: (data) => {
      if (data.ok) setDeepScanTarget(data.result);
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
  const showingReport = Boolean(res?.ok && !busy && !(compareOpen && compareRes?.ok));

  return (
    <div id="top" className="min-h-screen flex flex-col">
      <TopNav
        onSearchFocus={focusSearch}
        onOpenPalette={() => setPaletteOpen(true)}
        hacksLast7d={feed.stats?.hacksLast7d}
        showDeepResearchNav={monetizationEnabled}
      />
      <CommandPalette
        open={paletteOpen}
        onOpenChange={setPaletteOpen}
        searchIndex={searchIndex}
        recentSearches={recentSearches}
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

      <main className="relative flex-1 mx-auto w-full max-w-4xl px-4 pt-4 pb-14 sm:px-6 sm:pt-7 sm:pb-20">
        <div className="paper-frontpage relative overflow-hidden rounded-sm px-4 py-6 sm:px-9 sm:py-9">
          <div className="paper-rule-double mb-4 sm:mb-5" aria-hidden="true" />
          <header>
            <div className="grid items-center gap-3 sm:grid-cols-[10rem_minmax(0,1fr)_10rem]">
              <div className="hidden rounded-xs border border-border bg-background/55 px-2.5 py-2 text-center shadow-[inset_0_1px_0_var(--paper-edge)] sm:block">
                <p className="font-mono text-[10px] font-semibold uppercase tracking-[0.12em] text-muted-foreground">
                  Public Signals
                </p>
                <p className="mt-0.5 font-editorial text-xs font-medium text-foreground">
                  100% Public Sources
                </p>
                <p className="font-mono text-[10px] text-muted-foreground">Zero Active Scans</p>
              </div>

              <div className="text-center">
                <div className="inline-flex items-center justify-center gap-2">
                  <img
                    src="/favicon.svg"
                    alt=""
                    width={32}
                    height={32}
                    className="size-7 shrink-0 sm:size-8"
                  />
                  <span className="font-mono text-[10px] font-semibold uppercase tracking-[0.16em] text-muted-foreground">
                    Est. 2026 · Software Stack Ledger
                  </span>
                </div>
                <h1 className="mt-1.5 font-display text-4xl leading-[0.98] font-black tracking-[-0.03em] text-foreground sm:text-6xl">
                  Boomer <span className="text-ember">Index</span>
                </h1>
                <p className="font-editorial mx-auto mt-2 max-w-lg text-base italic text-muted-foreground sm:text-lg">
                  How cooked is their stack? Public signals, real sources.
                </p>
              </div>

              <div className="hidden rounded-xs border border-border bg-background/55 px-2.5 py-2 text-center shadow-[inset_0_1px_0_var(--paper-edge)] sm:block">
                <p className="font-mono text-[10px] font-semibold uppercase tracking-[0.12em] text-muted-foreground">
                  Methodology
                </p>
                <p className="mt-0.5 font-mono text-xs font-semibold text-foreground">
                  {CURRENT_METHOD_VERSION}
                </p>
                <p className="font-mono text-[10px] text-muted-foreground">Deterministic Ledger</p>
              </div>
            </div>

            <div className="paper-rule-thin mt-4 flex flex-wrap items-center justify-center gap-x-3 gap-y-1 py-1.5 font-mono text-[10px] uppercase tracking-[0.08em] text-muted-foreground sm:mt-5 sm:justify-between sm:text-[11px]">
              <span>{feed.lastUpdatedAt ? displayDate(feed.lastUpdatedAt) : "LIVE EDITION"}</span>
              <span className="font-semibold text-foreground/85">In an era of mass breaches</span>
              <span className="sm:hidden">{CURRENT_METHOD_VERSION}</span>
              <span>{totalScoredCompanies} scored companies</span>
            </div>

            <div className="mx-auto mt-4 max-w-xl sm:mt-5">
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
            recentSearches={recentSearches}
            onClearRecent={() => {
              clearRecentSearches();
              setRecentSearches([]);
            }}
            inputRef={searchInputRef}
          />

          <div className="mt-4 flex flex-wrap items-center justify-center gap-2 text-center font-mono text-[11px] tabular-nums">
            <span className="inline-flex items-center rounded-xs border border-fresh/45 bg-fresh/10 px-2.5 py-1 font-semibold text-fresh shadow-[inset_0_1px_0_var(--paper-edge)]">
              {totalScoredCompanies} scored companies
            </span>
            <span className="inline-flex items-center rounded-xs border border-border bg-background/70 px-2.5 py-1 text-muted-foreground shadow-[inset_0_1px_0_var(--paper-edge)]">
              {cohorts.aiLabs.coverage.scored}/{cohorts.aiLabs.coverage.total} AI Labs
            </span>
            <span className="inline-flex items-center rounded-xs border border-border bg-background/70 px-2.5 py-1 text-muted-foreground shadow-[inset_0_1px_0_var(--paper-edge)]">
              {cohorts.yc.coverage.scored}/{cohorts.yc.coverage.total} YC
            </span>
            <span className="inline-flex items-center rounded-xs border border-border bg-background/70 px-2.5 py-1 text-muted-foreground shadow-[inset_0_1px_0_var(--paper-edge)]">
              {fortune500.coverage.scored}/{fortune500.coverage.total} Fortune 500
            </span>
            <span className="inline-flex items-center rounded-xs border border-border bg-background/70 px-2.5 py-1 text-muted-foreground shadow-[inset_0_1px_0_var(--paper-edge)]">
              100% public sources
            </span>
          </div>
        </div>

        <DailyHacksBanner
          items={feed.items}
          hacksLast7d={feed.stats?.hacksLast7d ?? 0}
          onSelect={openCached}
          onLookup={(domain) => lookupCompany(domain)}
          loading={busy}
        />

        <section ref={resultRef} className="mt-8 scroll-mt-28 sm:mt-10 md:scroll-mt-24" aria-live="polite">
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
              onAddToStack={(domain) => {
                setStackAddSignal((prev) => ({ domain, nonce: (prev?.nonce ?? 0) + 1 }));
                requestAnimationFrame(() => {
                  document.getElementById("developers")?.scrollIntoView({
                    behavior: "smooth",
                    block: "start",
                  });
                });
              }}
              onRefreshStale={(domain) => lookupCompany(domain, { refreshStale: true })}
              onOpenDeepScan={(result) => setDeepScanTarget(result)}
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

        <DailyHacksFeed
          items={feed.items}
          stats={feed.stats}
          lastUpdatedAt={feed.lastUpdatedAt}
          onSelect={openCached}
          onLookup={lookupCompany}
          loading={busy || feedPending}
          industry={feedSelection}
          filterPending={feedPending}
          industries={availableIndustries([...board.industries, ...feed.industries])}
          onIndustryChange={(value) => {
            setFeedSelection(value);
            transitionFeed(() => setFeedIndustry(value));
          }}
        />

        {monetizationEnabled && (
          <DeepResearchSection
            activeCompanyName={res?.ok ? res.result.company.name : undefined}
            activeDomain={res?.ok ? res.result.company.domain : undefined}
            sampleDomain={board.mostCooked[0]?.domain ?? board.recent[0]?.domain}
            previewLoading={deepScanPreview.isPending}
            onPreviewDossier={(domain) => {
              if (res?.ok) {
                setDeepScanTarget(res.result);
                return;
              }
              if (domain) deepScanPreview.mutate(domain);
            }}
          />
        )}

        <SupplyChainRadar onSelect={openCached} loading={busy} />

        <DeveloperEcosystemSection
          activeDomain={res?.ok ? res.result.company.domain : undefined}
          initialStackDomains={searchStack}
          addedDomain={stackAddSignal}
          onSelect={openCached}
          onLookup={lookupCompany}
          loading={busy}
        />

        <MethodologyChangelog />
        <HowWeScore />
        <FeedbackForm />
      </main>

      <DeepScanModal
        result={deepScanTarget}
        open={deepScanTarget !== null}
        onOpenChange={(open) => {
          if (!open) setDeepScanTarget(null);
        }}
        monetizationEnabled={monetizationEnabled}
      />

      <BackToTop bottomDockVisible={showingReport} />

      <footer
        className={`border-t border-border bg-card/75 px-5 pt-6 text-center text-sm text-muted-foreground md:pb-8 ${
          showingReport
            ? "pb-[calc(5.5rem+env(safe-area-inset-bottom))]"
            : "pb-[calc(2rem+env(safe-area-inset-bottom))]"
        }`}
      >
        <div className="mx-auto max-w-4xl space-y-3">
          <div className="paper-rule-double mx-auto mb-3 max-w-2xl" aria-hidden="true" />
          <nav aria-label="Footer navigation" className="flex flex-wrap justify-center gap-x-3 gap-y-1 text-xs font-medium sm:gap-x-5">
            <a href="#rankings" className="inline-flex min-h-9 items-center px-1.5 transition hover:text-foreground">Rankings</a>
            <a href="#index" className="inline-flex min-h-9 items-center px-1.5 transition hover:text-foreground">Index</a>
            <a href="#board" className="inline-flex min-h-9 items-center px-1.5 transition hover:text-foreground">The board</a>
            <a href="#feed" className="inline-flex min-h-9 items-center px-1.5 transition hover:text-foreground">Daily hacks</a>
            <a href="#supply-chain" className="inline-flex min-h-9 items-center px-1.5 transition hover:text-foreground">Blast radius</a>
            <a href="#developers" className="inline-flex min-h-9 items-center px-1.5 transition hover:text-foreground">API &amp; tools</a>
            {monetizationEnabled && (
              <a href="#deep-research" className="inline-flex min-h-9 items-center px-1.5 transition hover:text-foreground">Deep Research</a>
            )}
            <a href="#methodology" className="inline-flex min-h-9 items-center px-1.5 transition hover:text-foreground">How we score</a>
            <a href="/compare" className="inline-flex min-h-9 items-center px-1.5 transition hover:text-foreground">Compare</a>
            <a href="/docs" className="inline-flex min-h-9 items-center px-1.5 transition hover:text-foreground">API Docs</a>
            <a
              href="https://github.com/steventt07/boomer-index"
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex min-h-9 items-center px-1.5 transition hover:text-foreground"
            >
              Open source on GitHub
            </a>
            <a
              href="https://x.com/BoomerIndex"
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex min-h-9 items-center px-1.5 transition hover:text-foreground"
            >
              @BoomerIndex
            </a>
          </nav>
          <p className="font-mono text-[11px] text-muted-foreground/90">
            Data sources: SEC EDGAR · HIBP · CISA KEV · NVD · CVE.org · OSV · Disclose.io · FedRAMP · APIs.guru · MCP Registry
          </p>
          <p className="font-editorial text-xs">
            Public signals only. Not a security audit. We never scan or probe anyone's infrastructure.{" "}
            <span className="ml-1 inline-block rounded-xs border border-border bg-background px-1.5 py-0.5 font-mono text-[10px]">
              {CURRENT_METHOD_VERSION}
            </span>
          </p>
        </div>
      </footer>
    </div>
  );
}

function ErrorBox({ message }: { message: string }) {
  return (
    <div
      role="alert"
      className="paper-sheet mx-auto max-w-xl rounded-sm border-2 border-cooked/60 p-5 text-center text-foreground"
    >
      {message}
    </div>
  );
}

function CookedScale({ score }: { score?: number | null }) {
  const [hovered, setHovered] = useState<string | null>(null);
  const [pinned, setPinned] = useState<string | null>(null);
  const activeFromScore = typeof score === "number" ? cookedLevel(score) : null;
  const activeName = hovered ?? pinned ?? activeFromScore?.name ?? null;
  const inspected = COOKED_LEVELS.find((l) => l.name === activeName) ?? null;

  return (
    <div>
      <div className="paper-well rounded-sm p-2 sm:p-2.5">
        <ol className="grid grid-cols-5 gap-1 sm:gap-1.5" aria-label="Cooked levels">
          {COOKED_LEVELS.map((l) => {
            const isActive = activeName === l.name;
            return (
              <li key={l.name} className="min-w-0">
                <button
                  type="button"
                  aria-label={`${l.name} (${l.min}–${l.max})`}
                  aria-pressed={pinned === l.name}
                  onMouseEnter={() => setHovered(l.name)}
                  onMouseLeave={() => setHovered(null)}
                  onFocus={() => setHovered(l.name)}
                  onBlur={() => setHovered(null)}
                  onClick={() => setPinned((prev) => (prev === l.name ? null : l.name))}
                  className={`min-h-11 w-full rounded-xs p-1 text-center transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ember ${
                    isActive
                      ? "paper-btn text-foreground ring-1 ring-foreground/25"
                      : "hover:bg-card/55"
                  }`}
                >
                  <span aria-hidden="true" className="mb-1 block text-center text-sm leading-none">
                    {l.emoji}
                  </span>
                  <div
                    className={
                      isActive
                        ? "h-3 rounded-xs shadow-[inset_0_1px_0_oklch(1_0_0/0.35)] transition-[height]"
                        : "h-2 rounded-xs shadow-[inset_0_1px_0_oklch(1_0_0/0.25)] transition-[height]"
                    }
                    style={{
                      backgroundColor: heat((l.min + l.max) / 2),
                      opacity: activeName && !isActive ? 0.35 : 1,
                      outline: isActive ? "1.5px solid var(--color-foreground)" : "none",
                      outlineOffset: "1px",
                    }}
                  />
                  <p
                    className={`mt-1.5 truncate text-[10px] font-semibold leading-tight sm:text-[11px] ${
                      isActive ? "text-foreground" : "text-muted-foreground"
                    }`}
                    title={l.name}
                  >
                    <span className="hidden sm:inline">{l.name}</span>
                    <span className="sm:hidden">{l.short}</span>
                  </p>
                  <p className="truncate font-mono text-[10px] text-muted-foreground">
                    {l.min}–{l.max}
                  </p>
                </button>
              </li>
            );
          })}
        </ol>
      </div>
      <p className="font-editorial mt-2 min-h-5 text-center text-xs italic text-muted-foreground">
        {inspected ? (
          <>
            <strong className="not-italic text-foreground">
              {inspected.emoji} {inspected.name}:
            </strong>{" "}
            {inspected.blurb}
          </>
        ) : (
          "Hover or tap a tier to inspect"
        )}
      </p>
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
      className="paper-sheet mt-5 rounded-sm p-4 sm:p-6"
      aria-labelledby="f500-summary-title"
      aria-busy={m.isPending}
    >
      <div className="paper-rule-double mb-4" aria-hidden="true" />
      <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-start">
        <div className="min-w-0">
          <p className="font-mono text-[10px] font-semibold uppercase tracking-[0.12em] text-ember">
            Editor&apos;s Briefing
          </p>
          <h3 id="f500-summary-title" className="mt-0.5 flex items-center gap-2 font-display text-xl font-bold tracking-[-0.015em]">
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
            className="paper-btn-ink inline-flex min-h-11 w-full shrink-0 items-center justify-center gap-2 rounded-sm px-3 py-2.5 text-sm font-semibold transition disabled:opacity-50 sm:w-auto sm:py-2"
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
              <li key={theme.title} className="paper-clipping rounded-xs p-3.5">
                <p className="font-display font-bold text-foreground">{theme.title}</p>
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
    <details id="methodology" className="paper-sheet group mt-10 scroll-mt-28 rounded-sm p-4 sm:p-5 md:scroll-mt-24">
      <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-3">
        <span>
          <span className="block font-mono text-[10px] font-semibold uppercase tracking-[0.12em] text-ember">
            Colophon &amp; Scoring Methodology
          </span>
          <span className="font-display text-xl font-bold text-foreground">How we score</span>
        </span>
        <ChevronDown className="size-5 shrink-0 transition group-open:rotate-180" />
      </summary>
      <div className="mt-4 space-y-3 text-sm text-muted-foreground">
        <p>Higher = more cooked. Every signal must link to a public source, or we drop it.</p>
        <p>The scale: {COOKED_LEVELS.map((l) => `${l.emoji} ${l.name} ${l.min}–${l.max}`).join(" · ")}.</p>
        <ul className="list-disc space-y-1 pl-5">
          <li>
            <b className="text-foreground">Security posture — 40%.</b> Broken into additive
            sub-pillars capped at 100: incident history (0–65 pts: +22 within 12m, +15 for 12–36m,
            +8 for 36–60m, max across web/news/SEC, plus +5 for SEC 8-K Item 1.05), disclosure
            &amp; bounty (0–13 pts: 0 verified paid bounty/full safe harbor on Disclose.io, 4 basic
            VDP/bounty, 13 otherwise), certifications &amp; audits (0–14 pts: −5 SOC 2, −4 ISO
            27001, −8 FedRAMP Authorized, max 14 pts credit), trust transparency (0–8 pts: 0 with a
            public trust/security center), and sub-processor hack contagion (0–25 pts: Critical +14,
            High +9, Moderate +5, Low +2 within 12m, decaying over 5 years; missing or clean lists
            stay neutral at +0). Any confirmed first-party security breach/hack or SEC 8-K Item 1.05
            cybersecurity incident in the last 5 years triggers an automatic{" "}
            <b className="text-foreground">🔥 Fully cooked (81–100)</b> floor on both Security and
            the overall score, preserving relative ordering within 81–100 based on severity, security
            controls, and other metrics (availability-only outages remain in Reliability).
          </li>
          <li>
            <b className="text-foreground">Email &amp; web hygiene — 15%.</b> Passive public DNS
            (via DNS-over-HTTPS) and RFC 9116 <code className="font-mono text-xs">/.well-known/security.txt</code>{" "}
            checks totaling 0–100: DMARC policy (35 pts: reject 0, quarantine 10, none 25, missing
            35), SPF record (25 pts: hard fail <code className="font-mono text-xs">-all</code> 0, soft fail <code className="font-mono text-xs">~all</code> 8, permissive 20, missing 25),{" "}
            <code className="font-mono text-xs">security.txt</code> (15 pts: valid 0, incomplete 7, expired 12, missing 15), CAA records (15 pts: restricted 0, missing 15), and DNSSEC (10 pts: AD bit set 0, unset 10).
          </li>
          <li>
            <b className="text-foreground">Vulnerabilities fixed — 15%.</b> Combines the unpatched
            CVE share from the last 3 years with a graduated median fix-speed curve (up to 7 days 0,
            30 days 10, 60 days 25, 90 days 40, longer 60), plus up to +35 penalty pts for active
            recent or overdue CISA KEV entries (and scores KEV-affected vendors even with fewer than
            3 dated fixes). Candidates are prioritized via CISA KEV and FIRST EPSS exploitation
            probability, with dated fix evidence from CVE.org timelines, GitHub commits/PRs/releases,
            OSV.dev fix links, GitHub Security Advisories, vendor CSAF feeds, or MITRE CNA-verified
            NVD records (at least 3 official dated fixes needed otherwise).
          </li>
          <li>
            <b className="text-foreground">Time to deployment — 10%.</b> Release cadence: daily 10,
            weekly 20, biweekly 30, monthly 40, quarterly 65, annual 85. Measured first per active
            public GitHub repo, declared changelog Atom/RSS feed, or public changelog page
            (excluding boilerplate dates; median gap in the last 180 days, at least 3 releases
            needed) — up to 3 days 10, 10 days 20, 21 days 30, 45 days 40, 120 days 65, longer 85.
          </li>
          <li>
            <b className="text-foreground">Reliability — 10%.</b> Starts at 30. +15 per deduplicated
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
          For Vulnerabilities fixed, “No data” means no dated fix record or active CISA KEV exposure
          was found in the sources checked; official-only scoring without KEV needs at least 3 dated fixes.
        </p>
        <p>
          Weights are fixed (40% / 15% / 15% / 10% / 10% / 10%). If any non-security metric has no
          public data, remaining available weights scale up proportionally — capped at 2× any
          non-security metric&apos;s base weight, with any overflow routed to Security posture. No
          security data means no score at all.
        </p>
        <p>
          <b className="text-foreground">Daily hacks radar &amp; automatic rescoring.</b> Every feed
          run monitors verified Have I Been Pwned (HIBP) breaches, daily SEC Form 8-K Item 1.05
          filings, curated security press RSS feeds, breaking breach news, and CISA KEV across
          Fortune 500, AI labs, YC companies, and previously looked-up domains. Newly hacked
          companies jump to the front of the rescore queue and automatically refresh cached lookups
          into 🔥 Fully cooked.
        </p>
        <p>
          Results are cached for 7 days unless a newer confirmed hack invalidates the cache. Scores
          saved before a rule change keep the old rules until they're re-researched.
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
      className="paper-sheet mx-auto mt-12 max-w-xl rounded-sm p-5 sm:p-6"
    >
      <div className="paper-rule-double mb-4" aria-hidden="true" />
      <p className="font-mono text-[10px] font-semibold uppercase tracking-[0.12em] text-ember">
        Letters to the Editor
      </p>
      <h2 id="feedback-title" className="mt-0.5 font-display text-2xl font-bold">
        Got feedback?
      </h2>
      <p className="font-editorial mt-1 text-sm text-muted-foreground">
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
            className="paper-well mt-1 w-full rounded-sm p-3 text-base outline-hidden focus:border-foreground sm:text-sm"
          />
        </label>
        <label className="block text-sm font-medium">
          Email (optional)
          <input
            type="email"
            maxLength={200}
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            className="paper-well mt-1 w-full rounded-sm p-3 text-base outline-hidden focus:border-foreground sm:text-sm"
          />
        </label>
        <button
          type="submit"
          disabled={m.isPending}
          className="paper-btn-ink inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-sm px-4 py-2 text-sm font-semibold disabled:opacity-60 sm:w-auto"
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
