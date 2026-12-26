import { afterEach, describe, expect, it, vi } from "vitest";
import { runLookup } from "@/lib/boomer.server";
import { CURRENT_METHOD_VERSION } from "@/lib/history";
import { readCachedLookup } from "@/lib/leaderboard.server";

const { upsert, maybeSingle, from } = vi.hoisted(() => {
  const upsert = vi.fn(async (_row: unknown) => ({ error: null }));
  const maybeSingle = vi.fn(async (): Promise<{ data: unknown; error: null }> => ({
    data: null,
    error: null,
  }));
  const chain = {
    select: vi.fn(() => chain),
    eq: vi.fn(() => chain),
    gte: vi.fn(() => chain),
    ilike: vi.fn(() => chain),
    limit: vi.fn(() => chain),
    maybeSingle,
    upsert,
  };
  return {
    upsert,
    maybeSingle,
    from: vi.fn((table: string) => {
      if (table !== "feed_state") return chain;
      const clock = {
        select: () => clock,
        eq: () => clock,
        maybeSingle: async () => ({
          data: { last_ingest_at: new Date(Date.now() - 60000).toISOString() },
          error: null,
        }),
      };
      return clock;
    }),
  };
});
vi.mock("@/integrations/supabase/client.server", () => ({
  supabaseAdmin: {
    rpc: async () => ({ data: true, error: null }),
    from,
  },
}));
vi.mock("@/lib/history.server", () => ({ recordScoreHistoryInBackground: vi.fn() }));
vi.mock("@/lib/official-records.server", () => ({
  fetchOfficialRecords: vi.fn(async () => ({})),
  fetchGithubReleases: vi.fn(async () => null),
}));

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.clearAllMocks();
});

describe("industry lookup persistence", () => {
  it.each([
    {
      industries: {
        eic: [{ industry: "Technology", subindustry: "Software (B2B)" }, { industry: "Finance" }],
      },
      expected: "Tech/Software",
      raw: '[{"industry":"Technology","subindustry":"Software (B2B)"},{"industry":"Finance"}]',
    },
    { industries: { eic: [] }, expected: null, raw: "[]" },
    { industries: null, expected: null, raw: null },
    { industries: undefined, expected: null, raw: null },
  ])("stores industry and check date for $industries", async ({ industries, expected, raw }) => {
    vi.stubEnv("CONTEXT_DEV_API_KEY", "unit-test-only");
    const fetchMock = vi.fn(async (url: string | URL | Request) => {
      const path = String(url);
      const body = path.endsWith("/brand/retrieve")
        ? { brand: { domain: "linear.app", title: "Linear", industries } }
        : path.endsWith("/web/answers")
          ? {
              json_content: { security_program: { trust_page_url: "https://linear.app/security" } },
            }
          : { data: [] };
      return new Response(JSON.stringify(body), { status: 200 });
    });
    vi.stubGlobal("fetch", fetchMock);
    const response = await runLookup("linear.app", "test", { forceFresh: true, queueJob: true });
    expect(response.ok).toBe(true);
    if (!response.ok) throw new Error("Expected successful lookup");
    expect(response.result.industry).toBe(expected);
    // Whole operating penalty 45 and an unreviewed AI component at 50.
    expect(response.result.score).toBe(46.666667);
    expect(response.result.methodVersion).toBe(CURRENT_METHOD_VERSION);
    expect(response.result).not.toHaveProperty("_trial");
    expect(response.result).not.toHaveProperty("reportRevisions");
    expect(response.result).toHaveProperty("incidentWatch");
    expect(upsert.mock.calls.at(-1)?.[0]).toHaveProperty("result._trial.latest.baseline", 27);
    expect(upsert.mock.calls.at(-1)?.[0]).toHaveProperty("result._trial.latest.score", 27);
    expect(upsert).toHaveBeenLastCalledWith(
      expect.objectContaining({
        industry: expected,
        industry_raw: raw,
        industry_checked_at: expect.any(String),
        score: 47,
        result: expect.objectContaining({
          industry: expected,
          score: 46.666667,
          rawScore: 46.666667,
        }),
      }),
    );
    const row: unknown = upsert.mock.calls.at(-1)?.[0];
    if (!row || typeof row !== "object" || !("industry_checked_at" in row))
      throw new Error("Missing check date");
    expect(Number.isFinite(Date.parse(String(row.industry_checked_at)))).toBe(true);
    expect(
      fetchMock.mock.calls.filter(([url]) => String(url).endsWith("/brand/retrieve")),
    ).toHaveLength(1);
  });

  it("returns saved industry and defaults legacy cached results to null without fetching", async () => {
    vi.stubEnv("CONTEXT_DEV_API_KEY", "unit-test-only");
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    for (const fields of [{ score: 42, industry: "Finance" }, { score: 42 }]) {
      const result = {
        ...fields,
        company: { name: "Linear", domain: "linear.app", logo: null },
        metrics: [],
      };
      maybeSingle.mockResolvedValueOnce({ data: { result }, error: null });
      const lookup = await runLookup("linear.app", "test");
      expect(lookup.ok && lookup.result.industry).toBe(
        "industry" in result ? result.industry : null,
      );
      maybeSingle.mockResolvedValueOnce({ data: { result }, error: null });
      const cached = await readCachedLookup("linear.app");
      expect(cached.ok && cached.result.industry).toBe(
        "industry" in result ? result.industry : null,
      );
    }
    expect(fetchMock).not.toHaveBeenCalled();
    expect(upsert).not.toHaveBeenCalled();
  });
});
