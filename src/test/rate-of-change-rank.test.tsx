import { render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  CONTEXT_DEV_COMPANY_SEARCH_URL,
  companyDomainMatches,
  parseCompanySearchFoundingYear,
  readCachedFoundingYear,
} from "@/lib/company-founding";
import { fetchCompanyFoundingYear } from "@/lib/company-founding.server";
import { CURRENT_METHOD_VERSION, historyRowFromResult } from "@/lib/history";
import { applyRankToResult, computeRankPool, resolveDisplayedScore } from "@/lib/ranking";
import { displayVerdict } from "@/lib/review-pending";
import {
  buildScore,
  combine,
  OPERATING_WEIGHTS,
  scoreRateOfChange,
  scoreShippingAcceleration,
  WEIGHTS,
  type BoomerResult,
  type ChangelogPage,
  type GithubReleaseRecords,
  type Metric,
} from "@/lib/scoring";
import { buildScoreCardSvg } from "@/lib/share-card";
import { ogImageCacheKey } from "@/lib/company-seo";
import { ResultView } from "@/components/result-view";

vi.mock("@tanstack/react-start", () => ({
  useServerFn: () => async () => ({
    points: [
      { date: "2026-12-10", score: 42, methodVersion: CURRENT_METHOD_VERSION, restated: false },
      { date: "2026-12-14", score: 45, methodVersion: CURRENT_METHOD_VERSION, restated: false },
      { date: "2026-12-18", score: 48, methodVersion: CURRENT_METHOD_VERSION, restated: false },
    ],
    annotations: [],
  }),
}));

vi.mock("@/lib/subprocessors.functions", () => ({
  getSubprocessors: Object.assign(
    async () => ({
      status: "not_found",
      sourceUrl: null,
      fetchedAt: null,
      usedByCount: 0,
      totalPenaltyPoints: 0,
      summary: { total: 0, scored: 0, breached: 0, kev: 0, highRisk: 0 },
      vendors: [],
    }),
    { url: "/_fn/subprocessors" },
  ),
}));

vi.mock("@/lib/history.functions", () => ({
  getCompanyHistory: Object.assign(async () => ({ points: [], annotations: [] }), {
    url: "/_fn/history",
  }),
}));

const NOW = Date.parse("2026-12-19T12:00:00Z");
const DAY = 86_400_000;
const daysAgoIso = (n: number) => new Date(NOW - n * DAY).toISOString();

function makeMetric(
  key: Metric["key"],
  score: number | null,
  overrides: Partial<Metric> = {},
): Metric {
  return {
    key,
    name: key,
    baseWeight: key === "toolTiers" ? 0 : WEIGHTS[key],
    usedWeight: 0,
    score,
    noData: score === null,
    explanation: "",
    signals: [],
    ...overrides,
  };
}

function makeChangelog(dates: string[], url = "https://acme.test/changelog"): ChangelogPage {
  return {
    url,
    feedUrl: `${url}/feed.xml`,
    feedDates: dates,
    markdown: "",
  };
}

