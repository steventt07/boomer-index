// Pure read-time percentile ranking for the current scoring method.
// Browser-safe: no network, no DB, no server secrets.
import { CURRENT_METHOD_VERSION } from "./history";
import type { BoomerResult } from "./scoring";

export { RANK_POOL_CACHE_TTL_MS } from "./gate-snapshot.mjs";

/** Preserve the ordering inside a rounded percentile while leaving true ties
 * to the caller's stable display order. Never compare a raw value to a percentile. */
export function compareRankedScores(
  a: { score: number | null; rawScore?: number | null },
  b: { score: number | null; rawScore?: number | null },
) {
  if (a.score === null || b.score === null) return 0;
  return (
    a.score - b.score || (a.rawScore != null && b.rawScore != null ? a.rawScore - b.rawScore : 0)
  );
}

export type RankInputRow = {
  domain: string;
  score: number | null;
  rawScore?: number | null;
  incomplete?: boolean | null;
  methodVersion?: string | null;
};

export type RankPoolEntry = {
  domain: string;
  rawScore: number;
};

export type RankPool = {
  asOf?: string;
  methodVersion: string;
  size: number;
  entries: ReadonlyArray<RankPoolEntry>;
  rankByDomain: ReadonlyMap<string, number>;
  rawByDomain: ReadonlyMap<string, number>;
};

export type DisplayedScoreResolution = {
  score: number | null;
  rawScore: number | null;
  ranked: boolean;
  poolSize: number;
};

function normalizeDomainKey(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/^www\./, "")
    .replace(/\.$/, "");
}

function extractRawScore(row: Pick<RankInputRow, "score" | "rawScore">): number | null {
  if (typeof row.rawScore === "number" && Number.isFinite(row.rawScore)) return row.rawScore;
  if (typeof row.score === "number" && Number.isFinite(row.score)) return row.score;
  return null;
}

export function computeRankPool(
  rows: ReadonlyArray<RankInputRow>,
  methodVersion = CURRENT_METHOD_VERSION,
): RankPool {
  const byDomain = new Map<string, number>();
  for (const row of rows) {
    if (row.methodVersion !== methodVersion) continue;
    if (row.incomplete) continue;
    const raw = extractRawScore(row);
    if (raw === null) continue;
    const key = normalizeDomainKey(row.domain);
    if (!key) continue;
    if (!byDomain.has(key)) byDomain.set(key, raw);
  }

  const entries: RankPoolEntry[] = [...byDomain.entries()]
    .map(([domain, rawScore]) => ({ domain, rawScore }))
    .sort((a, b) => a.rawScore - b.rawScore || a.domain.localeCompare(b.domain));

  const n = entries.length;
  const rankByDomain = new Map<string, number>();
  const rawByDomain = new Map<string, number>();
  for (const entry of entries) {
    rawByDomain.set(entry.domain, entry.rawScore);
  }

  if (n === 1) {
    const only = entries[0]!;
    rankByDomain.set(only.domain, only.rawScore);
  } else if (n >= 2) {
    let i = 0;
    while (i < n) {
      let end = i;
      const value = entries[i]!.rawScore;
      while (end + 1 < n && entries[end + 1]!.rawScore === value) {
        end += 1;
      }
      const avgPos = (i + end) / 2;
      const rankScore = Math.round((100 * avgPos) / (n - 1));
      for (let j = i; j <= end; j += 1) {
        rankByDomain.set(entries[j]!.domain, rankScore);
      }
      i = end + 1;
    }
  }

  return {
    methodVersion,
    size: n,
    entries,
    rankByDomain,
    rawByDomain,
  };
}

