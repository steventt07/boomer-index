import { createFileRoute, Link } from "@tanstack/react-router";
import {
  queryOptions,
  useMutation,
  useQuery,
  useQueryClient,
  useSuspenseQuery,
} from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  useTransition,
  type FormEvent,
} from "react";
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
import {
  BRAND_PROMISE,
  BRAND_QUESTION,
  COOKED_EXPLAINER,
  COOKED_LEVELS,
  cookedLevel,
  heat,
} from "@/lib/levels";
import {
  PUBLIC_METRICS_GUARANTEES,
  PUBLIC_SIGNAL_CATEGORIES,
  PUBLIC_SIGNAL_SOURCES,
  PUBLIC_SOURCE_COUNT,
} from "@/lib/public-metrics";
import { sendFeedback } from "@/lib/feedback.functions";
import {
  CURRENT_METHOD_ANNOTATION,
  CURRENT_METHOD_SHORT,
  CURRENT_METHOD_VERSION,
} from "@/lib/history";
import { ALL_INDUSTRIES, availableIndustries, type IndustryFilter } from "@/lib/industry-stats";
import { displayDate } from "@/lib/display-date";
import {
  clearRecentSearches,
  getRecentSearchesServerSnapshot,
  getRecentSearchesSnapshot,
  recordRecentSearch,
  subscribeRecentSearches,
} from "@/lib/recent-searches";
import {
  BiggestMovers,
  CompositeHistory,
  MethodologyChangelog,
} from "@/components/leaderboard-history";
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
import { sanitizeText } from "@/lib/safe-text";
import {
  isStaleCachedReplacement,
  normalizeLookupDomain,
  useSequencedLookup,
  type FreshLookupEntry,
} from "@/components/report-lookup";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Frame, FramePanel } from "@/components/ui/frame";
import { Sheet, SheetContent, SheetDescription, SheetTitle } from "@/components/ui/sheet";
import { parseStackDomains, STACK_PRESETS } from "@/lib/stack-audit";
import type { BoomerResult } from "@/lib/scoring";
import { hostLabel } from "@/lib/url-host";

const DOMAIN_PARAM = /^(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/;

function parseDomainParam(value: unknown): string | undefined {
  const raw = typeof value === "string" ? value.trim().toLowerCase() : "";
  const cleaned =
    raw
      .replace(/^[a-z]+:\/\//, "")
      .replace(/^www\./, "")
      .split(/[/?#]/)[0] ?? "";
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
      { title: "Boomer Index — how cooked are they?" },
      {
        name: "description",
        content: `${BRAND_PROMISE} ${COOKED_EXPLAINER} Public facts only.`,
      },
      { property: "og:title", content: "Boomer Index" },
      {
        property: "og:description",
        content: `${BRAND_QUESTION} ${BRAND_PROMISE}`,
      },
      { property: "og:type", content: "website" },
      { property: "og:url", content: "https://boomerindex.com/" },
      { property: "og:image", content: "https://boomerindex.com/og-how-cooked.png" },
      { property: "og:image:type", content: "image/png" },
      { property: "og:image:width", content: "1200" },
      { property: "og:image:height", content: "630" },
      { property: "og:image:alt", content: "Boomer Index — how cooked are they?" },
      { name: "twitter:card", content: "summary_large_image" },
      { name: "twitter:title", content: "Boomer Index" },
      {
        name: "twitter:description",
        content: `${BRAND_QUESTION} ${BRAND_PROMISE}`,
      },
      { name: "twitter:image", content: "https://boomerindex.com/og-how-cooked.png" },
      { name: "twitter:image:alt", content: "Boomer Index — how cooked are they?" },
    ],
    links: [{ rel: "canonical", href: "https://boomerindex.com/" }],
  }),
  component: Index,
});

type LeaderboardSnapshot = Awaited<ReturnType<typeof getLeaderboard>>;
type FeedSnapshot = Awaited<ReturnType<typeof getVulnerabilityFeed>>;
type Fortune500Snapshot = Awaited<ReturnType<typeof getFortune500>>;
type CohortsSnapshot = Awaited<ReturnType<typeof getCohorts>>;
type LookupResponse =
  Awaited<ReturnType<typeof getCachedLookup>> | Awaited<ReturnType<typeof boomerScore>>;
type SecuritySummaryState = Awaited<ReturnType<typeof getSecuritySummary>>;
type SearchEntry = ReturnType<typeof buildSearchIndex>[number];
type RecentSearchEntry = ReturnType<typeof getRecentSearchesSnapshot>[number];

const WORKSPACE_LABELS: Record<HomeWorkspace, string> = {
  rankings: "Rankings",
  radar: "Daily Hacks",
  "supply-chain": "Blast Radius",
  developers: "API & Stack Audit",
};

function buildDrawerMeta({
  busy,
  lookupErrorMessage,
  resOk,
  compareOpen,
}: {
  busy: boolean;
  lookupErrorMessage: string | null;
  resOk: boolean;
  compareOpen: boolean;
}) {
  if (busy) {
    return {
      title: "Looking up company",
      description: "Fetching public security signals and computing Boomer Index score.",
    };
  }
  if (lookupErrorMessage) {
    return {
      title: "Report unavailable",
      description: "We could not load a security scorecard for that query.",
    };
  }
  if (resOk && compareOpen) {
    return {
      title: "Compare companies",
      description: "Side-by-side security scorecard comparison.",
    };
  }
  if (resOk) {
    return {
      title: "Company report",
      description: "Boomer Index scorecard and sourced evidence.",
    };
  }
  return {
    title: "Company report",
    description: "Boomer Index company scorecard.",
  };
}

function getLookupErrorMessage(
  busy: boolean,
  isError: boolean,
  res: LookupResponse | undefined,
): string | null {
  if (!busy && isError) return "Something went wrong reaching the server. Please try again.";
  if (res && !res.ok && !busy) return res.message;
  return null;
}

function getCompareErrorMessage(
  isError: boolean,
  compareRes: LookupResponse | undefined,
): string | null {
  if (isError) return "Couldn't load comparison target. Please try again.";
  if (compareRes && !compareRes.ok) return compareRes.message;
  return null;
}

