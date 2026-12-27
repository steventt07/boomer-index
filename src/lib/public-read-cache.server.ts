import { getRequest } from "@tanstack/react-start/server";
import { CURRENT_METHOD_VERSION } from "./history";
import { KeyedTtlCache, type ServerCacheScope } from "./server-cache";
import { SITE_URL } from "./site";

// No cookies, response headers, query pages, RPC envelopes, private reports or
// user-supplied origins enter this cache. Only server-built public values do.
// Change the namespace when the projection or its eligibility rules change.
const namespace = "boomer-public-1-" + CURRENT_METHOD_VERSION;
const MAX_BYTES = 4 * 1024 * 1024;
type WorkerRequest = Request & { waitUntil?: (p: Promise<unknown>) => void };

export function keepReadAlive(task: Promise<void>) {
  try {
    (getRequest() as WorkerRequest).waitUntil?.(task);
  } catch {
    // Standalone tests and non-Worker callers have no request lifetime hook.
  }
}

// A request can use more than one public read. Keep only fixed labels and
// elapsed times outside the cached values, never domains, tokens or error text.
const timings = new WeakMap<Request, string[]>();
type Source = "local" | "shared" | "regional" | "checked" | "cold" | "direct";
function recordTiming(
  bucket: Options<unknown>["bucket"] | "projection" | "rankpool",
  path: Source,
  start: number,
) {
  try {
    const request = getRequest();
    const values = timings.get(request) ?? [];
    if (values.length >= 4) return;
    values.push(bucket + ';desc="' + path + '";dur=' + Math.max(0, Date.now() - start));
    timings.set(request, values);
  } catch {
    // No HTTP context in standalone readers.
  }
}

export function recordVerifiedProjection(start: number) {
  recordTiming("projection", "checked", start);
}

export function recordAnalysisPool(start: number) {
  recordTiming("rankpool", "checked", start);
}

export function publicReadHeaders(): Record<string, string> {
  try {
    const values = timings.get(getRequest());
    if (values?.length) return { "Server-Timing": values.join(", ") };
  } catch {
    // No HTTP context in standalone readers.
  }
  return {};
}

async function regionalCache() {
  try {
    if (!globalThis.caches || new URL(getRequest().url).origin !== SITE_URL) return null;
    return await caches.open(namespace);
  } catch {
    return null;
  }
}

type Entry<T> = { at: number; value: T };
type Options<T> = {
  scope: ServerCacheScope;
  bucket: "analysis" | "history" | "score" | "suppliers" | "board";
  ttlMs: number;
  staleTtlMs?: number;
  /** Expired projections can be compared with fresh DB inputs, never served directly. */
  compareMs?: number;
  maxEntries: number;
  maxSerializedBytes?: number;
  aheadMs: number;
  /** Safe database-only loader for a recently repeated public key. */
  refreshKey?: (key: string) => Promise<T>;
  cacheable: (value: T, key: string) => boolean;
  deadline?: (value: T) => number;
};

/**
 * Workers keep hot reads in memory. A new worker can also reuse a still-fresh
 * result from a named, same-site cache. Promotion never starts a new TTL.
 * Edge I/O is optional and confined to misses and refreshes.
 */
export class PublicReadCache<T> extends KeyedTtlCache<Entry<T>> {
  private invalidatedAt = -Infinity;
  private readonly repeatReads = new Map<string, number>();
  private nextCheck = 0;

  constructor(private readonly options: Options<T>) {
    super({ ...options, staleTtlMs: options.compareMs ?? options.staleTtlMs ?? options.ttlMs });
  }

  override invalidate(key?: string) {
    // A local write must not bring back an older value from another worker.
    this.invalidatedAt = Date.now();
    if (key === undefined) this.repeatReads.clear();
    else this.repeatReads.delete(key);
    super.invalidate(key);
  }

  private deadline = (entry: Entry<T>) =>
    Math.min(entry.at + this.options.ttlMs, this.options.deadline?.(entry.value) ?? Infinity);

  private retainUntil(entry: Entry<T>) {
    return this.options.compareMs ? entry.at + this.options.compareMs : this.deadline(entry);
  }

  private async shared(cache: Cache, url: string, key: string, newerThan: number) {
    try {
      const response = await cache.match(url);
      if (!response?.ok) return;
      const entry = (await response.json()) as Entry<T>;
      const now = Date.now();
      if (
        Number.isSafeInteger(entry?.at) &&
        entry.at <= now &&
        entry.at > Math.max(this.invalidatedAt, newerThan) &&
        this.retainUntil(entry) > now &&
        this.options.cacheable(entry.value, key)
      )
        return entry;
    } catch {
      // A missing, malformed or unsupported cache entry falls through to the database.
    }
    return undefined;
  }

