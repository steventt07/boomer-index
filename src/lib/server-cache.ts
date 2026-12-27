// Bounded in-memory LRU cache with singleflight request coalescing, stale-while-error fallback, and scoped invalidation.

export type ServerCacheScope =
  | "leaderboard"
  | "feed"
  | "fortune500"
  | "cohorts"
  | "lookup"
  | "rank-pool"
  | "subprocessors"
  | "supplier-directory"
  | "supply-chain"
  | "monitors"
  | "scored-companies"
  | "report-flag"
  | "report-flags";

type CacheEntry<V> = {
  value: V;
  expiresAt: number;
  staleUntil: number;
  bytes?: number;
  retryAt?: number;
};

/**
 * How long to share a load that is still running. The host can drop a load when the visitor who
 * started it leaves, and then it never settles. After this, the next visitor starts a new one.
 */
export const SHARE_LOAD_MS = 10_000;

type InFlightEntry<V> = {
  token: object;
  startedAt: number;
  promise: Promise<V>;
};

interface InvalidatableCache {
  invalidate(key?: string): void;
  clear(): void;
}

const cacheRegistry = new Map<ServerCacheScope, Set<InvalidatableCache>>();

function registerCache(scope: ServerCacheScope, instance: InvalidatableCache): void {
  let set = cacheRegistry.get(scope);
  if (!set) {
    set = new Set();
    cacheRegistry.set(scope, set);
  }
  set.add(instance);
}

export class KeyedTtlCache<V> implements InvalidatableCache {
  readonly scope: ServerCacheScope;
  private readonly ttlMs: number;
  private readonly staleTtlMs: number;
  private readonly maxEntries: number;
  private readonly maxSerializedBytes: number | undefined;
  private storedBytes = 0;
  private readonly entries = new Map<string, CacheEntry<V>>();
  private readonly inFlight = new Map<string, InFlightEntry<V>>();
  private generation = 0;

  constructor(opts: {
    scope: ServerCacheScope;
    ttlMs: number;
    staleTtlMs: number;
    maxEntries?: number;
    /** Optional budget for the JSON payloads retained across keys, independent of entry count. */
    maxSerializedBytes?: number;
  }) {
    this.scope = opts.scope;
    this.ttlMs = Math.max(0, opts.ttlMs);
    this.staleTtlMs = Math.max(this.ttlMs, opts.staleTtlMs);
    this.maxEntries = Math.max(1, opts.maxEntries ?? 256);
    this.maxSerializedBytes = opts.maxSerializedBytes;
    registerCache(opts.scope, this);
  }

