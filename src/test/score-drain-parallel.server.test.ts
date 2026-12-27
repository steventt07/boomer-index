import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CURRENT_METHOD_VERSION } from "@/lib/history";
import { drainScoreQueue } from "@/lib/feeds.server";

const state = vi.hoisted(() => ({
  scoreQueue: [] as Array<Record<string, unknown>>,
  lookups: [] as Array<Record<string, unknown>>,
  leases: new Map<string, { owner: string; leaseUntilMs: number }>(),
  acquireLog: [] as Array<{ name: string; seconds: number; granted: boolean }>,
  releaseLog: [] as string[],
  capClaimAttempts: 0,
  capMax: 1000,
  capStop: false,
  runLookupCalls: [] as string[],
  runLookupImpl: null as ((domain: string) => Promise<unknown>) | null,
  onBeforeScoreQueueUpdate: null as
    | ((
        filters: Array<{ col: string; val: unknown; op: string }>,
        values: Record<string, unknown>,
      ) => void)
    | null,
}));

vi.mock("@/lib/boomer.server", () => ({
  runLookup: vi.fn(async (domain: string) => {
    state.runLookupCalls.push(domain);
    if (state.runLookupImpl) return state.runLookupImpl(domain);
    return { ok: true, result: { score: 25, incomplete: false } };
  }),
  searchPublicNews: vi.fn(async () => ({ status: 200, articles: [] })),
}));

vi.mock("@/lib/logos.server", () => ({
  readBrandLogos: vi.fn(async () => new Map()),
}));

vi.mock("@/lib/daily-hacks.server", () => ({
  fetchDailyHackFeeds: vi.fn(async () => ({ items: [], counts: { hibp: 0, sec8k: 0, rss: 0 } })),
}));

vi.mock("@/lib/threat-intel.server", () => ({
  fetchExternalCveFeeds: vi.fn(async () => ({ items: [], counts: { zeroWire: 0, cveNow: 0 } })),
}));

vi.mock("@/lib/fortune500.server", () => ({
  queueFortune500: vi.fn(async () => undefined),
}));

vi.mock("@/lib/cohorts.server", () => ({
  queueCohorts: vi.fn(async () => ({ queued: 0, byCohort: { yc: 0, "ai-labs": 0 } })),
}));

vi.mock("@/lib/cisa.server", () => ({
  loadCisaCatalog: vi.fn(async () => []),
}));

