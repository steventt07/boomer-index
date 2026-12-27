import { afterEach, describe, expect, it, vi } from "vitest";
import {
  clearAllServerCachesForTest,
  invalidateServerCaches,
  KeyedTtlCache,
  SHARE_LOAD_MS,
} from "@/lib/server-cache";

afterEach(() => {
  clearAllServerCachesForTest();
});

describe("KeyedTtlCache and scoped server cache invalidation", () => {
  it("coalesces concurrent singleflight callers and caches fresh hits within TTL", async () => {
    const cache = new KeyedTtlCache<string>({
      scope: "leaderboard",
      ttlMs: 30_000,
      staleTtlMs: 120_000,
      maxEntries: 8,
    });

    let calls = 0;
    let release!: (val: string) => void;
    const loader = vi.fn(
      () =>
        new Promise<string>((resolve) => {
          calls += 1;
          release = resolve;
        }),
    );

    const p1 = cache.getOrLoad("all", loader, { now: 1_000 });
    const p2 = cache.getOrLoad("all", loader, { now: 1_500 });
    const p3 = cache.getOrLoad("all", loader, { now: 2_000 });
    expect(calls).toBe(1);

    release("fresh-board");
    expect(await Promise.all([p1, p2, p3])).toEqual(["fresh-board", "fresh-board", "fresh-board"]);

    expect(await cache.getOrLoad("all", loader, { now: 10_000 })).toBe("fresh-board");
    expect(calls).toBe(1);
  });

  it("enforces bounded LRU eviction and skips uncacheable values", async () => {
    const cache = new KeyedTtlCache<{ ok: boolean; value: number }>({
      scope: "lookup",
      ttlMs: 30_000,
      staleTtlMs: 60_000,
      maxEntries: 2,
    });

    await cache.getOrLoad("a", async () => ({ ok: true, value: 1 }), {
      now: 100,
      shouldCache: (v) => v.ok,
    });
    await cache.getOrLoad("b", async () => ({ ok: true, value: 2 }), {
      now: 200,
      shouldCache: (v) => v.ok,
    });
    // Miss is not cached
    await cache.getOrLoad("miss", async () => ({ ok: false, value: 0 }), {
      now: 250,
      shouldCache: (v) => v.ok,
    });
    expect(cache.size()).toBe(2);

    // Touch "a" so "b" becomes LRU and gets evicted when "c" is added
    await cache.getOrLoad("a", async () => ({ ok: true, value: 99 }), { now: 300 });
    await cache.getOrLoad("c", async () => ({ ok: true, value: 3 }), {
      now: 400,
      shouldCache: (v) => v.ok,
    });
    expect(cache.size()).toBe(2);

    const aVal = await cache.getOrLoad("a", async () => ({ ok: true, value: 999 }), { now: 500 });
    const bVal = await cache.getOrLoad("b", async () => ({ ok: true, value: 222 }), { now: 600 });
    expect(aVal.value).toBe(1);
    expect(bVal.value).toBe(222);
  });

  it("serves stale value on upstream error within staleTtlMs and throws once stale window expires", async () => {
    const cache = new KeyedTtlCache<string>({
      scope: "feed",
      ttlMs: 1_000,
      staleTtlMs: 5_000,
    });

    await cache.getOrLoad("all", async () => "v1", { now: 1_000 });

    // Expired (> 1_000ms) but inside stale window (< 6_000ms) -> falls back to "v1"
    const degraded = await cache.getOrLoad(
      "all",
      async () => {
        throw new Error("DB blip");
      },
      { now: 3_000 },
    );
    expect(degraded).toBe("v1");

    // Past staleUntil (6_000ms) -> rethrows
    await expect(
      cache.getOrLoad(
        "all",
        async () => {
          throw new Error("DB down");
        },
        { now: 7_000 },
      ),
    ).rejects.toThrow("DB down");
  });

  it("starts a new load when the one in progress was dropped and will never finish", async () => {
    const cache = new KeyedTtlCache<string>({
      scope: "report-flags",
      ttlMs: 60_000,
      staleTtlMs: 120_000,
    });
    let finishLate!: (value: string) => void;
    const dropped = cache.getOrLoad("all", () => new Promise((done) => (finishLate = done)), {
      now: 0,
    });
    const second = vi.fn(async () => "second");

    void cache.getOrLoad("all", second, { now: SHARE_LOAD_MS - 1 });
    expect(second).not.toHaveBeenCalled();

    expect(await cache.getOrLoad("all", second, { now: SHARE_LOAD_MS })).toBe("second");
    expect(await cache.getOrLoad("all", second, { now: SHARE_LOAD_MS + 1 })).toBe("second");
    expect(second).toHaveBeenCalledTimes(1);

    finishLate("late");
    expect(await dropped).toBe("late");
  });

  it("peeks at what is known without loading, until it is too old", async () => {
    const cache = new KeyedTtlCache<string>({
      scope: "report-flags",
      ttlMs: 1_000,
      staleTtlMs: 5_000,
    });
    expect(cache.peek("all", 0)).toBeNull();
    await cache.getOrLoad("all", async () => "flags", { now: 0 });
    expect(cache.peek("all", 4_999)).toBe("flags");
    expect(cache.peek("all", 5_000)).toBeNull();
  });

  it("supports scoped/keyed invalidation and blocks stale in-flight repopulation", async () => {
    const lookupCache = new KeyedTtlCache<string>({
      scope: "lookup",
      ttlMs: 60_000,
      staleTtlMs: 120_000,
    });
    const boardCache = new KeyedTtlCache<string>({
      scope: "leaderboard",
      ttlMs: 60_000,
      staleTtlMs: 120_000,
    });

    await boardCache.getOrLoad("all", async () => "board-v1", { now: 1_000 });

    let finishInFlight!: (val: string) => void;
    const inFlightPromise = lookupCache.getOrLoad(
      "acme.test",
      () =>
        new Promise<string>((resolve) => {
          finishInFlight = resolve;
        }),
      { now: 1_000 },
    );

    // Invalidate while loader is still in flight -> prevents stale write back into cache
    invalidateServerCaches({ scopes: ["lookup"], key: "acme.test" });
    finishInFlight("stale-inflight");
    expect(await inFlightPromise).toBe("stale-inflight");
    expect(lookupCache.size()).toBe(0);
    expect(boardCache.size()).toBe(1);

    invalidateServerCaches();
    expect(boardCache.size()).toBe(0);
  });
});

