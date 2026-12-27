import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SHARE_LOAD_MS } from "@/lib/server-cache";

type Reads = typeof import("@/lib/public-read-cache.server");
let PublicReadCache: Reads["PublicReadCache"];
let publicReadHeaders: Reads["publicReadHeaders"];
const request = vi.hoisted(() => ({ getRequest: vi.fn() }));
vi.mock("@tanstack/react-start/server", () => request);
const base = Date.parse("2026-12-07T13:00:00Z");
const cache = () =>
  new PublicReadCache<number>({
    scope: "leaderboard",
    bucket: "analysis",
    ttlMs: 30_000,
    aheadMs: 8_000,
    maxEntries: 3,
    cacheable: (n) => Number.isInteger(n) && n > 0,
  });
const tasks = new Set<Promise<void>>();
const entries = new Map<string, { body: string; headers: Headers }>();
const match = vi.fn(async (key: Request) => {
  const value = entries.get(key.url);
  return value ? new Response(value.body, { headers: value.headers }) : undefined;
});
const put = vi.fn(async (key: Request, response: Response) => {
  entries.set(key.url, { body: await response.text(), headers: response.headers });
});
const open = vi.fn(async () => ({ match, put }));
async function drain() {
  while (tasks.size) {
    const batch = [...tasks];
    tasks.clear();
    await Promise.all(batch);
  }
}
const at = (ms: number) => vi.setSystemTime(base + ms);

