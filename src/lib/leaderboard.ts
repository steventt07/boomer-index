import { compareRankedScores, placesByScore } from "./ranking";
import type { IndustryAverage } from "./industry-stats";
import { assessReviewPending, assessThinEvidence } from "./review-pending";
import type { BoomerResult } from "./scoring";

export type LeaderboardRow = {
  name: string;
  domain: string;
  logo: string | null;
  score: number | null;
  incomplete: boolean;
  scoredAt: string;
  reviewUnknown?: boolean;
  methodVersion?: string | null;
  scoreBasis?: BoomerResult["scoreBasis"];
  rankPool?: BoomerResult["rankPool"];
  rawScore?: number | null;
  limitedEvidence?: boolean;
  reviewPending?: boolean;
  reviewPendingReasons?: string[];
  thinEvidence?: boolean;
  scoredMetrics?: number;
  industry?: string | null;
};

export type LeaderboardData = {
  unranked?: LeaderboardRow[];
  leastCooked: LeaderboardRow[];
  mostCooked: LeaderboardRow[];
  recent: LeaderboardRow[];
  industries: string[];
  industryAverages: IndustryAverage[];
};

export type BoardPosition = LeaderboardRow & { rank: number | null };

/** This list's places start at one after filters and review holds. The global rank
 * stays in rankPool. A recent-first view is chronological and has no list rank. */
export function withBoardRanks(
  rows: readonly LeaderboardRow[],
  sort: "least" | "most" | "recent",
): BoardPosition[] {
  const scores = rows.map((row) =>
    sort === "recent" || row.incomplete || (row.scoreBasis && row.scoreBasis !== "percentile")
      ? null
      : row.score,
  );
  const places = placesByScore(scores, sort === "most" ? "desc" : "asc");
  return rows.map((row, i) => {
    const score = scores[i];
    return { ...row, rank: score == null ? null : (places.get(score)?.rank ?? null) };
  });
}

export type StoredLeaderboardRow = {
  domain: string;
  name: string | null;
  logo: string | null;
  score: number | null;
  incomplete: boolean | null;
  scored_at: string | null;
  control_filing?: unknown;
  result?: unknown;
  industry?: string | null;
};

function isResultLike(value: unknown): value is BoomerResult {
  return Boolean(
    value && typeof value === "object" && Array.isArray((value as Partial<BoomerResult>).metrics),
  );
}

export function toLeaderboardRow(
  row: StoredLeaderboardRow,
  presentedResult?: BoomerResult,
  nowMs?: number,
): LeaderboardRow {
  const complete =
    row.incomplete === false && typeof row.score === "number" && Number.isFinite(row.score);
  const res = presentedResult ?? (isResultLike(row.result) ? row.result : undefined);
  const thinSource =
    res && res.incomplete && complete && isResultLike(row.result) ? row.result : res;
  const review = res && complete ? assessReviewPending(res, nowMs) : null;
  const thin = thinSource ? assessThinEvidence(thinSource) : null;
  return {
    name: row.name || row.domain,
    domain: row.domain,
    logo: row.logo,
    score: complete ? row.score : null,
    incomplete: !complete,
    scoredAt: row.scored_at ?? "",
    ...(res?.feedUnavailable ? { reviewUnknown: true } : {}),
    ...(row.control_filing || res?.annualControl ? { limitedEvidence: true } : {}),
    ...(review?.pending ? { reviewPending: true, reviewPendingReasons: review.reasons } : {}),
    ...(thin?.thin ? { thinEvidence: true, scoredMetrics: thin.scoredMetrics } : {}),
    industry: row.industry ?? null,
  };
}

export function sortByScore(rows: LeaderboardRow[], direction: "asc" | "desc"): LeaderboardRow[] {
  return [...rows].sort((a, b) => {
    if (a.score === null || b.score === null) {
      if (a.score !== null) return -1;
      if (b.score !== null) return 1;
    } else {
      const difference =
        direction === "asc" ? compareRankedScores(a, b) : compareRankedScores(b, a);
      if (difference !== 0) return difference;
    }
    return Date.parse(b.scoredAt) - Date.parse(a.scoredAt);
  });
}

export function sortRecent(rows: LeaderboardRow[]): LeaderboardRow[] {
  return [...rows].sort((a, b) => Date.parse(b.scoredAt) - Date.parse(a.scoredAt));
}