  private async publish(cache: Cache, url: string, entry: Entry<T>) {
    try {
      const seconds = Math.floor((this.retainUntil(entry) - Date.now()) / 1000);
      if (seconds < 1 || entry.at <= this.invalidatedAt) return;
      const bytes = new TextEncoder().encode(JSON.stringify(entry));
      if (bytes.byteLength > MAX_BYTES) return;
      await cache.put(
        url,
        new Response(bytes, {
          headers: {
            "Content-Type": "application/json",
            "Cache-Control": "public, max-age=" + seconds,
          },
        }),
      );
    } catch {
      // Publishing is opportunistic. Do not couple live reads to cache availability.
    }
  }

  private remember(key: string, at: number) {
    if (this.repeatReads.get(key) === at) return;
    this.repeatReads.delete(key);
    if (this.repeatReads.size >= 32) this.repeatReads.delete(this.repeatReads.keys().next().value!);
    // Keep only the key and generation. Never retain request callbacks.
    this.repeatReads.set(key, at);
  }

  // Notebooks rotate through a short list. A company may see several reads,
  // then none during its refresh window. Let a later request to the same
  // bucket recheck one such value, never an expired or first-time read.
  private refreshRotatingKey(key: string, hit: Entry<T> | null) {
    const { refreshKey, aheadMs } = this.options;
    if (!refreshKey) return;
    const now = Date.now();
    if (hit && this.deadline(hit) > now + aheadMs) this.remember(key, hit.at);
    if (!this.repeatReads.size || now < this.nextCheck) return;
    this.nextCheck = now + 1000;
    try {
      if (typeof (getRequest() as WorkerRequest).waitUntil !== "function") return;
    } catch {
      return;
    }
    for (const [other, at] of this.repeatReads) {
      const item = this.peek(other, now);
      if (!item || item.at !== at || this.deadline(item) <= now) {
        this.repeatReads.delete(other);
        continue;
      }
      if (this.deadline(item) > now + aheadMs) continue;
      this.repeatReads.delete(other);
      if (other === key) continue;
      // Use the regular freshness, singleflight and invalidation checks.
      // The background read cannot enqueue other reads or register itself.
      keepReadAlive(
        this.resolve(other, () => refreshKey(other), false, true).then(
          () => {},
          () => {},
        ),
      );
      break;
    }
  }

  read(key: string, load: (previous?: T) => Promise<T>, allowStale = false): Promise<T> {
    return this.resolve(key, load, allowStale, false);
  }

  private async resolve(
    key: string,
    load: (previous?: T) => Promise<T>,
    allowStale: boolean,
    background: boolean,
  ): Promise<T> {
    const { bucket, aheadMs, cacheable } = this.options;
    const start = Date.now();
    const local = this.peek(key, start);
    let path: Source = "shared";
    let previousAt: number | undefined;
    let publish: ((entry: Entry<T>) => void) | undefined;
    const entry = await this.getOrLoad(
      key,
      async () => {
        let previous = this.peek(key);
        previousAt = previous?.at;
        const cache = await regionalCache();
        if (cache) {
          const url = SITE_URL + "/_boomer/" + bucket + "?key=" + encodeURIComponent(key);
          const hit = await this.shared(cache, url, key, previous?.at ?? -Infinity);
          if (hit && this.deadline(hit) > Date.now()) {
            path = "regional";
            return hit;
          }
          if (hit && this.options.compareMs) previous = hit;
          publish = (data) => keepReadAlive(this.publish(cache, url, data));
        }
        path = previous && this.options.compareMs ? "checked" : cache ? "cold" : "direct";
        const at = Date.now();
        const value = await load(previous?.value);
        return { at, value };
      },
      {
        allowStale: !this.options.compareMs && allowStale,
        expiresAt: this.deadline,
        shouldCache: (entry) => {
          const valid = cacheable(entry.value, key);
          // A known miss or unknown review during refresh must also supersede
          // the previous regional copy, even while its old TTL has time left.
          if (!valid && previousAt !== undefined)
            this.invalidatedAt = Math.max(this.invalidatedAt, previousAt);
          return valid;
        },
        onStore: (data) => {
          publish?.(data);
          // The last visit may have initiated the same key's early refresh.
          // Its replacement is eligible once, never for a background-only visit.
          if (!background && this.options.refreshKey && local && this.deadline(local) > start)
            this.remember(key, data.at);
        },
        refresh: { aheadMs, keepAlive: keepReadAlive },
      },
    );
    if (!background) {
      this.refreshRotatingKey(key, entry === local ? local : null);
      recordTiming(bucket, entry === local ? "local" : path, start);
    }
    return entry.value;
  }
}
