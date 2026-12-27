import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CURRENT_METHOD_VERSION } from "@/lib/history";

const state = vi.hoisted(() => ({
  queries: [] as Array<Array<[string, ...unknown[]]>>,
  pages: [] as unknown[][],
  inRowsByTable: {} as Record<string, unknown[]>,
}));
vi.mock("@/integrations/supabase/client.server", () => ({
  supabaseAdmin: {
    from: (table: string) => {
      const calls: Array<[string, ...unknown[]]> = [["from", table]];
      state.queries.push(calls);
      let inFilter: { column: string; values: unknown[] } | null = null;
      const query = {
        select: (columns: string) => {
          calls.push(["select", columns]);
          return query;
        },
        eq: (column: string, value: unknown) => {
          calls.push(["eq", column, value]);
          return query;
        },
        is: (column: string, value: unknown) => {
          calls.push(["is", column, value]);
          return query;
        },
        in: (column: string, values: unknown[]) => {
          calls.push(["in", column, values]);
          inFilter = { column, values };
          return query;
        },
        lte: () => query,
        gte: (column: string, value: unknown) => {
          calls.push(["gte", column, value]);
          return query;
        },
        not: (column: string, operator: string, value: unknown) => {
          calls.push(["not", column, operator, value]);
          return query;
        },
        order: (column: string, options?: unknown) => {
          calls.push(["order", column, options]);
          return query;
        },
        limit: (limit: number) => {
          calls.push(["limit", limit]);
          return Promise.resolve({ data: [], error: null });
        },
        range: (from: number, to: number) => {
          calls.push(["range", from, to]);
          return Promise.resolve({ data: state.pages.shift() ?? [], error: null });
        },
        then: (
          resolve: (value: { data: unknown[]; error: null }) => unknown,
          reject?: (reason: unknown) => unknown,
        ) => {
          const all = state.inRowsByTable[table] ?? [];
          const filtered = inFilter
            ? all.filter((row) =>
                inFilter!.values.includes((row as Record<string, unknown>)[inFilter!.column]),
              )
            : all;
          const data = filtered.map((value) => {
            const row = value as Record<string, unknown>;
            if (table !== "lookups" || row["result"]) return row;
            return {
              ...row,
              result: {
                company: { name: row["name"], domain: row["domain"], logo: null },
                methodVersion:
                  row["domain"] === "null.test" ? "v10.9.4-unknown-hurts" : CURRENT_METHOD_VERSION,
                score: row["score"],
                metrics: [],
                researchedAt: row["scored_at"],
              },
            };
          });
          return Promise.resolve({ data, error: null }).then(resolve, reject);
        },
      };
      return query;
    },
  },
}));
import { readLeaderboard } from "@/lib/leaderboard.server";

beforeEach(() => {
  state.queries = [];
  state.pages = [];
  state.inRowsByTable = {};
});
afterEach(() => {
  vi.restoreAllMocks();
});