vi.mock("@/integrations/supabase/client.server", () => {
  class Query {
    private filters: Array<{
      col: string;
      val: unknown;
      op: "eq" | "lt" | "gte" | "in" | "not_null";
    }> = [];
    private sorts: Array<{ col: string; ascending: boolean }> = [];
    private headOnly = false;
    private maxRows: number | null = null;
    private pendingUpdate: Record<string, unknown> | null = null;

    constructor(private readonly table: string) {}

    private tableRows(): Array<Record<string, unknown>> {
      if (this.table === "score_queue") return state.scoreQueue;
      if (this.table === "lookups") return state.lookups;
      return [];
    }

    select(_cols = "*", opts?: { count?: string; head?: boolean }) {
      this.headOnly = Boolean(opts?.head);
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
    not(col: string, op: string, val: unknown) {
      if (op === "is" && val === null) {
        this.filters.push({ col, val: null, op: "not_null" });
      }
      return this;
    }
    in(col: string, val: unknown[]) {
      this.filters.push({ col, val, op: "in" });
      return this;
    }
    order(col: string, opts?: { ascending?: boolean }) {
      this.sorts.push({ col, ascending: opts?.ascending !== false });
      return this;
    }
    limit(n: number) {
      this.maxRows = n;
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
        if (f.op === "not_null") return cur !== null && cur !== undefined;
        if (f.op === "in") return Array.isArray(f.val) && f.val.includes(cur);
        if (f.op === "lt") {
          if (typeof cur === "number" && typeof f.val === "number") return cur < f.val;
          return typeof cur === typeof f.val && String(cur) < String(f.val);
        }
        if (f.op === "gte") {
          if (typeof cur === "number" && typeof f.val === "number") return cur >= f.val;
          return typeof cur === typeof f.val && String(cur) >= String(f.val);
        }
        return true;
      });
    }

    async execute(): Promise<{
      data: Array<Record<string, unknown>> | null;
      count?: number;
      error: null;
    }> {
      if (this.pendingUpdate) {
        if (this.table === "score_queue" && state.onBeforeScoreQueueUpdate) {
          state.onBeforeScoreQueueUpdate(this.filters, this.pendingUpdate);
        }
        const matched: Array<Record<string, unknown>> = [];
        for (const row of this.tableRows()) {
          if (this.matches(row)) {
            Object.assign(row, this.pendingUpdate);
            matched.push({ ...row });
          }
        }
        return { data: matched, error: null };
      }

      let rows = this.tableRows()
        .filter((row) => this.matches(row))
        .map((row) => ({ ...row }));

      if (this.sorts.length) {
        rows.sort((a, b) => {
          for (const s of this.sorts) {
            const av = a[s.col];
            const bv = b[s.col];
            if (av === bv) continue;
            if (av == null) return 1;
            if (bv == null) return -1;
            const cmp =
              typeof av === "number" && typeof bv === "number"
                ? av - bv
                : String(av).localeCompare(String(bv));
            if (cmp !== 0) return s.ascending ? cmp : -cmp;
          }
          return 0;
        });
      }

      const count = rows.length;
      if (this.maxRows !== null) rows = rows.slice(0, this.maxRows);

      return this.headOnly
        ? { data: null, count, error: null }
        : { data: rows, count, error: null };
    }

    async maybeSingle() {
      const res = await this.execute();
      return { data: res.data?.[0] ?? null, error: null };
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
      rpc: vi.fn(async (fn: string, args: Record<string, unknown>) => {
        if (fn === "acquire_job_lease") {
          const name = String(args?.["p_name"] ?? "");
          const owner = String(args?.["p_owner"] ?? "");
          const seconds = Number(args?.["p_seconds"] ?? 0);
          const nowMs = Date.now();
          const existing = state.leases.get(name);
          if (existing && existing.leaseUntilMs >= nowMs) {
            state.acquireLog.push({ name, seconds, granted: false });
            return { data: false, error: null };
          }
          state.leases.set(name, { owner, leaseUntilMs: nowMs + seconds * 1000 });
          state.acquireLog.push({ name, seconds, granted: true });
          return { data: true, error: null };
        }
        if (fn === "release_job_lease") {
          const name = String(args?.["p_name"] ?? "");
          const owner = String(args?.["p_owner"] ?? "");
          const existing = state.leases.get(name);
          if (existing && existing.owner === owner) {
            state.leases.delete(name);
          }
          state.releaseLog.push(name);
          return { data: null, error: null };
        }
        if (fn === "claim_auto_score_slot") {
          if (state.capStop || state.capClaimAttempts >= state.capMax) {
            return { data: false, error: null };
          }
          state.capClaimAttempts += 1;
          return { data: true, error: null };
        }
        return { data: true, error: null };
      }),
    },
  };
});

function queuedRow(domain: string, priority = 100, index = 0) {
  return {
    domain,
    company_name: domain,
    status: "queued",
    attempts: 0,
    last_error: null,
    priority,
    created_at: `2026-12-10T00:${String(index).padStart(2, "0")}:00.000Z`,
    updated_at: `2026-12-10T00:${String(index).padStart(2, "0")}:00.000Z`,
  };
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-12-10T12:00:00.000Z"));
  vi.stubEnv("CONTEXT_DEV_API_KEY", "test-key");
  vi.spyOn(console, "info").mockImplementation(() => undefined);
  vi.spyOn(console, "error").mockImplementation(() => undefined);
  state.scoreQueue = [];
  state.lookups = [];
  state.leases.clear();
  state.acquireLog = [];
  state.releaseLog = [];
  state.capClaimAttempts = 0;
  state.capMax = 1000;
  state.capStop = false;
  state.runLookupCalls = [];
  state.runLookupImpl = null;
  state.onBeforeScoreQueueUpdate = null;
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  vi.clearAllMocks();
});

