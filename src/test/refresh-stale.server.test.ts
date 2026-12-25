import { afterEach, describe, expect, it, vi } from "vitest";
import { runLookup } from "@/lib/boomer.server";
import type { HibpBreachRecord } from "@/lib/daily-hacks";
import { findHibpBreachesForDomain } from "@/lib/daily-hacks.server";
import { CURRENT_METHOD_VERSION } from "@/lib/history";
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
  probeSdkDocsForDomain: vi.fn(async () => null),
}));
vi.mock("@/lib/security-registries.server", () => ({
  fetchSecurityOfficialRecords: vi.fn(async () => null),
}));
vi.mock("@/lib/daily-hacks.server", () => ({
  findHibpBreachesForDomain: vi.fn(async (): Promise<HibpBreachRecord[]> => []),
}));
vi.mock("@/lib/history.server", () => ({
  recordScoreHistoryInBackground: vi.fn(),
}));

vi.mock("@/integrations/supabase/client.server", () => ({
  supabaseAdmin: {
    rpc: async () => ({ data: true, error: null }),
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
  it(`keeps cached result without spending credits or quota when methodVersion is already ${CURRENT_METHOD_VERSION}`, async () => {
    vi.stubEnv("CONTEXT_DEV_API_KEY", "test-key");
    vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "test-database-only");
    const fetchMock = vi.fn(() => {
      throw new Error(`Should not fetch for current ${CURRENT_METHOD_VERSION} cache`);
    });
    vi.stubGlobal("fetch", fetchMock);

    state.cachedResult = {
      company: { name: "Acme", domain: "acme.test", logo: null },
      industry: "Tech/Cloud",
      score: 22,
      incomplete: false,
      methodVersion: CURRENT_METHOD_VERSION,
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

  it(`bypasses stale cache, enforces lookup_log rate limits, and saves ${CURRENT_METHOD_VERSION} when cached method is older`, async () => {
    vi.stubEnv("CONTEXT_DEV_API_KEY", "test-key");
    vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "test-database-only");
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
    expect(res.result.methodVersion).toBe(CURRENT_METHOD_VERSION);
    expect(state.logInsertCount).toBe(1);
    expect(fetchMock).toHaveBeenCalled();
    expect(state.lookupUpserts).toHaveLength(1);
  });

  it("scores a verified high impact incident with controls and retires the old floor", async () => {
    vi.stubEnv("CONTEXT_DEV_API_KEY", "test-key");
    vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "test-database-only");
    vi.mocked(findHibpBreachesForDomain).mockResolvedValueOnce([
      {
        name: "Acme2026",
        title: "Acme",
        domain: "acme.test",
        breachDate: new Date().toISOString().slice(0, 10),
        addedDate: new Date().toISOString().slice(0, 10),
        pwnCount: 2_500_000,
        dataClasses: ["Email addresses", "Passwords"],
        sourceUrl: "https://haveibeenpwned.com/PwnedWebsites#Acme2026",
      },
    ]);
    vi.stubGlobal(
      "fetch",
      vi.fn(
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
      ),
    );

    const res = await runLookup("acme.test", "1.2.3.4", { forceFresh: true, queueJob: true });
    expect(res.ok).toBe(true);
    if (!res.ok) throw new Error("Expected lookup result");
    expect(res.result.score).toBeGreaterThanOrEqual(54);
    expect(res.result.confirmedIncident).toBe(true);
    expect(res.result.autoCookedReason).toBeUndefined();
    expect(res.result.metrics.find((m) => m.key === "security")?.breachFloor).toBeUndefined();
    expect(
      res.result.metrics
        .find((m) => m.key === "security")
        ?.signals.some((s) => s.sourceUrl.includes("haveibeenpwned.com")),
    ).toBe(true);
  });
});