export function resolveDisplayedScore(
  row: RankInputRow,
  pool: RankPool | null,
): DisplayedScoreResolution {
  if (row.incomplete) {
    return { score: null, rawScore: null, ranked: false, poolSize: 0 };
  }
  const raw = extractRawScore(row);
  if (raw === null) {
    return { score: null, rawScore: null, ranked: false, poolSize: 0 };
  }
  const targetVersion = pool?.methodVersion ?? CURRENT_METHOD_VERSION;
  if (row.methodVersion !== targetVersion) {
    return { score: raw, rawScore: null, ranked: false, poolSize: 0 };
  }
  if (!pool) {
    return { score: raw, rawScore: raw, ranked: false, poolSize: 0 };
  }

  const key = normalizeDomainKey(row.domain);
  const existingRaw = pool.rawByDomain.get(key);
  if (existingRaw === raw && pool.rankByDomain.has(key)) {
    return {
      score: pool.rankByDomain.get(key)!,
      rawScore: raw,
      ranked: pool.size >= 2,
      poolSize: pool.size,
    };
  }

  const mergedEntries: RankInputRow[] = pool.entries
    .filter((e) => e.domain !== key)
    .map((e) => ({
      domain: e.domain,
      score: e.rawScore,
      rawScore: e.rawScore,
      incomplete: false,
      methodVersion: pool.methodVersion,
    }));
  mergedEntries.push({
    domain: key,
    score: raw,
    rawScore: raw,
    incomplete: false,
    methodVersion: pool.methodVersion,
  });
  const merged = computeRankPool(mergedEntries, pool.methodVersion);
  return {
    score: merged.rankByDomain.get(key) ?? raw,
    rawScore: raw,
    ranked: merged.size >= 2,
    poolSize: merged.size,
  };
}

export function scoreBasis(
  result: Pick<BoomerResult, "methodVersion" | "score" | "incomplete" | "rankPool">,
): NonNullable<BoomerResult["scoreBasis"]> {
  if (result.incomplete || result.score === null) return "incomplete";
  if (result.methodVersion !== CURRENT_METHOD_VERSION) return "legacy";
  if (
    !result.rankPool ||
    result.rankPool.methodVersion !== CURRENT_METHOD_VERSION ||
    !Number.isSafeInteger(result.rankPool.size) ||
    result.rankPool.size < 1 ||
    !Number.isFinite(result.score) ||
    result.score < 0 ||
    result.score > 100
  )
    return "unavailable";
  return result.rankPool.size >= 2 ? "percentile" : "singleton";
}

export function comparableScores(a: BoomerResult, b: BoomerResult) {
  return (
    scoreBasis(a) === "percentile" &&
    scoreBasis(b) === "percentile" &&
    a.rankPool?.size === b.rankPool?.size &&
    a.rankPool?.asOf === b.rankPool?.asOf
  );
}

export function applyRankToResult(result: BoomerResult, pool: RankPool | null): BoomerResult {
  const { rankPool: _previousPool, ...saved } = result;
  if (saved.incomplete || saved.methodVersion !== CURRENT_METHOD_VERSION) {
    return { ...saved, scoreBasis: scoreBasis(saved) };
  }
  const raw =
    typeof result.rawScore === "number" && Number.isFinite(result.rawScore)
      ? result.rawScore
      : typeof result.score === "number" && Number.isFinite(result.score)
        ? result.score
        : null;
  if (raw === null) return { ...saved, scoreBasis: "incomplete" };
  if (!pool || pool.methodVersion !== CURRENT_METHOD_VERSION) {
    return { ...saved, score: raw, rawScore: raw, scoreBasis: "unavailable" };
  }

  const resolved = resolveDisplayedScore(
    {
      domain: result.company.domain,
      score: result.score,
      rawScore: raw,
      incomplete: result.incomplete,
      methodVersion: saved.methodVersion,
    },
    pool,
  );
  return {
    ...result,
    score: resolved.score,
    rawScore: raw,
    scoreBasis: resolved.ranked ? "percentile" : "singleton",
    rankPool: {
      ...(pool.asOf ? { asOf: pool.asOf } : {}),
      size: resolved.poolSize,
      methodVersion: pool.methodVersion,
    },
  };
}
