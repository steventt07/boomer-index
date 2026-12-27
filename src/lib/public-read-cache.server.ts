import { getRequest } from "@tanstack/react-start/server";
import { CURRENT_METHOD_VERSION } from "./history";
import { KeyedTtlCache, type ServerCacheScope } from "./server-cache";
import { SITE_URL } from "./site";

// No cookies, response headers, query pages, RPC envelopes, private reports or
// user-supplied origins enter this cache. Only server-built public values do.
// Change the namespace when the projection or its eligibility rules change.
declare const __BOOMER_ANALYSIS_BUILD__: string;
export const workerBuild = () =>
  typeof __BOOMER_ANALYSIS_BUILD__ === "string" ? __BOOMER_ANALYSIS_BUILD__ : "";
const namespace = "bi-v3-" + CURRENT_METHOD_VERSION + "-" + workerBuild().slice(0, 16);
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
// Verify that the host actually retained a named cache write. Sample once per
// minute per isolate, in the background. No cache keys or identifiers leave it.
const PROBE_INTERVAL = 60_000;
let nextProbe = 0;
let retryAt = 0;
let retention: "present" | "absent" | "error" | undefined;
type EdgeOperation = "open" | "read" | "write" | "check";
let failure: string | undefined;

// Some hosts expose the Cache API but reject operations on a named cache.
// Share the cooldown across all buckets on this worker. Never log or return
// the host's exception, which may include keys, URLs or other request data.
function failedEdge(operation: EdgeOperation, error: unknown) {
  const reason =
    error instanceof TypeError
      ? "type"
      : error instanceof Error && /disabled|not supported|not implemented/i.test(error.message)
        ? "unsupported"
        : "other";
  failure = operation + "-" + reason;
  retention = "error";
  retryAt = nextProbe = Date.now() + PROBE_INTERVAL;
}

type Source = "local" | "shared" | "regional" | "verified" | "checked" | "cold" | "direct";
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
    if (values?.length) {
      const headers = [...values];
      if (retention) headers.push('edge;desc="' + retention + '";dur=0');
      if (failure) headers.push('edgeop;desc="' + failure + '";dur=0');
      return { "Server-Timing": headers.join(", ") };
    }
  } catch {
    // No HTTP context in standalone readers.
  }
  return {};
}

async function regionalCache() {
  try {
    if (Date.now() < retryAt || !globalThis.caches || new URL(getRequest().url).origin !== SITE_URL)
      return null;
  } catch {
    return null;
  }
  try {
    return await caches.open(namespace);
  } catch (error) {
    failedEdge("open", error);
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
  /** A revision-checked database projection. The time is the start of its live check. */
  verified?: (key: string) => Promise<Entry<T> | null>;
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
    Math.min(
      entry.at + this.options.ttlMs,
      (Math.floor(entry.at / 86_400_000) + 1) * 86_400_000,
      this.options.deadline?.(entry.value) ?? Infinity,
    );

  private retainUntil(entry: Entry<T>) {
    return this.options.compareMs ? entry.at + this.options.compareMs : this.deadline(entry);
  }

  private async shared(cache: Cache, request: Request, key: string, newerThan: number) {
    let response: Response | undefined;
    try {
      response = await cache.match(request);
    } catch (error) {
      failedEdge("read", error);
      return;
    }
    try {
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

  private async publish(cache: Cache, request: Request, entry: Entry<T>) {
    if (Date.now() < retryAt) return;
    let probe = false;
    let operation: EdgeOperation = "write";
    try {
      const seconds = Math.floor((this.retainUntil(entry) - Date.now()) / 1000);
      if (seconds < 1 || entry.at <= this.invalidatedAt) return;
      const bytes = new TextEncoder().encode(JSON.stringify(entry));
      if (bytes.byteLength > MAX_BYTES) return;
      if (Date.now() >= nextProbe) {
        nextProbe = Date.now() + PROBE_INTERVAL;
        probe = true;
      }
      await cache.put(
        request,
        new Response(bytes, {
          headers: {
            "Content-Type": "application/json",
            "Cache-Control": "public, max-age=" + seconds,
            "X-Boomer-Stored": String(entry.at),
          },
        }),
      );
      if (probe) {
        operation = "check";
        const saved = await cache.match(request);
        if (Date.now() >= retryAt) {
          // A newer value can win the race between put and the readback.
          const storedAt = Number(saved?.headers.get("X-Boomer-Stored"));
          retention = saved?.ok && storedAt >= entry.at ? "present" : "absent";
          failure = undefined;
          if (!saved) retryAt = nextProbe;
        }
        await saved?.body?.cancel().catch(() => {});
      }
    } catch (error) {
      failedEdge(operation, error);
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
          const url = SITE_URL + "/_boomer/" + bucket + "/" + encodeURIComponent(key) + ".json";
          // Both REST GETs and MCP POSTs use a new, header-free GET key.
          const request = new Request(url, { method: "GET" });
          const hit = await this.shared(cache, request, key, previous?.at ?? -Infinity);
          if (hit && this.deadline(hit) > Date.now()) {
            path = "regional";
            return hit;
          }
          if (hit && this.options.compareMs) previous = hit;
          publish = (data) => keepReadAlive(this.publish(cache, request, data));
        }
        if (this.options.verified && workerBuild()) {
          try {
            const hit = await this.options.verified(key);
            const now = Date.now();
            if (
              hit &&
              hit.at > Math.max(previous?.at ?? -Infinity, this.invalidatedAt) &&
              hit.at <= now &&
              this.deadline(hit) > now &&
              cacheable(hit.value, key)
            ) {
              path = "verified";
              return hit;
            }
          } catch {
            // The shared store is optional, including during a rolling migration.
          }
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
