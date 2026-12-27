import { verifiedBoard, verifiedLookup, verifiedSuppliers } from "./worker-read-cache.server";
import { publicReadPool } from "./public-read-pool.server";
import { PublicReadCache } from "./public-read-cache.server";
import { freshPool, RANK_POOL_CACHE_TTL_MS } from "./gate-snapshot.mjs";
import { readAllCohorts } from "./cohorts.server";
import type { CohortData } from "./cohorts";
import type { PublicFeedData } from "./feeds";
import { readVulnerabilityFeed } from "./feeds.server";
import type { Fortune500Data } from "./fortune500";
import { readFortune500 } from "./fortune500.server";
import { ALL_INDUSTRIES, type IndustryFilter } from "./industry-stats";
import type { LeaderboardData } from "./leaderboard";
import { readCachedLookup, readLeaderboard, type CachedLookupResponse } from "./leaderboard.server";
import type { ReportFlags, ScoredCompanyWire } from "./scored-companies";
import { readFlagRevisions, readReportFlags, readScoredCompanies } from "./scored-companies.server";
import { KeyedTtlCache } from "./server-cache";
import { readSubprocessors, type PublicSubprocessors } from "./subprocessors.server";

type PanelData<T> = T & { stale?: true };
const panelFallback = {
  markStale: <T extends object>(data: T) => ({ ...data, stale: true as const }),
};

const leaderboardCache = new KeyedTtlCache<PanelData<LeaderboardData>>({
  scope: "leaderboard",
  ttlMs: 45_000,
  staleTtlMs: 15 * 60_000,
  maxEntries: 64,
});

// Traffic from notebooks and MCP clients often arrives in bursts. Keep the public
// ranking independent from the UI's stale-on-error policy, and share nearby limits.
const publicBoardCache = new PublicReadCache<LeaderboardData>({
  bucket: "board",
  verified: verifiedBoard,
  aheadMs: 8_000,
  cacheable: (data, key) =>
    key.length <= 256 &&
    ![...data.leastCooked, ...data.mostCooked, ...data.recent, ...(data.unranked ?? [])].some(
      (r) => r.reviewUnknown,
    ),
  scope: "leaderboard",
  ttlMs: 30_000,
  staleTtlMs: 30_000,
  maxEntries: 24,
});

export async function getPublicLeaderboard(
  industry: IndustryFilter,
  limit: number,
  sort: "least" | "most" | "recent",
) {
  const size = [25, 100, 250, 500].find((n) => limit <= n) ?? 500;
  const board = await publicBoardCache.read(JSON.stringify([industry, size, sort]), () =>
    publicReadPool.run(() => readLeaderboard(industry, size, sort)),
  );
  return {
    ...board,
    leastCooked: board.leastCooked.slice(0, limit),
    mostCooked: board.mostCooked.slice(0, limit),
    recent: board.recent.slice(0, limit),
    unranked: (board.unranked ?? []).slice(0, limit),
  };
}

const feedCache = new KeyedTtlCache<PanelData<PublicFeedData>>({
  scope: "feed",
  ttlMs: 45_000,
  staleTtlMs: 15 * 60_000,
  maxEntries: 64,
});

const fortune500Cache = new KeyedTtlCache<PanelData<Fortune500Data>>({
  scope: "fortune500",
  ttlMs: 60_000,
  staleTtlMs: 15 * 60_000,
  maxEntries: 4,
});

const cohortsCache = new KeyedTtlCache<PanelData<{ aiLabs: CohortData; yc: CohortData }>>({
  scope: "cohorts",
  ttlMs: 60_000,
  staleTtlMs: 15 * 60_000,
  maxEntries: 4,
});

// Allow a full pass over the directory without constantly evicting the next company.
// Large reports and vendor lists are also limited by serialized payload size.
const lookupCache = new PublicReadCache<CachedLookupResponse>({
  bucket: "score",
  verified: verifiedLookup,
  aheadMs: 10_000,
  refreshKey: (key) => publicReadPool.run(() => readCachedLookup(key)),
  cacheable: (res) =>
    res.ok &&
    !res.result.feedUnavailable &&
    res.result.scoreBasis !== "unavailable" &&
    (!res.result.rankPool || freshPool(res.result.rankPool.asOf)),
  deadline: (res) =>
    res.ok && res.result.rankPool
      ? Date.parse(res.result.rankPool.asOf ?? "") + RANK_POOL_CACHE_TTL_MS
      : Infinity,
  scope: "lookup",
  ttlMs: 30_000,
  staleTtlMs: 10 * 60_000,
  maxEntries: 768,
  maxSerializedBytes: 16 * 1024 * 1024,
});

