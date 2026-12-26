import { fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { CompanyTable } from "@/components/heat/company-table";
import { UnifiedLeaderboard } from "@/components/unified-leaderboard";
import { homeMarkdown } from "@/lib/agent-pages";
import { cohortRanks, filterAndSortCohort, type CohortRow } from "@/lib/cohorts";
import { downloadTextFile } from "@/lib/export-data";
import { CURRENT_METHOD_VERSION as methodVersion } from "@/lib/history";
import { ALL_INDUSTRIES } from "@/lib/industry-stats";
import { withBoardRanks, type LeaderboardRow } from "@/lib/leaderboard";
import { rankLine } from "@/lib/plain-report";
import {
  applyRankToResult,
  computeRankPool,
  placesByScore,
  resolveDisplayedScore,
} from "@/lib/ranking";
import { unpackCompanies, type ScoredCompanyWire } from "@/lib/scored-companies";
import type { BoomerResult } from "@/lib/scoring";

vi.mock("@/lib/export-data", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/export-data")>()),
  downloadTextFile: vi.fn(),
}));

function report(domain: string, rawScore: number): BoomerResult {
  return {
    company: { domain, name: domain, logo: null },
    score: rawScore,
    rawScore,
    methodVersion,
    industry: null,
    incomplete: false,
    researchedAt: "2026-12-26T00:00:00Z",
    cached: true,
    missingMetrics: [],
    metrics: [],
  };
}

const row = (name: string, score: number, rawScore: number): LeaderboardRow => ({
  name,
  domain: name.toLowerCase() + ".example",
  score,
  rawScore,
  logo: null,
  scoredAt: "2026-12-26T00:00:00Z",
  scoreBasis: "percentile",
  incomplete: false,
});

describe("shared places", () => {
  it("groups the displayed percentages, skipping gaps, invalid inputs and missing scores", () => {
    const places = placesByScore([9, 0, 9, NaN, null, 100, 0, 9, Infinity]);
    expect([...places]).toEqual([
      [0, { rank: 1, companiesAtRank: 2, totalRanks: 3 }],
      [9, { rank: 2, companiesAtRank: 3, totalRanks: 3 }],
      [100, { rank: 3, companiesAtRank: 1, totalRanks: 3 }],
    ]);
    expect(placesByScore([0, 90, 90], "desc").get(90)?.rank).toBe(1);
    expect(placesByScore([]).size).toBe(0);
  });

  it("gives three distinct raw values the same first place without changing any percentile", () => {
    const rows = Array.from({ length: 586 }, (_, i) => ({
      domain: `c${i}.example`,
      score: Math.round(i / 10),
      rawScore: i / 10,
      methodVersion,
    }));
    const pool = computeRankPool(rows);
    for (const [i, input] of rows.entries()) {
      const result = resolveDisplayedScore(input, pool);
      const pct = Math.round((100 * i) / 585);
      expect(result.score).toBe(pct);
      expect(result.rawScore).toBe(input.rawScore);
      expect(result.place?.rank).toBe(pct + 1);
      expect(result.place?.totalRanks).toBe(101);
    }
    const result = applyRankToResult(report("c2.example", 0.2), pool);
    expect(result.rankPool).toMatchObject({
      rank: 1,
      companiesAtRank: 3,
      totalRanks: 101,
      size: 586,
    });
    expect(rankLine(result)).toBe("3 companies share rank #1.");
    expect(result.score).toBe(0);
    expect(result.rawScore).toBe(0.2);
  });

  it("uses exact tie midpoints for scoring, and rebuilds shared places on new or changed inputs", () => {
    const pool = computeRankPool(
      [1, 1, 40, 80].map((score, i) => ({ domain: `c${i}.example`, score, methodVersion })),
    );
    expect([...pool.rankByDomain.values()]).toEqual([17, 17, 67, 100]);
    expect(
      resolveDisplayedScore({ domain: "www.c1.example", score: 1, methodVersion }, pool).place,
    ).toEqual({ rank: 1, companiesAtRank: 2, totalRanks: 3 });
    const addition = applyRankToResult(report("new.example", 40), pool);
    expect(addition.rankPool).toMatchObject({
      rank: 2,
      companiesAtRank: 2,
      totalRanks: 3,
      size: 5,
    });
    const replacement = applyRankToResult(report("c3.example", 40), pool);
    expect(replacement.rankPool).toMatchObject({
      rank: 2,
      companiesAtRank: 2,
      totalRanks: 2,
      size: 4,
    });
    expect(pool.size).toBe(4);
    expect(pool.places.get(100)?.rank).toBe(3);
  });

  it("handles an all-tied pool and clears stale places on non-comparable results", () => {
    const inputs = ["a.example", "b.example"].map((domain) => ({
      domain,
      score: 20,
      methodVersion,
    }));
    const ranked = applyRankToResult(report("a.example", 20), computeRankPool(inputs));
    expect(ranked.score).toBe(50);
    expect(rankLine(ranked)).toBe("All 2 companies share rank #1.");
    const solo = computeRankPool(inputs.slice(0, 1));
    expect(applyRankToResult(ranked, solo).rankPool?.rank).toBeUndefined();
    expect(applyRankToResult(ranked, null).rankPool).toBeUndefined();
    expect(applyRankToResult({ ...ranked, incomplete: true }, solo).rankPool).toBeUndefined();
    expect(applyRankToResult({ ...ranked, methodVersion: "older" }, solo).rankPool).toBeUndefined();
  });

  it("preserves a shared rank across pages and sort changes while leaving older reports out", () => {
    const wire = Array.from({ length: 27 }, (_, i): ScoredCompanyWire => [
      `c${i}.example`,
      `Company ${i}`,
      null,
      i < 24 ? 0 : i < 26 ? 5 : 10,
      0,
      i / 2,
    ]);
    wire.push(["old.example", "Old", null, 1, 1]);
    const all = unpackCompanies(wire);
    expect(all.find((r) => r.older)?.rank).toBeNull();
    const current = all.filter((r) => !r.older);
    render(<CompanyTable companies={current} flags={{ pending: ["c0.example"], thin: [] }} />);
    const named = (text: string) => within(screen.getByRole("link", { name: text }).closest("tr")!);
    expect(named("Company 0").getByText("#1")).toBeInTheDocument();
    expect(named("Company 24").getByText("#2")).toBeInTheDocument();
    fireEvent.click(screen.getAllByRole("button", { name: "Next" })[0]!);
    expect(named("Company 25").getByText("#2")).toBeInTheDocument();
    expect(named("Company 26").getByText("#3")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /^How cooked/ }));
    expect(named("Company 26").getByText("#3")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Company" }));
    expect(named("Company 24").getByText("#2")).toBeInTheDocument();
  });
});

