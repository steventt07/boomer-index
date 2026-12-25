import { industryFilterSchema } from "@/lib/industry-filter";
import { describe, expect, it } from "vitest";
import { INDUSTRY_CATEGORIES } from "@/lib/industry";
import {
  availableIndustries,
  feedIndustry,
  groupIndustryAverages,
  matchesIndustry,
} from "@/lib/industry-stats";

describe("industry averages", () => {
  it("groups complete scores including zero, keeps null industry and sorts by exact mean", () => {
    expect(
      groupIndustryAverages([
        { industry: "Finance", score: 60, incomplete: false },
        { industry: "Finance", score: 20, incomplete: false },
        { industry: "Tech/Software", score: 0, incomplete: false },
        { industry: null, score: 30, incomplete: false },
        { industry: "Energy", score: 90, incomplete: true },
        { industry: "Retail", score: null, incomplete: false },
        { industry: "Media", score: 50, incomplete: null },
        { industry: "Other", score: NaN, incomplete: false },
      ]),
    ).toEqual([
      { industry: "Tech/Software", average: 0, count: 1 },
      { industry: "Uncategorized", average: 30, count: 1 },
      { industry: "Finance", average: 40, count: 2 },
    ]);
  });
  it("does not round the mean before sorting or discard a small category", () => {
    expect(
      groupIndustryAverages([
        { industry: "Finance", score: 1, incomplete: false },
        { industry: "Finance", score: 2, incomplete: false },
        { industry: "Finance", score: 2, incomplete: false },
        { industry: "Energy", score: 2, incomplete: false },
      ]),
    ).toEqual([
      { industry: "Finance", average: 5 / 3, count: 3 },
      { industry: "Energy", average: 2, count: 1 },
    ]);
    expect(groupIndustryAverages([])).toEqual([]);
  });
  it("includes only present category options and Uncategorized", () => {
    expect(availableIndustries(["Finance", "Uncategorized", "Finance"])).toEqual([
      "Finance",
      "Uncategorized",
    ]);
  });
});

describe("industry filter validation", () => {
  it("assigns unscored and incomplete feed companies to Uncategorized even with a saved industry", () => {
    expect(feedIndustry(undefined)).toBeNull();
    expect(feedIndustry({ industry: "Finance", incomplete: true, score: 50 })).toBeNull();
    expect(feedIndustry({ industry: "Finance", incomplete: false, score: null })).toBeNull();
    expect(feedIndustry({ industry: null, incomplete: false, score: 0 })).toBeNull();
    expect(feedIndustry({ industry: "Finance", incomplete: false, score: 0 })).toBe("Finance");
  });
  it("defaults omitted filters to all and accepts every category and Uncategorized", () => {
    expect(industryFilterSchema.parse(undefined)).toEqual({ industry: "all" });
    expect(industryFilterSchema.parse({})).toEqual({ industry: "all" });
    for (const industry of ["all", ...INDUSTRY_CATEGORIES, "Uncategorized"]) {
      expect(industryFilterSchema.parse({ industry })).toEqual({ industry });
    }
  });
  it("rejects unknown, empty, null and non-string values rather than broadening the filter", () => {
    for (const industry of ["Technology", "finance", "", null, 1, ["Finance"], "Finance,Energy"]) {
      expect(industryFilterSchema.safeParse({ industry }).success).toBe(false);
    }
  });
  it("matches Uncategorized only for missing industry and all without hiding unscored rows", () => {
    expect(matchesIndustry(null, "Uncategorized")).toBe(true);
    expect(matchesIndustry(undefined, "Uncategorized")).toBe(true);
    expect(matchesIndustry("Finance", "Uncategorized")).toBe(false);
    expect(matchesIndustry(null, "Finance")).toBe(false);
    expect(matchesIndustry("Finance", "Finance")).toBe(true);
    expect(matchesIndustry(null, "all")).toBe(true);
  });
});
