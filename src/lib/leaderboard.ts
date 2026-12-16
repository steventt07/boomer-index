import type { IndustryAverage } from "./industry-stats";

export type LeaderboardRow = {
  name: string;
  domain: string;
  logo: string | null;
  score: number | null;
  incomplete: boolean;
  scoredAt: string;
  limitedEvidence?: boolean;
  industry?: string | null;
};

export type LeaderboardData = {
  leastCooked: LeaderboardRow[];
  mostCooked: LeaderboardRow[];
  recent: LeaderboardRow[];
  industries: string[];
  industryAverages: IndustryAverage[];
};

export type StoredLeaderboardRow = {
  domain: string;
  name: string | null;
  logo: string | null;
  score: number | null;
  incomplete: boolean | null;
  scored_at: string | null;
  control_filing?: unknown;
  industry?: string | null;
};

export function toLeaderboardRow(row: StoredLeaderboardRow): LeaderboardRow {
  const complete = row.incomplete === false && typeof row.score === "number" && Number.isFinite(row.score);
  return {
    name: row.name || row.domain,
    domain: row.domain,
    logo: row.logo,
    score: complete ? row.score : null,
    incomplete: !complete,
    scoredAt: row.scored_at ?? "",
    ...(row.control_filing ? {limitedEvidence: true} : {}),
    industry: row.industry ?? null,
  };
}

export function sortByScore(rows: LeaderboardRow[], direction: "asc" | "desc"): LeaderboardRow[] {
  return [...rows].sort((a, b) => {
    if (a.score === null || b.score === null) {
      if (a.score !== null) return -1;
      if (b.score !== null) return 1;
    } else {
      const difference = direction === "asc" ? a.score - b.score : b.score - a.score;
      if (difference !== 0) return difference;
    }
    return Date.parse(b.scoredAt) - Date.parse(a.scoredAt);
  });
}

export function sortRecent(rows: LeaderboardRow[]): LeaderboardRow[] {
  return [...rows].sort((a, b) => Date.parse(b.scoredAt) - Date.parse(a.scoredAt));
}