describe("industry leaderboard query", () => {
  it("scans complete rows once, filters by industry, and fetches full rows only for matching candidates", async () => {
    state.pages = [
      [
        {
          domain: "fin.test",
          industry: "Finance",
          score: 30,
          incomplete: false,
          scored_at: "2026-12-16T10:00:00Z",
          method_version: CURRENT_METHOD_VERSION,
          raw_score: "30",
        },
        {
          domain: "health.test",
          industry: "Healthcare",
          score: 10,
          incomplete: false,
          scored_at: "2026-12-16T10:00:00Z",
          method_version: CURRENT_METHOD_VERSION,
          raw_score: "10",
        },
      ],
    ];
    state.inRowsByTable["lookups"] = [
      {
        domain: "fin.test",
        name: "Fin Co",
        logo: null,
        score: 30,
        incomplete: false,
        scored_at: "2026-12-16T10:00:00Z",
        industry: "Finance",
      },
    ];
    const board = await readLeaderboard("Finance");
    expect(board.leastCooked.map((r) => r.domain)).toEqual(["fin.test"]);
    expect(board.mostCooked.map((r) => r.domain)).toEqual(["fin.test"]);
    expect(board.recent.map((r) => r.domain)).toEqual(["fin.test"]);
    // Global rank pool across both complete current rows maps health=0, fin=100.
    expect(board.leastCooked[0]?.score).toBe(100);
    expect(board.industryAverages).toEqual([
      { industry: "Healthcare", average: 0, count: 1 },
      { industry: "Finance", average: 100, count: 1 },
    ]);
  });

  it("supports Uncategorized (null industry) and All industries while excluding older methods from the rank pool", async () => {
    state.pages = [
      [
        {
          domain: "null.test",
          industry: null,
          score: 40,
          incomplete: false,
          scored_at: "2026-12-16T10:00:00Z",
          method_version: "v10.9.4-unknown-hurts",
          raw_score: null,
        },
        {
          domain: "new-low.test",
          industry: "Finance",
          score: 55,
          incomplete: false,
          scored_at: "2026-12-16T11:00:00Z",
          method_version: CURRENT_METHOD_VERSION,
          raw_score: "55",
        },
        {
          domain: "new-high.test",
          industry: "Finance",
          score: 65,
          incomplete: false,
          scored_at: "2026-12-16T12:00:00Z",
          method_version: CURRENT_METHOD_VERSION,
          raw_score: "65",
        },
      ],
    ];
    state.inRowsByTable["lookups"] = [
      {
        domain: "null.test",
        name: "Null Co",
        logo: null,
        score: 40,
        incomplete: false,
        scored_at: "2026-12-16T10:00:00Z",
        industry: null,
      },
      {
        domain: "new-low.test",
        name: "New Low",
        logo: null,
        score: 55,
        incomplete: false,
        scored_at: "2026-12-16T11:00:00Z",
        industry: "Finance",
      },
      {
        domain: "new-high.test",
        name: "New High",
        logo: null,
        score: 65,
        incomplete: false,
        scored_at: "2026-12-16T12:00:00Z",
        industry: "Finance",
      },
    ];

    const uncat = await readLeaderboard("Uncategorized");
    expect(uncat.leastCooked).toEqual([]);
    expect(uncat.unranked?.map((r) => ({ d: r.domain, s: r.score }))).toEqual([
      { d: "null.test", s: 40 },
    ]);

    state.pages = [
      [
        {
          domain: "null.test",
          industry: null,
          score: 40,
          incomplete: false,
          scored_at: "2026-12-16T10:00:00Z",
          method_version: "v10.9.4-unknown-hurts",
          raw_score: null,
        },
        {
          domain: "new-low.test",
          industry: "Finance",
          score: 55,
          incomplete: false,
          scored_at: "2026-12-16T11:00:00Z",
          method_version: CURRENT_METHOD_VERSION,
          raw_score: "55",
        },
        {
          domain: "new-high.test",
          industry: "Finance",
          score: 65,
          incomplete: false,
          scored_at: "2026-12-16T12:00:00Z",
          method_version: CURRENT_METHOD_VERSION,
          raw_score: "65",
        },
      ],
    ];
    const all = await readLeaderboard("all");
    expect(all.unranked?.[0]).toMatchObject({
      domain: "null.test",
      scoreBasis: "legacy",
      methodVersion: "v10.9.4-unknown-hurts",
    });
    expect(all.leastCooked.map((r) => ({ d: r.domain, s: r.score }))).toEqual([
      { d: "new-low.test", s: 0 },
      { d: "new-high.test", s: 100 },
    ]);
    expect(all.mostCooked[0]).toMatchObject({ domain: "new-high.test", score: 100 });
  });

  it("reads all pages for global averages even while the lists have a filter", async () => {
    state.pages = [
      Array.from({ length: 500 }, (_, i) => ({
        domain: `fin-${i}.test`,
        industry: "Finance",
        score: 20,
        incomplete: false,
        scored_at: "2026-12-16T10:00:00Z",
        method_version: CURRENT_METHOD_VERSION,
      })),
      [
        {
          domain: "uncat.test",
          industry: null,
          score: 40,
          incomplete: false,
          scored_at: "2026-12-16T10:00:00Z",
          method_version: CURRENT_METHOD_VERSION,
        },
      ],
    ];
    const board = await readLeaderboard("Finance");
    expect(board.industryAverages).toEqual([
      { industry: "Finance", average: 50, count: 500 },
      { industry: "Uncategorized", average: 100, count: 1 },
    ]);
    expect(board.industries).toEqual(["Finance", "Uncategorized"]);
    expect(state.queries.flat()).toContainEqual(["range", 500, 999]);
  });

  it("excludes review-pending companies from Freshest (leastCooked) while keeping them tagged on other tabs", async () => {
    const cleanRow = {
      domain: "clean.test",
      name: "Clean Co",
      logo: null,
      score: 12,
      incomplete: false,
      scored_at: "2026-12-16T10:00:00Z",
      industry: "Finance",
      result: {
        company: { domain: "clean.test", name: "Clean Co", logo: null },
        score: 12,
        incomplete: false,
        methodVersion: CURRENT_METHOD_VERSION,
        researchedAt: "2026-12-16T10:00:00Z",
        cached: true,
        missingMetrics: [],
        metrics: [
          {
            key: "security",
            name: "Security posture",
            baseWeight: 24,
            usedWeight: 24,
            score: 10,
            noData: false,
            explanation: "",
            signals: [],
          },
          {
            key: "hygiene",
            name: "Email & web hygiene",
            baseWeight: 6.4,
            usedWeight: 6.4,
            score: 5,
            noData: false,
            explanation: "",
            signals: [],
          },
          {
            key: "agentic",
            name: "Agentic readiness",
            baseWeight: 8,
            usedWeight: 8,
            score: 15,
            noData: false,
            explanation: "",
            signals: [],
          },
        ],
      },
    };
    const pendingRow = {
      domain: "pending.test",
      name: "Pending Co",
      logo: null,
      score: 8,
      incomplete: false,
      scored_at: "2026-12-16T11:00:00Z",
      industry: "Finance",
      result: {
        company: { domain: "pending.test", name: "Pending Co", logo: null },
        score: 8,
        incomplete: false,
        methodVersion: CURRENT_METHOD_VERSION,
        researchedAt: "2026-12-16T11:00:00Z",
        cached: true,
        missingMetrics: [],
        _incidentLedger: [
          {
            id: "https://www.sec.gov/1",
            domain: "pending.test",
            service: "pending.test",
            sources: ["https://www.sec.gov/1"],
            occurredOn: null,
            publishedOn: "2026-11-01",
            reviewedOn: "2026-12-16",
            firstSeen: "2026-11-01",
            basis: "filing",
            role: "unclear",
            finding: "reported",
            status: "unknown",
            impact: null,
          },
        ],
        metrics: [
          {
            key: "security",
            name: "Security posture",
            baseWeight: 24,
            usedWeight: 24,
            score: 8,
            noData: false,
            explanation: "",
            signals: [],
          },
        ],
      },
    };
    state.pages = [
      [
        {
          domain: "pending.test",
          industry: "Finance",
          score: 8,
          incomplete: false,
          scored_at: "2026-12-16T11:00:00Z",
          method_version: CURRENT_METHOD_VERSION,
          raw_score: "8",
        },
        {
          domain: "clean.test",
          industry: "Finance",
          score: 12,
          incomplete: false,
          scored_at: "2026-12-16T10:00:00Z",
          method_version: CURRENT_METHOD_VERSION,
          raw_score: "12",
        },
      ],
    ];
    state.inRowsByTable["lookups"] = [pendingRow, cleanRow];
    const board = await readLeaderboard("all");
    expect(board.leastCooked.map((r) => r.domain)).toEqual(["clean.test"]);
    const recentPending = board.recent.find((r) => r.domain === "pending.test");
    expect(recentPending?.reviewPending).toBe(true);
    expect(recentPending?.thinEvidence).toBe(true);
  });
});

it("orders distinct scores inside a rounded percentile before using the research date", async () => {
  const rows = Array.from({ length: 301 }, (_, i) => ({
    domain: `site${i}.test`,
    name: `Site ${i}`,
    logo: null,
    industry: "Software",
    method_version: CURRENT_METHOD_VERSION,
    raw_score: String(10 + i / 100),
    score: Math.round(10 + i / 100),
    incomplete: false,
    scored_at: i === 0 ? "2026-12-19T00:00:00Z" : "2026-12-20T00:00:00Z",
  }));
  state.pages = [rows];
  state.inRowsByTable["lookups"] = rows;
  const data = await readLeaderboard(undefined, 2);
  expect(data.leastCooked.map((row) => [row.domain, row.score])).toEqual([
    ["site0.test", 0],
    ["site1.test", 0],
  ]);
  expect(data.mostCooked.map((row) => [row.domain, row.score])).toEqual([
    ["site300.test", 100],
    ["site299.test", 100],
  ]);
});