function HomeFrontpageHeader({
  lastUpdatedAt,
  totalScoredCompanies,
  query,
  busy,
  pendingLive,
  searchIndex,
  recentSearches,
  searchInputRef,
  onQueryChange,
  onSubmitQuery,
  onSelectCached,
}: {
  lastUpdatedAt?: string | null | undefined;
  totalScoredCompanies: number;
  query: string;
  busy: boolean;
  pendingLive: boolean;
  searchIndex: SearchEntry[];
  recentSearches: RecentSearchEntry[];
  searchInputRef: React.RefObject<HTMLInputElement | null>;
  onQueryChange: (next: string) => void;
  onSubmitQuery: (rawQuery: string) => void;
  onSelectCached: (domain: string) => void;
}) {
  return (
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
        <p className="mx-auto mt-3 max-w-xl font-display text-xl font-bold text-foreground sm:text-2xl">
          {BRAND_QUESTION}
        </p>
        <p className="mx-auto mt-1 max-w-xl font-sans text-sm text-muted-foreground sm:text-base">
          {BRAND_PROMISE} {COOKED_EXPLAINER}
        </p>

        <div className="mt-3.5 inline-flex flex-wrap items-center justify-center gap-x-2.5 gap-y-1 rounded-full border border-border/80 bg-muted/50 px-3 py-0.5 font-mono text-[11px] font-medium text-muted-foreground">
          <span>{lastUpdatedAt ? displayDate(lastUpdatedAt) : "Live edition"}</span>
          <span aria-hidden="true" className="text-border">
            ·
          </span>
          <span>{totalScoredCompanies} scored companies</span>
          <span aria-hidden="true" className="text-border">
            ·
          </span>
          <a href="#methodology" className="text-foreground transition hover:text-ember">
            {PUBLIC_SOURCE_COUNT} verified public sources · 0 questionnaires
          </a>
          <a
            href="/docs#v10"
            className="font-semibold text-foreground underline decoration-ember underline-offset-4 hover:text-ember"
          >
            {CURRENT_METHOD_SHORT} scoring
          </a>
        </div>
      </header>

      <div className="mx-auto mt-5 max-w-3xl">
        <CompanySearch
          query={query}
          onQueryChange={onQueryChange}
          onSubmitQuery={onSubmitQuery}
          onSelectCached={onSelectCached}
          busy={busy}
          pendingLive={pendingLive}
          searchIndex={searchIndex}
          recentSearches={recentSearches}
          onClearRecent={() => clearRecentSearches()}
          inputRef={searchInputRef}
        />
      </div>

      <div className="mx-auto mt-4 max-w-2xl">
        <CookedScale />
      </div>
    </div>
  );
}

function HomeWorkspaceSection({
  workspace,
  rankingsView,
  totalScoredCompanies,
  cohorts,
  fortune500,
  board,
  boardSelection,
  boardPending,
  boardIndustry,
  feed,
  feedSelection,
  feedPending,
  activeDomain,
  stackDraft,
  stackRevision,
  busy,
  onSelectWorkspace,
  onBoardIndustryChange,
  onFeedIndustryChange,
  onOpenCached,
  onLookupCompany,
}: {
  workspace: HomeWorkspace;
  rankingsView: RankingsView;
  totalScoredCompanies: number;
  cohorts: CohortsSnapshot;
  fortune500: Fortune500Snapshot;
  board: LeaderboardSnapshot;
  boardSelection: IndustryFilter;
  boardPending: boolean;
  boardIndustry: IndustryFilter;
  feed: FeedSnapshot;
  feedSelection: IndustryFilter;
  feedPending: boolean;
  activeDomain?: string | undefined;
  stackDraft?: string | undefined;
  stackRevision: number;
  busy: boolean;
  onSelectWorkspace: (next: HomeWorkspace, subView?: RankingsView, scrollToTabs?: boolean) => void;
  onBoardIndustryChange: (value: IndustryFilter) => void;
  onFeedIndustryChange: (value: IndustryFilter) => void;
  onOpenCached: (domain: string) => void;
  onLookupCompany: (rawQuery: string) => void;
}) {
  return (
    <section id="workspace-panel" aria-label={WORKSPACE_LABELS[workspace]} className="mt-1">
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
                onClick={() => onSelectWorkspace("rankings", "cohorts")}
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
                onClick={() => onSelectWorkspace("rankings", "board")}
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
              onSelect={onOpenCached}
              onLookup={onLookupCompany}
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
                onIndustryChange={onBoardIndustryChange}
                onSelect={onOpenCached}
                loading={busy}
                embedded
              />
              <CompositeHistory />
              <BiggestMovers onSelect={onOpenCached} loading={busy} />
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
          onSelect={onOpenCached}
          onLookup={onLookupCompany}
          loading={busy || feedPending}
          industry={feedSelection}
          filterPending={feedPending}
          industries={availableIndustries([...board.industries, ...feed.industries])}
          onIndustryChange={onFeedIndustryChange}
          embedded
        />
      )}

      {workspace === "supply-chain" && <SupplyChainRadar onSelect={onOpenCached} loading={busy} />}

      {workspace === "developers" && (
        <DeveloperEcosystemSection
          key={`stack-${stackRevision}`}
          activeDomain={activeDomain}
          initialStackDomains={stackDraft}
          onSelect={onOpenCached}
          onLookup={onLookupCompany}
          loading={busy}
        />
      )}
    </section>
  );
}

function updateWorkspaceHash(next: HomeWorkspace, subView?: RankingsView): void {
  if (typeof window === "undefined") return;
  const targetHash = next === "rankings" && subView === "board" ? "#board" : WORKSPACE_HASHES[next];
  if (window.location.hash !== targetHash) {
    window.history.replaceState(
      null,
      "",
      `${window.location.pathname}${window.location.search}${targetHash}`,
    );
  }
}

function scrollToWorkspaceTabs(): void {
  window.requestAnimationFrame(() => {
    document.getElementById("workspace-tabs")?.scrollIntoView({
      behavior: "smooth",
      block: "start",
    });
  });
}

function recordCompanyLookup(
  queryClient: ReturnType<typeof useQueryClient>,
  result: BoomerResult,
): void {
  queryClient.setQueryData(["company-lookup", result.company.domain], result);
  recordRecentSearch({
    domain: result.company.domain,
    name: sanitizeText(result.company.name, 120) || result.company.domain,
    score: result.score,
    incomplete: result.incomplete,
  });
}

function getLookupResult(res: LookupResponse | undefined): BoomerResult | undefined {
  return res?.ok ? res.result : undefined;
}

