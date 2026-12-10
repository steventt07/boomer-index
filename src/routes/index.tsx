import { createFileRoute } from "@tanstack/react-router";
import { queryOptions, useMutation, useQuery, useQueryClient, useSuspenseQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { useCallback, useEffect, useMemo, useRef, useState, useTransition, type FormEvent } from "react";
import { ChevronDown, ExternalLink, Loader2, ShieldCheck, Sparkles } from "lucide-react";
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
import {
  PUBLIC_METRICS_GUARANTEES,
  PUBLIC_SIGNAL_CATEGORIES,
  PUBLIC_SIGNAL_SOURCES,
  PUBLIC_SOURCE_COUNT,
} from "@/lib/public-metrics";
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
import { TopNav, type HomeWorkspace } from "@/components/top-nav";
import { CompanySearch } from "@/components/company-search";
import { LookupProgress } from "@/components/lookup-progress";
import { ResultView } from "@/components/result-view";
import { LevelArtwork } from "@/components/level-artwork";
import { CompareView } from "@/components/compare-view";
import { UnifiedLeaderboard } from "@/components/unified-leaderboard";
import { CommandPalette } from "@/components/command-palette";
import { BackToTop } from "@/components/back-to-top";
import { buildSearchIndex } from "@/lib/search-suggestions";
import { isMonetizationEnabled } from "@/lib/deep-scan";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Frame, FramePanel } from "@/components/ui/frame";
import { Sheet, SheetContent, SheetDescription, SheetTitle } from "@/components/ui/sheet";
import { parseStackDomains } from "@/lib/stack-audit";
import type { BoomerResult } from "@/lib/scoring";
import { hostLabel } from "@/lib/url-host";