describe("list ranks", () => {
  const asc = [row("Alpha", 1, 11.2), row("Beta", 1, 12.5), row("Gamma", 9, 27)];
  const desc = [...asc].reverse();
  it("ranks in each list's direction independently of the global pool and omits non-scores", () => {
    const global = {
      ...asc[0]!,
      rankPool: { rank: 2, companiesAtRank: 4, totalRanks: 10, size: 50, methodVersion },
    };
    const least = withBoardRanks([global, ...asc.slice(1)], "least");
    expect(least.map((r) => r.rank)).toEqual([1, 1, 2]);
    expect(least[0]?.rankPool?.rank).toBe(2);
    expect(withBoardRanks(desc, "most").map((r) => r.rank)).toEqual([1, 2, 2]);
    expect(withBoardRanks(desc, "recent").map((r) => r.rank)).toEqual([null, null, null]);
    expect(
      withBoardRanks(
        [{ ...asc[0]!, scoreBasis: "legacy" }, { ...asc[0]!, incomplete: true }, asc[2]!],
        "least",
      ).map((r) => r.rank),
    ).toEqual([null, null, 1]);
  });

  it("uses the same ranks for cards, accessible names, list rows and exports", () => {
    render(
      <UnifiedLeaderboard
        board={{
          leastCooked: asc,
          mostCooked: desc,
          recent: desc,
          industries: [ALL_INDUSTRIES],
          industryAverages: [],
        }}
        industry={ALL_INDUSTRIES}
        pending={false}
        filtered={false}
        loading={false}
        onIndustryChange={vi.fn()}
        onSelect={vi.fn()}
      />,
    );
    const click = (name: string) => fireEvent.click(screen.getByRole("button", { name }));
    expect(screen.getAllByText("#1")).toHaveLength(2);
    expect(screen.getByRole("button", { name: /Number 1: Beta/ })).toBeInTheDocument();
    click("List view");
    expect(screen.getAllByText("#1")).toHaveLength(2);
    expect(screen.getByRole("button", { name: /Number 2: Gamma/ })).toBeInTheDocument();
    click("Export leaderboard CSV");
    const csv = vi.mocked(downloadTextFile).mock.lastCall![1];
    expect(
      csv
        .split("\r\n")
        .slice(1)
        .map((line) => line.split(",")[0]),
    ).toEqual(["1", "1", "2"]);
    fireEvent.click(screen.getByRole("tab", { name: "Most cooked" }));
    expect(screen.getAllByText("#2")).toHaveLength(2);
    fireEvent.click(screen.getByRole("tab", { name: "Recently scored" }));
    expect(screen.queryByText(/^#\d+$/)).not.toBeInTheDocument();
    click("Export leaderboard CSV");
    expect(vi.mocked(downloadTextFile).mock.lastCall![1].split("\r\n")[1]).toMatch(/^,Gamma,/);
  });

  it("keeps explicit place numbers in Markdown instead of a renumbered ordered list", () => {
    const markdown = homeMarkdown({ freshest: asc, mostCooked: desc });
    expect(markdown).toContain("- #1 [Alpha]");
    expect(markdown).toContain("- #1 [Beta]");
    expect(markdown).toContain("- #2 [Beta]");
    expect(markdown).toContain("- #2 [Gamma]");
  });

  it("finds the full tie by cohort rank and keeps featured positions separate", () => {
    const rows: CohortRow[] = asc.map((r, i) => ({
      ...r,
      company: r.name,
      meta: "AI",
      rank: i + 1,
      status: "scored",
    }));
    rows.push({ ...rows[0]!, domain: "old.example", rank: 4, unranked: true, score: 0 });
    expect([...cohortRanks(rows, "freshest").values()]).toEqual([1, 1, 2]);
    expect(filterAndSortCohort(rows, "#1", "freshest").map((r) => r.name)).toEqual([
      "Alpha",
      "Beta",
    ]);
    expect(filterAndSortCohort(rows, "#2", "cooked").map((r) => r.name)).toEqual(["Beta", "Alpha"]);
    expect(filterAndSortCohort(rows, "#2", "featured").map((r) => r.name)).toEqual(["Beta"]);
  });
});
