import { FEEDBACK_NOTICE } from "@/lib/visitor-data";
import { normalizePublicDomain } from "@/lib/manifest.mjs";
import { createFileRoute, Link } from "@tanstack/react-router";
import {
  queryOptions,
  useMutation,
  useQuery,
  useQueryClient,
  keepPreviousData,
} from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import {
  lazy,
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
  getScoredCompanies,
  getSecuritySummary,
  getVulnerabilityFeed,
  maintainFeeds,
  refreshSecuritySummary,
} from "@/lib/boomer.functions";
import { CompanyLogoDirectory } from "@/components/company-logo";
import { OptionalPanel, PanelNotice } from "@/components/optional-panel";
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
import { HeatHome } from "@/components/heat/home";
import { ROAST_LINKS } from "@/components/heat/roasts/head";
import { HEAT_LINKS } from "@/components/heat/head";
import { SiteHeader } from "@/components/heat/parts";
import type { HomeWorkspace } from "@/components/top-nav";
import { LevelArtwork } from "@/components/level-artwork";
import { BackToTop } from "@/components/back-to-top";
import { buildSearchIndex } from "@/lib/search-suggestions";
import { isMonetizationEnabled } from "@/lib/monetization";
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
import { inspectStackDomains, STACK_PRESETS } from "@/lib/stack-audit";
import { METHODOLOGY_ROWS } from "@/lib/methodology";
import type { BoomerResult } from "@/lib/scoring";
import { hostLabel } from "@/lib/url-host";

const HomeReportSheet = lazy(() => import("@/components/home-report-sheet"));
const TopNav = lazy(() => import("@/components/top-nav").then((m) => ({ default: m.TopNav })));
const BoardHistory = lazy(() =>
  import("@/components/leaderboard-history").then((m) => ({ default: m.BoardHistory })),
);
const DeepScanModal = lazy(() =>
  import("@/components/deep-scan-modal").then((m) => ({ default: m.DeepScanModal })),
);
const DeveloperEcosystemSection = lazy(() =>
  import("@/components/developer-ecosystem").then((m) => ({
    default: m.DeveloperEcosystemSection,
  })),
);
const DeepResearchSection = lazy(() =>
  import("@/components/deep-research-section").then((m) => ({ default: m.DeepResearchSection })),
);
const CohortRankings = lazy(() =>
  import("@/components/cohort-rankings").then((m) => ({ default: m.CohortRankings })),
);
const DailyHacksBanner = lazy(() =>
  import("@/components/daily-hacks-banner").then((m) => ({ default: m.DailyHacksBanner })),
);
const DailyHacksFeed = lazy(() =>
  import("@/components/daily-hacks-feed").then((m) => ({ default: m.DailyHacksFeed })),
);
const UnifiedLeaderboard = lazy(() =>
  import("@/components/unified-leaderboard").then((m) => ({ default: m.UnifiedLeaderboard })),
);
const HomeRoasts = lazy(() =>
  import("@/components/heat/roasts/home-roasts").then((m) => ({ default: m.HomeRoasts })),
);
const CommandPalette = lazy(() =>
  import("@/components/command-palette").then((m) => ({ default: m.CommandPalette })),
);
const SupplyChainRadar = lazy(() =>
  import("@/components/supply-chain-radar").then((m) => ({ default: m.SupplyChainRadar })),
);

function parseDomainParam(value: unknown): string | undefined {
  return typeof value === "string" ? (normalizePublicDomain(value) ?? undefined) : undefined;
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
    retry: 1,
    queryFn: () => getLeaderboard({ data: { industry } }),
    staleTime: 60_000,
    refetchOnWindowFocus: true,
  });

const vulnerabilityFeedQueryOptions = (industry: IndustryFilter = ALL_INDUSTRIES) =>
  queryOptions({
    queryKey: ["vulnerability-feed", industry],
    retry: 1,
    queryFn: () => getVulnerabilityFeed({ data: { industry } }),
    staleTime: 60_000,
    refetchOnWindowFocus: true,
  });