describe("parallel-safe score queue drain", () => {
  it.each(["0", "-10", "2.5", "invalid"])(
    "refuses a disabled score budget %s before claiming a slot",
    async (raw) => {
      vi.stubEnv("AUTO_SCORE_DAILY_CAP", raw);
      state.scoreQueue = [queuedRow("disabled.example")];
      expect(await drainScoreQueue(1)).toEqual({
        drained: 0,
        reason: "daily_cap_or_provider_pause",
      });
      expect(state.capClaimAttempts).toBe(0);
      expect(state.runLookupCalls).toHaveLength(0);
      expect(state.scoreQueue[0]).toMatchObject({ status: "queued", attempts: 0 });
    },
  );
  it("runs two concurrent drainScoreQueue calls on distinct slot leases and never double-claims any domain", async () => {
    state.scoreQueue = Array.from({ length: 6 }, (_, i) =>
      queuedRow(`co-${i}.example`, 100 + i, i),
    );
    state.runLookupImpl = async () => {
      await vi.advanceTimersByTimeAsync(1_000);
      return { ok: true, result: { score: 30, incomplete: false } };
    };

    const [a, b] = await Promise.all([drainScoreQueue(), drainScoreQueue()]);
    expect(a.drained + b.drained).toBe(6);
    expect(state.runLookupCalls).toHaveLength(6);
    expect(new Set(state.runLookupCalls).size).toBe(6);
    expect(state.scoreQueue.every((row) => row["status"] === "done")).toBe(true);
    expect(
      state.acquireLog
        .filter((l) => l.granted && l.name.startsWith("score-drain-"))
        .map((l) => l.name),
    ).toEqual(["score-drain-0", "score-drain-1"]);
  });

  it("never double-claims when two concurrent workers race on a single queued domain", async () => {
    state.scoreQueue = [queuedRow("solo.example", 10, 0)];
    state.runLookupImpl = async () => {
      await vi.advanceTimersByTimeAsync(1_000);
      return { ok: true, result: { score: 20, incomplete: false } };
    };

    const [a, b] = await Promise.all([drainScoreQueue(), drainScoreQueue()]);
    expect(a.drained + b.drained).toBe(1);
    expect(state.runLookupCalls).toEqual(["solo.example"]);
    expect(state.scoreQueue[0]?.["status"]).toBe("done");
    expect(state.scoreQueue[0]?.["attempts"]).toBe(1);
  });

  it("returns all_workers_busy when every configured slot lease is held", async () => {
    vi.stubEnv("SCORE_DRAIN_WORKERS", "2");
    state.scoreQueue = [queuedRow("busy-0.example", 10, 0), queuedRow("busy-1.example", 20, 1)];

    let started = 0;
    let notifyBothStarted!: () => void;
    const bothStarted = new Promise<void>((resolve) => {
      notifyBothStarted = resolve;
    });
    let releaseWorkers!: () => void;
    const gate = new Promise<void>((resolve) => {
      releaseWorkers = resolve;
    });
    state.runLookupImpl = async () => {
      started += 1;
      if (started === 2) notifyBothStarted();
      await gate;
      return { ok: true, result: { score: 40, incomplete: false } };
    };

    const w0 = drainScoreQueue();
    const w1 = drainScoreQueue();
    try {
      await bothStarted;
      expect(state.leases.has("score-drain-0")).toBe(true);
      expect(state.leases.has("score-drain-1")).toBe(true);

      const thirdAfterDrain = vi.fn(async () => {});
      const w2 = await drainScoreQueue({ afterDrain: thirdAfterDrain });
      expect(w2).toEqual({ drained: 0, reason: "all_workers_busy" });
      expect(thirdAfterDrain).not.toHaveBeenCalled();
    } finally {
      releaseWorkers();
      await Promise.allSettled([w0, w1]);
    }
  });

  it("re-selects immediately on a lost claim race without consuming a daily cap slot", async () => {
    state.scoreQueue = [queuedRow("first.example", 10, 0), queuedRow("second.example", 20, 1)];

    let simulatedRace = false;
    state.onBeforeScoreQueueUpdate = (filters, values) => {
      const domain = filters.find((f) => f.col === "domain" && f.op === "eq")?.val;
      if (!simulatedRace && domain === "first.example" && values["status"] === "running") {
        simulatedRace = true;
        // Another worker wins the race right before our conditional UPDATE executes.
        const firstRow = state.scoreQueue.find((r) => r["domain"] === "first.example")!;
        firstRow["status"] = "running";
        firstRow["attempts"] = 1;
      }
    };

    const summary = await drainScoreQueue();
    expect(summary).toEqual({ drained: 1, reason: "drained" });
    expect(state.runLookupCalls).toEqual(["second.example"]);
    expect(state.capClaimAttempts).toBe(1);
    expect(state.scoreQueue.find((r) => r["domain"] === "second.example")?.["status"]).toBe("done");
  });

  it("restores claimed row to queued with original attempts when daily cap is exhausted", async () => {
    state.capMax = 0;
    state.scoreQueue = [
      {
        domain: "capped.example",
        company_name: "Capped",
        status: "queued",
        attempts: 1,
        last_error: "upstream_error",
        priority: 10,
        created_at: "2026-12-10T00:00:00.000Z",
        updated_at: "2026-12-10T01:00:00.000Z",
      },
    ];

    const summary = await drainScoreQueue();
    expect(summary).toEqual({ drained: 0, reason: "daily_cap_or_provider_pause" });
    expect(state.runLookupCalls).toEqual([]);
    expect(state.scoreQueue[0]).toMatchObject({
      domain: "capped.example",
      status: "queued",
      attempts: 1,
      updated_at: "2026-12-10T01:00:00.000Z",
    });
  });

  it("stops starting lookups once elapsed + max(30s, 1.25 * longest) reaches budgetMs", async () => {
    state.scoreQueue = Array.from({ length: 6 }, (_, i) =>
      queuedRow(`budget-${i}.example`, 10 + i, i),
    );
    state.runLookupImpl = async () => {
      await vi.advanceTimersByTimeAsync(35_000);
      return { ok: true, result: { score: 25, incomplete: false } };
    };

    // After 3 lookups: elapsed=105_000ms, estimate=1.25*35_000=43_750ms -> 148_750 >= 120_000 => stops.
    const summary = await drainScoreQueue({ budgetMs: 120_000 });
    expect(summary).toEqual({ drained: 3, reason: "time_budget" });
    expect(state.runLookupCalls).toHaveLength(3);
    expect(state.scoreQueue.filter((r) => r["status"] === "done")).toHaveLength(3);
    expect(state.scoreQueue.filter((r) => r["status"] === "queued")).toHaveLength(3);
  });

  it("enforces the internal safety cap of 25 items per tick", async () => {
    state.scoreQueue = Array.from({ length: 30 }, (_, i) =>
      queuedRow(`cap25-${i}.example`, 10 + i, i),
    );
    const summary = await drainScoreQueue();
    expect(summary).toEqual({ drained: 25, reason: "drained" });
    expect(state.runLookupCalls).toHaveLength(25);
    expect(state.scoreQueue.filter((r) => r["status"] === "queued")).toHaveLength(5);
  });

  it("runs maintenance at most once per ~minute across concurrent ticks, even while draining, and skips if <20s budget left", async () => {
    state.scoreQueue = Array.from({ length: 4 }, (_, i) =>
      queuedRow(`maint-${i}.example`, 10 + i, i),
    );
    state.runLookupImpl = async () => {
      await vi.advanceTimersByTimeAsync(1_000);
      return { ok: true, result: { score: 25, incomplete: false } };
    };

    const afterDrain = vi.fn(async () => {});
    const [r1, r2] = await Promise.all([
      drainScoreQueue({ afterDrain }),
      drainScoreQueue({ afterDrain }),
    ]);
    expect(r1.drained + r2.drained).toBe(4);
    expect(afterDrain).toHaveBeenCalledTimes(1);

    // Another tick within the 180s score-maintenance cooldown skips maintenance.
    await vi.advanceTimersByTimeAsync(20_000);
    await drainScoreQueue({ afterDrain });
    expect(afterDrain).toHaveBeenCalledTimes(1);

    // Once cooldown expires (>180s), maintenance runs again.
    await vi.advanceTimersByTimeAsync(165_000);
    await drainScoreQueue({ afterDrain });
    expect(afterDrain).toHaveBeenCalledTimes(2);

    // When <20s budget remains after lookups, maintenance is skipped without acquiring score-maintenance.
    await vi.advanceTimersByTimeAsync(60_000);
    state.scoreQueue = Array.from({ length: 3 }, (_, i) =>
      queuedRow(`tight-${i}.example`, 10 + i, i),
    );
    state.runLookupImpl = async () => {
      await vi.advanceTimersByTimeAsync(35_000);
      return { ok: true, result: { score: 25, incomplete: false } };
    };
    const tightAfterDrain = vi.fn(async () => {});
    const tightSummary = await drainScoreQueue({ budgetMs: 120_000, afterDrain: tightAfterDrain });
    expect(tightSummary).toEqual({ drained: 3, reason: "time_budget" });
    expect(tightAfterDrain).not.toHaveBeenCalled();
  });
});

