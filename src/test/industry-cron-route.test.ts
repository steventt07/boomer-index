import { afterEach, describe, expect, it, vi } from "vitest";
import { Route } from "@/routes/api/public/jobs/drain-score-queue";

const jobs = vi.hoisted(() => ({
  projection: vi.fn(async () => {}),
  diagnostics: vi.fn(async () => ({ ok: true, queue: { stuckRunning: 3 } })),
  cleanup: vi.fn(async () => "cleared"),
  auth: vi.fn(async (_request: Request): Promise<Response | null> => null),
  backfill: vi.fn(async (_limit: number) => ({
    checked: 25,
    categorized: 22,
    uncategorized: 2,
    failed: 1,
  })),
  drain: vi.fn(async (options?: { afterDrain?: () => Promise<void> }) => {
    await options?.afterDrain?.();
    return { drained: 0, reason: "queue_empty" };
  }),
  ensureBackfill: vi.fn(async (): Promise<{ ran: boolean; result?: unknown; reason?: string }> => ({
    ran: false,
    reason: "already_completed",
  })),
  logos: vi.fn(async (_limit: number) => 0),
  syncMonitors: vi.fn(async () => ({ ok: true, reason: "synced" })),
  snapshot: vi.fn(async () => ({ inserted: 0, skipped: 0, ran: false })),
  repairRestated: vi.fn(async () => ({ updated: 0, ran: false })),
}));
vi.mock("@/lib/analysis-maintenance.server", () => ({
  maintainAnalysisProjection: jobs.projection,
}));
vi.mock("@/lib/job-status.server", () => ({ readJobStatus: jobs.diagnostics }));
vi.mock("@/lib/address-retention.server", () => ({ forgetOldAddresses: jobs.cleanup }));
vi.mock("@tanstack/react-router", () => ({ createFileRoute: () => (config: unknown) => config }));
vi.mock("@/integrations/supabase/cron-auth", () => ({ authenticateCronRequest: jobs.auth }));
vi.mock("@/lib/backfill.server", () => ({ ensureBackfillRequeueOnce: jobs.ensureBackfill }));
vi.mock("@/lib/feeds.server", () => ({ drainScoreQueue: jobs.drain }));
vi.mock("@/lib/logos.server", () => ({ fillMissingLogos: jobs.logos }));
vi.mock("@/lib/monitors.server", () => ({ syncPageMonitors: jobs.syncMonitors }));
vi.mock("@/lib/history.server", () => ({
  runDailyHistorySnapshot: jobs.snapshot,
  repairHistoryRestatementsOnce: jobs.repairRestated,
}));
vi.mock("@/lib/industry-backfill.server", () => ({
  backfillIndustries: jobs.backfill,
  emptyIndustryCounts: () => ({ checked: 0, categorized: 0, uncategorized: 0, failed: 0 }),
}));
const handler = (
  Route as unknown as {
    server: { handlers: { POST: (arg: { request: Request }) => Promise<Response> } };
  }
).server.handlers.POST;
afterEach(() => {
  vi.clearAllMocks();
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

describe("industry backfill scheduled callback", () => {
  it("runs a 25-row backfill after draining and returns all four counts", async () => {
    const response = await handler({
      request: new Request("http://localhost/api/public/jobs/drain-score-queue", {
        method: "POST",
      }),
    });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      ok: true,
      summary: { drained: 0, reason: "queue_empty" },
      logos: 0,
      checked: 25,
      categorized: 22,
      uncategorized: 2,
      failed: 1,
    });
    expect(jobs.drain).toHaveBeenCalledWith({
      deadline: expect.any(Number),
      afterDrain: expect.any(Function),
    });
    expect(jobs.cleanup).toHaveBeenCalledOnce();
    expect(jobs.projection).toHaveBeenCalledOnce();
    expect(jobs.backfill).toHaveBeenCalledWith(25, expect.any(Number));
    expect(jobs.syncMonitors).toHaveBeenCalledOnce();
    expect(jobs.snapshot).toHaveBeenCalledOnce();
    expect(jobs.snapshot.mock.invocationCallOrder[0]).toBeLessThan(
      jobs.drain.mock.invocationCallOrder[0] ?? 0,
    );
  });
  it("runs one-time priority backfill requeue before draining when migration is ready", async () => {
    const backfillResult = { ok: true, total: 688 };
    jobs.ensureBackfill.mockResolvedValueOnce({ ran: true, result: backfillResult });
    const response = await handler({
      request: new Request("http://localhost/api/public/jobs/drain-score-queue", {
        method: "POST",
      }),
    });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      ok: true,
      backfillRequeue: backfillResult,
      summary: { drained: 0, reason: "backfill_requeued" },
      logos: 0,
      checked: 0,
      categorized: 0,
      uncategorized: 0,
      failed: 0,
    });
    expect(jobs.drain).not.toHaveBeenCalled();
    expect(jobs.snapshot).toHaveBeenCalledOnce();
  });
  it("runs maintenance after draining companies when spare budget is available", async () => {
    jobs.drain.mockImplementationOnce(async (options?: { afterDrain?: () => Promise<void> }) => {
      await options?.afterDrain?.();
      return { drained: 3, reason: "drained" };
    });
    const response = await handler({
      request: new Request("http://localhost/api/public/jobs/drain-score-queue", {
        method: "POST",
      }),
    });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      ok: true,
      summary: { drained: 3, reason: "drained" },
      logos: 0,
      checked: 25,
      categorized: 22,
      uncategorized: 2,
      failed: 1,
    });
    expect(jobs.backfill).toHaveBeenCalledWith(25, expect.any(Number));
    expect(jobs.syncMonitors).toHaveBeenCalledOnce();
    expect(jobs.snapshot).toHaveBeenCalledOnce();
  });
  it("skips secondary maintenance when drainScoreQueue does not invoke afterDrain (busy lease or low budget)", async () => {
    jobs.drain.mockResolvedValueOnce({ drained: 1, reason: "drained" });
    const response = await handler({
      request: new Request("http://localhost/api/public/jobs/drain-score-queue", {
        method: "POST",
      }),
    });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      ok: true,
      summary: { drained: 1, reason: "drained" },
      logos: 0,
      checked: 0,
      categorized: 0,
      uncategorized: 0,
      failed: 0,
    });
    expect(jobs.backfill).not.toHaveBeenCalled();
    expect(jobs.logos).not.toHaveBeenCalled();
    expect(jobs.syncMonitors).not.toHaveBeenCalled();
    expect(jobs.projection).not.toHaveBeenCalled();
    expect(jobs.snapshot).toHaveBeenCalledOnce();
    expect(jobs.repairRestated).toHaveBeenCalledOnce();
  });
  it("does not fail the drain or expose private errors if the projection cannot be saved", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
    try {
      jobs.projection.mockRejectedValueOnce(new Error("private input"));
      const response = await handler({
        request: new Request("http://localhost/api/public/jobs/drain-score-queue", {
          method: "POST",
        }),
      });
      expect(response.status).toBe(200);
      expect(await response.json()).toMatchObject({ ok: true });
      expect(jobs.projection).toHaveBeenCalledOnce();
      expect(JSON.stringify(log.mock.calls)).not.toContain("private input");
    } finally {
      log.mockRestore();
    }
  });
  it("rejects untrusted callers before any paid work", async () => {
    jobs.auth.mockResolvedValueOnce(new Response("Unauthorized", { status: 401 }));
    const response = await handler({
      request: new Request("http://localhost/api/public/jobs/drain-score-queue", {
        method: "POST",
      }),
    });
    expect(response.status).toBe(401);
    expect(jobs.drain).not.toHaveBeenCalled();
    expect(jobs.backfill).not.toHaveBeenCalled();
    expect(jobs.syncMonitors).not.toHaveBeenCalled();
    expect(jobs.projection).not.toHaveBeenCalled();
    expect(jobs.snapshot).not.toHaveBeenCalled();
  });
  it("keeps auto-scoring successful when history snapshot fails and never logs the raw error", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
    jobs.snapshot.mockRejectedValueOnce(new Error("private database details"));
    const response = await handler({
      request: new Request("http://localhost/api/public/jobs/drain-score-queue", {
        method: "POST",
      }),
    });
    expect(response.status).toBe(200);
    expect(log).toHaveBeenCalledWith(
      "Daily score history snapshot failed; auto-scoring is unaffected.",
    );
    log.mockRestore();
  });
  it("keeps auto-scoring successful when page monitor sync fails and never logs the raw error", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
    jobs.syncMonitors.mockRejectedValueOnce(new Error("secret monitor details"));
    const response = await handler({
      request: new Request("http://localhost/api/public/jobs/drain-score-queue", {
        method: "POST",
      }),
    });
    expect(response.status).toBe(200);
    expect(log).toHaveBeenCalledWith("Page monitor sync failed; auto-scoring is unaffected.");
    expect(log).not.toHaveBeenCalledWith(expect.stringContaining("secret monitor details"));
    log.mockRestore();
  });
});

