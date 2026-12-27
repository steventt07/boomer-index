// Cached read-time percentile rank pool for the current scoring method.
// Strictly DB-read-only: never calls paid lookup APIs or context.dev.
import { recentAnalysis } from "./analysis-cache.server";
import { keepReadAlive, recordAnalysisPool } from "./public-read-cache.server";
import { freshPool } from "./gate-snapshot.mjs";
import { CURRENT_METHOD_VERSION } from "./history";
import { computeRankPool, type RankInputRow, type RankPool } from "./ranking";
import { KeyedTtlCache } from "./server-cache";

import { RANK_POOL_CACHE_TTL_MS } from "./ranking";
export { RANK_POOL_CACHE_TTL_MS };
const RANK_POOL_STALE_TTL_MS = 5 * 60_000;
const PAGE_SIZE = 1000;

const rankPoolCache = new KeyedTtlCache<RankPool>({
  scope: "rank-pool",
  ttlMs: RANK_POOL_CACHE_TTL_MS,
  staleTtlMs: RANK_POOL_STALE_TTL_MS,
  maxEntries: 4,
});

export type RawRankQueryRow = {
  domain?: string | null | undefined;
  score?: number | null | undefined;
  incomplete?: boolean | null | undefined;
  method_version?: string | null | undefined;
  raw_score?: string | number | null | undefined;
};

export function parseRankQueryRow(row: RawRankQueryRow): RankInputRow | null {
  const domain = typeof row.domain === "string" ? row.domain.trim() : "";
  if (!domain) return null;
  const parsedRaw =
    typeof row.raw_score === "number"
      ? row.raw_score
      : typeof row.raw_score === "string" && row.raw_score.trim() !== ""
        ? Number(row.raw_score)
        : NaN;
  const rawScore = Number.isFinite(parsedRaw) ? parsedRaw : null;
  const score = typeof row.score === "number" && Number.isFinite(row.score) ? row.score : null;
  return {
    domain,
    score,
    rawScore,
    incomplete: Boolean(row.incomplete),
    methodVersion: typeof row.method_version === "string" ? row.method_version : null,
  };
}

export async function readRankPool(): Promise<RankPool> {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const rows: RankInputRow[] = [];
  for (let from = 0; ; from += PAGE_SIZE) {
    const page = await supabaseAdmin
      .from("lookups")
      .select(
        "domain, score, incomplete, method_version:result->>methodVersion, raw_score:result->>rawScore",
      )
      .eq("incomplete", false)
      .not("score", "is", null)
      .not("scored_at", "is", null)
      .order("domain", { ascending: true })
      .range(from, from + PAGE_SIZE - 1);
    if (page.error || !Array.isArray(page.data)) {
      throw new Error("Rank pool is unavailable right now.");
    }
    const batch = page.data as unknown as RawRankQueryRow[];
    for (const raw of batch) {
      const parsed = parseRankQueryRow(raw);
      if (parsed) rows.push(parsed);
    }
    if (batch.length < PAGE_SIZE) break;
  }
  return {
    ...computeRankPool(rows, CURRENT_METHOD_VERSION),
    asOf: new Date(Date.now()).toISOString(),
  };
}

// The unfiltered analysis and the live rank scan have the same eligibility
// rules. Rebuild from the raw values, then check every score and tie before
// sharing. An empty or singleton export cannot describe the ranking universe.
function poolFromAnalysis(): RankPool | null {
  const start = Date.now();
  const data = recentAnalysis(start);
  if (!data || data.rows.length < 2) return null;
  const inputs: RankInputRow[] = [];
  for (const row of data.rows) {
    if (typeof row.domain !== "string" || !Number.isFinite(row.rawScore)) return null;
    inputs.push({ domain: row.domain, score: row.rawScore, methodVersion: CURRENT_METHOD_VERSION });
  }
  const pool = computeRankPool(inputs, CURRENT_METHOD_VERSION);
  if (pool.size !== data.rows.length || pool.places.size !== data.totalRanks) return null;
  for (const row of data.rows) {
    const place = pool.places.get(row.score);
    if (
      pool.rankByDomain.get(row.domain) !== row.score ||
      !place ||
      place.rank !== row.rank ||
      place.companiesAtRank !== row.companiesAtRank
    )
      return null;
  }
  recordAnalysisPool(start);
  return { ...pool, asOf: data.asOf };
}

async function loadRankPool() {
  const ready = poolFromAnalysis();
  if (ready) return ready;
  try {
    return await readRankPool();
  } catch (error) {
    // A concurrent export may have finished while this scan was in flight.
    // Do not retry the database or turn a failed read into an expired rank.
    const verified = poolFromAnalysis();
    if (verified) return verified;
    throw error;
  }
}

export function getCachedRankPool(): Promise<RankPool> {
  return rankPoolCache.getOrLoad(CURRENT_METHOD_VERSION, loadRankPool, {
    expiresAt: (pool) => Date.parse(pool.asOf!) + RANK_POOL_CACHE_TTL_MS,
    refresh: { aheadMs: 20_000, keepAlive: keepReadAlive },
  });
}

export async function safeGetCachedRankPool(): Promise<RankPool | null> {
  try {
    const pool = await getCachedRankPool();
    return freshPool(pool.asOf) ? pool : null;
  } catch {
    return null;
  }
}

/** The private probe never warms a cold cache or queries individual vendors. */
export function rankPoolState(now = Date.now()) {
  const pool = rankPoolCache.peek(CURRENT_METHOD_VERSION, now);
  const ageMs = pool?.asOf ? now - Date.parse(pool.asOf) : null;
  return {
    asOf: pool?.asOf ?? null,
    size: pool?.size ?? null,
    state:
      ageMs === null ? "cold" : ageMs < 0 || ageMs >= RANK_POOL_CACHE_TTL_MS ? "stale" : "fresh",
  };
}
