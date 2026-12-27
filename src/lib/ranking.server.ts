// Cached read-time percentile rank pool for the current scoring method.
// Strictly DB-read-only: never calls paid lookup APIs or context.dev.
import { keepReadAlive } from "./public-read-cache.server";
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

export function getCachedRankPool(): Promise<RankPool> {
  return rankPoolCache.getOrLoad(CURRENT_METHOD_VERSION, readRankPool, {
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
