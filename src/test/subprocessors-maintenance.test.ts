import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { maintainPublicFeeds } from "@/lib/feeds.server";

const mocks = vi.hoisted(() => {
  const state = { events: [] as string[] };
  const drain = vi.fn(async () => { state.events.push("subprocessors"); });
  const queue = vi.fn(async (_client: unknown) => { state.events.push("vendors"); });
  const logos = vi.fn(async () => { state.events.push("logos"); });
  const rpc = vi.fn(async (name: string, _input: unknown) => { if (name === "release_job_lease") state.events.push("score_drain_finished"); return { data: true, error: null }; });
  const from = vi.fn((table: string) => {
    const chain = {
      select: vi.fn(() => chain), update: vi.fn(() => chain), eq: vi.fn(() => chain), lt: vi.fn(() => chain), gte: vi.fn(() => chain), order: vi.fn(() => chain), limit: vi.fn(() => chain),
      maybeSingle: vi.fn(async () => ({ data: table === "feed_state" ? { last_ingest_at: new Date().toISOString() } : null, error: null })),
      then: (resolve: (value: unknown) => unknown) => Promise.resolve({ data: [], error: null }).then(resolve),
    }; return chain;
  });
  return { state, drain, queue, logos, rpc, from };
});
vi.mock("@/integrations/supabase/client.server", () => ({ supabaseAdmin: { from: mocks.from, rpc: mocks.rpc } }));
vi.mock("@/lib/subprocessors.server", () => ({ drainSubprocessors: mocks.drain, queueMajorVendors: mocks.queue }));
vi.mock("@/lib/fortune500.server", () => ({ queueFortune500: vi.fn(async () => {}) }));
vi.mock("@/lib/cohorts.server", () => ({ queueCohorts: vi.fn(async () => ({ queued: 0, byCohort: { yc: 0, "ai-labs": 0 } })) }));
vi.mock("@/lib/logos.server", () => ({ fillMissingLogos: mocks.logos, readBrandLogos: vi.fn() }));
vi.mock("@/lib/boomer.server", () => ({ runLookup: vi.fn(), searchPublicNews: vi.fn() }));
beforeEach(() => { vi.stubEnv("CONTEXT_DEV_API_KEY", "unit-test-only"); mocks.state.events = []; vi.spyOn(console, "error").mockImplementation(() => {}); vi.spyOn(console, "info").mockImplementation(() => {}); });
afterEach(() => { vi.unstubAllEnvs(); vi.restoreAllMocks(); vi.clearAllMocks(); });

describe("sub-processor maintenance isolation", () => {
  it("drains and queues vendors after the existing score drain, before existing logo maintenance", async () => {
    expect(await maintainPublicFeeds()).toEqual({ ok: true, ingested: false, drained: 0 });
    expect(mocks.state.events).toEqual(["score_drain_finished", "subprocessors", "vendors", "logos"]);
    expect(mocks.queue).toHaveBeenCalledTimes(1);
  });
  it("cannot break the remaining maintenance when its drain fails", async () => {
    mocks.drain.mockRejectedValueOnce(new Error("private failure"));
    expect(await maintainPublicFeeds()).toEqual({ ok: true, ingested: false, drained: 0 });
    expect(mocks.queue).not.toHaveBeenCalled(); expect(mocks.logos).toHaveBeenCalledTimes(1);
  });
  it("cannot break the remaining maintenance when vendor queueing fails", async () => {
    mocks.queue.mockRejectedValueOnce(new Error("private failure"));
    expect(await maintainPublicFeeds()).toEqual({ ok: true, ingested: false, drained: 0 }); expect(mocks.logos).toHaveBeenCalledTimes(1);
  });
});