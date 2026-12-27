import { afterEach, describe, expect, it, vi } from "vitest";
import { PublicReadPool } from "@/lib/public-read-pool.server";
import { KeyedTtlCache, SHARE_LOAD_MS } from "@/lib/server-cache";

afterEach(() => {
  vi.useRealTimers();
});

describe("cold read pressure", () => {
  it("shares a slot for identical requests and queues only distinct misses", async () => {
    const cache = new KeyedTtlCache<number>({ scope: "lookup", ttlMs: 1000, staleTtlMs: 1000 });
    const slots = new PublicReadPool(1, 1, 3000);
    let release!: (n: number) => void;
    const first = vi.fn(
      () =>
        new Promise<number>((resolve) => {
          release = resolve;
        }),
    );
    const second = vi.fn(async () => 2);
    const readers = Array.from({ length: 1000 }, () =>
      cache.getOrLoad("one", () => slots.run(first)),
    );
    const queued = cache.getOrLoad("two", () => slots.run(second));
    expect(first).toHaveBeenCalledOnce();
    expect(second).not.toHaveBeenCalled();
    await expect(slots.run(async () => 3)).rejects.toThrow("busy");
    release(1);
    expect(await Promise.all(readers)).toEqual(Array(1000).fill(1));
    expect(await queued).toBe(2);
    expect(second).toHaveBeenCalledOnce();
  });
  it("releases slots on exceptions and removes timed-out waiters", async () => {
    vi.useFakeTimers();
    const slots = new PublicReadPool(1, 1, 50);
    let release!: () => void;
    const job = slots.run(
      () =>
        new Promise<void>((r) => {
          release = r;
        }),
    );
    const skipped = vi.fn(async () => 0);
    const timedOut = expect(slots.run(skipped)).rejects.toThrow("timed out");
    await vi.advanceTimersByTimeAsync(51);
    await timedOut;
    const failure = slots.run(async () => {
      throw Error("read failed");
    });
    release();
    await job;
    await expect(failure).rejects.toThrow("read failed");
    expect(skipped).not.toHaveBeenCalled();
    expect(await slots.run(async () => 4)).toBe(4);
  });
  it("recovers a dropped request without its late return freeing the replacement slot", async () => {
    vi.useFakeTimers();
    const slots = new PublicReadPool(1, 0, 10);
    let first!: () => void, second!: () => void;
    const dropped = slots.run(
      () =>
        new Promise<void>((r) => {
          first = r;
        }),
    );
    await vi.advanceTimersByTimeAsync(SHARE_LOAD_MS);
    const active = slots.run(
      () =>
        new Promise<void>((r) => {
          second = r;
        }),
    );
    first();
    await dropped;
    await expect(slots.run(async () => 0)).rejects.toThrow("busy");
    second();
    await active;
    expect(await slots.run(async () => 1)).toBe(1);
  });
});