function HomeSheetBody({
  drawerTitle,
  drawerDescription,
  busy,
  pendingLive,
  pendingLabel,
  lookupErrorMessage,
  primaryResult,
  secondaryResult,
  compareOpen,
  compareBusy,
  compareError,
  showingReport,
  searchIndex,
  onClear,
  onToggleCompare,
  onPickCandidate,
  onSubmitQuery,
  onSwap,
  onClearSecondary,
  onSelect,
  onAddToStack,
  onRefreshStale,
  onOpenDeepScan,
}: {
  drawerTitle: string;
  drawerDescription: string;
  busy: boolean;
  pendingLive: boolean;
  pendingLabel?: string | undefined;
  lookupErrorMessage: string | null;
  primaryResult: BoomerResult | undefined;
  secondaryResult: BoomerResult | null;
  compareOpen: boolean;
  compareBusy: boolean;
  compareError: string | null;
  showingReport: boolean;
  searchIndex: SearchEntry[];
  onClear: () => void;
  onToggleCompare: () => void;
  onPickCandidate: (candidate: { domain: string; hasLookup: boolean }) => void;
  onSubmitQuery: (q: string) => void;
  onSwap: () => void;
  onClearSecondary: (primaryDomain: string) => void;
  onSelect: (domain: string) => void;
  onAddToStack: (domain: string) => void;
  onRefreshStale: (domain: string) => void;
  onOpenDeepScan: (result: BoomerResult) => void;
}) {
  return (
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
            mode={pendingLive ? "fresh" : "cached"}
            label={pendingLive ? pendingLabel : undefined}
          />
        </div>
      )}
      {lookupErrorMessage && (
        <div className="pt-8">
          <ErrorBox message={lookupErrorMessage} />
        </div>
      )}
      {primaryResult && !busy && compareOpen && (
        <div className="mb-6 pt-6">
          <CompareView
            primary={primaryResult}
            secondary={secondaryResult}
            loadingSecondary={compareBusy}
            errorSecondary={compareError}
            searchIndex={searchIndex}
            onPickCandidate={onPickCandidate}
            onSubmitQuery={onSubmitQuery}
            onSwap={onSwap}
            onClearSecondary={() => onClearSecondary(primaryResult.company.domain)}
            onCloseCompare={onToggleCompare}
          />
        </div>
      )}
      {showingReport && primaryResult && (
        <ResultView
          key={primaryResult.company.domain}
          r={primaryResult}
          onSelect={onSelect}
          loading={busy}
          onClear={onClear}
          onCompare={onToggleCompare}
          onAddToStack={onAddToStack}
          onRefreshStale={onRefreshStale}
          onOpenDeepScan={onOpenDeepScan}
          comparing={compareOpen}
          inDrawer
        />
      )}
    </SheetContent>
  );
}

function HomeReportSheet({
  res,
  busy,
  pendingLive,
  pendingLabel,
  lookupErrorMessage,
  searchCompany,
  searchCompare,
  compareOpen,
  deepScanOpen,
  loadedCompareRef,
  loadedDomainRef,
  sharedFreshRef,
  searchIndex,
  onClear,
  onSetCompareOpen,
  onSyncSearchParams,
  onRefreshBoard,
  onSelect,
  onAddToStack,
  onRefreshStale,
  onOpenDeepScan,
  onSwapPrimary,
}: {
  res: LookupResponse | undefined;
  busy: boolean;
  pendingLive: boolean;
  pendingLabel?: string | undefined;
  lookupErrorMessage: string | null;
  searchCompany?: string | undefined;
  searchCompare?: string | undefined;
  compareOpen: boolean;
  deepScanOpen: boolean;
  loadedCompareRef: React.RefObject<string | null>;
  loadedDomainRef: React.RefObject<string | null>;
  sharedFreshRef: React.RefObject<Record<string, FreshLookupEntry<BoomerResult>>>;
  searchIndex: SearchEntry[];
  onClear: () => void;
  onSetCompareOpen: (open: boolean) => void;
  onSyncSearchParams: (company?: string, compare?: string) => void;
  onRefreshBoard: () => void;
  onSelect: (domain: string) => void;
  onAddToStack: (domain: string) => void;
  onRefreshStale: (domain: string) => void;
  onOpenDeepScan: (result: BoomerResult) => void;
  onSwapPrimary: (secondResult: BoomerResult, firstDomain: string) => void;
}) {
  const queryClient = useQueryClient();
  const lookup = useServerFn(boomerScore);
  const cachedLookup = useServerFn(getCachedLookup);

  const compare = useSequencedLookup<BoomerResult>({
    runCached: (domain) => cachedLookup({ data: { domain } }),
    runLive: (q) => lookup({ data: { query: q } }),
    sharedFreshRef,
    onCommit: (data, kind) => {
      if (!data.ok) return;
      loadedCompareRef.current = data.result.company.domain;
      queryClient.setQueryData(["company-lookup", data.result.company.domain], data.result);
      if (kind === "live") onRefreshBoard();
      onSyncSearchParams(loadedDomainRef.current ?? searchCompany, data.result.company.domain);
    },
  });

  const triggerCompareCached = compare.startCached;
  const hasCompareDomain = compare.hasDomainLoadedOrPending;
  useEffect(() => {
    if (!searchCompare || searchCompare === loadedCompareRef.current) return;
    if (hasCompareDomain(searchCompare)) {
      loadedCompareRef.current = searchCompare;
      return;
    }
    loadedCompareRef.current = searchCompare;
    onSetCompareOpen(true);
    triggerCompareCached(searchCompare);
  }, [searchCompare, loadedCompareRef, onSetCompareOpen, hasCompareDomain, triggerCompareCached]);

  const primaryResult = getLookupResult(res);
  const compareRes = compare.response;
  const secondaryResult = compare.result ?? null;
  const compareBusy = compare.busy;
  const compareError = getCompareErrorMessage(compare.isError, compareRes);
  const showingReport = Boolean(primaryResult && !busy && !(compareOpen && secondaryResult));
  const drawerOpen = Boolean((busy || lookupErrorMessage || primaryResult) && !deepScanOpen);
  const drawerMeta = buildDrawerMeta({
    busy,
    lookupErrorMessage,
    resOk: Boolean(primaryResult),
    compareOpen,
  });

  const handleClear = () => {
    compare.clear();
    onClear();
  };

  const handleToggleCompare = () => {
    const next = !compareOpen;
    onSetCompareOpen(next);
    if (!next) {
      loadedCompareRef.current = null;
      compare.clear();
      onSyncSearchParams(loadedDomainRef.current ?? searchCompany);
    }
  };

  const handleSwap = () => {
    if (!primaryResult || !secondaryResult) return;
    const first = primaryResult.company.domain;
    loadedCompareRef.current = first;
    compare.applyLocal(primaryResult, { notifyCommit: false });
    onSwapPrimary(secondaryResult, first);
  };

  return (
    <Sheet
      open={drawerOpen}
      onOpenChange={(open) => {
        if (!open) handleClear();
      }}
    >
      <HomeSheetBody
        drawerTitle={drawerMeta.title}
        drawerDescription={drawerMeta.description}
        busy={busy}
        pendingLive={pendingLive}
        pendingLabel={pendingLabel}
        lookupErrorMessage={lookupErrorMessage}
        primaryResult={primaryResult}
        secondaryResult={secondaryResult}
        compareOpen={compareOpen}
        compareBusy={compareBusy}
        compareError={compareError}
        showingReport={showingReport}
        searchIndex={searchIndex}
        onClear={handleClear}
        onToggleCompare={handleToggleCompare}
        onPickCandidate={({ domain, hasLookup }) => {
          loadedCompareRef.current = domain;
          if (hasLookup) compare.startCached(domain);
          else compare.startLive(domain);
        }}
        onSubmitQuery={(q) => {
          compare.startLive(q);
        }}
        onSwap={handleSwap}
        onClearSecondary={(primaryDomain) => {
          loadedCompareRef.current = null;
          compare.clear();
          onSyncSearchParams(primaryDomain);
        }}
        onSelect={onSelect}
        onAddToStack={(domain) => {
          compare.clear();
          onAddToStack(domain);
        }}
        onRefreshStale={onRefreshStale}
        onOpenDeepScan={onOpenDeepScan}
      />
    </Sheet>
  );
}