const scoredCompaniesQueryOptions = () =>
  queryOptions({
    queryKey: ["scored-companies"],
    queryFn: async () => {
      const { companies, flags, stale } = await getScoredCompanies({ data: { part: "companies" } });
      return { companies: companies ?? [], flags, stale };
    },
    retry: false,
    staleTime: 60_000,
    refetchOnWindowFocus: true,
  });

const fortune500QueryOptions = () =>
  queryOptions({
    queryKey: ["fortune500"],
    retry: 1,
    queryFn: () => getFortune500(),
    staleTime: 60_000,
    refetchOnWindowFocus: true,
  });

const cohortsQueryOptions = () =>
  queryOptions({
    queryKey: ["cohorts"],
    retry: 1,
    queryFn: () => getCohorts(),
    staleTime: 60_000,
    refetchOnWindowFocus: true,
  });

export const Route = createFileRoute("/")({
  staticData: { sitemap: true },
  validateSearch: (
    search: Record<string, unknown>,
  ): { company?: string; compare?: string; stack?: string; find?: string } => {
    const find = parseDomainParam(search["find"]);
    const company = parseDomainParam(search["company"]);
    const compare = parseDomainParam(search["compare"]);
    const rawStack = typeof search["stack"] === "string" ? search["stack"] : "";
    const requested = inspectStackDomains(rawStack);
    const stack = requested.invalid ? rawStack : requested.domains.join(",");
    return {
      ...(company ? { company } : find ? { find } : {}),
      ...(compare && compare !== company ? { compare } : {}),
      ...(stack ? { stack } : {}),
    };
  },
  loader: async ({ context }) => {
    // Serialize only the compact map. A cold or failed directory must not
    // block search indefinitely. Optional panels own their own queries.
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const line = await Promise.race([
        context.queryClient.ensureQueryData(scoredCompaniesQueryOptions()).catch(() => null),
        new Promise<null>((resolve) => {
          timer = setTimeout(() => resolve(null), 2000);
        }),
      ]);
      return { line };
    } finally {
      clearTimeout(timer);
    }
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
    links: [...HEAT_LINKS, ...ROAST_LINKS, { rel: "canonical", href: "https://boomerindex.com/" }],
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

const EMPTY_BOARD: LeaderboardSnapshot = {
  industries: [],
  industryAverages: [],
  leastCooked: [],
  mostCooked: [],
  recent: [],
};
const EMPTY_FEED: FeedSnapshot = { items: [], industries: [] };
const EMPTY_COVERAGE = { total: 0, scored: 0, incomplete: 0, pending: 0, failed: 0, queued: 0 };
const EMPTY_FORTUNE: Fortune500Snapshot = { rows: [], coverage: EMPTY_COVERAGE, maxRank: 0 };
const EMPTY_COHORTS: CohortsSnapshot = {
  aiLabs: {
    key: "ai-labs",
    title: "AI Labs",
    description: "",
    rows: [],
    coverage: EMPTY_COVERAGE,
    averageScore: null,
  },
  yc: {
    key: "yc",
    title: "YC Companies",
    description: "",
    rows: [],
    coverage: EMPTY_COVERAGE,
    averageScore: null,
  },
};

const WORKSPACE_LABELS: Record<HomeWorkspace, string> = {
  rankings: "Rankings",
  radar: "Daily Hacks",
  "supply-chain": "Blast Radius",
  developers: "API & Stack Audit",
};

function getLookupErrorMessage(
  busy: boolean,
  isError: boolean,
  res: LookupResponse | undefined,
): string | null {
  if (!busy && isError) return "Something went wrong reaching the server. Please try again.";
  if (res && !res.ok && !busy) return res.message;
  return null;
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
  const readFlags = useServerFn(getScoredCompanies);
  const flags = useQuery({
    queryKey: ["report-flags"],
    queryFn: async () => (await readFlags({ data: { part: "flags" } })).flags,
    enabled: workspace === "rankings" && rankingsView === "cohorts",
    staleTime: 30_000,
    refetchOnWindowFocus: true,
    retry: 1,
  });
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
              flags={flags.isError || flags.isFetching ? null : (flags.data ?? null)}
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
              <OptionalPanel name="history">
                <BoardHistory onSelect={onOpenCached} loading={busy} />
              </OptionalPanel>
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
          <a
            href="/terms"
            className="inline-flex min-h-9 items-center px-1.5 transition hover:text-foreground"
          >
            Terms
          </a>
          <a
            href="/privacy"
            className="inline-flex min-h-9 items-center px-1.5 transition hover:text-foreground"
          >
            Privacy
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
  extras,
  notices,
  feed,
  board,
  cohorts,
  fortune500,
  totalScoredCompanies,
  query,
  busy,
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
  onOpenPage,
  sectionNav,
}: {
  feed: FeedSnapshot;
  board: LeaderboardSnapshot;
  cohorts: CohortsSnapshot;
  fortune500: Fortune500Snapshot;
  totalScoredCompanies: number;
  query: string;
  busy: boolean;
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
  onOpenPage: (domain: string) => void;
  sectionNav: React.ReactNode;
  notices: React.ReactNode;
  extras: boolean;
}) {
  const { line: initialLine } = Route.useLoaderData();
  const { find } = Route.useSearch();
  const directory = useQuery({
    ...scoredCompaniesQueryOptions(),
    ...(initialLine ? { initialData: initialLine } : {}),
  });
  const line = directory.data ?? { companies: [], flags: null };
  const { data: ends = EMPTY_BOARD } = useQuery({ ...leaderboardQueryOptions(), enabled: extras });
  const content = (
    <main>
      <SiteHeader />
      <HeatHome
        wire={line.companies}
        knownFlags={line.flags}
        directoryUnavailable={!directory.data && !find}
        freshest={ends.leastCooked.slice(0, 5)}
        mostCooked={ends.mostCooked.slice(0, 5)}
        searchIndex={searchIndex}
        recent={recentSearches}
        query={query}
        busy={busy}
        inputRef={searchInputRef}
        onQueryChange={onQueryChange}
        onOpen={onOpenPage}
        onLookup={onSubmitQuery}
        onClearRecent={() => clearRecentSearches()}
      >
        {(directory.isError || directory.data?.stale) && (
          <PanelNotice name="saved companies" stale={!!directory.data} retry={directory.refetch} />
        )}
        <div id="home-extras" aria-hidden="true" />
        {extras && (
          <OptionalPanel name="company letters">
            <HomeRoasts />
          </OptionalPanel>
        )}
      </HeatHome>

      <div className="bi-below bi-explore">
        <h2 className="bi-display">Look closer</h2>
        {extras && <OptionalPanel name="navigation">{sectionNav}</OptionalPanel>}
        {notices}
        {extras && (
          <OptionalPanel name="incident feed">
            <DailyHacksBanner
              items={feed.items}
              hacksLast7d={feed.stats?.hacksLast7d ?? 0}
              onSelect={onSelectCached}
              onLookup={onSubmitQuery}
              loading={busy}
              onViewRadar={() => onSelectWorkspace("radar", undefined, true)}
            />
          </OptionalPanel>
        )}

        <div id="workspace-tabs" aria-hidden="true" className="scroll-mt-24" />

        {extras && (
          <OptionalPanel name={WORKSPACE_LABELS[workspace]} key={workspace + rankingsView}>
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
          </OptionalPanel>
        )}

        {extras && monetizationEnabled && (
          <OptionalPanel name="research preview">
            <DeepResearchSection
              activeCompanyName={activeResult?.company.name}
              activeDomain={activeResult?.company.domain}
              sampleDomain={board.mostCooked[0]?.domain ?? board.recent[0]?.domain}
              previewLoading={deepScanPreviewPending}
              onPreviewDossier={onPreviewDossier}
            />
          </OptionalPanel>
        )}

        <HowWeScore />
        <FeedbackForm />
      </div>
    </main>
  );
  return (
    <CompanyLogoDirectory wire={line.companies} candidates={searchIndex}>
      {content}
    </CompanyLogoDirectory>
  );
}

function appendDomainToStack(prev: string | undefined, domain: string): string {
  const base = prev || STACK_PRESETS[0]!.domains.join(", ");
  return inspectStackDomains(`${base}, ${domain}`).domains.join(", ");
}

function invalidateAllBoards(queryClient: ReturnType<typeof useQueryClient>): void {
  void queryClient.invalidateQueries({ queryKey: ["leaderboard"] });
  void queryClient.invalidateQueries({ queryKey: ["scored-companies"] });
  void queryClient.invalidateQueries({ queryKey: ["report-flags"] });
  void queryClient.invalidateQueries({ queryKey: ["vulnerability-feed"] });
  void queryClient.invalidateQueries({ queryKey: ["fortune500"] });
  void queryClient.invalidateQueries({ queryKey: ["cohorts"] });
  void queryClient.invalidateQueries({ queryKey: ["history-composite"] });
  void queryClient.invalidateQueries({ queryKey: ["history-movers"] });
}

function Index() {
  const {
    company: searchCompany,
    compare: searchCompare,
    stack: searchStack,
    find,
  } = Route.useSearch();
  const navigate = Route.useNavigate();
  const [query, setQuery] = useState(find ?? "");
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

  const [extras, setExtras] = useState(Boolean(searchStack));
  useEffect(() => {
    const target = document.getElementById("home-extras");
    if (extras || !target) return;
    if (typeof IntersectionObserver === "undefined" || window.location.hash) {
      setExtras(true);
      return;
    }
    const observer = new IntersectionObserver((entries) => {
      if (entries.some((entry) => entry.isIntersecting)) {
        setExtras(true);
        observer.disconnect();
      }
    });
    observer.observe(target);
    return () => observer.disconnect();
  }, [extras]);
  useEffect(() => {
    const shortcut = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        setPaletteOpen((value) => !value);
      }
    };
    window.addEventListener("keydown", shortcut);
    return () => window.removeEventListener("keydown", shortcut);
  }, []);
  const boardRead = useQuery({
    ...leaderboardQueryOptions(boardIndustry),
    enabled: extras,
    placeholderData: keepPreviousData,
  });
  const feedRead = useQuery({
    ...vulnerabilityFeedQueryOptions(feedIndustry),
    enabled: extras,
    placeholderData: keepPreviousData,
  });
  const needCohorts = extras && workspace === "rankings" && rankingsView === "cohorts";
  const fortuneRead = useQuery({ ...fortune500QueryOptions(), enabled: needCohorts });
  const cohortRead = useQuery({ ...cohortsQueryOptions(), enabled: needCohorts });
  const board = boardRead.data ?? EMPTY_BOARD;
  const feed = feedRead.data ?? EMPTY_FEED;
  const fortune500 = fortuneRead.data ?? EMPTY_FORTUNE;
  const cohorts = cohortRead.data ?? EMPTY_COHORTS;
  const panels = [
    ["rankings", boardRead],
    ["incident feed", feedRead],
    ...(needCohorts
      ? ([
          ["Fortune 500", fortuneRead],
          ["company groups", cohortRead],
        ] as const)
      : []),
  ] as const;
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
      setExtras(true);
      setWorkspace(parsed.workspace);
      if (parsed.rankingsView) setRankingsView(parsed.rankingsView);
      scrollToWorkspaceTabs();
    };
    applyHash();
    window.addEventListener("hashchange", applyHash);
    return () => window.removeEventListener("hashchange", applyHash);
  }, []);

  const selectWorkspace = useCallback(
    (next: HomeWorkspace, subView?: RankingsView, scrollToTabs = false) => {
      setExtras(true);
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
    if (!extras) return;
    let active = true;
    maintain()
      .then((result) => {
        if (active && result.ok && (result.ingested || result.drained > 0)) refreshBoard();
      })
      .catch((error: unknown) => console.error("Feed refresh failed", error));
    return () => {
      active = false;
    };
  }, [extras, maintain, refreshBoard]);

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
      // A cached primary can finish before the lazy comparison sheet mounts.
      // Keep the URL's secondary domain until the sheet resolves its own input.
      const compareDomain = compareOpen ? (loadedCompareRef.current ?? searchCompare) : undefined;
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

  useEffect(() => {
    if (find) {
      setQuery(find);
      focusSearch();
    }
  }, [find, focusSearch]);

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
    <div id="top" className="bi">
      {paletteOpen && (
        <OptionalPanel name="search commands">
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
        </OptionalPanel>
      )}

      <HomeMainContent
        extras={extras}
        notices={panels.map(([name, read]) =>
          read.isError || read.data?.stale ? (
            <PanelNotice key={name} name={name} retry={() => read.refetch()} stale={!!read.data} />
          ) : read.isLoading ? (
            <p key={name} role="status" className="bi-panel-notice">
              Loading {name}…
            </p>
          ) : null,
        )}
        feed={feed}
        board={board}
        cohorts={cohorts}
        fortune500={fortune500}
        totalScoredCompanies={totalScoredCompanies}
        query={query}
        busy={busy}
        searchIndex={searchIndex}
        recentSearches={recentSearches}
        searchInputRef={searchInputRef}
        workspace={workspace}
        rankingsView={rankingsView}
        boardSelection={boardSelection}
        boardPending={boardPending || boardRead.isPlaceholderData}
        boardIndustry={boardIndustry}
        feedSelection={feedSelection}
        feedPending={feedPending || feedRead.isPlaceholderData}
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
        onOpenPage={(domain) => void navigate({ to: "/c/$domain", params: { domain } })}
        sectionNav={
          <TopNav
            embedded
            onSearchFocus={focusSearch}
            onOpenPalette={() => setPaletteOpen(true)}
            hacksLast7d={feed.stats?.hacksLast7d}
            activeSection={workspace}
            onSelectSection={(section) => selectWorkspace(section, undefined, true)}
          />
        }
        onPreviewDossier={(domain) => {
          if (activeResult) setDeepScanTarget(activeResult);
          else if (domain) deepScanPreview.mutate(domain);
        }}
      />

      {(busy || res || lookupErrorMessage || searchCompare) && (
        <OptionalPanel name="company report">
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
        </OptionalPanel>
      )}

      {deepScanTarget && (
        <OptionalPanel name="research preview">
          <DeepScanModal
            result={deepScanTarget}
            open={deepScanTarget !== null}
            onOpenChange={(open) => {
              if (!open) setDeepScanTarget(null);
            }}
            monetizationEnabled={monetizationEnabled}
          />
        </OptionalPanel>
      )}

      <BackToTop bottomDockVisible={false} />
      <div className="bi-homefoot">
        <HomeFooter monetizationEnabled={monetizationEnabled} onSelectWorkspace={selectWorkspace} />
      </div>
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
          {COOKED_EXPLAINER} A company at the 38th percentile scores higher than roughly 38% of its
          peers. Higher scores mean further behind. Each observation links back to its source.
        </p>
        <p>
          Reports, rankings and default automated checks use{" "}
          <a
            href={`/docs#${CURRENT_METHOD_SHORT}`}
            className="font-medium text-foreground underline"
          >
            {CURRENT_METHOD_ANNOTATION.title}
          </a>
          . A limited-evidence label identifies scores supported by an issuer’s documented controls.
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
          {METHODOLOGY_ROWS.map((metric) => (
            <li key={metric.pillar}>
              <b className="text-foreground">
                {metric.pillar} · {metric.weight}.
              </b>{" "}
              {metric.rules}
            </li>
          ))}
        </ul>
        <p>
          Security evidence is required. Unknown portions stay at 50. Documented AI-native work
          accounts for 60% of the score. The seven operating metrics share the remaining 40%.
        </p>
        <p>
          The displayed score is a percentile among complete {CURRENT_METHOD_SHORT} reports.
          Companies with the same percentage share a rank. After a tie for first, the next group
          ranks second. Earlier methods and companies with no comparable peers show raw points.
          History also uses raw points.{" "}
          <a
            href={`/docs#${CURRENT_METHOD_SHORT}`}
            className="font-medium text-foreground underline"
          >
            See the sources and calculations
          </a>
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
          <p id="feedback-privacy" className="mt-2 text-sm text-muted-foreground">
            We use your message to investigate feedback and your optional email to reply.{" "}
            {FEEDBACK_NOTICE}
          </p>
          <form
            aria-describedby="feedback-privacy"
            onSubmit={(e) => void submit(e)}
            className="mt-4 space-y-3"
          >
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
            <p className="text-sm text-muted-foreground">
              We only use your email to answer you. More on the{" "}
              <a href="/privacy" className="underline underline-offset-4">
                privacy page
              </a>
              .
            </p>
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
