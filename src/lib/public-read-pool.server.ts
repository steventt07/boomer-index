import { SHARE_LOAD_MS } from "./server-cache";

// Bound distinct cold reads per worker. Call this *inside* getOrLoad so a
// thousand readers of one key use one slot. Each caller executes its own I/O.
export class PublicReadPool {
  private readonly active = new Map<symbol, number>();
  private readonly waiting = new Set<() => void>();

  constructor(
    private readonly slots: number,
    private readonly maxWaiting: number,
    private readonly waitMs: number,
  ) {}

  private claim() {
    const token = Symbol();
    this.active.set(token, Date.now());
    return token;
  }

  private acquire(): Promise<symbol> | symbol {
    if (this.active.size < this.slots) return this.claim();
    // A dropped worker request may never settle. A late release must not
    // free the replacement's slot, even if it has the same cache key.
    const now = Date.now();
    for (const [token, started] of this.active) {
      if (now - started >= SHARE_LOAD_MS) this.active.delete(token);
      else break;
    }
    if (this.active.size < this.slots) return this.claim();
    if (this.waiting.size >= this.maxWaiting) throw new Error("Saved reads are busy.");
    return new Promise((resolve, reject) => {
      const grant = () => {
        clearTimeout(timer);
        this.waiting.delete(grant);
        if (Date.now() - now >= this.waitMs) reject(new Error("Saved read timed out."));
        else resolve(this.claim());
      };
      const timer = setTimeout(() => {
        this.waiting.delete(grant);
        reject(new Error("Saved read timed out."));
      }, this.waitMs);
      this.waiting.add(grant);
    });
  }

  async run<T>(load: () => Promise<T>): Promise<T> {
    const slot = this.acquire();
    const token = typeof slot === "symbol" ? slot : await slot;
    try {
      return await load();
    } finally {
      if (this.active.delete(token)) {
        while (this.active.size < this.slots && this.waiting.size) {
          this.waiting.values().next().value!();
        }
      }
    }
  }
}

// Each cold direct history read may run two database queries in parallel.
export const publicReadPool = new PublicReadPool(48, 2048, 4000);