describe("durable queue acknowledgements", () => {
  it("does not count a completion which lost ownership", async () => {
    state.scoreQueue = [queuedRow("changed.example")];
    state.onBeforeScoreQueueUpdate = (_filters, values) => {
      if (values["status"] === "done") state.scoreQueue[0]!["attempts"] = 2;
    };
    expect(await drainScoreQueue(1)).toEqual({ drained: 0, reason: "completion_unconfirmed" });
    expect(state.runLookupCalls).toHaveLength(1);
    expect(state.scoreQueue[0]?.["status"]).toBe("running");
  });
  it("acknowledges a durable save after the previous worker lost its acknowledgement without another purchase", async () => {
    const domain = "saved.example";
    state.scoreQueue = [{ ...queuedRow(domain), attempts: 1, status: "running" }];
    state.lookups = [
      {
        domain,
        created_at: "2026-12-10T00:02:00+00:00",
        method_version: CURRENT_METHOD_VERSION,
        score: 14,
        incomplete: false,
      },
    ];
    expect(await drainScoreQueue(1)).toMatchObject({ drained: 0 });
    expect(state.scoreQueue[0]).toMatchObject({ status: "done", attempts: 1 });
    expect(state.capClaimAttempts).toBe(0);
    expect(state.runLookupCalls).toEqual([]);
  });
  it("parks a failed save for investigation without repurchasing it", async () => {
    state.scoreQueue = [queuedRow("unsaved.example")];
    state.runLookupImpl = async () => ({ ok: false, code: "save_failed", message: "Not stored." });
    expect(await drainScoreQueue(1)).toMatchObject({ drained: 0, reason: "save_failed" });
    expect(state.scoreQueue[0]).toMatchObject({ status: "failed", last_error: "save_failed" });
    await drainScoreQueue(1);
    expect(state.runLookupCalls).toEqual(["unsaved.example"]);
  });
  it("honors the remaining cron time even if the configured budget is bigger", async () => {
    state.scoreQueue = [queuedRow("late.example")];
    const afterDrain = vi.fn();
    const result = await drainScoreQueue({
      deadline: Date.now() + 2000,
      budgetMs: 120_000,
      afterDrain,
    });
    expect(result).toEqual({ drained: 0, reason: "time_budget" });
    expect(state.capClaimAttempts).toBe(0);
    expect(state.runLookupCalls).toHaveLength(0);
    expect(afterDrain).not.toHaveBeenCalled();
  });
});