  getOrLoad(
    key: string,
    loader: () => Promise<V>,
    opts?: {
      now?: number;
      shouldCache?: (value: V) => boolean;
      /** Shared reads keep their original deadline when copied into this cache. */
      expiresAt?: (value: V) => number;
      /** Only the current, cacheable loader may publish to a second cache. */
      onStore?: (value: V) => void;
      /** Refresh a still-valid, actively read entry. Never move its deadline on failure. */
      refresh?: { aheadMs: number; keepAlive: (work: Promise<void>) => void };
      /** An embedded snapshot can expire before the containing cache entry. */
      isFresh?: (value: V, now: number) => boolean;
      allowStale?: boolean;
      markStale?: (value: V) => V;
    },
  ): Promise<V> {
    const now = opts?.now ?? Date.now();
    const hit = this.entries.get(key);
    const active = this.inFlight.get(key);
    const shared = active && now - active.startedAt < SHARE_LOAD_MS ? active.promise : null;
    let refreshing = false;
    if (hit && hit.expiresAt > now && (!opts?.isFresh || opts.isFresh(hit.value, now))) {
      // Refresh insertion order for true LRU eviction.
      this.entries.delete(key);
      this.entries.set(key, hit);
      if (
        !opts?.refresh ||
        shared ||
        hit.expiresAt - now > opts.refresh.aheadMs ||
        (hit.retryAt ?? 0) > now
      )
        return Promise.resolve(hit.value);
      refreshing = true;
      hit.retryAt = now + 2_000;
    }

    // The underlying read is shared, while each consumer chooses its own fallback.
    const respond = (read: Promise<V>) =>
      opts?.allowStale === false
        ? read
        : read.catch((error) => {
            const stale = this.entries.get(key);
            if (stale && stale.staleUntil > (opts?.now ?? Date.now())) {
              return opts?.markStale ? opts.markStale(stale.value) : stale.value;
            }
            throw error;
          });
    if (shared) return respond(shared);

    const genAtStart = this.generation;
    const token = {};

    const promise = (async (): Promise<V> => {
      try {
        // Convert a synchronous throw into a rejection so the in-flight
        // entry exists when finally checks ownership.
        const start = async () => loader();
        const value = await start();
        const isCurrentGen = genAtStart === this.generation;
        if (isCurrentGen && this.inFlight.get(key)?.token === token) {
          // An authoritative miss or unknown review supersedes a prior clearance.
          if (opts?.shouldCache && !opts.shouldCache(value)) {
            if (refreshing) this.forget(key);
            return value;
          }
          const settleNow = opts?.now ?? Date.now();
          const expiresAt = Math.min(settleNow + this.ttlMs, opts?.expiresAt?.(value) ?? Infinity);
          this.setBounded(key, {
            value,
            expiresAt,
            staleUntil: expiresAt + (this.staleTtlMs - this.ttlMs),
          });
          if (expiresAt > settleNow && this.entries.get(key)?.value === value)
            opts?.onStore?.(value);
        }
        return value;
      } finally {
        if (this.inFlight.get(key)?.token === token) {
          this.inFlight.delete(key);
        }
      }
    })();

    this.inFlight.set(key, { token, startedAt: now, promise });
    if (refreshing && hit) {
      // Keep the *original* promise in flight so an expired caller waits for
      // the result or sees the error under its own stale policy.
      opts!.refresh!.keepAlive(
        promise.then(
          () => {},
          () => {},
        ),
      );
      return Promise.resolve(hit.value);
    }
    return respond(promise);
  }

  /** What is already known, even if a little old. Never loads and never waits. */
  peek(key: string, now = Date.now()): V | null {
    const hit = this.entries.get(key);
    return hit && hit.staleUntil > now ? hit.value : null;
  }

  private forget(key: string) {
    this.storedBytes -= this.entries.get(key)?.bytes ?? 0;
    this.entries.delete(key);
  }

  private setBounded(key: string, entry: CacheEntry<V>): void {
    this.forget(key);
    const budget = this.maxSerializedBytes;
    if (budget !== undefined) {
      try {
        entry.bytes = new TextEncoder().encode(JSON.stringify(entry.value)).byteLength;
      } catch {
        // A value that cannot be measured is still returned to the caller.
        return;
      }
      if (entry.bytes > budget) return;
    }
    while (
      this.entries.size >= this.maxEntries ||
      (budget !== undefined && this.storedBytes + (entry.bytes ?? 0) > budget)
    ) {
      const oldestKey = this.entries.keys().next().value;
      if (oldestKey === undefined) break;
      this.forget(oldestKey);
    }
    this.storedBytes += entry.bytes ?? 0;
    this.entries.set(key, entry);
  }

  invalidate(key?: string): void {
    if (key !== undefined) {
      this.forget(key);
      this.inFlight.delete(key);
      return;
    }
    this.entries.clear();
    this.storedBytes = 0;
    this.inFlight.clear();
    this.generation += 1;
  }

  clear(): void {
    this.invalidate();
  }

  size(): number {
    return this.entries.size;
  }
}

export function invalidateServerCaches(opts?: {
  scopes?: readonly ServerCacheScope[];
  key?: string;
}): void {
  const scopes = opts?.scopes ?? [...cacheRegistry.keys()];
  for (const scope of scopes) {
    const caches = cacheRegistry.get(scope);
    if (!caches) continue;
    for (const cache of caches) {
      cache.invalidate(opts?.key);
    }
  }
}

export function clearAllServerCachesForTest(): void {
  for (const caches of cacheRegistry.values()) {
    for (const cache of caches) {
      cache.clear();
    }
  }
}
