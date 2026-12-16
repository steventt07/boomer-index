import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CURRENT_METHOD_VERSION } from "@/lib/history";

const state = vi.hoisted(() => ({
  queries: [] as Array<Array<[string, ...unknown[]]>>,
  pages: [] as unknown[][],
  limitByTable: {} as Record<string, unknown[]>,
}));
vi.mock("@/integrations/supabase/client.server", () => ({
  supabaseAdmin: {
    from: (table: string) => {
      const calls: Array<[string, ...unknown[]]> = [["from", table]];
      state.queries.push(calls);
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
          return query;
        },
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
          return Promise.resolve({ data: state.limitByTable[table] ?? [], error: null });
        },
        range: (from: number, to: number) => {
          calls.push(["range", from, to]);
          return Promise.resolve({ data: state.pages.shift() ?? [], error: null });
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
  state.limitByTable = {};
});
afterEach(() => {
  vi.restoreAllMocks();
});

describe("industry leaderboard query", () => {
  it("filters all three lists before taking ten and excludes incomplete scores from recent too", async () => {
    await readLeaderboard("Finance");
    const lists = state.queries.filter((calls) => calls.some(([method]) => method === "limit"));
    expect(lists).toHaveLength(3);
    for (const calls of lists) {
      expect(calls).toContainEqual(["eq", "incomplete", false]);
      expect(calls).toContainEqual(["not", "score", "is", null]);
      expect(calls).toContainEqual(["eq", "industry", "Finance"]);
      expect(
        calls.findIndex(([method, column]) => method === "eq" && column === "industry"),
      ).toBeLessThan(calls.findIndex(([method]) => method === "limit"));
    }
  });
  it("queries NULL for Uncategorized and adds no industry condition for All", async () => {
    await readLeaderboard("Uncategorized");
    expect(
      state.queries
        .filter((calls) => calls.some(([method]) => method === "limit"))
        .every((calls) =>
          calls.some(
            ([method, column, value]) => method === "is" && column === "industry" && value === null,
          ),
        ),
    ).toBe(true);
    state.queries = [];
    await readLeaderboard("all");
    expect(state.queries.flat().some(([, column]) => column === "industry")).toBe(false);
  });
  it("reads all pages for global averages even while the lists have a filter", async () => {
    state.pages = [
      Array.from({ length: 500 }, () => ({ industry: "Finance", score: 20, incomplete: false })),
      [{ industry: null, score: 40, incomplete: false }],
    ];
    const board = await readLeaderboard("Finance");
    expect(board.industryAverages).toEqual([
      { industry: "Finance", average: 20, count: 500 },
      { industry: "Uncategorized", average: 40, count: 1 },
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
            baseWeight: 40,
            usedWeight: 40,
            score: 10,
            noData: false,
            explanation: "",
            signals: [],
          },
          {
            key: "hygiene",
            name: "Email & web hygiene",
            baseWeight: 15,
            usedWeight: 15,
            score: 5,
            noData: false,
            explanation: "",
            signals: [],
          },
          {
            key: "agentic",
            name: "Agentic readiness",
            baseWeight: 10,
            usedWeight: 10,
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
            baseWeight: 40,
            usedWeight: 40,
            score: 8,
            noData: false,
            explanation: "",
            signals: [],
          },
        ],
      },
    };
    state.limitByTable["lookups"] = [pendingRow, cleanRow];
    const board = await readLeaderboard("all");
    expect(board.leastCooked.map((r) => r.domain)).toEqual(["clean.test"]);
    const recentPending = board.recent.find((r) => r.domain === "pending.test");
    expect(recentPending?.reviewPending).toBe(true);
    expect(recentPending?.thinEvidence).toBe(true);
  });
});
