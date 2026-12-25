import { afterEach, describe, expect, it, vi } from "vitest";
import { Route } from "@/routes/api/public/jobs/drain-score-queue";

const jobs = vi.hoisted(() => ({
  auth: vi.fn(async (_request: Request): Promise<Response | null> => null),
  forgetAddresses: vi.fn(async () => {}),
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
vi.mock("@tanstack/react-router", () => ({ createFileRoute: () => (config: unknown) => config }));
vi.mock("@/integrations/supabase/cron-auth", () => ({ authenticateCronRequest: jobs.auth }));
vi.mock("@/lib/address-retention.server", () => ({ forgetOldAddresses: jobs.forgetAddresses }));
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
    expect(jobs.drain).toHaveBeenCalledWith({ afterDrain: expect.any(Function) });
    expect(jobs.backfill).toHaveBeenCalledWith(25);
    expect(jobs.syncMonitors).toHaveBeenCalledOnce();
    expect(jobs.snapshot).toHaveBeenCalledOnce();
    expect(jobs.snapshot.mock.invocationCallOrder[0]).toBeGreaterThan(
      jobs.logos.mock.invocationCallOrder[0] ?? 0,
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
    expect(jobs.forgetAddresses).toHaveBeenCalledOnce();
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
    expect(jobs.backfill).toHaveBeenCalledWith(25);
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
    expect(jobs.forgetAddresses).toHaveBeenCalledOnce();
    expect(jobs.backfill).not.toHaveBeenCalled();
    expect(jobs.logos).not.toHaveBeenCalled();
    expect(jobs.syncMonitors).not.toHaveBeenCalled();
    expect(jobs.snapshot).not.toHaveBeenCalled();
  });
  it("rejects untrusted callers before any paid work", async () => {
    jobs.auth.mockResolvedValueOnce(new Response("Unauthorized", { status: 401 }));
    const response = await handler({
      request: new Request("http://localhost/api/public/jobs/drain-score-queue", {
        method: "POST",
      }),
    });
    expect(response.status).toBe(401);
    expect(jobs.forgetAddresses).not.toHaveBeenCalled();
    expect(jobs.drain).not.toHaveBeenCalled();
    expect(jobs.backfill).not.toHaveBeenCalled();
    expect(jobs.syncMonitors).not.toHaveBeenCalled();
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
