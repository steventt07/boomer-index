import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { drainScoreQueue, ingestPublicFeeds } from "@/lib/feeds.server";

const state = vi.hoisted(() => ({
  lookups: [] as Array<Record<string, unknown>>,
  scoreQueue: [] as Array<Record<string, unknown>>,
  queueUpserts: [] as Array<Record<string, unknown>>,
  queueUpdates: [] as Array<{ domain: unknown; values: Record<string, unknown> }>,
  cisaItems: [] as Array<{
    cveID: string;
    vendorProject: string;
    product: string;
    vulnerabilityName: string;
    dateAdded: string;
  }>,
  runLookupCalls: [] as string[],
}));

vi.mock("@/lib/cisa.server", () => ({
  loadCisaCatalog: vi.fn(async () => state.cisaItems),
}));

vi.mock("@/lib/boomer.server", () => ({
  runLookup: vi.fn(async (domain: string) => {
    state.runLookupCalls.push(domain);
    return { ok: true, result: { score: 42 } };
  }),
  searchPublicNews: vi.fn(async () => ({ status: 200, articles: [] })),
}));

vi.mock("@/lib/fortune500.server", () => ({
  queueFortune500: vi.fn(async () => undefined),
}));

vi.mock("@/lib/cohorts.server", () => ({
  queueCohorts: vi.fn(async () => ({ queued: 0, byCohort: { yc: 0, "ai-labs": 0 } })),
}));

vi.mock("@/lib/subprocessors.server", () => ({
  drainSubprocessors: vi.fn(async () => undefined),
  queueMajorVendors: vi.fn(async () => undefined),
}));

vi.mock("@/lib/logos.server", () => ({
  fillMissingLogos: vi.fn(async () => undefined),
  readBrandLogos: vi.fn(async () => new Map()),
}));

vi.mock("@/integrations/supabase/client.server", () => {
  class Query {
    private table: string;
    private filters: Array<{ col: string; val: unknown; op: "eq" | "lt" | "gte" | "in" }> = [];
    private pendingUpdate: Record<string, unknown> | null = null;
    private pendingUpsert: Array<Record<string, unknown>> | null = null;

    constructor(table: string) {
      this.table = table;
    }
    select() {
      return this;
    }
    eq(col: string, val: unknown) {
      this.filters.push({ col, val, op: "eq" });
      return this;
    }
    lt(col: string, val: unknown) {
      this.filters.push({ col, val, op: "lt" });
      return this;
    }
    gte(col: string, val: unknown) {
      this.filters.push({ col, val, op: "gte" });
      return this;
    }
    not() {
      return this;
    }
    in(col: string, val: unknown) {
      this.filters.push({ col, val, op: "in" });
      return this;
    }
    order() {
      return this;
    }
    limit() {
      return this;
    }
    upsert(payload: Record<string, unknown> | Array<Record<string, unknown>>) {
      this.pendingUpsert = Array.isArray(payload) ? payload : [payload];
      if (this.table === "score_queue") state.queueUpserts.push(...this.pendingUpsert);
      return this;
    }
    update(values: Record<string, unknown>) {
      this.pendingUpdate = values;
      return this;
    }
    private matches(row: Record<string, unknown>): boolean {
      return this.filters.every((f) => {
        const cur = row[f.col];
        if (f.op === "eq") return cur === f.val;
        if (f.op === "lt") {
          if (typeof cur === "number" && typeof f.val === "number") return cur < f.val;
          if (typeof cur === "string" && typeof f.val === "string") return cur < f.val;
          return false;
        }
        if (f.op === "gte") {
          if (typeof cur === "number" && typeof f.val === "number") return cur >= f.val;
          if (typeof cur === "string" && typeof f.val === "string") return cur >= f.val;
          return false;
        }
        if (f.op === "in") return Array.isArray(f.val) && f.val.includes(cur);
        return true;
      });
    }
    async execute() {
      if (this.pendingUpdate && this.table === "score_queue") {
        const domainFilter = this.filters.find((f) => f.col === "domain" && f.op === "eq");
        if (domainFilter)
          state.queueUpdates.push({ domain: domainFilter.val, values: this.pendingUpdate });
        for (const row of state.scoreQueue) {
          if (this.matches(row)) Object.assign(row, this.pendingUpdate);
        }
        return { data: [], error: null };
      }
      if (this.pendingUpsert) return { data: this.pendingUpsert, error: null };
      const source =
        this.table === "lookups"
          ? state.lookups
          : this.table === "score_queue"
            ? state.scoreQueue
            : [];
      return { data: source.filter((row) => this.matches(row)), error: null };
    }
    async maybeSingle() {
      const res = await this.execute();
      return { data: res.data[0] ?? null, error: null };
    }
    then<T = unknown, U = never>(
      resolve?: ((value: Awaited<ReturnType<Query["execute"]>>) => T | PromiseLike<T>) | null,
      reject?: ((reason: unknown) => U | PromiseLike<U>) | null,
    ) {
      return this.execute().then(resolve, reject);
    }
  }

  return {
    supabaseAdmin: {
      from: (table: string) => new Query(table),
      rpc: vi.fn(async () => ({ data: true, error: null })),
    },
  };
});

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-12-08T12:00:00Z"));
  vi.stubEnv("CONTEXT_DEV_API_KEY", "test-placeholder");
  state.lookups = [];
  state.scoreQueue = [];
  state.queueUpserts = [];
  state.queueUpdates = [];
  state.cisaItems = [];
  state.runLookupCalls = [];
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.clearAllMocks();
});

