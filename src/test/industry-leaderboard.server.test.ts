import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({ queries: [] as Array<Array<[string, ...unknown[]]>>, pages: [] as unknown[][] }));
vi.mock("@/integrations/supabase/client.server", () => ({
  supabaseAdmin: {
    from: (table: string) => {
      const calls: Array<[string, ...unknown[]]> = [["from", table]];
      state.queries.push(calls);
      const query = {
        select: (columns: string) => { calls.push(["select", columns]); return query; },
        eq: (column: string, value: unknown) => { calls.push(["eq", column, value]); return query; },
        is: (column: string, value: unknown) => { calls.push(["is", column, value]); return query; },
        not: (column: string, operator: string, value: unknown) => { calls.push(["not", column, operator, value]); return query; },
        order: (column: string, options?: unknown) => { calls.push(["order", column, options]); return query; },
        limit: (limit: number) => { calls.push(["limit", limit]); return Promise.resolve({ data: [], error: null }); },
        range: (from: number, to: number) => { calls.push(["range", from, to]); return Promise.resolve({ data: state.pages.shift() ?? [], error: null }); },
      };
      return query;
    },
  },
}));
import { readLeaderboard } from "@/lib/leaderboard.server";

beforeEach(() => { state.queries = []; state.pages = []; });

describe("industry leaderboard query", () => {
  it("filters all three lists before taking ten and excludes incomplete scores from recent too", async () => {
    await readLeaderboard("Finance");
    const lists = state.queries.filter((calls) => calls.some(([method]) => method === "limit"));
    expect(lists).toHaveLength(3);
    for (const calls of lists) {
      expect(calls).toContainEqual(["eq", "incomplete", false]);
      expect(calls).toContainEqual(["not", "score", "is", null]);
      expect(calls).toContainEqual(["eq", "industry", "Finance"]);
      expect(calls.findIndex(([method, column]) => method === "eq" && column === "industry")).toBeLessThan(calls.findIndex(([method]) => method === "limit"));
    }
  });
  it("queries NULL for Uncategorized and adds no industry condition for All", async () => {
    await readLeaderboard("Uncategorized");
    expect(state.queries.filter((calls) => calls.some(([method]) => method === "limit")).every((calls) => calls.some(([method, column, value]) => method === "is" && column === "industry" && value === null))).toBe(true);
    state.queries = [];
    await readLeaderboard("all");
    expect(state.queries.flat().some(([, column]) => column === "industry")).toBe(false);
  });
  it("reads all pages for global averages even while the lists have a filter", async () => {
    state.pages = [Array.from({ length: 500 }, () => ({ industry: "Finance", score: 20, incomplete: false })), [{ industry: null, score: 40, incomplete: false }]];
    const board = await readLeaderboard("Finance");
    expect(board.industryAverages).toEqual([{ industry: "Finance", average: 20, count: 500 }, { industry: "Uncategorized", average: 40, count: 1 }]);
    expect(board.industries).toEqual(["Finance", "Uncategorized"]);
    expect(state.queries.flat()).toContainEqual(["range", 500, 999]);
  });
});