describe("replacement ownership and stale policy", () => {
  const cacheOf = () =>
    new KeyedTtlCache<string>({ scope: "lookup", ttlMs: 500, staleTtlMs: 50_000, maxEntries: 1 });
  function pending() {
    let finish!: (v: string) => void;
    const promise = new Promise<string>((resolve) => {
      finish = resolve;
    });
    return { load: () => promise, finish };
  }
  it.each(["older", "newer"])(
    "keeps the new load when the %s request resolves first",
    async (first) => {
      const cache = cacheOf(),
        older = pending(),
        newer = pending();
      const p = cache.getOrLoad("a", older.load, { now: 0 });
      const q = cache.getOrLoad("a", newer.load, { now: SHARE_LOAD_MS });
      if (first === "older") {
        older.finish("old");
        await p;
        expect(cache.peek("a", SHARE_LOAD_MS)).toBeNull();
      }
      newer.finish("new");
      expect(await q).toBe("new");
      older.finish("old");
      expect(await p).toBe("old");
      expect(cache.peek("a", SHARE_LOAD_MS)).toBe("new");
    },
  );
  it.each(["clear", "key", "evict", "replacement error"])(
    "does not let a superseded load repopulate after %s",
    async (reason) => {
      const cache = cacheOf(),
        older = pending();
      const p = cache.getOrLoad("a", older.load, { now: 0 });
      const now = SHARE_LOAD_MS + 1;
      if (reason === "replacement error") {
        await expect(
          cache.getOrLoad(
            "a",
            async () => {
              throw Error("new failed");
            },
            { now },
          ),
        ).rejects.toThrow("new failed");
      } else {
        await cache.getOrLoad("a", async () => "new", { now });
        if (reason === "clear") cache.clear();
        if (reason === "key") cache.invalidate("a");
        if (reason === "evict") await cache.getOrLoad("b", async () => "retained", { now });
      }
      older.finish("old");
      expect(await p).toBe("old");
      expect(cache.peek("a", now)).toBeNull();
      if (reason === "evict") expect(cache.peek("b", now)).toBe("retained");
    },
  );
  it.each([true, false])(
    "shares one read while letting only the display use stale data, strict first %s",
    async (strictFirst) => {
      const cache = cacheOf();
      await cache.getOrLoad("a", async () => "initial", { now: 0 });
      const load = vi.fn(async () => {
        throw Error("down");
      });
      const strict = () => cache.getOrLoad("a", load, { now: 501, allowStale: false });
      const view = () => cache.getOrLoad("a", load, { now: 501, markStale: (v) => "stale " + v });
      const results = await Promise.allSettled(
        strictFirst ? [strict(), view()] : [view(), strict()],
      );
      expect(load).toHaveBeenCalledOnce();
      expect(results[strictFirst ? 0 : 1]?.status).toBe("rejected");
      expect(results[strictFirst ? 1 : 0]).toEqual({ status: "fulfilled", value: "stale initial" });
      expect(cache.peek("a", 501)).toBe("initial");
    },
  );
  it("a synchronous throw cannot wedge a key", async () => {
    const cache = cacheOf();
    await expect(
      cache.getOrLoad("a", () => {
        throw Error("before promise");
      }),
    ).rejects.toThrow("before promise");
    expect(await cache.getOrLoad("a", async () => "recovered")).toBe("recovered");
  });
});

