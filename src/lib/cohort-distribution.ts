// Pure cohort verdict-band distribution helpers. No network, no I/O.
import { COOKED_LEVELS, type CookedLevel } from "./levels";

export type BandBucket = {
  index: number;
  level: CookedLevel;
  count: number;
  pct: number;
};

export function buildCohortDistribution(scores: ReadonlyArray<number | null>): {
  totalScored: number;
  buckets: BandBucket[];
} {
  const counts = COOKED_LEVELS.map(() => 0);
  let totalScored = 0;

  for (const raw of scores) {
    if (typeof raw !== "number" || !Number.isFinite(raw)) continue;
    const clamped = Math.max(0, Math.min(100, raw));
    const idx = COOKED_LEVELS.findIndex((level) => clamped <= level.max);
    const target = idx >= 0 ? idx : COOKED_LEVELS.length - 1;
    counts[target] = (counts[target] ?? 0) + 1;
    totalScored += 1;
  }

  const buckets: BandBucket[] = COOKED_LEVELS.map((level, index) => {
    const count = counts[index] ?? 0;
    const pct = totalScored > 0 ? Math.round((count / totalScored) * 100) : 0;
    return { index, level, count, pct };
  });

  return { totalScored, buckets };
}

export function matchesCookedBand(score: number | null, bandIndex: number | null): boolean {
  if (bandIndex === null) return true;
  const band = COOKED_LEVELS[bandIndex];
  if (!band || typeof score !== "number" || !Number.isFinite(score)) return false;
  const clamped = Math.max(0, Math.min(100, score));
  return clamped >= band.min && clamped <= band.max;
}