function makeGithub(dates: string[], repos?: GithubReleaseRecords["repos"]): GithubReleaseRecords {
  return {
    org: "acme",
    orgUrl: "https://github.com/acme",
    windowDays: 180,
    dates,
    repos: repos ?? [
      {
        name: "app",
        url: "https://github.com/acme/app",
        releaseCount: dates.length,
        latest: dates[0] ?? daysAgoIso(1),
        dates,
      },
    ],
  };
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("v11 fixed weights", () => {
  it("allocates two thirds to seven operating metrics and one third to AI", () => {
    expect(OPERATING_WEIGHTS).toEqual({
      security: 40,
      hygiene: 15,
      deployment: 10,
      reliability: 10,
      vulnerabilities: 10,
      agentic: 10,
      rateOfChange: 5,
    });
    expect(Object.values(WEIGHTS).reduce((sum, n) => sum + n, 0)).toBeCloseTo(100, 10);
    expect(WEIGHTS.aiNative).toBe(100 / 3);
  });

  it("keeps a sparse release signal at its own weight", () => {
    const metrics = [
      makeMetric("security", 30),
      makeMetric("rateOfChange", 60),
      makeMetric("aiNative", null),
    ];
    // Operations round from 42.5 to 43 before the blend.
    expect(combine(metrics).score).toBe(45.333333);
    expect(metrics.map((m) => m.usedWeight)).toEqual([80 / 3, 10 / 3, 0]);
  });

  it("assigns an unreviewed company the same midpoint as zero AI credit", () => {
    const metrics = Object.keys(OPERATING_WEIGHTS).map((k) => makeMetric(k as Metric["key"], 50));
    expect(combine([...metrics, makeMetric("aiNative", null)]).score).toBe(50);
    expect(combine([...metrics, makeMetric("aiNative", 50)]).score).toBe(50);
    expect(metrics.reduce((n, m) => n + m.usedWeight, 0)).toBeCloseTo(200 / 3, 10);
  });
});

describe("Release trend", () => {
  it("leaves the trend neutral below two observed days", () => {
    const empty = scoreShippingAcceleration(null, null, NOW);
    expect(empty.score).toBe(50);
    expect(empty.unknown).toBe(true);
    expect(empty.detail).toBe("Fewer than two dated release days. The trend stays at 50.");

    const single = scoreShippingAcceleration(makeChangelog([daysAgoIso(5)]), null, NOW);
    expect(single.score).toBe(50);
    expect(single.unknown).toBe(true);
  });

  it("dampens a first burst of two release days", () => {
    const accel = scoreShippingAcceleration(
      makeChangelog([daysAgoIso(10), daysAgoIso(20)]),
      null,
      NOW,
    );
    expect(accel.recentDays).toBe(2);
    expect(accel.priorDays).toBe(0);
    expect(accel.score).toBe(40);
    expect(accel.unknown).toBe(false);
    expect(accel.signalText).toBe(
      "Dated releases: 2 in the last 90 days vs 0 in the 90 days before",
    );
  });

  it("uses a continuous symmetric comparison", () => {
    const makeCounts = (r: number, p: number) => {
      const recent = Array.from({ length: r }, (_, i) => daysAgoIso(i + 1));
      const prior = Array.from({ length: p }, (_, i) => daysAgoIso(95 + i));
      return scoreShippingAcceleration(makeChangelog([...recent, ...prior]), null, NOW).score;
    };
    expect(makeCounts(3, 2)).toBeCloseTo(50 - 40 / 11);
    expect(makeCounts(11, 10)).toBeCloseTo(50 - 40 / 27);
    expect(makeCounts(9, 10)).toBeCloseTo(50 + 40 / 25);
    expect(makeCounts(5, 10)).toBeCloseTo(50 + 200 / 21);
    expect(makeCounts(4, 10)).toBe(62);
    expect(makeCounts(0, 2)).toBe(60);
  });

  it("deduplicates UTC release days across changelog and per-repo GitHub dates", () => {
    const sameDayMorning = "2026-12-10T02:00:00Z";
    const sameDayEvening = "2026-12-10T22:00:00Z";
    const recentDay2 = "2026-12-01T12:00:00Z";
    const priorDay1 = "2026-08-15T12:00:00Z";
    const priorDay2 = "2026-08-01T12:00:00Z";
    const accel = scoreShippingAcceleration(
      makeChangelog([sameDayMorning, priorDay1]),
      makeGithub(
        ["2026-12-15T00:00:00Z"], // ignored because per-repo dates are present
        [
          {
            name: "sdk",
            url: "https://github.com/acme/sdk",
            releaseCount: 3,
            latest: sameDayEvening,
            dates: [sameDayEvening, recentDay2, priorDay2],
          },
        ],
      ),
      NOW,
    );
    expect(accel.recentDays).toBe(2);
    expect(accel.priorDays).toBe(2);
    expect(accel.score).toBe(50);
    expect(accel.sourceUrl).toBe("https://acme.test/changelog");
    expect(accel.moreSources).toContain("https://github.com/acme");
  });

  it("keeps founding dates out of both release evidence and points", () => {
    const page = makeChangelog([daysAgoIso(1), daysAgoIso(2), daysAgoIso(95)]);
    const m = scoreRateOfChange(page, null, NOW);
    expect(m.score).toBeCloseTo(50 - 40 / 9);
    expect(m.breakdown?.map((b) => b.label)).toEqual(["Shipping acceleration"]);
    expect(m.signals).toHaveLength(1);
    expect(scoreRateOfChange(null, null, NOW)).toMatchObject({
      noData: true,
      score: null,
      signals: [],
    });
  });

  it("rejects non-matching domains and accepts alias domains from context.dev company search", () => {
    expect(companyDomainMatches("other.test", "acme.test")).toBe(false);
    expect(companyDomainMatches("claude.ai", "anthropic.com")).toBe(true);

    const mismatched = parseCompanySearchFoundingYear(
      {
        results: [{ name: "Other Acme", domain: "not-acme.org", founded_year: 2024 }],
      },
      "acme.test",
      NOW,
    );
    expect(mismatched).toBeNull();

    const matchedAlias = parseCompanySearchFoundingYear(
      {
        results: [
          {
            name: "Anthropic",
            domain: "claude.ai",
            founded_year: 2021,
            socials: { linkedin: "https://www.linkedin.com/company/anthropicresearch" },
          },
        ],
      },
      "anthropic.com",
      NOW,
    );
    expect(matchedAlias).toMatchObject({
      year: 2021,
      matchedDomain: "claude.ai",
      sourceUrl: "https://www.linkedin.com/company/anthropicresearch",
      source: "context.dev",
    });

    expect(readCachedFoundingYear({ foundingYear: matchedAlias }, "anthropic.com", NOW)?.year).toBe(
      2021,
    );
    expect(readCachedFoundingYear({ foundingYear: matchedAlias }, "other.test", NOW)).toBeNull();
  });

  it("calls POST https://api.context.dev/v1/company/search with fast mode and handles quota/errors", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          results: [{ name: "Acme", domain: "acme.test", founded_year: 2023 }],
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      ),
    );
    const res = await fetchCompanyFoundingYear("Acme", "acme.test", "test-secret", NOW);
    expect(res.ok).toBe(true);
    expect(res.record?.year).toBe(2023);
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    const [url, init] = fetchSpy.mock.calls[0]!;
    expect(url).toBe(CONTEXT_DEV_COMPANY_SEARCH_URL);
    expect(init?.method).toBe("POST");
    expect(JSON.parse(String(init?.body))).toEqual({
      query: "Acme (acme.test)",
      mode: "fast",
    });
    expect((init?.headers as Record<string, string>)["Authorization"]).toBe("Bearer test-secret");

    fetchSpy.mockResolvedValueOnce(new Response("rate limited", { status: 429 }));
    const quota = await fetchCompanyFoundingYear("Acme", "acme.test", "test-secret", NOW);
    expect(quota.quota).toBe(true);
    expect(quota.record).toBeNull();

    fetchSpy.mockResolvedValueOnce(new Response("boom", { status: 500 }));
    const failed = await fetchCompanyFoundingYear("Acme", "acme.test", "test-secret", NOW);
    expect(failed.ok).toBe(false);
    expect(failed.quota).toBe(false);
    expect(failed.record).toBeNull();
  });
});