describe("event-driven feed re-scoring", () => {
  it("re-queues domains when a feed item is published after the cached lookup's scored_at day", async () => {
    state.cisaItems = [
      {
        cveID: "CVE-2026-1111",
        vendorProject: "Cisco",
        product: "IOS XE",
        vulnerabilityName: "New Cisco Advisory",
        dateAdded: "2026-12-07",
      },
      {
        cveID: "CVE-2026-2222",
        vendorProject: "Adobe",
        product: "Acrobat",
        vulnerabilityName: "Older Adobe Advisory",
        dateAdded: "2026-12-05",
      },
    ];
    state.lookups = [
      {
        domain: "cisco.com",
        incomplete: false,
        score: 40,
        scored_at: "2026-12-06T18:00:00.000Z",
        created_at: "2026-12-06T18:00:00.000Z",
      },
      {
        domain: "adobe.com",
        incomplete: false,
        score: 40,
        scored_at: "2026-12-06T18:00:00.000Z",
        created_at: "2026-12-06T18:00:00.000Z",
      },
    ];

    const summary = await ingestPublicFeeds();
    expect(summary?.items).toBe(2);
    expect(state.queueUpserts.map((row) => row["domain"])).toEqual(["cisco.com"]);
    expect(state.queueUpserts[0]).toMatchObject({ domain: "cisco.com", status: "queued" });
  });

  it("skips cache shortcut and runs runLookup when score_queue.updated_at is newer than lookups.created_at", async () => {
    state.scoreQueue = [
      {
        domain: "cisco.com",
        company_name: "Cisco",
        status: "queued",
        attempts: 0,
        updated_at: "2026-12-08T10:00:00.000Z",
      },
    ];
    state.lookups = [
      {
        domain: "cisco.com",
        incomplete: false,
        score: 40,
        created_at: "2026-12-06T10:00:00.000Z",
      },
    ];

    const drained = await drainScoreQueue(1);
    expect(drained).toEqual({ drained: 1, reason: "drained" });
    expect(state.runLookupCalls).toEqual(["cisco.com"]);
  });

  it("short-circuits as done without calling runLookup when lookups.created_at is already >= score_queue.updated_at", async () => {
    state.scoreQueue = [
      {
        domain: "adobe.com",
        company_name: "Adobe",
        status: "queued",
        attempts: 0,
        updated_at: "2026-12-06T08:00:00.000Z",
      },
    ];
    state.lookups = [
      {
        domain: "adobe.com",
        incomplete: false,
        score: 40,
        created_at: "2026-12-07T08:00:00.000Z",
      },
    ];

    const drained = await drainScoreQueue(1);
    expect(drained).toEqual({ drained: 0, reason: "queue_empty" });
    expect(state.runLookupCalls).toEqual([]);
    expect(
      state.queueUpdates.some((u) => u.domain === "adobe.com" && u.values["status"] === "done"),
    ).toBe(true);
  });
});
