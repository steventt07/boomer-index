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
import { readReportFlags, readScoredCompanies } from "./scored-companies.server";
import { KeyedTtlCache } from "./server-cache";
import { readSubprocessors, type PublicSubprocessors } from "./subprocessors.server";

const leaderboardCache = new KeyedTtlCache<LeaderboardData>({
  scope: "leaderboard",
  ttlMs: 45_000,
  staleTtlMs: 15 * 60_000,
  maxEntries: 64,
});

const feedCache = new KeyedTtlCache<PublicFeedData>({
  scope: "feed",
  ttlMs: 45_000,
  staleTtlMs: 15 * 60_000,
  maxEntries: 64,
});

const fortune500Cache = new KeyedTtlCache<Fortune500Data>({
  scope: "fortune500",
  ttlMs: 60_000,
  staleTtlMs: 15 * 60_000,
  maxEntries: 4,
});

const cohortsCache = new KeyedTtlCache<{ aiLabs: CohortData; yc: CohortData }>({
  scope: "cohorts",
  ttlMs: 60_000,
  staleTtlMs: 15 * 60_000,
  maxEntries: 4,
});

const lookupCache = new KeyedTtlCache<CachedLookupResponse>({
  scope: "lookup",
  ttlMs: 30_000,
  staleTtlMs: 10 * 60_000,
  maxEntries: 500,
});

const subprocessorsCache = new KeyedTtlCache<PublicSubprocessors>({
  scope: "subprocessors",
  ttlMs: 60_000,
  staleTtlMs: 15 * 60_000,
  maxEntries: 500,
});

const scoredCompaniesCache = new KeyedTtlCache<ScoredCompanyWire[]>({
  scope: "scored-companies",
  ttlMs: 60_000,
  staleTtlMs: 15 * 60_000,
  maxEntries: 1,
});

// Reads every saved report, so it is kept longer than the rest.
const reportFlagsCache = new KeyedTtlCache<ReportFlags>({
  scope: "report-flags",
  ttlMs: 10 * 60_000,
  staleTtlMs: 60 * 60_000,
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
): Promise<LeaderboardData> {
  return leaderboardCache.getOrLoad(industry, () => readLeaderboard(industry));
}

export function getCachedVulnerabilityFeed(
  industry: IndustryFilter = ALL_INDUSTRIES,
): Promise<PublicFeedData> {
  return feedCache.getOrLoad(industry, () => readVulnerabilityFeed(industry));
}

export function getCachedFortune500(): Promise<Fortune500Data> {
  return fortune500Cache.getOrLoad("default", () => readFortune500());
}

export function getCachedCohorts(): Promise<{ aiLabs: CohortData; yc: CohortData }> {
  return cohortsCache.getOrLoad("default", () => readAllCohorts());
}

export function getCachedCompanyLookup(rawDomain: string): Promise<CachedLookupResponse> {
  const key = normalizeDomainKey(rawDomain);
  if (!key || !key.includes(".")) {
    return readCachedLookup(rawDomain);
  }
  return lookupCache.getOrLoad(key, () => readCachedLookup(key), {
    shouldCache: (res) => res.ok,
  });
}

export function getCachedSubprocessors(rawDomain: string): Promise<PublicSubprocessors> {
  const key = normalizeDomainKey(rawDomain);
  if (!key || !key.includes(".")) {
    return readSubprocessors(rawDomain);
  }
  return subprocessorsCache.getOrLoad(key, () => readSubprocessors(key));
}

export function getCachedScoredCompanies(): Promise<ScoredCompanyWire[]> {
  return scoredCompaniesCache.getOrLoad("all", () => readScoredCompanies());
}

/** The flags if someone asked a short while ago, so the page can start with them. Never waits. */
export function peekReportFlags(): ReportFlags | null {
  return reportFlagsCache.peek("all");
}

export function getCachedReportFlags(): Promise<ReportFlags> {
  return reportFlagsCache.getOrLoad("all", async () =>
    readReportFlags((await getCachedScoredCompanies()).map(([domain]) => domain)),
  );
}