describe("v11 read-time percentile rank spread", () => {
  it("maps lowest raw -> 0, highest -> 100, ties to average position, and excludes old/incomplete rows", () => {
    const pool = computeRankPool(
      [
        { domain: "low.test", score: 20, rawScore: 20, methodVersion: CURRENT_METHOD_VERSION },
        { domain: "mid-a.test", score: 50, rawScore: 50, methodVersion: CURRENT_METHOD_VERSION },
        { domain: "mid-b.test", score: 50, rawScore: 50, methodVersion: CURRENT_METHOD_VERSION },
        { domain: "high.test", score: 80, rawScore: 80, methodVersion: CURRENT_METHOD_VERSION },
        { domain: "old.test", score: 5, rawScore: 5, methodVersion: "v10.9.4-unknown-hurts" },
        {
          domain: "inc.test",
          score: null,
          incomplete: true,
          methodVersion: CURRENT_METHOD_VERSION,
        },
      ],
      CURRENT_METHOD_VERSION,
    );

    expect(pool.size).toBe(4);
    expect(pool.rankByDomain.get("low.test")).toBe(0);
    expect(pool.rankByDomain.get("mid-a.test")).toBe(50);
    expect(pool.rankByDomain.get("mid-b.test")).toBe(50);
    expect(pool.rankByDomain.get("high.test")).toBe(100);
    expect(pool.rankByDomain.has("old.test")).toBe(false);
    expect(pool.rankByDomain.has("inc.test")).toBe(false);

    const oldResolved = resolveDisplayedScore(
      { domain: "old.test", score: 5, methodVersion: "v10.9.4-unknown-hurts" },
      pool,
    );
    expect(oldResolved).toEqual({ score: 5, rawScore: null, ranked: false, poolSize: 0 });

    const singlePool = computeRankPool(
      [{ domain: "solo.test", score: 42, rawScore: 42, methodVersion: CURRENT_METHOD_VERSION }],
      CURRENT_METHOD_VERSION,
    );
    expect(singlePool.size).toBe(1);
    expect(singlePool.rankByDomain.get("solo.test")).toBe(42);
  });

  it("applies breach floor to rawScore before ranking and records rawScore in history", () => {
    const breached = buildScore(
      {
        security_program: {
          bug_bounty_or_vdp: true,
          trust_page_url: "https://breached.test/trust",
        },
        breaches: [
          {
            date: daysAgoIso(30).slice(0, 10),
            summary: "Breached Co suffered a data breach",
            source: "https://news.test/breach",
          },
        ],
      },
      [],
      NOW,
      {},
      "Breached Co",
      "breached.test",
    );
    expect(breached.score).toBeGreaterThanOrEqual(81);

    const clean = buildScore(
      { security_program: { bug_bounty_or_vdp: true, trust_page_url: "https://clean.test/trust" } },
      [],
      NOW,
      {},
      "Clean Co",
      "clean.test",
    );
    expect(clean.score!).toBeLessThan(breached.score!);

    const pool = computeRankPool(
      [
        {
          domain: "clean.test",
          score: clean.score,
          rawScore: clean.score,
          methodVersion: CURRENT_METHOD_VERSION,
        },
        {
          domain: "breached.test",
          score: breached.score,
          rawScore: breached.score,
          methodVersion: CURRENT_METHOD_VERSION,
        },
      ],
      CURRENT_METHOD_VERSION,
    );

    const rankedBreached = applyRankToResult(
      {
        company: { name: "Breached Co", domain: "breached.test", logo: null },
        industry: "Software",
        ...breached,
        rawScore: breached.score,
        researchedAt: daysAgoIso(0),
        cached: true,
        methodVersion: CURRENT_METHOD_VERSION,
      },
      pool,
    );
    expect(rankedBreached.score).toBe(100);
    expect(rankedBreached.rawScore).toBe(breached.score);
    expect(displayVerdict(rankedBreached)).toMatchObject({ pending: true, level: null });
    expect(displayVerdict(rankedBreached, { pending: false, reasons: [], details: [] }).label).toBe(
      "Boomer",
    );

    const historyRow = historyRowFromResult(rankedBreached, "scored", daysAgoIso(0));
    expect(historyRow.score).toBe(breached.score);
    expect(historyRow.rateOfChange).toBe(
      breached.metrics.find((m) => m.key === "rateOfChange")?.score ?? null,
    );

    expect(ogImageCacheKey(rankedBreached)).toContain("_r100");
  });

  it("renders rank audit line in ResultView and fits all 8 metrics above y=528 in buildScoreCardSvg", () => {
    const scored = buildScore(
      { security_program: { bug_bounty_or_vdp: true, trust_page_url: "https://acme.test/trust" } },
      [],
      NOW,
      {},
      "Acme",
      "acme.test",
    );
    const ranked: BoomerResult = {
      company: { name: "Acme", domain: "acme.test", logo: null },
      industry: "Software",
      ...scored,
      score: 75,
      rawScore: 48,
      rankPool: { size: 5, methodVersion: CURRENT_METHOD_VERSION },
      researchedAt: daysAgoIso(0),
      cached: true,
      methodVersion: CURRENT_METHOD_VERSION,
    };

    const qc = new QueryClient();
    render(
      <QueryClientProvider client={qc}>
        <ResultView r={ranked} onSelect={() => {}} loading={false} />
      </QueryClientProvider>,
    );
    expect(
      screen.getByText("Ranked against 5 companies scored with v11. Raw weighted score: 48."),
    ).toBeInTheDocument();

    const svg = buildScoreCardSvg(ranked, { theme: "light" });
    expect(svg).toContain("Rate of change");
    const ys = [...svg.matchAll(/transform="translate\(650, (\d+)\)"/g)].map((m) => Number(m[1]));
    expect(ys).toHaveLength(8);
    expect(Math.max(...ys) + 22).toBeLessThan(528);
  });
});
