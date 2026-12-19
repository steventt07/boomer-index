import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { BACKFILL_RESET_STATE_ID } from "@/lib/backfill";
import {
  ensureBackfillRequeueOnce,
  readBackfillStatus,
  runBackfillRequeue,
} from "@/lib/backfill.server";
import { runLookup } from "@/lib/boomer.server";
import { drainScoreQueue } from "@/lib/feeds.server";
import { CURRENT_METHOD_VERSION } from "@/lib/history";
import { readCachedLookup } from "@/lib/leaderboard.server";
import { Route as BackfillStatusRoute } from "@/routes/api/public/jobs/backfill-status";
import { Route as RequeueBackfillRoute } from "@/routes/api/public/jobs/requeue-backfill";

const state = vi.hoisted(() => ({
  lookups: [] as Array<Record<string, unknown>>,
  scoreQueue: [] as Array<Record<string, unknown>>,
  brandLogos: [] as Array<Record<string, unknown>>,
  feedItems: [] as Array<Record<string, unknown>>,
  feedState: [] as Array<Record<string, unknown>>,
  autoScoreDaily: [] as Array<Record<string, unknown>>,
  historyWrites: [] as Array<Record<string, unknown>>,
  lookupUpserts: [] as Array<Record<string, unknown>>,
  priorityColumnMissing: false,
  dailySlotsClaimed: 0,
  dailyCapStop: false,
  cronAuthError: null as Response | null,
}));

vi.mock("@tanstack/react-router", () => ({
  createFileRoute: () => (config: unknown) => config,
}));
vi.mock("@tanstack/react-start/server", () => ({
  getRequest: () => ({}),
}));
vi.mock("@/integrations/supabase/cron-auth", () => ({
  authenticateCronRequest: vi.fn(async () => state.cronAuthError),
}));
vi.mock("@/lib/official-records.server", () => ({
  fetchOfficialRecords: vi.fn(async () => ({})),
  fetchGithubReleases: vi.fn(async () => null),
}));
vi.mock("@/lib/agentic-registries.server", () => ({
  fetchAgenticOfficialRecords: vi.fn(async () => null),
  probeSdkDocsForDomain: vi.fn(async () => null),
}));
vi.mock("@/lib/security-registries.server", () => ({
  fetchSecurityOfficialRecords: vi.fn(async () => null),
}));
vi.mock("@/lib/daily-hacks.server", () => ({
  findHibpBreachesForDomain: vi.fn(async () => []),
}));
vi.mock("@/lib/hygiene.server", () => ({
  fetchHygieneRecords: vi.fn(async () => null),
}));
vi.mock("@/lib/subprocessor-breaches.server", () => ({
  readSubprocessorBreachesForScoring: vi.fn(async () => []),
}));
vi.mock("@/lib/logos.server", () => ({
  readBrandLogos: vi.fn(async () => new Map()),
  fillMissingLogos: vi.fn(async () => 0),
}));