beforeEach(async () => {
  // Each test starts on a new worker, without a previous failure or cooldown.
  vi.resetModules();
  ({ PublicReadCache, publicReadHeaders } = await import("@/lib/public-read-cache.server"));
  vi.useFakeTimers({ toFake: ["Date"] });
  at(0);
  entries.clear();
  vi.clearAllMocks();
  vi.stubGlobal("caches", { open });
  request.getRequest.mockReturnValue({
    url: "https://boomerindex.com/api/public/mcp?mode=analysis",
    waitUntil: (task: Promise<void>) => tasks.add(task),
  });
});
afterEach(async () => {
  await drain();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("public worker reads", () => {
  it("shares public data across workers without extending its original deadline", async () => {
    const local = cache(),
      other = cache();
    const load = vi.fn(async () => 1);
    expect(await local.read("a", load)).toBe(1);
    await drain();
    expect(put).toHaveBeenCalledTimes(1);
    const key = put.mock.calls[0]![0];
    expect(key.url).toBe("https://boomerindex.com/_boomer/analysis/a.json");
    expect(key.method).toBe("GET");
    expect([...key.headers]).toEqual([]);
    at(18_000);
    expect(await other.read("a", load)).toBe(1);
    expect(publicReadHeaders()["Server-Timing"]).toContain('analysis;desc="regional"');
    expect(publicReadHeaders()["Server-Timing"]).toContain('edge;desc="present"');
    expect(load).toHaveBeenCalledTimes(1);
    expect(put).toHaveBeenCalledTimes(1);
    at(30_000);
    await expect(
      other.read("a", async () => {
        throw Error("offline");
      }),
    ).rejects.toThrow("offline");
  });

  it("does not renew verified entries on promotion, across an invalidation, or past UTC midnight", async () => {
    vi.stubGlobal("__BOOMER_ANALYSIS_BUILD__", "c".repeat(64));
    const source = vi.fn(async () => ({ at: base, value: 77 }));
    const fallback = vi.fn(async () => 32);
    const shared = () =>
      new PublicReadCache<number>({
        scope: "lookup",
        bucket: "score",
        ttlMs: 30_000,
        maxEntries: 4,
        aheadMs: 5000,
        cacheable: (n) => n > 0,
        verified: source,
      });
    const local = shared();
    at(12_000);
    expect(await local.read("one", fallback)).toBe(77);
    await drain();
    expect(publicReadHeaders()["Server-Timing"]).toContain('score;desc="verified"');
    at(25_000);
    expect(await shared().read("one", fallback)).toBe(77);
    at(30_000);
    expect(await local.read("one", fallback)).toBe(32);
    expect(fallback).toHaveBeenCalledOnce();
    local.invalidate();
    source.mockResolvedValueOnce({ at: base + 29_999, value: 5 });
    expect(await local.read("one", fallback)).toBe(32);
    const midnight = Date.parse("2026-12-08T00:00:00Z");
    vi.setSystemTime(midnight - 4500);
    source.mockResolvedValueOnce({ at: midnight - 4600, value: 23 });
    expect(await local.read("new", fallback)).toBe(23);
    await drain();
    vi.setSystemTime(midnight);
    source.mockResolvedValueOnce({ at: midnight - 4600, value: 23 });
    expect(await local.read("new", fallback)).toBe(32);
    expect(fallback).toHaveBeenCalledTimes(3);
  });

  it("rejects ineligible, failed or future verification and coalesces a pool of readers", async () => {
    vi.stubGlobal("__BOOMER_ANALYSIS_BUILD__", "d".repeat(64));
    const source = vi
      .fn(async () => ({ at: base, value: 3 }))
      .mockRejectedValueOnce(Error("private"))
      .mockResolvedValueOnce({ at: base + 1, value: 3 })
      .mockResolvedValueOnce({ at: base, value: 0 });
    const fallback = vi.fn(async () => 44);
    const local = new PublicReadCache<number>({
      scope: "lookup",
      bucket: "score",
      ttlMs: 30_000,
      aheadMs: 2000,
      maxEntries: 4,
      cacheable: (n) => n > 0,
      verified: source,
    });
    for (const k of ["error", "future", "unknown"]) expect(await local.read(k, fallback)).toBe(44);
    expect(
      await Promise.all(Array.from({ length: 100 }, () => local.read("verified", fallback))),
    ).toEqual(Array(100).fill(3));
    expect(fallback).toHaveBeenCalledTimes(3);
    expect(source).toHaveBeenCalledTimes(4);
    expect(JSON.stringify(publicReadHeaders())).not.toContain("private");
  });

  it("refreshes at most one other repeated key each second, never a one-off, invalidated or expired key", async () => {
    const refreshKey = vi.fn(async (key: string) => (key === "a" ? 11 : 12));
    const pool = new PublicReadCache<number>({
      bucket: "history",
      scope: "leaderboard",
      ttlMs: 30_000,
      aheadMs: 10_000,
      maxEntries: 6,
      cacheable: (n) => n > 0,
      refreshKey,
    });
    for (const key of ["one", "deleted", "a", "b", "expired"]) await pool.read(key, async () => 1);
    at(1000);
    for (const key of ["deleted", "a", "b", "expired"]) await pool.read(key, async () => 2);
    pool.invalidate("deleted");
    at(20_001);
    await Promise.all(Array.from({ length: 1000 }, () => pool.read("other", async () => 4)));
    await drain();
    expect(refreshKey.mock.calls).toEqual([["a"]]);
    at(21_002);
    await pool.read("other", async () => 4);
    await drain();
    expect(refreshKey.mock.calls).toEqual([["a"], ["b"]]);
    at(30_005);
    expect(await pool.read("a", async () => 5)).toBe(11);
    expect(await pool.read("b", async () => 5)).toBe(12);
    expect(await pool.read("expired", async () => 7)).toBe(7);
    await drain();
    expect(refreshKey).toHaveBeenCalledTimes(2);
  });
  it("neither requeues a background read nor lets a late refresh undo an invalidation", async () => {
    let resume!: (n: number) => void;
    const refreshKey = vi.fn(
      () =>
        new Promise<number>((resolve) => {
          resume = resolve;
        }),
    );
    const pool = new PublicReadCache<number>({
      bucket: "score",
      scope: "lookup",
      ttlMs: 30_000,
      aheadMs: 10_000,
      maxEntries: 4,
      cacheable: (n) => n > 0,
      refreshKey,
    });
    await pool.read("a", async () => 1);
    at(900);
    await pool.read("a", async () => 2);
    at(20_001);
    await pool.read("b", async () => 3);
    await vi.waitFor(() => expect(refreshKey).toHaveBeenCalledTimes(1));
    pool.invalidate();
    resume(7);
    await drain();
    expect(pool.peek("a")).toBeNull();
    at(41_002);
    await pool.read("c", async () => 3);
    await drain();
    expect(refreshKey).toHaveBeenCalledTimes(1);
    expect(await pool.read("a", async () => 9)).toBe(9);
  });
  it("keeps a hot read fast, shares just one refresh, then makes expired calls wait for it", async () => {
    const local = cache();
    await local.read("a", async () => 1);
    await drain();
    let res!: (n: number) => void;
    const load = vi.fn(
      () =>
        new Promise<number>((resolve) => {
          res = resolve;
        }),
    );
    at(22_001);
    const front = await Promise.all(Array.from({ length: 1000 }, () => local.read("a", load)));
    expect(new Set(front)).toEqual(new Set([1]));
    await vi.waitFor(() => expect(load).toHaveBeenCalledTimes(1));
    at(30_001);
    const waiting = local.read("a", load);
    res(2);
    expect(await waiting).toBe(2);
    await drain();
    expect(load).toHaveBeenCalledTimes(1);
    expect(await cache().read("a", load)).toBe(2);
  });

  it("picks up a sibling worker refresh and does not republish it", async () => {
    const first = cache(),
      second = cache();
    const load = vi
      .fn(async () => 1)
      .mockResolvedValueOnce(1)
      .mockResolvedValueOnce(2);
    await first.read("a", load);
    await drain();
    await second.read("a", load);
    at(23_000);
    expect(await first.read("a", load)).toBe(1);
    await drain();
    expect(await second.read("a", load)).toBe(1);
    await drain();
    expect(await second.read("a", load)).toBe(2);
    expect(load).toHaveBeenCalledTimes(2);
    expect(put).toHaveBeenCalledTimes(2);
  });

  it("backs off failed refreshes without extending freshness or reusing invalidated data", async () => {
    const local = cache(),
      fail = vi.fn(async () => {
        throw Error("offline");
      });
    await local.read("a", async () => 1);
    await drain();
    at(23_000);
    await local.read("a", fail);
    await drain();
    at(23_500);
    expect(await local.read("a", fail)).toBe(1);
    expect(fail).toHaveBeenCalledTimes(1);
    local.invalidate("a");
    await expect(local.read("a", fail)).rejects.toThrow("offline");
    at(31_000);
    await expect(cache().read("a", fail)).rejects.toThrow("offline");
  });

  it("never publishes an invalidated or replaced read that completes late", async () => {
    const local = cache();
    let res!: (n: number) => void;
    const late = vi.fn(
      () =>
        new Promise<number>((resolve) => {
          res = resolve;
        }),
    );
    const pending = local.read("a", late);
    await vi.waitFor(() => expect(late).toHaveBeenCalled());
    local.clear();
    at(SHARE_LOAD_MS + 1);
    await local.read("a", async () => 2);
    await drain();
    res(1);
    expect(await pending).toBe(1);
    await drain();
    expect(await cache().read("a", async () => 3)).toBe(2);
    expect(put).toHaveBeenCalledTimes(1);
  });

  it("cannot reimport an earlier clearance when a refresh returns an unknown review", async () => {
    const local = cache();
    await local.read("a", async () => 1);
    await drain();
    at(23_000);
    expect(await local.read("a", async () => 0)).toBe(1);
    await drain();
    expect(await local.read("a", async () => 2)).toBe(2);
  });

  it("can compare a regional projection after expiry but must read the database to use it", async () => {
    const snapshot = () =>
      new PublicReadCache<number>({
        scope: "leaderboard",
        bucket: "analysis",
        ttlMs: 30_000,
        compareMs: 300_000,
        aheadMs: 8_000,
        maxEntries: 1,
        cacheable: (value) => value > 0,
      });
    const first = snapshot();
    await first.read("current", async () => 9);
    await drain();
    at(35_000);
    const check = vi.fn(async (_previous?: number) => {
      throw Error("source failed");
    });
    await expect(snapshot().read("current", check, true)).rejects.toThrow("source failed");
    expect(check).toHaveBeenCalledWith(9);
    await expect(first.read("current", check, true)).rejects.toThrow("source failed");
    at(301_000);
    expect(await snapshot().read("current", async (previous) => previous ?? 2)).toBe(2);
  });

  it.each(["open", "read", "write", "check"])(
    "backs off a failed %s across buckets, then recovers",
    async (op) => {
      const error = new TypeError("private key and query");
      if (op === "open") open.mockRejectedValueOnce(error);
      if (op === "read") match.mockRejectedValueOnce(error);
      if (op === "write") put.mockRejectedValueOnce(error);
      if (op === "check") match.mockResolvedValueOnce(undefined).mockRejectedValueOnce(error);
      const first = cache();
      expect(await first.read("a", async () => 1)).toBe(1);
      await drain();
      expect(publicReadHeaders()["Server-Timing"]).toContain('edgeop;desc="' + op + '-type"');
      expect(publicReadHeaders()["Server-Timing"]).not.toContain("private");
      at(59_999);
      const other = new PublicReadCache<number>({
        bucket: "history",
        scope: "leaderboard",
        maxEntries: 1,
        ttlMs: 30_000,
        aheadMs: 2000,
        cacheable: () => true,
      });
      expect(await other.read("b", async () => 2)).toBe(2);
      await drain();
      expect(open).toHaveBeenCalledTimes(1);
      at(60_000);
      expect(await first.read("c", async () => 3)).toBe(3);
      await drain();
      expect(open).toHaveBeenCalledTimes(2);
      expect(publicReadHeaders()["Server-Timing"]).toContain('edge;desc="present"');
      expect(publicReadHeaders()["Server-Timing"]).not.toContain("edgeop");
      expect(await cache().read("c", async () => 4)).toBe(3);
    },
  );

  it("avoids repeated writes when a host silently drops the cache entry", async () => {
    put.mockResolvedValueOnce(undefined);
    expect(await cache().read("a", async () => 7)).toBe(7);
    await drain();
    expect(publicReadHeaders()["Server-Timing"]).toContain('edge;desc="absent"');
    expect(await cache().read("a", async () => 2)).toBe(2);
    await drain();
    expect(put).toHaveBeenCalledOnce();
    at(60_000);
    expect(await cache().read("a", async () => 9)).toBe(9);
    await drain();
    expect(put).toHaveBeenCalledTimes(2);
  });

  it("ignores malformed data and cache failures, and never shares an ineligible read", async () => {
    const local = cache(),
      load = vi.fn(async () => 4);
    match.mockResolvedValueOnce(new Response("{"));
    put.mockRejectedValueOnce(Error("full"));
    expect(await local.read("a", load)).toBe(4);
    await drain();
    at(60_000);
    open.mockRejectedValueOnce(Error("unavailable"));
    expect(await local.read("b", load)).toBe(4);
    at(120_000);
    expect(await local.read("c", async () => 0)).toBe(0);
    expect(await local.read("c", load)).toBe(4);
    await drain();
    expect(load).toHaveBeenCalledTimes(3);
    expect(entries.size).toBe(1);
    request.getRequest.mockReturnValue({ url: "https://preview.example/" });
    expect(await cache().read("c", async () => 6)).toBe(6);
  });
});
