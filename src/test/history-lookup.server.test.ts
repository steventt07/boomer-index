import { afterEach, describe, expect, it, vi } from "vitest";
import { runLookup } from "@/lib/boomer.server";
import { CURRENT_METHOD_VERSION } from "@/lib/history";

const mock = vi.hoisted(() => ({
  historyWrite: vi.fn(async (_row: unknown, _options?: unknown): Promise<{ error: unknown }> => ({
    error: null,
  })),
  lookupWrite: vi.fn(async (_row: unknown) => ({ error: null })),
  cached: false,
  tasks: [] as Promise<unknown>[],
}));
vi.mock("@tanstack/react-start/server", () => ({
  getRequest: () => ({ waitUntil: (task: Promise<unknown>) => mock.tasks.push(task) }),
}));
vi.mock("@/lib/official-records.server", () => ({
  fetchOfficialRecords: async () => ({}),
  fetchGithubReleases: async () => null,
}));
vi.mock("@/lib/daily-hacks.server", () => ({ findHibpBreachesForDomain: async () => [] }));
vi.mock("@/integrations/supabase/client.server", () => ({
  supabaseAdmin: {
    from: (table: string) => {
      const chain = {
        select: () => chain,
        eq: () => chain,
        gte: () => chain,
        maybeSingle: async () => ({
          data: mock.cached && table === "lookups" ? { result: { score: 40, metrics: [] } } : null,
          error: null,
        }),
        upsert: (row: unknown, options?: unknown) =>
          table === "score_history" ? mock.historyWrite(row, options) : mock.lookupWrite(row),
      };
      return chain;
    },
  },
}));

afterEach(async () => {
  await Promise.all(mock.tasks);
  mock.tasks = [];
  mock.cached = false;
  vi.clearAllMocks();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

function stubExistingResearch() {
  vi.stubEnv("CONTEXT_DEV_API_KEY", "test-placeholder");
  vi.stubGlobal(
    "fetch",
    vi.fn(
      async (url: string | URL | Request) =>
        new Response(
          JSON.stringify(
            String(url).endsWith("/brand/retrieve")
              ? { brand: { domain: "a.test", title: "A" } }
              : String(url).endsWith("/web/answers")
                ? {
                    json_content: {
                      security_program: { trust_page_url: "https://a.test/security" },
                    },
                  }
                : { data: [] },
          ),
          { status: 200 },
        ),
    ),
  );
}

describe("fresh lookup history integration", () => {
  it("returns the computed score even when its background history write fails", async () => {
    stubExistingResearch();
    mock.historyWrite.mockResolvedValueOnce({ error: { message: "private database details" } });
    const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const response = await runLookup("a.test", "test", { forceFresh: true, queueJob: true });
    await Promise.all(mock.tasks);
    // Stubbed 200 { data: [] } completes Agentic checks with nothing found (100), and Rate of change
    // is unknown (100). Reweighted over Security 24 + Rate of change 20 + Agentic 8 = 52:
    // (24*27 + 20*100 + 8*100) / 52 = 66.3 -> 66.
    expect(response.ok && response.result.score).toBe(66);
    expect(response.ok && response.result.methodVersion).toBe(CURRENT_METHOD_VERSION);
    expect(mock.lookupWrite).toHaveBeenCalledWith(
      expect.objectContaining({
        domain: "a.test",
        result: expect.objectContaining({ methodVersion: CURRENT_METHOD_VERSION }),
      }),
    );
    expect(mock.historyWrite).toHaveBeenCalledWith(
      expect.objectContaining({
        domain: "a.test",
        score: 66,
        source: "scored",
        method_version: CURRENT_METHOD_VERSION,
        restated: false,
      }),
      { onConflict: "domain,snapshot_date" },
    );
    expect(log).toHaveBeenCalledWith(
      "Score history recording failed; lookup result is unaffected.",
    );
    expect(mock.tasks).toHaveLength(1);
  });
  it("does not await a slow history write and retains it through request waitUntil", async () => {
    stubExistingResearch();
    let finish: ((value: { error: unknown }) => void) | undefined;
    mock.historyWrite.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    const response = await runLookup("a.test", "test", { forceFresh: true, queueJob: true });
    expect(response.ok).toBe(true);
    expect(mock.tasks).toHaveLength(1);
    // Let the already-started task reach the mocked database call.
    await vi.waitFor(() => expect(finish).toBeDefined());
    finish?.({ error: null });
    await Promise.all(mock.tasks);
  });
  it("does not record cache hits or add research calls", async () => {
    vi.stubEnv("CONTEXT_DEV_API_KEY", "test-placeholder");
    mock.cached = true;
    const fetchMock = vi.fn(() => {
      throw new Error("No fresh research allowed");
    });
    vi.stubGlobal("fetch", fetchMock);
    const response = await runLookup("a.test", "test");
    expect(response.ok && response.result.cached).toBe(true);
    expect(mock.historyWrite).not.toHaveBeenCalled();
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