const subprocessorsCache = new PublicReadCache<PublicSubprocessors>({
  bucket: "suppliers",
  verified: verifiedSuppliers,
  aheadMs: 12_000,
  refreshKey: (key) => publicReadPool.run(() => readSubprocessors(key)),
  cacheable: (value) => Array.isArray(value.vendors),
  scope: "subprocessors",
  ttlMs: 60_000,
  staleTtlMs: 15 * 60_000,
  maxEntries: 768,
  maxSerializedBytes: 4 * 1024 * 1024,
});

const scoredCompaniesCache = new KeyedTtlCache<ScoredCompanyWire[]>({
  scope: "scored-companies",
  ttlMs: 60_000,
  staleTtlMs: 15 * 60_000,
  maxEntries: 1,
});

// Do not present stale review clearances if a refresh fails.
const reportFlagsCache = new KeyedTtlCache<ReportFlags>({
  scope: "report-flags",
  ttlMs: 30_000,
  staleTtlMs: 30_000,
  maxEntries: 1,
});

function normalizeDomainKey(rawDomain: string): string {
  return (
    rawDomain
      .trim()
      .toLowerCase()
      .replace(/^[a-z]+:\/\//, "")
      .replace(/^www\./, "")
      .split(/[/?#]/)[0]
      ?.replace(/\.$/, "") ?? ""
  );
}

export function getCachedLeaderboard(
  industry: IndustryFilter = ALL_INDUSTRIES,
): Promise<PanelData<LeaderboardData>> {
  return leaderboardCache.getOrLoad(industry, () => readLeaderboard(industry), panelFallback);
}

export function getCachedVulnerabilityFeed(
  industry: IndustryFilter = ALL_INDUSTRIES,
): Promise<PanelData<PublicFeedData>> {
  return feedCache.getOrLoad(industry, () => readVulnerabilityFeed(industry), panelFallback);
}

export function getCachedFortune500(): Promise<PanelData<Fortune500Data>> {
  return fortune500Cache.getOrLoad("default", () => readFortune500(), panelFallback);
}

export function getCachedCohorts(): Promise<PanelData<{ aiLabs: CohortData; yc: CohortData }>> {
  return cohortsCache.getOrLoad("default", () => readAllCohorts(), panelFallback);
}

export function getCachedCompanyLookup(
  rawDomain: string,
  allowStale = false,
  confirmed?: (canonical: string) => void,
): Promise<CachedLookupResponse> {
  const key = normalizeDomainKey(rawDomain);
  if (!key || !key.includes(".")) {
    return readCachedLookup(rawDomain);
  }
  return lookupCache.read(
    key,
    () => publicReadPool.run(() => readCachedLookup(key, confirmed)),
    allowStale,
  );
}

export function getCachedSubprocessors(
  rawDomain: string,
  allowStale = true,
): Promise<PublicSubprocessors> {
  const key = normalizeDomainKey(rawDomain);
  if (!key || !key.includes(".")) {
    return readSubprocessors(rawDomain);
  }
  return subprocessorsCache.read(
    key,
    () => publicReadPool.run(() => readSubprocessors(key)),
    allowStale,
  );
}

export function getCachedScoredCompanies(): Promise<ScoredCompanyWire[]> {
  return scoredCompaniesCache.getOrLoad("all", () => readScoredCompanies());
}

export async function getCachedDirectory() {
  let stale = false;
  const companies = await scoredCompaniesCache.getOrLoad("all", readScoredCompanies, {
    markStale: (rows) => {
      stale = true;
      return rows;
    },
  });
  return { companies, flags: stale ? null : peekReportFlags(), stale };
}

/** The flags if someone asked a short while ago, so the page can start with them. Never waits. */
export function peekReportFlags(): ReportFlags | null {
  return reportFlagsCache.peek("all");
}

export function getCachedReportFlags(): Promise<ReportFlags> {
  return reportFlagsCache.getOrLoad(
    "all",
    async () => {
      const [companies, revisions] = await Promise.all([
        scoredCompaniesCache.getOrLoad("all", readScoredCompanies, { allowStale: false }),
        readFlagRevisions(),
      ]);
      return readReportFlags(
        companies.map(([domain]) => domain),
        revisions,
      );
    },
    { allowStale: false, shouldCache: (flags) => !flags.unknown?.length },
  );
}
