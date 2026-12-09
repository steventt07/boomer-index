import { describe, expect, it } from "vitest";
import {
  FORTUNE_500,
  buildFortune500Rows,
  filterAndSortFortune500,
  fortune500AverageScore,
  fortune500Coverage,
  fortune500MaxRank,
  fortune500Scope,
  fortune500StaleToRequeue,
  fortune500ToQueue,
  type Fortune500Lookup,
  type Fortune500QueueEntry,
  type Fortune500Row,
} from "@/lib/fortune500";

const lookup = (over: Partial<Fortune500Lookup> & { domain: string }): Fortune500Lookup => ({
  name: null,
  logo: null,
  score: null,
  incomplete: null,
  scored_at: null,
  ...over,
});

const scope = fortune500Scope(5);

describe("Fortune 500 reference list", () => {
  it("holds ranks 1-500 with one unique domain each", () => {
    expect(FORTUNE_500).toHaveLength(500);
    expect(FORTUNE_500.map((c) => c.rank)).toEqual([
      ...Array.from({ length: 500 }, (_, i) => i + 1),
    ]);
    expect(new Set(FORTUNE_500.map((c) => c.domain)).size).toBe(500);
    for (const company of FORTUNE_500) {
      expect(company.domain).toMatch(/^[a-z0-9-]+(\.[a-z0-9-]+)+$/);
      expect(company.company.trim().length).toBeGreaterThan(1);
    }
  });
});

describe("fortune500MaxRank", () => {
  it("defaults to the whole list and only accepts a sane integer", () => {
    expect(fortune500MaxRank(undefined)).toBe(500);
    expect(fortune500MaxRank("")).toBe(500);
    expect(fortune500MaxRank("25")).toBe(25);
    expect(fortune500MaxRank("0")).toBe(0);
    expect(fortune500MaxRank("900")).toBe(500);
    expect(fortune500MaxRank("-5")).toBe(500);
    expect(fortune500MaxRank("abc")).toBe(500);
    expect(fortune500MaxRank("1.5")).toBe(500);
  });

  it("scopes the list by rank, biggest first", () => {
    const rows = fortune500Scope(3);
    expect(rows.map((r) => r.rank)).toEqual([1, 2, 3]);
    expect(fortune500Scope(0)).toEqual([]);
  });
});

describe("buildFortune500Rows", () => {
  it("marks a complete saved lookup as scored and keeps its number", () => {
    const rows = buildFortune500Rows(
      scope,
      [
        lookup({
          domain: "amazon.com",
          score: 42,
          incomplete: false,
          scored_at: "2026-12-03T00:00:00Z",
          name: "Amazon.com",
          logo: "https://x/logo.png",
        }),
      ],
      [],
    );
    const amazon = rows.find((r) => r.domain === "amazon.com")!;
    expect(amazon.status).toBe("scored");
    expect(amazon.score).toBe(42);
    expect(amazon.name).toBe("Amazon.com");
    expect(amazon.logo).toBe("https://x/logo.png");
    expect(amazon.scoredAt).toBe("2026-12-03T00:00:00Z");
  });

  it("marks a saved lookup without security data as incomplete and shows no number", () => {
    const rows = buildFortune500Rows(
      scope,
      [
        lookup({
          domain: "apple.com",
          score: null,
          incomplete: true,
          scored_at: "2026-12-03T00:00:00Z",
        }),
      ],
      [],
    );
    const apple = rows.find((r) => r.domain === "apple.com")!;
    expect(apple.status).toBe("incomplete");
    expect(apple.score).toBeNull();
    expect(apple.scoredAt).toBe("2026-12-03T00:00:00Z");
  });

  it("shows a queue entry as queued or failed, never with a number", () => {
    const queue: Fortune500QueueEntry[] = [
      { domain: "unitedhealthgroup.com", status: "queued" },
      { domain: "abc.xyz", status: "running" },
      { domain: "walmart.com", status: "failed" },
    ];
    const rows = buildFortune500Rows(scope, [], queue);
    expect(rows.find((r) => r.domain === "unitedhealthgroup.com")!.status).toBe("queued");
    expect(rows.find((r) => r.domain === "abc.xyz")!.status).toBe("queued");
    expect(rows.find((r) => r.domain === "walmart.com")!.status).toBe("failed");
    for (const row of rows) expect(row.score).toBeNull();
  });

  it("leaves companies with no lookup and no queue entry pending", () => {
    const rows = buildFortune500Rows(scope, [], []);
    expect(rows.every((r) => r.status === "pending")).toBe(true);
    expect(rows.every((r) => r.score === null)).toBe(true);
    expect(rows.map((r) => r.rank)).toEqual([1, 2, 3, 4, 5]);
  });

  it("never invents a score for a company with no saved lookup", () => {
    const rows = buildFortune500Rows(
      scope,
      [lookup({ domain: "amazon.com", score: 70, incomplete: false })],
      [{ domain: "walmart.com", status: "queued" }],
    );
    for (const row of rows) {
      if (row.domain !== "amazon.com") expect(row.score).toBeNull();
    }
  });
});