function HomeFooter({
  monetizationEnabled,
  onSelectWorkspace,
}: {
  monetizationEnabled: boolean;
  onSelectWorkspace: (next: HomeWorkspace, subView?: RankingsView, scrollToTabs?: boolean) => void;
}) {
  return (
    <footer className="border-t border-border bg-card/75 px-5 pt-6 pb-[calc(2rem+env(safe-area-inset-bottom))] text-center text-sm text-muted-foreground md:pb-8">
      <div className="mx-auto max-w-4xl space-y-3">
        <nav
          aria-label="Footer navigation"
          className="flex flex-wrap justify-center gap-x-3 gap-y-1 text-xs font-medium sm:gap-x-5"
        >
          <button
            type="button"
            onClick={() => onSelectWorkspace("rankings", "cohorts", true)}
            className="inline-flex min-h-9 items-center px-1.5 transition hover:text-foreground"
          >
            Cohort rankings
          </button>
          <button
            type="button"
            onClick={() => onSelectWorkspace("rankings", "board", true)}
            className="inline-flex min-h-9 items-center px-1.5 transition hover:text-foreground"
          >
            All companies
          </button>
          <button
            type="button"
            onClick={() => onSelectWorkspace("radar", undefined, true)}
            className="inline-flex min-h-9 items-center px-1.5 transition hover:text-foreground"
          >
            Daily hacks
          </button>
          <button
            type="button"
            onClick={() => onSelectWorkspace("supply-chain", undefined, true)}
            className="inline-flex min-h-9 items-center px-1.5 transition hover:text-foreground"
          >
            Blast radius
          </button>
          <button
            type="button"
            onClick={() => onSelectWorkspace("developers", undefined, true)}
            className="inline-flex min-h-9 items-center px-1.5 transition hover:text-foreground"
          >
            API &amp; tools
          </button>
          {monetizationEnabled && (
            <a
              href="#deep-research"
              className="inline-flex min-h-9 items-center px-1.5 transition hover:text-foreground"
            >
              Deep Research
            </a>
          )}
          <a
            href="#methodology"
            className="inline-flex min-h-9 items-center px-1.5 transition hover:text-foreground"
          >
            How we score
          </a>
          <Link
            to="/compare"
            className="inline-flex min-h-9 items-center px-1.5 transition hover:text-foreground"
          >
            Compare
          </Link>
          <Link
            to="/docs"
            className="inline-flex min-h-9 items-center px-1.5 transition hover:text-foreground"
          >
            API Docs
          </Link>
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
          Data sources: SEC EDGAR · HIBP · CISA KEV · Cloudflare Zero Wire · cve.now · NVD · CVE.org
          · OSV · Disclose.io · FedRAMP · APIs.guru · MCP Registry · Is Agentic · Manufact
        </p>
        <p className="text-xs">
          Public signals only. Not a security audit. We never scan or probe anyone's infrastructure.{" "}
          <Badge variant="outline" size="xs" className="ml-1 bg-background font-mono">
            {CURRENT_METHOD_VERSION}
          </Badge>
        </p>
      </div>
    </footer>
  );
}

function HomeMainContent({
  feed,
  board,
  cohorts,
  fortune500,
  totalScoredCompanies,
  query,
  busy,
  pendingLive,
  searchIndex,
  recentSearches,
  searchInputRef,
  workspace,
  rankingsView,
  boardSelection,
  boardPending,
  boardIndustry,
  feedSelection,
  feedPending,
  activeResult,
  stackDraft,
  stackRevision,
  monetizationEnabled,
  deepScanPreviewPending,
  onQueryChange,
  onSubmitQuery,
  onSelectCached,
  onSelectWorkspace,
  onBoardIndustryChange,
  onFeedIndustryChange,
  onPreviewDossier,
}: {
  feed: FeedSnapshot;
  board: LeaderboardSnapshot;
  cohorts: CohortsSnapshot;
  fortune500: Fortune500Snapshot;
  totalScoredCompanies: number;
  query: string;
  busy: boolean;
  pendingLive: boolean;
  searchIndex: SearchEntry[];
  recentSearches: RecentSearchEntry[];
  searchInputRef: React.RefObject<HTMLInputElement | null>;
  workspace: HomeWorkspace;
  rankingsView: RankingsView;
  boardSelection: IndustryFilter;
  boardPending: boolean;
  boardIndustry: IndustryFilter;
  feedSelection: IndustryFilter;
  feedPending: boolean;
  activeResult: BoomerResult | undefined;
  stackDraft: string | undefined;
  stackRevision: number;
  monetizationEnabled: boolean;
  deepScanPreviewPending: boolean;
  onQueryChange: (next: string) => void;
  onSubmitQuery: (rawQuery: string) => void;
  onSelectCached: (domain: string) => void;
  onSelectWorkspace: (next: HomeWorkspace, subView?: RankingsView, scrollToTabs?: boolean) => void;
  onBoardIndustryChange: (value: IndustryFilter) => void;
  onFeedIndustryChange: (value: IndustryFilter) => void;
  onPreviewDossier: (domain?: string) => void;
}) {
  return (
    <main className="relative flex-1 mx-auto w-full max-w-5xl px-4 pt-3 pb-14 sm:px-6 sm:pt-5 sm:pb-20">
      <HomeFrontpageHeader
        lastUpdatedAt={feed.lastUpdatedAt}
        totalScoredCompanies={totalScoredCompanies}
        query={query}
        busy={busy}
        pendingLive={pendingLive}
        searchIndex={searchIndex}
        recentSearches={recentSearches}
        searchInputRef={searchInputRef}
        onQueryChange={onQueryChange}
        onSubmitQuery={onSubmitQuery}
        onSelectCached={onSelectCached}
      />

      <DailyHacksBanner
        items={feed.items}
        hacksLast7d={feed.stats?.hacksLast7d ?? 0}
        onSelect={onSelectCached}
        onLookup={onSubmitQuery}
        loading={busy}
        onViewRadar={() => onSelectWorkspace("radar", undefined, true)}
      />

      <div id="workspace-tabs" aria-hidden="true" className="scroll-mt-24" />

      <HomeWorkspaceSection
        workspace={workspace}
        rankingsView={rankingsView}
        totalScoredCompanies={totalScoredCompanies}
        cohorts={cohorts}
        fortune500={fortune500}
        board={board}
        boardSelection={boardSelection}
        boardPending={boardPending}
        boardIndustry={boardIndustry}
        feed={feed}
        feedSelection={feedSelection}
        feedPending={feedPending}
        activeDomain={activeResult?.company.domain}
        stackDraft={stackDraft}
        stackRevision={stackRevision}
        busy={busy}
        onSelectWorkspace={onSelectWorkspace}
        onBoardIndustryChange={onBoardIndustryChange}
        onFeedIndustryChange={onFeedIndustryChange}
        onOpenCached={onSelectCached}
        onLookupCompany={onSubmitQuery}
      />

      {monetizationEnabled && (
        <DeepResearchSection
          activeCompanyName={activeResult?.company.name}
          activeDomain={activeResult?.company.domain}
          sampleDomain={board.mostCooked[0]?.domain ?? board.recent[0]?.domain}
          previewLoading={deepScanPreviewPending}
          onPreviewDossier={onPreviewDossier}
        />
      )}

      <HowWeScore />
      <FeedbackForm />
    </main>
  );
}

