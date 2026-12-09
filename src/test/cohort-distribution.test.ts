import { describe, expect, it } from "vitest";
import { buildCohortDistribution, matchesCookedBand } from "@/lib/cohort-distribution";

describe("cohort distribution & band matching", () => {
  it("buckets scored values across the 5 cooked bands, skips nulls, and calculates percentages", () => {
    const dist = buildCohortDistribution([5, 18, 25, 38, 40, 52, 75, 92, null]);
    expect(dist.totalScored).toBe(8);
    expect(dist.buckets.map((b) => [b.level.name, b.count, b.pct])).toEqual([
      ["Fresh", 2, 25],
      ["Lightly toasted", 3, 38],
      ["Medium", 1, 13],
      ["Well done", 1, 13],
      ["Fully cooked", 1, 13],
    ]);

    expect(buildCohortDistribution([null, null]).totalScored).toBe(0);
  });

  it("matches nullable scores cleanly against an optional cooked band index", () => {
    expect(matchesCookedBand(45, null)).toBe(true);
    expect(matchesCookedBand(null, null)).toBe(true);
    expect(matchesCookedBand(null, 0)).toBe(false);
    expect(matchesCookedBand(0, 0)).toBe(true);
    expect(matchesCookedBand(20, 0)).toBe(true);
    expect(matchesCookedBand(21, 0)).toBe(false);
    expect(matchesCookedBand(21, 1)).toBe(true);
    expect(matchesCookedBand(100, 4)).toBe(true);
  });
});
