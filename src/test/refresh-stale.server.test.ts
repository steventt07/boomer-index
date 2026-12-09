import { afterEach, describe, expect, it, vi } from "vitest";
import { runLookup } from "@/lib/boomer.server";
import type { BoomerResult } from "@/lib/scoring";

const state = vi.hoisted(() => ({
  cachedResult: null as Partial<BoomerResult> | null,
  logInsertCount: 0,
  lookupUpserts: [] as Array<Record<string, unknown>>,
}));

vi.mock("@/lib/official-records.server", () => ({
  fetchOfficialRecords: vi.fn(async () => ({})),
  fetchGithubReleases: vi.fn(async () => null),
}));
vi.mock("@/lib/agentic-registries.server", () => ({
  fetchAgenticOfficialRecords: vi.fn(async () => null),
}));
vi.mock("@/lib/security-registries.server", () => ({
  fetchSecurityOfficialRecords: vi.fn(async () => null),
}));
vi.mock("@/lib/history.server", () => ({
  recordScoreHistoryInBackground: vi.fn(),
}));

vi.mock("@/integrations/supabase/client.server", () => ({
  supabaseAdmin: {
    from: (table: string) => {
      const chain = {
        select: () => chain,
        eq: () => chain,
        gte: () => chain,
        ilike: () => chain,
        limit: () => chain,
        maybeSingle: async () => ({
          data:
            table === "lookups" && state.cachedResult
              ? { result: state.cachedResult, created_at: "2026-12-07T00:00:00Z" }
              : null,
          error: null,
        }),
        insert: async () => {
          if (table === "lookup_log") state.logInsertCount += 1;
          return { error: null };
        },
        upsert: async (row: Record<string, unknown>) => {
          if (table === "lookups") state.lookupUpserts.push(row);
          return { error: null };
        },
        update: () => chain,
        then: <T = unknown>(resolve: (v: { count: number; error: null }) => T) =>
          Promise.resolve({ count: 0, error: null }).then(resolve),
      };
      return chain;
    },
  },
}));

afterEach(() => {
  state.cachedResult = null;
  state.logInsertCount = 0;
  state.lookupUpserts = [];
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.clearAllMocks();
});

describe("runLookup with refreshStale", () => {
  it("keeps cached result without spending credits or quota when methodVersion is already v5-breach-floor", async () => {
    vi.stubEnv("CONTEXT_DEV_API_KEY", "test-key");
    const fetchMock = vi.fn(() => {
      throw new Error("Should not fetch for current v5-breach-floor cache");
    });
    vi.stubGlobal("fetch", fetchMock);

    state.cachedResult = {
      company: { name: "Acme", domain: "acme.test", logo: null },
      industry: "Tech/Cloud",
      score: 22,
      incomplete: false,
      methodVersion: "v5-breach-floor",
      researchedAt: "2026-12-08T00:00:00Z",
      metrics: [],
      missingMetrics: [],
      cached: false,
    };

    const res = await runLookup("acme.test", "1.2.3.4", { refreshStale: true });
    expect(res.ok).toBe(true);
    if (!res.ok) throw new Error("Expected cache hit");
    expect(res.result.cached).toBe(true);
    expect(res.result.score).toBe(22);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(state.logInsertCount).toBe(0);
  });

  it("bypasses stale cache, enforces lookup_log rate limits, and saves v5-breach-floor when cached method is older", async () => {
    vi.stubEnv("CONTEXT_DEV_API_KEY", "test-key");
    const fetchMock = vi.fn(
      async (url: string | URL | Request) =>
        new Response(
          JSON.stringify(
            String(url).endsWith("/brand/retrieve")
              ? { brand: { domain: "acme.test", title: "Acme" } }
              : String(url).endsWith("/web/answers")
                ? {
                    json_content: {
                      security_program: { trust_page_url: "https://acme.test/security" },
                    },
                  }
                : { data: [] },
          ),
          { status: 200 },
        ),
    );
    vi.stubGlobal("fetch", fetchMock);

    state.cachedResult = {
      company: { name: "Acme", domain: "acme.test", logo: null },
      industry: "Tech/Cloud",
      score: 40,
      incomplete: false,
      methodVersion: "v3-csaf",
      researchedAt: "2026-12-05T00:00:00Z",
      metrics: [],
      missingMetrics: [],
      cached: false,
    };

    const res = await runLookup("acme.test", "1.2.3.4", { refreshStale: true });
    expect(res.ok).toBe(true);
    if (!res.ok) throw new Error("Expected fresh lookup");
    expect(res.result.cached).toBe(false);
    expect(res.result.methodVersion).toBe("v5-breach-floor");
    expect(state.logInsertCount).toBe(1);
    expect(fetchMock).toHaveBeenCalled();
    expect(state.lookupUpserts).toHaveLength(1);
  });
});
