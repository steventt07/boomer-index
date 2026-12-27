import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { snapshots } from "@/lib/analysis-cache.server";
import type { VerifiedSnapshot } from "@/lib/analysis-projection.server";
import { CURRENT_METHOD_VERSION } from "@/lib/history";
import { applyRankToResult } from "@/lib/ranking";
import { safeGetCachedRankPool } from "@/lib/ranking.server";
import type { BoomerResult } from "@/lib/scoring";
import { clearAllServerCachesForTest, invalidateServerCaches } from "@/lib/server-cache";

const scan = vi.hoisted(() => vi.fn());
vi.mock("@/integrations/supabase/client.server", () => {
  const db = {
    from: () => db,
    select: () => db,
    eq: () => db,
    not: () => db,
    order: () => db,
    range: scan,
  };
  return { supabaseAdmin: db };
});

const unavailable = { data: null, error: { code: "temporary" } };
function dataset(): VerifiedSnapshot {
  const rows = ["first.example", "also.example", "last.example"].map(
    (domain, i) =>
      ({
        domain,
        score: i < 2 ? 25 : 100,
        rawScore: i < 2 ? 7 : 37,
        rank: i < 2 ? 1 : 2,
        companiesAtRank: i < 2 ? 2 : 1,
        review: i === 0 ? "pending" : "clear",
      }) as VerifiedSnapshot["rows"][number],
  );
  return {
    rows,
    totalRanks: 2,
    snapshot: "current",
    revision: "v",
    asOf: new Date().toISOString(),
  };
}

async function verify(data = dataset()) {
  await snapshots.read("current", async () => data);
  return data;
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-12-27T17:00:00.000Z"));
  clearAllServerCachesForTest();
  scan.mockReset().mockResolvedValue(unavailable);
});
afterEach(() => {
  clearAllServerCachesForTest();
  vi.useRealTimers();
});

describe("scorecard ranks from a verified analysis", () => {
  it("reuses the complete raw ranking including pending reviews and original ties", async () => {
    const source = await verify();
    vi.advanceTimersByTime(15_000);
    const pools = await Promise.all(Array.from({ length: 200 }, () => safeGetCachedRankPool()));
    expect(scan).not.toHaveBeenCalled();
    expect(pools.every((p) => p === pools[0])).toBe(true);
    const result = applyRankToResult(
      {
        methodVersion: CURRENT_METHOD_VERSION,
        company: { domain: "first.example" },
        rawScore: 7,
        score: 7,
      } as BoomerResult,
      pools[0]!,
    );
    expect(result).toMatchObject({
      score: 25,
      rawScore: 7,
      scoreBasis: "percentile",
      rankPool: {
        asOf: source.asOf,
        size: 3,
        rank: 1,
        companiesAtRank: 2,
        totalRanks: 2,
      },
    });
    // Transferring from one cache to another never renews the original timestamp.
    vi.advanceTimersByTime(45_000);
    expect(await safeGetCachedRankPool()).toBeNull();
    expect(scan).toHaveBeenCalledTimes(1);
  });

  it("accepts an export completed during an unavailable scan without adding a retry", async () => {
    scan.mockImplementationOnce(async () => {
      await verify();
      return unavailable;
    });
    expect(await safeGetCachedRankPool()).toMatchObject({ size: 3 });
    expect(scan).toHaveBeenCalledTimes(1);
  });

  it("keeps expired analysis only for comparison and falls back to a new rank scan", async () => {
    await verify();
    vi.advanceTimersByTime(30_000);
    expect(snapshots.peek("current")).toBeTruthy();
    scan.mockResolvedValueOnce({
      error: null,
      data: [
        { domain: "new.example", score: 9, raw_score: 9, method_version: CURRENT_METHOD_VERSION },
      ],
    });
    expect((await safeGetCachedRankPool())?.entries).toEqual([
      { domain: "new.example", rawScore: 9 },
    ]);
    expect(scan).toHaveBeenCalledTimes(1);
  });

  it("cannot recover from invalidated data after a writer clears the rankings", async () => {
    await verify();
    expect((await safeGetCachedRankPool())?.size).toBe(3);
    invalidateServerCaches({ scopes: ["rank-pool", "leaderboard"] });
    expect(await safeGetCachedRankPool()).toBeNull();
    expect(scan).toHaveBeenCalledTimes(1);
  });

  it.each([
    "unknown",
    "duplicates",
    "partial",
    "tie",
    "raw",
    "place",
    "score",
    "future",
    "singleton",
    "rank count",
  ])("rejects a %s mismatch and preserves a missing rank when the scan fails", async (bad) => {
    const data = dataset(),
      row = data.rows[0]!;
    switch (bad) {
      case "unknown":
        row.review = "unknown";
        break;
      case "duplicates":
        row.domain = data.rows[1]!.domain;
        break;
      case "partial":
        data.rows = data.rows.slice(1);
        break;
      case "tie":
        row.companiesAtRank = 1;
        break;
      case "raw":
        row.rawScore = NaN;
        break;
      case "place":
        row.rank = 2;
        break;
      case "score":
        row.score = 42;
        break;
      case "future":
        data.asOf = new Date(Date.now() + 1).toISOString();
        break;
      case "singleton":
        data.rows = [row];
        break;
      case "rank count":
        data.totalRanks = 1;
        break;
    }
    await verify(data);
    expect(await safeGetCachedRankPool()).toBeNull();
    expect(scan).toHaveBeenCalledTimes(1);
  });
});