vi.mock("@/integrations/supabase/client.server", () => {
  class Query {
    private filters: Array<{
      col: string;
      val: unknown;
      op: "eq" | "lt" | "gte" | "in" | "not_null";
    }> = [];
    private sorts: Array<{ col: string; ascending: boolean }> = [];
    private selectCols = "*";
    private headOnly = false;
    private rangeBounds: [number, number] | null = null;
    private maxRows: number | null = null;
    private pendingUpdate: Record<string, unknown> | null = null;
    private pendingUpsert: {
      rows: Array<Record<string, unknown>>;
      ignoreDuplicates?: boolean;
    } | null = null;

    constructor(private readonly table: string) {}

    private tableRows(): Array<Record<string, unknown>> {
      if (this.table === "lookups") return state.lookups;
      if (this.table === "score_queue") return state.scoreQueue;
      if (this.table === "brand_logos") return state.brandLogos;
      if (this.table === "feed_items") return state.feedItems;
      if (this.table === "feed_state") return state.feedState;
      if (this.table === "auto_score_daily") return state.autoScoreDaily;
      if (this.table === "score_history") return state.historyWrites;
      return [];
    }

    select(cols = "*", opts?: { count?: string; head?: boolean }) {
      this.selectCols = cols;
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
    ilike() {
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
    range(from: number, to: number) {
      this.rangeBounds = [from, to];
      return this;
    }
    limit(n: number) {
      this.maxRows = n;
      return this;
    }
    upsert(
      payload: Record<string, unknown> | Array<Record<string, unknown>>,
      opts?: { ignoreDuplicates?: boolean },
    ) {
      const rows = Array.isArray(payload) ? payload : [payload];
      this.pendingUpsert = { rows, ...(opts?.ignoreDuplicates ? { ignoreDuplicates: true } : {}) };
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

    async execute(): Promise<{ data: unknown[] | null; count?: number; error: unknown }> {
      if (
        this.table === "score_queue" &&
        state.priorityColumnMissing &&
        (this.selectCols.includes("priority") ||
          this.sorts.some((s) => s.col === "priority") ||
          this.pendingUpsert?.rows.some((r) => "priority" in r))
      ) {
        return {
          data: null,
          error: {
            code: "42703",
            message: 'column "priority" of relation "score_queue" does not exist',
          },
        };
      }

      if (this.pendingUpdate) {
        const matched: Array<Record<string, unknown>> = [];
        for (const row of this.tableRows()) {
          if (this.matches(row)) {
            Object.assign(row, this.pendingUpdate);
            matched.push({ ...row });
          }
        }
        return { data: matched, error: null };
      }

      if (this.pendingUpsert) {
        const target = this.tableRows();
        const keyCol =
          this.table === "feed_state" ? "id" : this.table === "auto_score_daily" ? "day" : "domain";
        for (const rawRow of this.pendingUpsert.rows) {
          const row = { ...rawRow };
          if (this.table === "lookups") state.lookupUpserts.push(row);
          if (this.table === "score_history") state.historyWrites.push(row);
          const idx = target.findIndex((existing) => existing[keyCol] === row[keyCol]);
          if (idx >= 0) {
            if (!this.pendingUpsert.ignoreDuplicates) {
              target[idx] = { ...target[idx], ...row };
            }
          } else {
            if (this.table === "score_queue" && !row["created_at"]) {
              row["created_at"] = new Date().toISOString();
            }
            target.push(row);
          }
        }
        return { data: this.pendingUpsert.rows, error: null };
      }

      let rows: Array<Record<string, unknown>> = this.tableRows()
        .filter((row) => this.matches(row))
        .map((row): Record<string, unknown> => {
          if (this.table === "lookups" && this.selectCols.includes("methodVersion")) {
            const res = row["result"] as { methodVersion?: string | null } | undefined;
            return { ...row, method_version: row["method_version"] ?? res?.methodVersion ?? null };
          }
          return { ...row };
        });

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
      if (this.rangeBounds) {
        rows = rows.slice(this.rangeBounds[0], this.rangeBounds[1] + 1);
      } else if (this.maxRows !== null) {
        rows = rows.slice(0, this.maxRows);
      }

      return this.headOnly
        ? { data: null, count, error: null }
        : { data: rows, count, error: null };
    }

    async maybeSingle() {
      const res = await this.execute();
      if (res.error) return { data: null, error: res.error };
      return { data: (res.data?.[0] as Record<string, unknown> | undefined) ?? null, error: null };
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
      rpc: vi.fn(async (fn: string, args?: Record<string, unknown>) => {
        if (fn === "claim_auto_score_slot") {
          const cap = Number(args?.["p_cap"] ?? 1000);
          if (state.dailyCapStop || state.dailySlotsClaimed >= cap) {
            return { data: false, error: null };
          }
          state.dailySlotsClaimed += 1;
          return { data: true, error: null };
        }
        return { data: true, error: null };
      }),
    },
  };
});

function stubContextApi(mode: "complete" | "incomplete" | "quota") {
  return vi.fn(async (url: string | URL | Request) => {
    const u = String(url);
    if (mode === "quota" && u.endsWith("/web/answers")) {
      return new Response(JSON.stringify({ error: "quota" }), { status: 429 });
    }
    if (u.endsWith("/brand/retrieve")) {
      return new Response(JSON.stringify({ brand: { domain: "acme.test", title: "Acme" } }), {
        status: 200,
      });
    }
    if (u.endsWith("/web/answers")) {
      return new Response(
        JSON.stringify({
          json_content:
            mode === "complete"
              ? { security_program: { trust_page_url: "https://acme.test/security" } }
              : {},
        }),
        { status: 200 },
      );
    }
    return new Response(JSON.stringify({ data: [] }), { status: 200 });
  });
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-12-10T20:30:00Z"));
  vi.stubEnv("CONTEXT_DEV_API_KEY", "test-key");
  state.lookups = [];
  state.scoreQueue = [];
  state.brandLogos = [];
  state.feedItems = [];
  state.feedState = [];
  state.autoScoreDaily = [];
  state.historyWrites = [];
  state.lookupUpserts = [];
  state.priorityColumnMissing = false;
  state.dailySlotsClaimed = 0;
  state.dailyCapStop = false;
  state.cronAuthError = null;
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.clearAllMocks();
});

describe("priority backfill drain, rescore safety, and cron jobs", () => {
  it("drains T0 before T4 even when T4 has an older created_at, and logs progress without secrets", async () => {
    vi.stubGlobal("fetch", stubContextApi("complete"));
    const infoSpy = vi.spyOn(console, "info").mockImplementation(() => undefined);

    state.scoreQueue = [
      {
        domain: "walmart.com",
        company_name: "Walmart",
        status: "queued",
        attempts: 0,
        priority: 401,
        created_at: "2025-01-01T00:00:00.000Z",
        updated_at: "2025-01-01T00:00:00.000Z",
      },
      {
        domain: "acme.test",
        company_name: "Acme",
        status: "queued",
        attempts: 0,
        priority: 10,
        created_at: "2026-12-10T00:00:00.000Z",
        updated_at: "2026-12-10T00:00:00.000Z",
      },
    ];

    const summary = await drainScoreQueue(1);
    expect(summary).toEqual({ drained: 1, reason: "drained" });
    expect(state.scoreQueue.find((r) => r["domain"] === "acme.test")?.["status"]).toBe("done");
    expect(state.scoreQueue.find((r) => r["domain"] === "walmart.com")?.["status"]).toBe("queued");

    expect(infoSpy).toHaveBeenCalledWith(
      "[backfill] domain=acme.test tier=T0 result=ok remaining=1",
    );
    expect(infoSpy.mock.calls.flat().join("\n")).not.toContain("test-key");
  });

  it("falls back to created_at ordering when priority column is not yet migrated, and recovers 5m stuck running rows", async () => {
    state.priorityColumnMissing = true;
    vi.stubGlobal("fetch", stubContextApi("complete"));
    state.scoreQueue = [
      {
        domain: "acme.test",
        company_name: "Acme",
        status: "running",
        attempts: 1,
        created_at: "2026-12-10T10:00:00.000Z",
        updated_at: "2026-12-10T20:20:00.000Z", // 10 minutes stale (> 5m)
      },
    ];

    const summary = await drainScoreQueue(1);
    expect(summary).toEqual({ drained: 1, reason: "drained" });
    expect(state.scoreQueue[0]?.["status"]).toBe("done");
  });

  it("preserves existing real score when rescore returns incomplete security data, and marks method shift restated in history", async () => {
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    state.lookups = [
      {
        domain: "acme.test",
        name: "Acme",
        score: 22,
        incomplete: false,
        scored_at: "2026-12-08T00:00:00.000Z",
        created_at: "2026-12-08T00:00:00.000Z",
        result: {
          company: { name: "Acme", domain: "acme.test", logo: null },
          score: 22,
          incomplete: false,
          methodVersion: "v8-hygiene-kev",
          researchedAt: "2026-12-08T00:00:00.000Z",
          metrics: [],
          missingMetrics: [],
        },
      },
    ];

    // Incomplete rescore must leave old score intact.
    vi.stubGlobal("fetch", stubContextApi("incomplete"));
    const incompleteRes = await runLookup("acme.test", "auto-score-queue", {
      forceFresh: true,
      queueJob: true,
    });
    expect(incompleteRes).toMatchObject({ ok: false, code: "incomplete_rescore" });
    expect(state.lookupUpserts).toHaveLength(0);
    expect(state.lookups[0]?.["score"]).toBe(22);
    expect(warnSpy).toHaveBeenCalledWith(expect.stringContaining("preserved existing score"));

    // Successful rescore across method version saves new score and sets restated=true in history.
    vi.stubGlobal("fetch", stubContextApi("complete"));
    const okRes = await runLookup("acme.test", "auto-score-queue", {
      forceFresh: true,
      queueJob: true,
    });
    expect(okRes.ok).toBe(true);
    expect(state.lookupUpserts).toHaveLength(1);
    await vi.waitFor(() => expect(state.historyWrites).toHaveLength(1));
    expect(state.historyWrites[0]).toMatchObject({
      domain: "acme.test",
      method_version: CURRENT_METHOD_VERSION,
      restated: true,
    });
  });

  it("enforces daily cap and stops auto-scoring on 429 provider_quota while visitor page reads spend 0 credits", async () => {
    vi.stubEnv("AUTO_SCORE_DAILY_CAP", "1");
    state.lookups = [
      {
        domain: "stale.test",
        name: "Stale Co",
        score: 35,
        incomplete: false,
        scored_at: "2026-12-01T00:00:00.000Z",
        created_at: "2026-12-01T00:00:00.000Z",
        result: {
          company: { name: "Stale Co", domain: "stale.test", logo: null },
          score: 35,
          incomplete: false,
          methodVersion: "v4-signals",
          researchedAt: "2026-12-01T00:00:00.000Z",
          metrics: [],
          missingMetrics: [],
        },
      },
    ];

    const fetchMock = stubContextApi("quota");
    vi.stubGlobal("fetch", fetchMock);

    // Visitor viewing stale page makes 0 context.dev calls.
    const cachedView = await readCachedLookup("stale.test");
    expect(cachedView.ok).toBe(true);
    if (cachedView.ok) {
      expect(cachedView.result).toMatchObject({
        methodVersion: CURRENT_METHOD_VERSION,
        score: null,
        incomplete: true,
      });
      expect(state.lookups[0]?.["score"]).toBe(35);
    }
    expect(fetchMock).not.toHaveBeenCalled();

    // Queue drain hitting 429 stops for the day.
    state.scoreQueue = [
      {
        domain: "acme.test",
        company_name: "Acme",
        status: "queued",
        attempts: 0,
        priority: 10,
        created_at: "2026-12-10T00:00:00.000Z",
        updated_at: "2026-12-10T00:00:00.000Z",
      },
      {
        domain: "second.test",
        company_name: "Second",
        status: "queued",
        attempts: 0,
        priority: 20,
        created_at: "2026-12-10T00:00:00.000Z",
        updated_at: "2026-12-10T00:00:00.000Z",
      },
    ];
    const quotaDrain = await drainScoreQueue(1);
    expect(quotaDrain).toEqual({ drained: 0, reason: "provider_quota" });
    expect(state.autoScoreDaily[0]?.["stop_reason"]).toMatch(/402 or 429/);

    // Subsequent call after daily cap reached stops with daily_cap_or_provider_pause.
    const capDrain = await drainScoreQueue(1);
    expect(capDrain).toEqual({ drained: 0, reason: "daily_cap_or_provider_pause" });
  });

  it("handles requeue-backfill dryRun, cron auth, migration_required guard, and backfill-status", async () => {
    const requeueHandler = (
      RequeueBackfillRoute as unknown as {
        server: { handlers: { POST: (arg: { request: Request }) => Promise<Response> } };
      }
    ).server.handlers.POST;
    const statusHandler = (
      BackfillStatusRoute as unknown as {
        server: { handlers: { GET: (arg: { request: Request }) => Promise<Response> } };
      }
    ).server.handlers.GET;

    state.cronAuthError = new Response("Unauthorized", { status: 401 });
    expect(
      (
        await requeueHandler({
          request: new Request("http://localhost/api/public/jobs/requeue-backfill", {
            method: "POST",
          }),
        })
      ).status,
    ).toBe(401);
    expect(
      (
        await statusHandler({
          request: new Request("http://localhost/api/public/jobs/backfill-status"),
        })
      ).status,
    ).toBe(401);

    state.cronAuthError = null;
    const fetchMock = vi.fn(() => {
      throw new Error("Backfill endpoints must spend 0 credits");
    });
    vi.stubGlobal("fetch", fetchMock);

    // Dry run writes nothing and returns dryRun=true.
    const dryRes = await requeueHandler({
      request: new Request("http://localhost/api/public/jobs/requeue-backfill?dryRun=1", {
        method: "POST",
      }),
    });
    expect(dryRes.status).toBe(200);
    const dryJson = await dryRes.json();
    expect(dryJson.dryRun).toBe(true);
    expect(dryJson.total).toBeGreaterThan(500);
    expect(dryJson.estimatedCredits).toBe(dryJson.total * 22);
    expect(state.scoreQueue).toHaveLength(0);
    expect(fetchMock).not.toHaveBeenCalled();

    // Missing priority column blocks real requeue with 409.
    state.priorityColumnMissing = true;
    const blocked = await requeueHandler({
      request: new Request("http://localhost/api/public/jobs/requeue-backfill", { method: "POST" }),
    });
    expect(blocked.status).toBe(409);
    expect((await blocked.json()).code).toBe("migration_required");

    // Once priority column exists, real requeue runs idempotently.
    state.priorityColumnMissing = false;
    const real1 = await runBackfillRequeue({ dryRun: false });
    expect(real1.ok).toBe(true);
    expect(state.scoreQueue.length).toBe(real1.total);
    const real2 = await runBackfillRequeue({ dryRun: false });
    expect(real2.ok).toBe(true);
    expect(real2.actions).toMatchObject({
      insert: 0,
      requeueDone: 0,
      lowerPriority: 0,
      resetFailed: 0,
    });

    const status = await readBackfillStatus(new Date("2026-12-10T20:30:00Z"));
    expect(status.totalRemaining).toBe(real1.total);
    expect(status.etaDays).toBe(Math.ceil(real1.total / 1000));
  });

  it("auto-runs backfill requeue once after migration, logs dry-run counts & credits first, and becomes a no-op thereafter", async () => {
    const infoSpy = vi.spyOn(console, "info").mockImplementation(() => undefined);

    // Before priority column exists: waits cleanly without marking completion.
    state.priorityColumnMissing = true;
    const waiting = await ensureBackfillRequeueOnce(new Date("2026-12-10T21:20:00Z"));
    expect(waiting).toEqual({ ran: false, reason: "migration_required" });
    expect(state.feedState).toHaveLength(0);
    expect(infoSpy).toHaveBeenCalledWith(
      "[backfill] auto-requeue waiting for score_queue.priority migration (0011)",
    );

    // Once priority column exists: logs dry-run counts & credits, enqueues universe, and records feed_state.
    state.priorityColumnMissing = false;
    const first = await ensureBackfillRequeueOnce(new Date("2026-12-10T21:22:00Z"));
    expect(first.ran).toBe(true);
    if (first.ran) {
      expect(first.result.total).toBeGreaterThan(500);
      expect(state.scoreQueue.length).toBe(first.result.total);
      expect(infoSpy).toHaveBeenCalledWith(
        expect.stringContaining(
          `[backfill] dry-run method=${CURRENT_METHOD_VERSION} total=${first.result.total}`,
        ),
      );
      expect(infoSpy).toHaveBeenCalledWith(
        expect.stringContaining(`credits=${first.result.estimatedCredits}`),
      );
      expect(infoSpy).toHaveBeenCalledWith(
        expect.stringContaining(`[backfill] requeue applied total=${first.result.total}`),
      );
    }
    expect(state.feedState.some((r) => r["id"] === BACKFILL_RESET_STATE_ID)).toBe(true);

    // Earlier v10 method lookups are treated as stale and queued for rescoring under v10.4-discovery-floor.
    state.lookups.push(
      {
        domain: "oldv10.example",
        name: "Old V10",
        score: 25,
        incomplete: false,
        scored_at: "2026-12-15T00:00:00Z",
        created_at: "2026-12-15T00:00:00Z",
        result: {
          methodVersion: "v10-incident-response",
          score: 25,
          incomplete: false,
          metrics: [],
        },
      },
      {
        domain: "olddoc.example",
        name: "Old Doc Controls",
        score: 35,
        incomplete: false,
        scored_at: "2026-12-16T00:00:00Z",
        created_at: "2026-12-16T00:00:00Z",
        result: {
          methodVersion: "v10.1-documented-controls",
          score: 35,
          incomplete: false,
          metrics: [],
        },
      },
    );
    const staleCheck = await runBackfillRequeue({ dryRun: true });
    expect(staleCheck.ok).toBe(true);
    if (staleCheck.ok) {
      expect(staleCheck.total).toBeGreaterThanOrEqual(2);
    }

    // Subsequent drain ticks skip immediately as already_completed.
    const countBeforeSecond = state.scoreQueue.length;
    const second = await ensureBackfillRequeueOnce(new Date("2026-12-10T21:24:00Z"));
    expect(second).toEqual({ ran: false, reason: "already_completed" });
    expect(state.scoreQueue).toHaveLength(countBeforeSecond);
  });
});
