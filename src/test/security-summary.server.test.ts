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
  readError: false,
  writeError: false,
  leased: true,
  stream: vi.fn(),
  save: vi.fn(),
  cachedSummary: null as { fingerprint: string; summary: unknown } | null,
}));

vi.mock("@lovable.dev/ai-gateway", () => ({
  streamResponse: mock.stream,
}));

vi.mock("@/integrations/supabase/client.server", () => ({
  supabaseAdmin: {
    rpc: async () => ({ data: mock.leased, error: null }),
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
        upsert: async (payload: { fingerprint: string; summary: unknown }) => {
          mock.save(payload);
          if (mock.writeError) return { error: "failed" };
          mock.cachedSummary = payload;
          return { error: null };
        },
        maybeSingle: () =>
          Promise.resolve({
            data: table === "ai_summaries" ? mock.cachedSummary : null,
            error: mock.readError ? "unavailable" : null,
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

import { readSecuritySummary, generateSecuritySummary } from "@/lib/security-summary.server";

beforeEach(() => {
  mock.readError = false;
  mock.writeError = false;
  mock.leased = true;
  mock.stream.mockClear();
  mock.save.mockClear();
  mock.stream.mockResolvedValue([
    {
      type: "response.output_text.delta",
      delta: JSON.stringify({
        headline: "Program signals",
        themes: [
          {
            title: "Trust",
            summary: "Documentation",
            sources: ["https://amazon.com/trust", "https://invented.example"],
          },
        ],
      }),
    },
  ]);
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

describe("summary cache and user-initiated generation", () => {
  it("shares concurrent clicks, strips invented URLs and invalidates corrected text and URLs", async () => {
    await readSecuritySummary();
    expect(mock.stream).not.toHaveBeenCalled();
    const [a, b] = await Promise.all([generateSecuritySummary(), generateSecuritySummary()]);
    expect(a).toEqual(b);
    expect(a.summary?.themes[0]?.sources).toEqual(["https://amazon.com/trust"]);
    expect(mock.stream).toHaveBeenCalledOnce();
    expect(mock.save).toHaveBeenCalledOnce();
    expect((await readSecuritySummary()).stale).toBe(false);
    await generateSecuritySummary();
    expect(mock.stream).toHaveBeenCalledOnce();
    const signal = mock.lookups[0]!.result.metrics[0]!.signals[0]!;
    const previous = signal.text;
    signal.text = "Correction";
    expect((await readSecuritySummary()).stale).toBe(true);
    signal.text = previous;
    signal.sourceUrl = "https://amazon.com/new-source";
    expect((await readSecuritySummary()).stale).toBe(true);
    expect(mock.stream).toHaveBeenCalledOnce();
  });
  it("does not generate on a failed cache read or when another worker holds the lease", async () => {
    mock.readError = true;
    await expect(readSecuritySummary()).rejects.toThrow(/cache is unavailable/);
    await expect(generateSecuritySummary()).rejects.toThrow(/cache is unavailable/);
    mock.readError = false;
    mock.leased = false;
    await expect(generateSecuritySummary()).rejects.toThrow(/being prepared/);
    expect(mock.stream).not.toHaveBeenCalled();
  });
  it("exposes storage failure instead of claiming a successful refresh", async () => {
    mock.writeError = true;
    await expect(generateSecuritySummary()).rejects.toThrow(/could not be saved/);
    expect((await readSecuritySummary()).stale).toBe(true);
  });
});