describe("fortune500Coverage and fortune500ToQueue", () => {
  it("counts every status and the counts add up to the total", () => {
    const rows = buildFortune500Rows(
      scope,
      [
        lookup({ domain: "amazon.com", score: 10, incomplete: false }),
        lookup({ domain: "walmart.com", score: null, incomplete: true }),
      ],
      [
        { domain: "unitedhealthgroup.com", status: "queued" },
        { domain: "abc.xyz", status: "failed" },
      ],
    );
    const coverage = fortune500Coverage(rows);
    expect(coverage).toEqual({
      total: 5,
      scored: 1,
      incomplete: 1,
      queued: 1,
      failed: 1,
      pending: 1,
    });
    expect(
      coverage.scored + coverage.incomplete + coverage.queued + coverage.failed + coverage.pending,
    ).toBe(coverage.total);
    expect(fortune500AverageScore(rows)).toBe(10);
  });

  it("queues only companies with nothing saved and nothing queued, biggest first", () => {
    const rows = buildFortune500Rows(
      scope,
      [lookup({ domain: "amazon.com", score: 10, incomplete: false })],
      [
        { domain: "walmart.com", status: "queued" },
        { domain: "abc.xyz", status: "failed" },
      ],
    );
    expect(fortune500ToQueue(rows)).toEqual(["unitedhealthgroup.com", "apple.com"]);
  });

  it("selects stale pre-current-methodology lookups in rank order while skipping current/active/failed", () => {
    const stale = fortune500StaleToRequeue(
      scope,
      [
        lookup({ domain: "amazon.com", score: 10, incomplete: false, method_version: null }),
        lookup({ domain: "walmart.com", score: 20, incomplete: false, method_version: "v3-csaf" }),
        lookup({
          domain: "unitedhealthgroup.com",
          score: 25,
          incomplete: false,
          method_version: "v7-subprocessor-hacks",
        }),
        lookup({
          domain: "apple.com",
          score: null,
          incomplete: true,
          method_version: "v7-subprocessor-hacks",
        }),
        lookup({ domain: "abc.xyz", score: 30, incomplete: false, method_version: "v2-dedupe" }),
      ],
      [
        { domain: "amazon.com", status: "done" },
        { domain: "abc.xyz", status: "failed" },
      ],
      "v7-subprocessor-hacks",
    );
    expect(stale).toEqual(["amazon.com", "walmart.com"]);
  });
});

describe("filterAndSortFortune500", () => {
  const sampleRows: Fortune500Row[] = [
    {
      rank: 1,
      company: "Amazon",
      domain: "amazon.com",
      status: "scored",
      name: "Amazon",
      logo: null,
      score: 50,
      scoredAt: "2026-12-01T00:00:00Z",
    },
    {
      rank: 2,
      company: "Walmart",
      domain: "walmart.com",
      status: "incomplete",
      name: "Walmart",
      logo: null,
      score: null,
      scoredAt: "2026-12-01T00:00:00Z",
    },
    {
      rank: 4,
      company: "Apple",
      domain: "apple.com",
      status: "scored",
      name: "Apple",
      logo: null,
      score: 20,
      scoredAt: "2026-12-01T00:00:00Z",
    },
    {
      rank: 11,
      company: "Microsoft",
      domain: "microsoft.com",
      status: "scored",
      name: "Microsoft",
      logo: null,
      score: 75,
      scoredAt: "2026-12-01T00:00:00Z",
    },
  ];

  it("filters by company, domain, or #rank", () => {
    expect(filterAndSortFortune500(sampleRows, "apple", "rank").map((r) => r.domain)).toEqual([
      "apple.com",
    ]);
    expect(filterAndSortFortune500(sampleRows, "#11", "rank").map((r) => r.domain)).toEqual([
      "microsoft.com",
    ]);
    expect(filterAndSortFortune500(sampleRows, "walmart.com", "rank").map((r) => r.domain)).toEqual(
      ["walmart.com"],
    );
  });

  it("sorts by rank, freshest, and cooked while keeping incomplete rows last", () => {
    expect(filterAndSortFortune500(sampleRows, "", "rank").map((r) => r.rank)).toEqual([
      1, 2, 4, 11,
    ]);
    expect(filterAndSortFortune500(sampleRows, "", "freshest").map((r) => r.domain)).toEqual([
      "apple.com",
      "amazon.com",
      "microsoft.com",
      "walmart.com",
    ]);
    expect(filterAndSortFortune500(sampleRows, "", "cooked").map((r) => r.domain)).toEqual([
      "microsoft.com",
      "amazon.com",
      "apple.com",
      "walmart.com",
    ]);
  });
});