describe("private operational checks", () => {
  const request = () => new Request("https://example.test/api/public/jobs/drain-score-queue");
  const get = () =>
    (
      Route as unknown as {
        server: { handlers: { GET: (ctx: { request: Request }) => Promise<Response> } };
      }
    ).server.handlers.GET({ request: request() });
  it("checks the cron credential before reading anything", async () => {
    jobs.auth.mockResolvedValueOnce(new Response(null, { status: 401 }));
    expect((await get()).status).toBe(401);
    expect(jobs.diagnostics).not.toHaveBeenCalled();
  });
  it("returns authenticated data or a redacted failure without caching either", async () => {
    const res = await get();
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toContain("no-store");
    expect(await res.json()).toEqual({ ok: true, queue: { stuckRunning: 3 } });
    jobs.diagnostics.mockRejectedValueOnce(new Error("sensitive database details"));
    const failed = await get();
    expect(failed.status).toBe(503);
    expect(failed.headers.get("cache-control")).toContain("no-store");
    expect(await failed.text()).not.toContain("sensitive");
    expect(jobs.drain).not.toHaveBeenCalled();
  });
  it("runs history before expensive work even with no provider and barely any remaining time", async () => {
    vi.stubEnv("CONTEXT_DEV_API_KEY", undefined);
    vi.useFakeTimers();
    jobs.snapshot.mockImplementationOnce(async () => {
      vi.setSystemTime(Date.now() + 135_000);
      return { inserted: 0, skipped: 0, ran: true };
    });
    await handler({ request: request() });
    expect(jobs.snapshot).toHaveBeenCalledOnce();
    expect(jobs.cleanup).toHaveBeenCalledOnce();
    expect(jobs.backfill).not.toHaveBeenCalled();
    expect(jobs.logos).not.toHaveBeenCalled();
    expect(jobs.syncMonitors).not.toHaveBeenCalled();
    expect(jobs.projection).not.toHaveBeenCalled();
  });
});
