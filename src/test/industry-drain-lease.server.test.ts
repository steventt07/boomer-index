import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { drainScoreQueue } from "@/lib/feeds.server";

const db = vi.hoisted(() => {
  const state = { acquired: true, released: false };
  const chain = {
    update: vi.fn(() => chain),
    eq: vi.fn(() => chain),
    lt: vi.fn(() => chain),
    gte: vi.fn(() => chain),
    select: vi.fn(() => chain),
    order: vi.fn(() => chain),
    limit: vi.fn(() => chain),
    maybeSingle: vi.fn(async () => ({ data: null, error: null })),
  };
  const rpc = vi.fn(async (name: string, _args: unknown) => {
    if (name === "release_job_lease") state.released = true;
    return { data: state.acquired, error: null };
  });
  return { state, rpc, from: vi.fn(() => chain) };
});
vi.mock("@/integrations/supabase/client.server", () => ({ supabaseAdmin: db }));
beforeEach(() => {
  vi.stubEnv("CONTEXT_DEV_API_KEY", "unit-test-only");
  db.state.acquired = true;
  db.state.released = false;
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.clearAllMocks();
});

describe("scheduled backfill drain lease", () => {
  it("holds the score-drain lease through backfill, even when the score queue is empty", async () => {
    const afterDrain = vi.fn(async () => {
      expect(db.state.released).toBe(false);
    });
    expect(await drainScoreQueue(1, afterDrain)).toEqual({ drained: 0, reason: "queue_empty" });
    expect(afterDrain).toHaveBeenCalledTimes(1);
    expect(db.rpc).toHaveBeenCalledWith(
      "acquire_job_lease",
      expect.objectContaining({ p_name: "score-drain", p_seconds: 180 }),
    );
    expect(db.state.released).toBe(true);
  });
  it("does not launch backfill when another drain owns the lease", async () => {
    db.state.acquired = false;
    const afterDrain = vi.fn(async () => {});
    expect(await drainScoreQueue(5, afterDrain)).toBeNull();
    expect(afterDrain).not.toHaveBeenCalled();
  });
  it("releases the lease if backfill throws", async () => {
    await expect(
      drainScoreQueue(5, async () => {
        throw new Error("backfill failed");
      }),
    ).rejects.toThrow("backfill failed");
    expect(db.state.released).toBe(true);
  });
});
