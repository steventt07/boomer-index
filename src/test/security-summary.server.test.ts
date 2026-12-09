import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FORTUNE_500 } from "@/lib/fortune500";
import type { BoomerResult } from "@/lib/scoring";

const mock = vi.hoisted(() => ({
  lookups: [] as Array<{
    domain: string;
    incomplete: boolean;
    score: number | null;
    result: BoomerResult;
  }>,
  inBatchSizes: [] as number[],
  cachedSummary: null as { fingerprint: string; summary: unknown } | null,
}));

vi.mock("@lovable.dev/ai-gateway", () => ({
  streamResponse: vi.fn(),
}));

vi.mock("@/integrations/supabase/client.server", () => ({
  supabaseAdmin: {
    from: (table: string) => {
      let inDomains: string[] | null = null;
      const chain = {
        select: () => chain,
        in: (column: string, values: string[]) => {
          if (column === "domain") {
            inDomains = values;
            mock.inBatchSizes.push(values.length);
          }
          return chain;
        },
        eq: () => chain,
        not: () => chain,
        maybeSingle: () =>
          Promise.resolve({
            data: table === "ai_summaries" ? mock.cachedSummary : null,
            error: null,
          }),
        then: <T = unknown>(resolve: (value: { data: unknown[]; error: null }) => T) => {
          const rows = inDomains
            ? mock.lookups.filter((row) => inDomains!.includes(row.domain))
            : mock.lookups;
          return Promise.resolve({ data: rows, error: null }).then(resolve);
        },
      };
      return chain;
    },
  },
}));

import { readSecuritySummary } from "@/lib/security-summary.server";

beforeEach(() => {
  mock.inBatchSizes = [];
  mock.cachedSummary = null;
  mock.lookups = [
    {
      domain: FORTUNE_500[0]!.domain,
      incomplete: false,
      score: 30,
      result: {
        company: { name: FORTUNE_500[0]!.company, domain: FORTUNE_500[0]!.domain, logo: null },
        industry: "Tech/Software",
        score: 30,
        incomplete: false,
        metrics: [
          {
            key: "security",
            name: "Security posture",
            baseWeight: 60,
            usedWeight: 100,
            score: 30,
            noData: false,
            explanation: "",
            signals: [{ text: "Public trust page", sourceUrl: "https://amazon.com/trust" }],
          },
        ],
        missingMetrics: [],
        researchedAt: "2026-12-05T00:00:00Z",
        cached: false,
      },
    },
  ];
});

afterEach(() => {
  vi.clearAllMocks();
});

describe("security-summary.server batching", () => {
  it("loads Fortune 500 lookups in chunks <= 200", async () => {
    const state = await readSecuritySummary();
    expect(mock.inBatchSizes).toEqual([200, 200, 100]);
    expect(state.companyCount).toBe(1);
    expect(state.stale).toBe(true);
    expect(state.summary).toBeNull();
  });
});
