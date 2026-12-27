import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { drainScoreQueue } from "@/lib/feeds.server";

const db = vi.hoisted(() => {
  const state = {
    forceBusy: false,
    leases: new Map<string, string>(),
    acquiredLog: [] as Array<{ name: string; seconds: number }>,
    releasedLog: [] as string[],
  };
  const chain: Record<string, unknown> = {
    update: vi.fn(() => chain),
    eq: vi.fn(() => chain),
    lt: vi.fn(() => chain),
    gte: vi.fn(() => chain),
    select: vi.fn(() => chain),
    order: vi.fn(() => chain),
    limit: vi.fn(() => chain),
    maybeSingle: vi.fn(async () => ({ data: null, error: null })),
    then: (resolve: (value: unknown) => unknown) =>
      Promise.resolve({ data: [], error: null }).then(resolve),
  };
  const rpc = vi.fn(async (name: string, args: Record<string, unknown>) => {
    const leaseName = String(args?.["p_name"] ?? "");
    const owner = String(args?.["p_owner"] ?? "");
    if (name === "acquire_job_lease") {
      if (state.forceBusy || state.leases.has(leaseName)) {
        return { data: false, error: null };
      }
      state.leases.set(leaseName, owner);
      state.acquiredLog.push({ name: leaseName, seconds: Number(args?.["p_seconds"] ?? 0) });
      return { data: true, error: null };
    }
    if (name === "release_job_lease") {
      if (state.leases.get(leaseName) === owner) {
        state.leases.delete(leaseName);
      }
      state.releasedLog.push(leaseName);
      return { data: null, error: null };
    }
    return { data: true, error: null };
  });
  return { state, rpc, from: vi.fn(() => chain) };
});
vi.mock("@/integrations/supabase/client.server", () => ({ supabaseAdmin: db }));
beforeEach(() => {
  vi.stubEnv("CONTEXT_DEV_API_KEY", "unit-test-only");
  db.state.forceBusy = false;
  db.state.leases.clear();
  db.state.acquiredLog = [];
  db.state.releasedLog = [];
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.clearAllMocks();
});

describe("scheduled backfill drain lease", () => {
  it("holds score-drain-0 through afterDrain and gates maintenance with score-maintenance", async () => {
    const afterDrain = vi.fn(async () => {
      expect(db.state.leases.has("score-drain-0")).toBe(true);
      expect(db.state.leases.has("score-maintenance")).toBe(true);
    });
    expect(await drainScoreQueue(1, afterDrain)).toEqual({ drained: 0, reason: "queue_empty" });
    expect(afterDrain).toHaveBeenCalledTimes(1);
    expect(db.rpc).toHaveBeenCalledWith(
      "acquire_job_lease",
      expect.objectContaining({ p_name: "score-drain-0", p_seconds: 180 }),
    );
    expect(db.rpc).toHaveBeenCalledWith(
      "acquire_job_lease",
      expect.objectContaining({ p_name: "score-maintenance", p_seconds: 180 }),
    );
    expect(db.state.leases.has("score-drain-0")).toBe(false);
    // Successful maintenance retains score-maintenance lease for its 180s cooldown TTL.
    expect(db.state.leases.has("score-maintenance")).toBe(true);
  });

  it("assigns a second concurrent tick to score-drain-1 while skipping maintenance", async () => {
    db.state.leases.set("score-drain-0", "worker-0");
    db.state.leases.set("score-maintenance", "worker-0");
    const afterDrain = vi.fn(async () => {});
    expect(await drainScoreQueue(5, afterDrain)).toEqual({ drained: 0, reason: "queue_empty" });
    expect(db.rpc).toHaveBeenCalledWith(
      "acquire_job_lease",
      expect.objectContaining({ p_name: "score-drain-1", p_seconds: 180 }),
    );
    expect(afterDrain).not.toHaveBeenCalled();
  });

  it("returns all_workers_busy and skips afterDrain when every worker slot is held", async () => {
    db.state.forceBusy = true;
    const afterDrain = vi.fn(async () => {});
    expect(await drainScoreQueue(5, afterDrain)).toEqual({
      drained: 0,
      reason: "all_workers_busy",
    });
    expect(afterDrain).not.toHaveBeenCalled();
  });

  it("releases both slot and maintenance leases if afterDrain throws", async () => {
    await expect(
      drainScoreQueue(5, async () => {
        throw new Error("backfill failed");
      }),
    ).rejects.toThrow("backfill failed");
    expect(db.state.leases.has("score-drain-0")).toBe(false);
    expect(db.state.leases.has("score-maintenance")).toBe(false);
    expect(db.state.releasedLog).toContain("score-drain-0");
    expect(db.state.releasedLog).toContain("score-maintenance");
  });
});