function appendDomainToStack(prev: string | undefined, domain: string): string {
  const base = prev || STACK_PRESETS[0]!.domains.join(", ");
  return parseStackDomains(`${base}, ${domain}`).join(", ");
}

function invalidateAllBoards(queryClient: ReturnType<typeof useQueryClient>): void {
  void queryClient.invalidateQueries({ queryKey: ["leaderboard"] });
  void queryClient.invalidateQueries({ queryKey: ["vulnerability-feed"] });
  void queryClient.invalidateQueries({ queryKey: ["fortune500"] });
  void queryClient.invalidateQueries({ queryKey: ["cohorts"] });
  void queryClient.invalidateQueries({ queryKey: ["history-composite"] });
  void queryClient.invalidateQueries({ queryKey: ["history-movers"] });
}

function Index() {
  const { company: searchCompany, compare: searchCompare, stack: searchStack } = Route.useSearch();
  const navigate = Route.useNavigate();
  const [query, setQuery] = useState("");
  const [compareOpen, setCompareOpen] = useState(Boolean(searchCompare));
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [deepScanTarget, setDeepScanTarget] = useState<BoomerResult | null>(null);
  const [workspace, setWorkspace] = useState<HomeWorkspace>(() =>
    searchStack ? "developers" : "rankings",
  );
  const [rankingsView, setRankingsView] = useState<RankingsView>("cohorts");
  const [stackDraft, setStackDraft] = useState<string | undefined>(searchStack);
  const [stackRevision, setStackRevision] = useState(0);
  const monetizationEnabled = isMonetizationEnabled(import.meta.env["VITE_ENABLE_MONETIZATION"]);
  const [boardIndustry, setBoardIndustry] = useState<IndustryFilter>(ALL_INDUSTRIES);
  const [feedIndustry, setFeedIndustry] = useState<IndustryFilter>(ALL_INDUSTRIES);
  const [boardSelection, setBoardSelection] = useState<IndustryFilter>(ALL_INDUSTRIES);
  const [feedSelection, setFeedSelection] = useState<IndustryFilter>(ALL_INDUSTRIES);
  const recentSearches = useSyncExternalStore(
    subscribeRecentSearches,
    getRecentSearchesSnapshot,
    getRecentSearchesServerSnapshot,
  );
  const [boardPending, transitionBoard] = useTransition();
  const [feedPending, transitionFeed] = useTransition();
  const queryClient = useQueryClient();
  const searchInputRef = useRef<HTMLInputElement>(null);
  const loadedDomainRef = useRef<string | null>(null);
  const loadedCompareRef = useRef<string | null>(null);
  const sharedFreshRef = useRef<Record<string, FreshLookupEntry<BoomerResult>>>({});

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
      updateWorkspaceHash(next, subView);
      if (scrollToTabs) scrollToWorkspaceTabs();
    },
    [],
  );

  const totalScoredCompanies = useMemo(
    () => board.industryAverages.reduce((sum, group) => sum + group.count, 0),
    [board.industryAverages],
  );

  const refreshBoard = useCallback(() => {
    invalidateAllBoards(queryClient);
  }, [queryClient]);

  const syncSearchParams = useCallback(
    (company?: string, compare?: string) => {
      const nextCompany = company || undefined;
      const nextCompare = compare && compare !== nextCompany ? compare : undefined;
      if (nextCompany === searchCompany && nextCompare === searchCompare) return;
      void navigate({
        to: "/",
        search: {
          ...(nextCompany ? { company: nextCompany } : {}),
          ...(nextCompare ? { compare: nextCompare } : {}),
        },
        replace: true,
        resetScroll: false,
      });
    },
    [navigate, searchCompany, searchCompare],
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

  const primary = useSequencedLookup<BoomerResult>({
    runCached: (domain) => cachedLookup({ data: { domain } }),
    runLive: (q, opts) =>
      lookup({ data: { query: q, ...(opts?.refreshStale ? { refreshStale: true } : {}) } }),
    sharedFreshRef,
    onCommit: (data, kind) => {
      if (!data.ok) return;
      loadedDomainRef.current = data.result.company.domain;
      recordCompanyLookup(queryClient, data.result);
      if (kind === "live") refreshBoard();
      const compareDomain = compareOpen ? (loadedCompareRef.current ?? undefined) : undefined;
      syncSearchParams(data.result.company.domain, compareDomain);
    },
  });

  const deepScanPreview = useMutation({
    mutationFn: (domain: string) => cachedLookup({ data: { domain } }),
    onSuccess: (data) => {
      if (!data.ok) return;
      const norm = normalizeLookupDomain(data.result.company.domain);
      const fresh = norm ? sharedFreshRef.current[norm]?.result : undefined;
      const resolved =
        fresh &&
        isStaleCachedReplacement(data.result, fresh, "cached", fresh.cached ? "cached" : "live")
          ? fresh
          : data.result;
      queryClient.setQueryData(["company-lookup", resolved.company.domain], resolved);
      setDeepScanTarget(resolved);
    },
  });

  const triggerCached = primary.startCached;
  const hasPrimaryDomain = primary.hasDomainLoadedOrPending;
  useEffect(() => {
    if (!searchCompany || searchCompany === loadedDomainRef.current) return;
    if (hasPrimaryDomain(searchCompany)) {
      loadedDomainRef.current = searchCompany;
      return;
    }
    loadedDomainRef.current = searchCompany;
    triggerCached(searchCompany);
  }, [searchCompany, hasPrimaryDomain, triggerCached]);

  const busy = primary.busy;

  const focusSearch = useCallback(() => {
    window.scrollTo({ top: 0, behavior: "smooth" });
    searchInputRef.current?.focus();
    searchInputRef.current?.select();
  }, []);

  const openCached = (domain: string) => {
    if (busy) return;
    loadedDomainRef.current = domain;
    primary.startCached(domain);
  };

  const lookupCompany = (rawQuery: string, opts?: { refreshStale?: boolean }) => {
    const trimmed = rawQuery.trim();
    if (busy || trimmed.length < 2) return;
    setQuery(trimmed);
    const domainHint = parseDomainParam(trimmed);
    if (domainHint) loadedDomainRef.current = domainHint;
    primary.startLive(trimmed, opts);
  };

  const clearResult = () => {
    loadedDomainRef.current = null;
    loadedCompareRef.current = null;
    setCompareOpen(false);
    primary.clear();
    syncSearchParams();
  };

  const res = primary.response;
  const activeResult = primary.result;
  const lookupErrorMessage = getLookupErrorMessage(busy, primary.isError, res);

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
        canCompare={Boolean(activeResult)}
        onStartCompare={() => setCompareOpen(true)}
      />

      <HomeMainContent
        feed={feed}
        board={board}
        cohorts={cohorts}
        fortune500={fortune500}
        totalScoredCompanies={totalScoredCompanies}
        query={query}
        busy={busy}
        pendingLive={primary.pendingLive}
        searchIndex={searchIndex}
        recentSearches={recentSearches}
        searchInputRef={searchInputRef}
        workspace={workspace}
        rankingsView={rankingsView}
        boardSelection={boardSelection}
        boardPending={boardPending}
        boardIndustry={boardIndustry}
        feedSelection={feedSelection}
        feedPending={feedPending}
        activeResult={activeResult}
        stackDraft={stackDraft}
        stackRevision={stackRevision}
        monetizationEnabled={monetizationEnabled}
        deepScanPreviewPending={deepScanPreview.isPending}
        onQueryChange={setQuery}
        onSubmitQuery={lookupCompany}
        onSelectCached={openCached}
        onSelectWorkspace={selectWorkspace}
        onBoardIndustryChange={(value) => {
          setBoardSelection(value);
          transitionBoard(() => setBoardIndustry(value));
        }}
        onFeedIndustryChange={(value) => {
          setFeedSelection(value);
          transitionFeed(() => setFeedIndustry(value));
        }}
        onPreviewDossier={(domain) => {
          if (activeResult) setDeepScanTarget(activeResult);
          else if (domain) deepScanPreview.mutate(domain);
        }}
      />

      <HomeReportSheet
        res={res}
        busy={busy}
        pendingLive={primary.pendingLive}
        pendingLabel={primary.pendingLabel}
        lookupErrorMessage={lookupErrorMessage}
        searchCompany={searchCompany}
        searchCompare={searchCompare}
        compareOpen={compareOpen}
        deepScanOpen={deepScanTarget !== null}
        loadedCompareRef={loadedCompareRef}
        loadedDomainRef={loadedDomainRef}
        sharedFreshRef={sharedFreshRef}
        searchIndex={searchIndex}
        onClear={clearResult}
        onSetCompareOpen={setCompareOpen}
        onSyncSearchParams={syncSearchParams}
        onRefreshBoard={refreshBoard}
        onSelect={openCached}
        onAddToStack={(domain) => {
          setStackDraft((prev) => appendDomainToStack(prev, domain));
          setStackRevision((rev) => rev + 1);
          clearResult();
          selectWorkspace("developers", undefined, true);
        }}
        onRefreshStale={(domain) => lookupCompany(domain, { refreshStale: true })}
        onOpenDeepScan={(result) => setDeepScanTarget(result)}
        onSwapPrimary={(secondResult, firstDomain) => {
          loadedDomainRef.current = secondResult.company.domain;
          primary.applyLocal(secondResult, { notifyCommit: false });
          syncSearchParams(secondResult.company.domain, firstDomain);
        }}
      />

      <DeepScanModal
        result={deepScanTarget}
        open={deepScanTarget !== null}
        onOpenChange={(open) => {
          if (!open) setDeepScanTarget(null);
        }}
        monetizationEnabled={monetizationEnabled}
      />

      <BackToTop bottomDockVisible={false} />
      <HomeFooter monetizationEnabled={monetizationEnabled} onSelectWorkspace={selectWorkspace} />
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
        {sanitizeText(message, 400)}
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
      <ol
        className="grid grid-cols-5 gap-1 sm:gap-1.5"
        aria-label="The five levels, from fresh to fully cooked"
      >
        {COOKED_LEVELS.map((l) => {
          const isActive = activeName === l.name;
          return (
            <li key={l.name} className="min-w-0">
              <button
                type="button"
                aria-label={`${l.name}: ${l.state}, ${l.min}–${l.max}% cooked`}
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
                  className={
                    isActive
                      ? "h-2 rounded-full transition-[height]"
                      : "h-1.5 rounded-full transition-[height]"
                  }
                  style={{
                    backgroundColor: heat((l.min + l.max) / 2),
                    opacity: activeName && !isActive ? 0.35 : 1,
                    outline: isActive ? "1.5px solid var(--color-foreground)" : "none",
                    outlineOffset: "1px",
                  }}
                />
                <p
                  className={`mt-1.5 text-[11px] font-semibold leading-tight sm:text-xs ${
                    isActive ? "text-foreground" : "text-muted-foreground"
                  }`}
                  title={l.name}
                >
                  <span className="hidden sm:inline">{l.name}</span>
                  <span className="sm:hidden">{l.short}</span>
                </p>
                <p className="text-[10px] leading-tight text-muted-foreground sm:text-[11px]">
                  {l.state}
                </p>
                <p className="font-mono text-[10px] text-muted-foreground">
                  {l.min}–{l.max}%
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
                {inspected.min}–{inspected.max}% cooked
              </Badge>
            </div>
            <p className="mt-0.5 font-sans text-xs text-muted-foreground">{inspected.blurb}</p>
          </div>
        </div>
      )}
    </div>
  );
}

type SummaryData = SecuritySummaryState["summary"];
type RefreshSummaryResult = Awaited<ReturnType<typeof refreshSecuritySummary>>;

function SecuritySummaryStatus({
  isPending,
  isError,
  mutationPending,
  mutationData,
  mutationError,
  data,
}: {
  isPending: boolean;
  isError: boolean;
  mutationPending: boolean;
  mutationData: RefreshSummaryResult | undefined;
  mutationError: boolean;
  data: SecuritySummaryState | undefined;
}) {
  return (
    <>
      {isPending && <p className="mt-4 text-sm text-muted-foreground">Loading…</p>}
      {isError && (
        <p className="mt-4 text-sm text-muted-foreground">The summary isn't available right now.</p>
      )}
      {mutationPending && (
        <p className="mt-4 text-sm text-muted-foreground">
          Reading every sourced signal… this takes up to a minute.
        </p>
      )}
      {mutationData && !mutationData.ok && (
        <p className="mt-4 text-sm text-destructive">{sanitizeText(mutationData.message, 300)}</p>
      )}
      {mutationError && (
        <p className="mt-4 text-sm text-destructive">
          Something went wrong reaching the server. Please try again.
        </p>
      )}
      {data && data.companyCount === 0 && (
        <p className="mt-4 text-sm text-muted-foreground">
          No scored Fortune 500 company has sourced security signals yet. Check back as scores land.
        </p>
      )}
      {data && data.companyCount > 0 && !data.summary && !mutationPending && (
        <p className="mt-4 text-sm text-muted-foreground">
          No summary yet for the {data.companyCount} scored companies.
        </p>
      )}
    </>
  );
}

function SecuritySummaryBody({
  summary,
  stale,
}: {
  summary: NonNullable<SummaryData>;
  stale: boolean;
}) {
  const date = displayDate(summary.generatedAt);
  return (
    <div className="mt-4">
      <p className="font-medium">{sanitizeText(summary.headline, 500)}</p>
      <ul className="mt-3 space-y-3">
        {summary.themes.map((theme) => (
          <li key={theme.title} className="paper-clipping rounded-xs p-3.5">
            <p className="font-display font-bold text-foreground">
              {sanitizeText(theme.title, 160)}
            </p>
            <p className="mt-1 text-sm text-muted-foreground">{sanitizeText(theme.summary, 500)}</p>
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
        Covers {summary.companyCount} companies and {summary.signalCount} sourced signals · written{" "}
        {date}
        {stale ? " · newer scores have landed since" : ""}. AI-written; check the sources.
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
  const showAction = Boolean(data && data.companyCount > 0 && (data.stale || !summary));

  return (
    <section className="mt-5" aria-labelledby="f500-summary-title" aria-busy={m.isPending}>
      <Frame>
        <FramePanel className="paper-sheet p-5 sm:p-6">
          <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-start">
            <div className="min-w-0">
              <h3
                id="f500-summary-title"
                className="flex items-center gap-2 font-display text-xl font-bold tracking-[-0.015em]"
              >
                <Sparkles className="size-4 shrink-0 text-ember" aria-hidden="true" /> What the
                security signals say
              </h3>
              <p className="mt-1 text-xs text-muted-foreground">
                AI summary of the sourced security signals across scored Fortune 500 companies.
                Every point links its sources.
              </p>
            </div>
            {showAction && (
              <button
                type="button"
                onClick={() => m.mutate()}
                disabled={m.isPending}
                className="paper-btn-ink inline-flex min-h-11 w-full shrink-0 items-center justify-center gap-2 rounded-sm px-3 py-2.5 text-sm font-semibold transition disabled:opacity-50 sm:w-auto sm:py-2"
              >
                {m.isPending ? (
                  <Loader2 className="size-4 animate-spin" />
                ) : (
                  <Sparkles className="size-4" />
                )}
                {summary ? "Update summary" : "Summarize"}
              </button>
            )}
          </div>

          <SecuritySummaryStatus
            isPending={isPending}
            isError={isError}
            mutationPending={m.isPending}
            mutationData={m.data}
            mutationError={m.isError}
            data={data}
          />
          {summary && <SecuritySummaryBody summary={summary} stale={Boolean(data?.stale)} />}
        </FramePanel>
      </Frame>
    </section>
  );
}

function HowWeScore() {
  return (
    <details
      id="methodology"
      className="paper-sheet group mt-10 scroll-mt-28 rounded-2xl p-4 sm:p-5 md:scroll-mt-24"
    >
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

        <p>
          {COOKED_EXPLAINER} The score is a place on a 0 to 100 scale, not a measured share: “38%
          cooked” does not mean 38% of anything. Every signal must link to a public source, or we
          drop it.
        </p>
        <p>
          Reports, rankings and default automated checks use{" "}
          <a href="/docs#v10" className="font-medium text-foreground underline">
            {CURRENT_METHOD_ANNOTATION.title}
          </a>
          . {CURRENT_METHOD_ANNOTATION.description} A limited-evidence label identifies scores
          supported by an issuer’s documented controls.
        </p>
        <p>
          The scale:{" "}
          {COOKED_LEVELS.map((l) => `${l.emoji} ${l.name} (${l.state}) ${l.min}–${l.max}%`).join(
            " · ",
          )}
          .
        </p>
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
                {l.min}–{l.max}%
              </span>
            </div>
          ))}
        </div>
        <ul className="list-disc space-y-1 pl-5">
          <li>
            <b className="text-foreground">Tool tiers — 24%.</b> Currently reports{" "}
            <b className="text-foreground">No data</b> (0% effective weight) because no
            within-category benchmark source is connected yet. Available metrics reweight
            proportionally with the 2× cap.
          </li>
          <li>
            <b className="text-foreground">Security posture — 24%.</b> Public disclosure programs,
            certifications and trust transparency contribute up to 35 points. Confirmed direct
            incidents contribute 10, 30 or 55 points by impact, halving each year and expiring after
            1,825 days. Incident points are capped at 65. Unverified reports stay visible for
            review. A confirmed active critical incident blocks default automated checks regardless
            of score.
          </li>
          <li>
            <b className="text-foreground">Rate of change — 20%.</b> 50/50 average of{" "}
            <b className="text-foreground">shipping acceleration</b> (distinct UTC release days in
            the last 90 days vs the 90 days before across changelog feeds/pages and GitHub org
            releases; ratio ≥1.5 → 10, ≥1.1 → 30, ≥0.9 → 50, ≥0.5 → 70, &lt;0.5 → 90; P=0 &amp;
            R&gt;0 → 10; R+P&lt;2 → 100) and <b className="text-foreground">pre-AI vs post-AI</b>{" "}
            founding era via <code className="font-mono text-xs">context.dev</code> (founded 2022+ →
            15, pre-2022 → 85, unknown → 100). Unknown halves count against the score.
          </li>
          <li>
            <b className="text-foreground">Email &amp; web hygiene — 6.4%.</b> Passive public DNS
            (via DNS-over-HTTPS) and RFC 9116{" "}
            <code className="font-mono text-xs">/.well-known/security.txt</code> checks normalized
            across observed checks: DMARC policy (35 pts: reject 0, quarantine 10, none 25, missing
            35), SPF record (25 pts: hard fail <code className="font-mono text-xs">-all</code> 0,
            soft fail <code className="font-mono text-xs">~all</code> 8, permissive 20, missing 25),{" "}
            <code className="font-mono text-xs">security.txt</code> (15 pts: valid 0, incomplete 7,
            expired 12, missing 15), CAA records (15 pts: restricted 0, missing 15), DNSSEC (10 pts:
            AD bit set 0, unset 10), plus optional Cloudflare Radar Post-Quantum TLS (10 pts) and
            Google PageSpeed mobile performance (10 pts; strictly neutral when unavailable).
          </li>
          <li>
            <b className="text-foreground">Vulnerabilities fixed — 5.6%.</b> The score combines the
            verified open share with median time to fix. We require at least three distinct dated
            fixes. Exploitation reports inform review and add no automatic penalty.
          </li>
          <li>
            <b className="text-foreground">Time to deployment — 6.4%.</b> Release cadence: daily 10,
            weekly 20, biweekly 30, monthly 40, quarterly 65, annual 85. Measured first per active
            public GitHub repo, declared changelog Atom/RSS feed, or public changelog page
            (excluding boilerplate dates; median gap in the last 180 days, at least 3 releases
            needed) — up to 3 days 10, 10 days 20, 21 days 30, 45 days 40, 120 days 65, longer 85.
          </li>
          <li>
            <b className="text-foreground">Reliability — 5.6%.</b> Starts at 30. +15 per
            deduplicated notable outage in 2 years (combining research, availability reports, and
            declared public status-page feeds, max +60), −15 for a public status page.
          </li>
          <li>
            <b className="text-foreground">Agentic readiness — 8%.</b> Scored over all five
            checklist checks totaling 100 (
            <code className="font-mono text-xs">100 × (1 − found / 100)</code>): MCP server 35 (MCP
            Registry, Manufact catalog display-only score, &amp; verified GitHub org repos), public
            API 25, OpenAPI docs 15 (including APIs.guru &amp; verified GitHub org repos), official
            SDK or CLI 15 (including verified GitHub org repos, company developer/docs hosts, &amp;{" "}
            <code className="font-mono text-xs">llms.txt</code> links), and owned-domain{" "}
            <code className="font-mono text-xs">llms.txt</code> 10 (apex, developer/docs subdomains,
            or verified alias domains). Unchecked or unknown items stay labeled{" "}
            <code className="font-mono text-xs">unknown</code> and carry their full penalty (count
            against the score). No data applies only when there are no checklist checks and no Is
            Agentic report. Blends 65/35 with Is Agentic (Vercel/Ora) readiness scans when present,
            including developer-host reports when stronger than a weak apex scan; missing Is Agentic
            reports are not blended. Every claim requires a public source URL.
          </li>
        </ul>
        <p>
          Weights are fixed (24% / 24% / 20% / 8% / 6.4% / 6.4% / 5.6% / 5.6%). Tool tiers is
          currently <b className="text-foreground">No data</b> pending a benchmark source. If any
          non-security metric has no public data, remaining available weights scale up
          proportionally — capped at 2× any non-security metric&apos;s base weight (Rate of change
          caps at 40%, Agentic at 16%), with any overflow routed to Security posture. Displayed
          v10.10 scores are computed at read time as each company&apos;s 0–100 percentile rank among
          all complete v10.10 companies (ties share their average rank position; raw weighted scores
          stay stored and shown on each report and in history). No security data means no score at
          all.
        </p>
        <p>
          <b className="text-foreground">Daily hacks radar &amp; automatic rescoring.</b> Every feed
          run monitors verified Have I Been Pwned (HIBP) breaches, daily SEC Form 8-K Item 1.05
          filings, curated security press RSS feeds, Cloudflare Radar Zero Wire,{" "}
          <code className="font-mono text-xs">cve.now</code>, breaking breach news, and CISA KEV
          across Fortune 500, AI labs, YC companies, and previously looked-up domains. New reports
          can trigger a priority refresh. The incident watch distinguishes unresolved reports from
          confirmed impact.
        </p>
        <div className="space-y-2 border-t border-border/70 pt-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="font-display text-base font-bold text-foreground">
              Verified Public Signal Catalog ({PUBLIC_SOURCE_COUNT} sources)
            </h3>
            <Link
              to="/docs"
              className="inline-flex items-center gap-1 font-mono text-xs font-semibold text-ember hover:underline"
            >
              Explore live public APIs &amp; OpenAPI spec →
            </Link>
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
                            <span
                              className="text-fresh"
                              title="Included in free live /api/public/v1/signals check"
                            >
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
          Research is cached for up to seven days. Incident reports can appear before a rescore.
          Reports may be disputed or involve a supplier. Scores saved before a rule change keep the
          old rules until they're re-researched.
        </p>
      </div>
    </details>
  );
}

function FeedbackForm() {
  const send = useServerFn(sendFeedback);
  const [message, setMessage] = useState("");
  const [email, setEmail] = useState("");
  const [pending, setPending] = useState(false);
  const [sendResult, setSendResult] = useState<{ ok: boolean; message?: string } | null>(null);
  const [sendError, setSendError] = useState(false);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (pending) return;
    setPending(true);
    setSendError(false);
    setSendResult(null);
    try {
      const r = await send({ data: { message, email } });
      setSendResult(r);
      if (r.ok) {
        setMessage("");
        setEmail("");
      }
    } catch {
      setSendError(true);
    } finally {
      setPending(false);
    }
  };
  return (
    <section aria-labelledby="feedback-title" className="mx-auto mt-12 max-w-xl">
      <Frame>
        <FramePanel className="paper-sheet p-5 sm:p-6">
          <h2 id="feedback-title" className="font-display text-2xl font-bold">
            Got feedback?
          </h2>
          <p className="mt-1 text-sm text-muted-foreground">
            Ideas, bugs, wrong data — tell us and we'll cook up a fix.
          </p>
          <form onSubmit={(e) => void submit(e)} className="mt-4 space-y-3">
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
              disabled={pending}
              className="paper-btn-ink inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-xl px-4 py-2 text-sm font-semibold disabled:opacity-60 sm:w-auto"
            >
              {pending && <Loader2 className="h-4 w-4 animate-spin" />}Send feedback
            </button>
            {sendResult?.ok && (
              <Alert variant="success" role="status">
                <AlertDescription>Thanks — got it! 🙌</AlertDescription>
              </Alert>
            )}
            {sendResult && !sendResult.ok && (
              <Alert variant="destructive">
                <AlertDescription className="text-cooked">{sendResult.message}</AlertDescription>
              </Alert>
            )}
            {sendError && (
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