const DOMAIN_PARAM = /^(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/;

function parseDomainParam(value: unknown): string | undefined {
  const raw = typeof value === "string" ? value.trim().toLowerCase() : "";
  const cleaned = raw.replace(/^[a-z]+:\/\//, "").replace(/^www\./, "").split(/[/?#]/)[0] ?? "";
  return DOMAIN_PARAM.test(cleaned) ? cleaned : undefined;
}

type RankingsView = "cohorts" | "board";

const WORKSPACE_HASHES: Record<HomeWorkspace, string> = {
  rankings: "#rankings",
  radar: "#feed",
  "supply-chain": "#supply-chain",
  developers: "#developers",
};

function workspaceForHash(hash: string): {
  workspace: HomeWorkspace;
  rankingsView?: RankingsView;
} | null {
  const normalized = hash.toLowerCase();
  if (normalized === "#rankings") return { workspace: "rankings", rankingsView: "cohorts" };
  if (normalized === "#board" || normalized === "#history") {
    return { workspace: "rankings", rankingsView: "board" };
  }
  if (normalized === "#feed") return { workspace: "radar" };
  if (normalized === "#supply-chain") return { workspace: "supply-chain" };
  if (normalized === "#developers" || normalized === "#stack-audit") {
    return { workspace: "developers" };
  }
  return null;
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
      { property: "og:image", content: "/og-broadsheet.png" },
      { property: "og:image:alt", content: "Boomer Index — how cooked is their stack?" },
      { name: "twitter:card", content: "summary_large_image" },
      { name: "twitter:image", content: "/og-broadsheet.png" },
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
  const [workspace, setWorkspace] = useState<HomeWorkspace>(() =>
    searchStack ? "developers" : "rankings",
  );
  const [rankingsView, setRankingsView] = useState<RankingsView>("cohorts");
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
  const searchInputRef = useRef<HTMLInputElement>(null);
  const loadedDomainRef = useRef<string | null>(null);
  const loadedCompareRef = useRef<string | null>(null);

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

  useEffect(() => {
    const applyHash = () => {
      const parsed = workspaceForHash(window.location.hash);
      if (!parsed) return;
      setWorkspace(parsed.workspace);
      if (parsed.rankingsView) setRankingsView(parsed.rankingsView);
    };
    applyHash();
    window.addEventListener("hashchange", applyHash);
    return () => window.removeEventListener("hashchange", applyHash);
  }, []);

  const selectWorkspace = useCallback(
    (next: HomeWorkspace, subView?: RankingsView, scrollToTabs = false) => {
      setWorkspace(next);
      if (subView) setRankingsView(subView);
      if (typeof window !== "undefined") {
        const targetHash =
          next === "rankings" && subView === "board" ? "#board" : WORKSPACE_HASHES[next];
        if (window.location.hash !== targetHash) {
          window.history.replaceState(
            null,
            "",
            `${window.location.pathname}${window.location.search}${targetHash}`,
          );
        }
      }
      if (scrollToTabs) {
        window.requestAnimationFrame(() => {
          document.getElementById("workspace-tabs")?.scrollIntoView({
            behavior: "smooth",
            block: "start",
          });
        });
      }
    },
    [],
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
    m.reset();
    cached.mutate(domain);
  };

  const lookupCompany = (rawQuery: string, opts?: { refreshStale?: boolean }) => {
    const trimmed = rawQuery.trim();
    if (busy || trimmed.length < 2) return;
    setQuery(trimmed);
    setPendingLabel(trimmed);
    cached.reset();
    m.mutate({ q: trimmed, ...(opts?.refreshStale ? { refreshStale: true } : {}) });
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
    const next = !compareOpen;
    setCompareOpen(next);
    if (!next) {
      loadedCompareRef.current = null;
      compareLive.reset();
      compareCached.reset();
      syncSearchParams(loadedDomainRef.current ?? searchCompany);
    }
  };

  const swapComparison = () => {
    const first = res?.ok ? res.result.company.domain : null;
    const second = compareRes?.ok ? compareRes.result.company.domain : null;
    if (!first || !second) return;
    loadedDomainRef.current = second;
    loadedCompareRef.current = first;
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
  const lookupErrorMessage =
    !busy && (m.isError || cached.isError)
      ? "Something went wrong reaching the server. Please try again."
      : res && !res.ok && !busy
        ? res.message
        : null;
  const drawerOpen = Boolean((busy || lookupErrorMessage || res?.ok) && !deepScanTarget);

  const drawerTitle = busy
    ? `Looking up ${pendingLabel ?? "company"}`
    : lookupErrorMessage
      ? "Report unavailable"
      : res?.ok && compareOpen
        ? `Compare ${res.result.company.name}`
        : res?.ok
          ? `${res.result.company.name} report`
          : "Company report";

  const drawerDescription = busy
    ? "Fetching public security signals and computing Boomer Index score."
    : lookupErrorMessage
      ? "We could not load a security scorecard for that query."
      : res?.ok && compareOpen
        ? `Side-by-side security scorecard comparison starting with ${res.result.company.name}.`
        : res?.ok
          ? `Boomer Index scorecard and sourced evidence for ${res.result.company.domain}.`
          : "Boomer Index company scorecard.";

  const workspaceLabels: Record<HomeWorkspace, string> = {
    rankings: "Rankings",
    radar: "Daily Hacks",
    "supply-chain": "Blast Radius",
    developers: "API & Stack Audit",
  };

  return (
    <div id="top" className="min-h-screen flex flex-col">
      <TopNav
        onSearchFocus={focusSearch}
        onOpenPalette={() => setPaletteOpen(true)}
        hacksLast7d={feed.stats?.hacksLast7d}
        activeSection={workspace}
        onSelectSection={(section) => selectWorkspace(section, undefined, true)}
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
        }}
      />

      <main className="relative flex-1 mx-auto w-full max-w-5xl px-4 pt-3 pb-14 sm:px-6 sm:pt-5 sm:pb-20">
        <div className="paper-frontpage relative rounded-2xl px-5 py-5 sm:px-8 sm:py-7">
          <header className="text-center">
            <div className="inline-flex items-center justify-center gap-3 sm:gap-4">
              <span className="shrink-0" aria-hidden="true">
                <img
                  src="/brand-mark-light.png"
                  alt=""
                  width={56}
                  height={56}
                  loading="eager"
                  decoding="async"
                  className="size-12 object-contain select-none drop-shadow-[0_4px_12px_oklch(0.15_0.015_260/0.14)] dark:hidden sm:size-14"
                />
                <img
                  src="/brand-mark-dark.png"
                  alt=""
                  width={56}
                  height={56}
                  loading="eager"
                  decoding="async"
                  className="hidden size-12 object-contain select-none drop-shadow-[0_6px_14px_oklch(0_0_0/0.5)] dark:block sm:size-14"
                />
              </span>
              <h1 className="font-display text-3xl leading-none font-bold tracking-[-0.03em] text-foreground sm:text-5xl">
                Boomer <span className="text-ember">Index</span>
              </h1>
            </div>
            <p className="mx-auto mt-2.5 max-w-lg font-sans text-sm text-muted-foreground sm:text-base">
              How cooked is their stack? Public signals, real sources.
            </p>

            <div className="mt-3.5 inline-flex flex-wrap items-center justify-center gap-x-2.5 gap-y-1 rounded-full border border-border/80 bg-muted/50 px-3 py-0.5 font-mono text-[11px] font-medium text-muted-foreground">
              <span>{feed.lastUpdatedAt ? displayDate(feed.lastUpdatedAt) : "Live edition"}</span>
              <span aria-hidden="true" className="text-border">·</span>
              <span>{totalScoredCompanies} scored companies</span>
              <span aria-hidden="true" className="text-border">·</span>
              <a
                href="#methodology"
                className="text-foreground transition hover:text-ember"
              >
                {PUBLIC_SOURCE_COUNT} verified public sources · 0 questionnaires
              </a>
            </div>
          </header>

          <div className="mx-auto mt-5 max-w-3xl">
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
          </div>

          <div className="mx-auto mt-4 max-w-2xl">
            <CookedScale />
          </div>
        </div>

        <DailyHacksBanner
          items={feed.items}
          hacksLast7d={feed.stats?.hacksLast7d ?? 0}
          onSelect={openCached}
          onLookup={(domain) => lookupCompany(domain)}
          loading={busy}
          onViewRadar={() => selectWorkspace("radar", undefined, true)}
        />

        {/* Anchor for "scroll to workspace"; the sticky top nav is the switcher. */}
        <div id="workspace-tabs" aria-hidden="true" className="scroll-mt-24" />

        <section id="workspace-panel" aria-label={workspaceLabels[workspace]} className="mt-1">
          {workspace === "rankings" && (
            <>
              <div className="mt-5 flex flex-wrap items-center justify-between gap-3">
                <div
                  role="group"
                  aria-label="Rankings view"
                  className="inline-flex items-center rounded-xl border border-border/80 bg-muted/60 p-1"
                >
                  <button
                    type="button"
                    aria-pressed={rankingsView === "cohorts"}
                    onClick={() => selectWorkspace("rankings", "cohorts")}
                    className={`inline-flex min-h-9 items-center rounded-lg px-3 py-1.5 text-xs font-semibold transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ember ${
                      rankingsView === "cohorts"
                        ? "paper-btn text-foreground shadow-xs"
                        : "text-muted-foreground hover:text-foreground"
                    }`}
                  >
                    By Cohort
                  </button>
                  <button
                    type="button"
                    aria-pressed={rankingsView === "board"}
                    onClick={() => selectWorkspace("rankings", "board")}
                    className={`inline-flex min-h-9 items-center rounded-lg px-3 py-1.5 text-xs font-semibold transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ember ${
                      rankingsView === "board"
                        ? "paper-btn text-foreground shadow-xs"
                        : "text-muted-foreground hover:text-foreground"
                    }`}
                  >
                    All Companies ({totalScoredCompanies})
                  </button>
                </div>
              </div>

              {rankingsView === "cohorts" ? (
                <CohortRankings
                  aiLabs={cohorts.aiLabs}
                  yc={cohorts.yc}
                  fortune500={fortune500}
                  fortune500Summary={<SecuritySummaryCard />}
                  onSelect={openCached}
                  onLookup={lookupCompany}
                  loading={busy}
                  embedded
                />
              ) : (
                <>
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
                    embedded
                  />
                  <CompositeHistory />
                  <BiggestMovers onSelect={openCached} loading={busy} />
                  <MethodologyChangelog />
                </>
              )}
            </>
          )}

          {workspace === "radar" && (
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
              embedded
            />
          )}

          {workspace === "supply-chain" && (
            <SupplyChainRadar onSelect={openCached} loading={busy} />
          )}

          {workspace === "developers" && (
            <DeveloperEcosystemSection
              activeDomain={res?.ok ? res.result.company.domain : undefined}
              initialStackDomains={searchStack}
              addedDomain={stackAddSignal}
              onSelect={openCached}
              onLookup={lookupCompany}
              loading={busy}
            />
          )}
        </section>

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

        <HowWeScore />
        <FeedbackForm />
      </main>

      <Sheet
        open={drawerOpen}
        onOpenChange={(open) => {
          if (!open) clearResult();
        }}
      >
        <SheetContent
          side="right"
          hideClose={showingReport}
          className="w-full overflow-y-auto overscroll-contain p-4 sm:max-w-2xl sm:p-6 lg:max-w-3xl"
        >
          <SheetTitle className="sr-only">{drawerTitle}</SheetTitle>
          <SheetDescription className="sr-only">{drawerDescription}</SheetDescription>
          {busy && (
            <div className="pt-8">
              <LookupProgress
                mode={m.isPending ? "fresh" : "cached"}
                label={m.isPending ? pendingLabel : undefined}
              />
            </div>
          )}
          {lookupErrorMessage && (
            <div className="pt-8">
              <ErrorBox message={lookupErrorMessage} />
            </div>
          )}
          {res && res.ok && !busy && compareOpen && (
            <div className="mb-6 pt-6">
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
          {showingReport && res?.ok && (
            <ResultView
              key={res.result.company.domain}
              r={res.result}
              onSelect={openCached}
              loading={busy}
              onClear={clearResult}
              onCompare={toggleCompare}
              onAddToStack={(domain) => {
                setStackAddSignal((prev) => ({ domain, nonce: (prev?.nonce ?? 0) + 1 }));
                clearResult();
                selectWorkspace("developers", undefined, true);
              }}
              onRefreshStale={(domain) => lookupCompany(domain, { refreshStale: true })}
              onOpenDeepScan={(result) => setDeepScanTarget(result)}
              comparing={compareOpen}
              inDrawer
            />
          )}
        </SheetContent>
      </Sheet>

      <DeepScanModal
        result={deepScanTarget}
        open={deepScanTarget !== null}
        onOpenChange={(open) => {
          if (!open) setDeepScanTarget(null);
        }}
        monetizationEnabled={monetizationEnabled}
      />

      <BackToTop bottomDockVisible={false} />

      <footer className="border-t border-border bg-card/75 px-5 pt-6 pb-[calc(2rem+env(safe-area-inset-bottom))] text-center text-sm text-muted-foreground md:pb-8">
        <div className="mx-auto max-w-4xl space-y-3">
          <nav aria-label="Footer navigation" className="flex flex-wrap justify-center gap-x-3 gap-y-1 text-xs font-medium sm:gap-x-5">
            <a
              href="#rankings"
              onClick={(event) => {
                event.preventDefault();
                selectWorkspace("rankings", "cohorts", true);
              }}
              className="inline-flex min-h-9 items-center px-1.5 transition hover:text-foreground"
            >
              Cohort rankings
            </a>
            <a
              href="#board"
              onClick={(event) => {
                event.preventDefault();
                selectWorkspace("rankings", "board", true);
              }}
              className="inline-flex min-h-9 items-center px-1.5 transition hover:text-foreground"
            >
              All companies
            </a>
            <a
              href="#feed"
              onClick={(event) => {
                event.preventDefault();
                selectWorkspace("radar", undefined, true);
              }}
              className="inline-flex min-h-9 items-center px-1.5 transition hover:text-foreground"
            >
              Daily hacks
            </a>
            <a
              href="#supply-chain"
              onClick={(event) => {
                event.preventDefault();
                selectWorkspace("supply-chain", undefined, true);
              }}
              className="inline-flex min-h-9 items-center px-1.5 transition hover:text-foreground"
            >
              Blast radius
            </a>
            <a
              href="#developers"
              onClick={(event) => {
                event.preventDefault();
                selectWorkspace("developers", undefined, true);
              }}
              className="inline-flex min-h-9 items-center px-1.5 transition hover:text-foreground"
            >
              API &amp; tools
            </a>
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
            Data sources: SEC EDGAR · HIBP · CISA KEV · Cloudflare Zero Wire · cve.now · NVD · CVE.org · OSV · Disclose.io · FedRAMP · APIs.guru · MCP Registry · Is Agentic · Manufact
          </p>
          <p className="text-xs">
            Public signals only. Not a security audit. We never scan or probe anyone's infrastructure.{" "}
            <Badge variant="outline" size="xs" className="ml-1 bg-background font-mono">
              {CURRENT_METHOD_VERSION}
            </Badge>
          </p>
        </div>
      </footer>
    </div>
  );
}

function ErrorBox({ message }: { message: string }) {
  return (
    <Alert
      variant="destructive"
      className="paper-sheet mx-auto max-w-xl grid-cols-1 justify-items-center border-2 border-cooked/60 p-5 text-center text-foreground"
    >
      <AlertDescription className="col-start-1 text-center text-foreground">
        {message}
      </AlertDescription>
    </Alert>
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
                className={`min-h-11 w-full rounded-xl border p-1.5 text-center transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ember ${
                  isActive
                    ? "paper-btn border-foreground/30 text-foreground"
                    : "border-transparent hover:border-border/80 hover:bg-muted/40"
                }`}
              >
                <LevelArtwork
                  level={l}
                  size="sm"
                  eager
                  className={`mx-auto mb-1 transition-all duration-200 ${
                    isActive ? "scale-105 opacity-100" : activeName ? "opacity-50" : "opacity-90"
                  }`}
                />
                <div
                  className={isActive ? "h-2 rounded-full transition-[height]" : "h-1.5 rounded-full transition-[height]"}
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
      {inspected && (
        <div className="paper-clipping mx-auto mt-3 flex max-w-md items-center gap-3.5 rounded-xl px-3.5 py-2.5 text-left">
          <LevelArtwork level={inspected} size="md" eager />
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <strong className="font-display text-sm font-bold text-foreground">
                {inspected.emoji} {inspected.name}
              </strong>
              <Badge variant="outline" size="xs" className="font-mono">
                {inspected.min}–{inspected.max}
              </Badge>
            </div>
            <p className="mt-0.5 font-sans text-xs text-muted-foreground">
              {inspected.blurb}
            </p>
          </div>
        </div>
      )}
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
      className="mt-5"
      aria-labelledby="f500-summary-title"
      aria-busy={m.isPending}
    >
      <Frame>
        <FramePanel className="paper-sheet p-5 sm:p-6">
      <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-start">
        <div className="min-w-0">
          <h3 id="f500-summary-title" className="flex items-center gap-2 font-display text-xl font-bold tracking-[-0.015em]">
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
        </FramePanel>
      </Frame>
    </section>
  );
}

function HowWeScore() {
  return (
    <details id="methodology" className="paper-sheet group mt-10 scroll-mt-28 rounded-2xl p-4 sm:p-5 md:scroll-mt-24">
      <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-3 font-display text-xl font-bold text-foreground">
        <span className="inline-flex flex-wrap items-center gap-2">
          <span>How we score</span>
          <span className="rounded-full border border-border bg-background/70 px-2 py-0.5 font-mono text-[10px] font-semibold text-muted-foreground">
            {PUBLIC_SOURCE_COUNT} public sources · 0 questionnaires
          </span>
        </span>
        <ChevronDown className="size-5 shrink-0 transition group-open:rotate-180" />
      </summary>
      <div className="mt-4 space-y-4 text-sm text-muted-foreground">
        <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
          {PUBLIC_METRICS_GUARANTEES.map((g) => (
            <div key={g.id} className="paper-clipping rounded-xl p-3">
              <p className="inline-flex items-center gap-1.5 font-sans text-xs font-semibold text-foreground">
                <ShieldCheck className="size-3.5 shrink-0 text-ember" aria-hidden="true" />
                {g.title}
              </p>
              <p className="mt-1 text-xs leading-relaxed text-muted-foreground">{g.detail}</p>
            </div>
          ))}
        </div>

        <p>Higher = more cooked. Every signal must link to a public source, or we drop it.</p>
        <p>The scale: {COOKED_LEVELS.map((l) => `${l.emoji} ${l.name} ${l.min}–${l.max}`).join(" · ")}.</p>
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-5">
          {COOKED_LEVELS.map((l) => (
            <div
              key={l.id}
              className="paper-clipping flex flex-col items-center gap-1 rounded-xl px-2 py-2 text-center"
            >
              <LevelArtwork level={l} size="xs" />
              <span className="font-display text-xs font-bold leading-tight text-foreground">
                <span aria-hidden="true">{l.emoji} </span>
                <span className="hidden sm:inline">{l.name}</span>
                <span className="sm:hidden">{l.short}</span>
              </span>
              <span className="font-mono text-[10px] text-muted-foreground tabular-nums">
                {l.min}–{l.max}
              </span>
            </div>
          ))}
        </div>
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
            checks normalized across observed checks: DMARC policy (35 pts: reject 0, quarantine 10, none 25, missing
            35), SPF record (25 pts: hard fail <code className="font-mono text-xs">-all</code> 0, soft fail <code className="font-mono text-xs">~all</code> 8, permissive 20, missing 25),{" "}
            <code className="font-mono text-xs">security.txt</code> (15 pts: valid 0, incomplete 7, expired 12, missing 15), CAA records (15 pts: restricted 0, missing 15), DNSSEC (10 pts: AD bit set 0, unset 10), plus optional Cloudflare Radar Post-Quantum TLS (10 pts) and Google PageSpeed mobile performance (10 pts; strictly neutral when unavailable).
          </li>
          <li>
            <b className="text-foreground">Vulnerabilities fixed — 15%.</b> Combines the unpatched
            CVE share from the last 3 years with a graduated median fix-speed curve (up to 7 days 0,
            30 days 10, 60 days 25, 90 days 40, longer 60), plus up to +35 penalty pts for active
            recent or overdue CISA KEV entries (and scores KEV-affected vendors even with fewer than
            3 dated fixes). Candidates are prioritized via CISA KEV, Cloudflare Radar Zero Wire,{" "}
            <code className="font-mono text-xs">cve.now</code>, and FIRST EPSS exploitation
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
            <b className="text-foreground">Agentic readiness — 10%.</b> Starts at 100, minus 35 for a public
            API, 25 for OpenAPI docs (including APIs.guru &amp; verified GitHub org repos), 40 for an
            official MCP server (MCP Registry, Manufact catalog, &amp; verified GitHub org repos), and
            blends 65/35 with Is Agentic (Vercel/Ora) readiness scans when present. Claims require public
            source URLs.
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
          filings, curated security press RSS feeds, Cloudflare Radar Zero Wire,{" "}
          <code className="font-mono text-xs">cve.now</code>, breaking breach news, and CISA KEV across
          Fortune 500, AI labs, YC companies, and previously looked-up domains. Newly hacked
          companies jump to the front of the rescore queue and automatically refresh cached lookups
          into 🔥 Fully cooked.
        </p>
        <div className="space-y-2 border-t border-border/70 pt-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="font-display text-base font-bold text-foreground">
              Verified Public Signal Catalog ({PUBLIC_SOURCE_COUNT} sources)
            </h3>
            <a
              href="/docs"
              className="inline-flex items-center gap-1 font-mono text-xs font-semibold text-ember hover:underline"
            >
              Explore live public APIs &amp; OpenAPI spec →
            </a>
          </div>
          <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
            {PUBLIC_SIGNAL_CATEGORIES.map((cat) => {
              const items = PUBLIC_SIGNAL_SOURCES.filter((s) => s.category === cat.id);
              return (
                <div key={cat.id} className="paper-clipping rounded-xl p-3">
                  <p className="font-sans text-xs font-semibold text-foreground">{cat.title}</p>
                  <p className="mt-0.5 text-[11px] text-muted-foreground">{cat.summary}</p>
                  <ul className="mt-2 flex flex-wrap gap-1.5">
                    {items.map((src) => (
                      <li key={src.id}>
                        <a
                          href={src.url}
                          target="_blank"
                          rel="noopener noreferrer"
                          title={src.description}
                          className="inline-flex items-center gap-1 rounded border border-border bg-background/80 px-1.5 py-0.5 font-mono text-[10px] text-foreground transition hover:border-ember hover:text-ember"
                        >
                          <span>{src.name}</span>
                          {src.liveFreeCheck && (
                            <span className="text-fresh" title="Included in free live /api/public/v1/signals check">
                              •
                            </span>
                          )}
                          <ExternalLink className="size-2.5 opacity-60" aria-hidden="true" />
                        </a>
                      </li>
                    ))}
                  </ul>
                </div>
              );
            })}
          </div>
        </div>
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
      className="mx-auto mt-12 max-w-xl"
    >
      <Frame>
        <FramePanel className="paper-sheet p-5 sm:p-6">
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
            className="paper-well mt-1 w-full rounded-xl p-3 text-base outline-hidden focus:border-foreground sm:text-sm"
          />
        </label>
        <label className="block text-sm font-medium">
          Email (optional)
          <input
            type="email"
            maxLength={200}
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            className="paper-well mt-1 w-full rounded-xl p-3 text-base outline-hidden focus:border-foreground sm:text-sm"
          />
        </label>
        <button
          type="submit"
          disabled={m.isPending}
          className="paper-btn-ink inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-xl px-4 py-2 text-sm font-semibold disabled:opacity-60 sm:w-auto"
        >
          {m.isPending && <Loader2 className="h-4 w-4 animate-spin" />}Send feedback
        </button>
        {m.data?.ok && (
          <Alert variant="success" role="status">
            <AlertDescription>Thanks — got it! 🙌</AlertDescription>
          </Alert>
        )}
        {m.data && !m.data.ok && (
          <Alert variant="destructive">
            <AlertDescription className="text-cooked">{m.data.message}</AlertDescription>
          </Alert>
        )}
        {m.isError && (
          <Alert variant="destructive">
            <AlertDescription className="text-cooked">
              Couldn't send that. Please try again.
            </AlertDescription>
          </Alert>
        )}
      </form>
        </FramePanel>
      </Frame>
    </section>
  );
}