it("revalidates a nested snapshot at its own expiry before the containing TTL ends", async () => {
  const cache = new KeyedTtlCache<number>({ scope: "lookup", ttlMs: 30_000, staleTtlMs: 120_000 });
  let expiry = 60_000;
  const read = vi.fn(async () => expiry);
  const get = (now: number) =>
    cache.getOrLoad("vendor", read, { now, isFresh: (until, at) => at < until, allowStale: false });
  expect(await get(50_000)).toBe(60_000);
  expiry = 120_000;
  expect(await get(59_999)).toBe(60_000);
  expect(await Promise.all([get(60_000), get(60_000)])).toEqual([120_000, 120_000]);
  expect(read).toHaveBeenCalledTimes(2);
});

it("bounds UTF-8 payloads, accounts for replacement and never evicts unrelated rows for one huge entry", async () => {
  const cache = new KeyedTtlCache<string>({
    scope: "lookup",
    ttlMs: 10,
    staleTtlMs: 20,
    maxEntries: 4,
    maxSerializedBytes: 8,
  });
  const put = (key: string, value: string, now = 0) =>
    cache.getOrLoad(key, async () => value, { now });
  await put("a", "é");
  await put("b", "34");
  await put("a", "ignored", 1);
  await put("c", "56");
  expect(cache.peek("a", 2)).toBe("é");
  expect(cache.peek("b", 2)).toBeNull();
  expect(await put("large", "123456789")).toBe("123456789");
  expect(cache.size()).toBe(2);
  await put("a", "xy", 11);
  expect(cache.peek("c", 11)).toBe("56");
  cache.invalidate("c");
  await put("d", "zz", 12);
  expect(cache.size()).toBe(2);
  cache.clear();
  await put("all", "123456", 20);
  expect(cache.peek("all", 22)).toBe("123456");
});
