import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CURRENT_METHOD_VERSION } from "@/lib/history";
import type { BoomerResult } from "@/lib/scoring";

type Row = Record<string, unknown>;
const mock = vi.hoisted(() => ({
  tables: {} as Record<string, Row[]>,
  writes: [] as Array<{ table: string; rows: Row[]; options: Record<string, unknown> }>,
  pages: [] as Array<{ table: string; from: number; to: number }>,
  failure: "",
  lease: true,
  rpc: vi.fn(),
}));

vi.mock("@/integrations/supabase/client.server", () => {
  class Query {
    table: string;
    filters: Array<(row: Row) => boolean> = [];
    orders: [string, boolean][] = [];
    columns: string[] = [];
    start = 0;
    end = Infinity;
    pending: Row[] | undefined;
    options: Record<string, unknown> = {};
    constructor(table: string) {
      this.table = table;
    }
    select(columns: string) {
      this.columns = columns.split(",").map((key) => key.trim());
      return this;
    }
    eq(key: string, value: unknown) {
      this.filters.push((row) => row[key] === value);
      return this;
    }
    lt(key: string, value: string) {
      this.filters.push((row) => String(row[key]) < value);
      return this;
    }
    in(key: string, values: string[]) {
      this.filters.push((row) => values.includes(String(row[key])));
      return this;
    }
    or(expr: string) {
      const [, date, domain] = /^snapshot_date\.gt\.([0-9-]+),domain\.gt\."(.+)"$/.exec(expr)!;
      this.filters.push(
        (row) =>
          String(row["snapshot_date"]) > date! || String(row["domain"]).localeCompare(domain!) > 0,
      );
      return this;
    }
    gt(key: string, value: string) {
      this.filters.push((row) => String(row[key]).localeCompare(value) > 0);
      return this;
    }
    gte(key: string, value: string) {
      this.filters.push((row) => String(row[key]) >= value);
      return this;
    }
    order(key: string, opts?: { ascending: boolean }) {
      this.orders.push([key, opts?.ascending !== false]);
      return this;
    }
    range(from: number, to: number) {
      this.start = from;
      this.end = to;
      if (!this.columns.includes("points:score.sum()"))
        mock.pages.push({ table: this.table, from, to });
      return this;
    }
    limit(n: number) {
      this.end = n - 1;
      return this;
    }
    upsert(rows: Row | Row[], options: Record<string, unknown> = {}) {
      this.pending = Array.isArray(rows) ? rows : [rows];
      this.options = options;
      mock.writes.push({ table: this.table, rows: this.pending, options });
      return this;
    }
    update(patch: Row) {
      this.pendingUpdate = patch;
      return this;
    }
    pendingUpdate: Row | undefined;
    async execute() {
      if (this.columns.includes("points:score.sum()"))
        return { error: { code: "PGRST123" }, data: null };
      if (mock.failure === this.table) return { data: null, error: { message: "private detail" } };
      const table = (mock.tables[this.table] ??= []);
      let rows = table;
      if (this.pendingUpdate) {
        rows = [];
        for (let i = 0; i < table.length; i += 1) {
          const existing = table[i]!;
          if (this.filters.every((filter) => filter(existing))) {
            table[i] = { ...existing, ...this.pendingUpdate };
            rows.push(table[i]!);
          }
        }
        return { data: rows, error: null };
      }
      if (this.pending) {
        rows = [];
        for (const row of this.pending) {
          const key =
            this.table === "score_history"
              ? ["domain", "snapshot_date"]
              : this.table === "methodology_annotations"
                ? ["key"]
                : ["id"];
          const index = table.findIndex((existing) =>
            key.every((column) => existing[column] === row[column]),
          );
          if (index >= 0 && this.options["ignoreDuplicates"] === true) continue;
          if (index >= 0) table[index] = { ...table[index], ...row };
          else table.push(row);
          rows.push(row);
        }
      }
      rows = rows
        .filter((row) => this.filters.every((filter) => filter(row)))
        .sort((a, b) => {
          for (const [key, asc] of this.orders) {
            const compare = String(a[key]).localeCompare(String(b[key]));
            if (compare) return asc ? compare : -compare;
          }
          return 0;
        })
        .slice(this.start, this.end + 1);
      return {
        data: rows.map((row) =>
          this.columns.length
            ? Object.fromEntries(
                this.columns.map((key) => {
                  const jsonExtract = /^([a-z0-9_]+):([a-z0-9_]+)->>([a-zA-Z0-9_]+)$/.exec(key);
                  if (jsonExtract) {
                    const [, alias, source, field] = jsonExtract;
                    if (row[alias!] !== undefined) return [alias!, row[alias!]];
                    const nested = row[source!] as Row | null | undefined;
                    return [alias!, nested?.[field!] ?? null];
                  }
                  return [key, row[key]];
                }),
              )
            : row,
        ),
        error: null,
      };
    }
    async maybeSingle() {
      const response = await this.execute();
      return { data: response.data?.[0] ?? null, error: response.error };
    }
    then<T = unknown, U = never>(
      resolve?: ((value: Awaited<ReturnType<Query["execute"]>>) => T | PromiseLike<T>) | null,
      reject?: ((reason: unknown) => U | PromiseLike<U>) | null,
    ) {
      return this.execute().then(resolve, reject);
    }
  }
  return { supabaseAdmin: { from: (table: string) => new Query(table), rpc: mock.rpc } };
});

const result = (domain: string, score: number | null = 40): BoomerResult => ({
  company: { domain, name: domain, logo: null },
  industry: null,
  score,
  incomplete: score === null,
  metrics: [
    {
      key: "security",
      name: "Security",
      baseWeight: 60,
      usedWeight: 100,
      score,
      noData: score === null,
      explanation: "",
      signals: [],
    },
  ],
  missingMetrics: [],
  researchedAt: "2026-12-05T23:30:00-02:00",
  cached: false,
});
const history = (
  domain: string,
  date: string,
  score: number | null,
  method = "v2-dedupe",
  source = "seed",
  restated = false,
): Row => ({
  domain,
  snapshot_date: date,
  score,
  method_version: method,
  source,
  restated,
});
const annotation: Row = {
  key: "v3-csaf",
  effective_at: "2026-12-05T00:00:00Z",
  title: "CSAF",
  description: "Vendor fixes",
  impacts: [{ domain: "a.test", before: 40, after: 50 }],
};

beforeEach(() => {
  vi.resetModules();
  mock.tables = {
    score_history: [],
    lookups: [],
    feed_state: [],
    methodology_annotations: [annotation],
  };
  mock.writes = [];
  mock.pages = [];
  mock.failure = "";
  mock.lease = true;
  mock.rpc.mockReset().mockImplementation(async (name: string) => ({
    data: name === "acquire_job_lease" ? mock.lease : null,
    error: null,
  }));
  vi.stubGlobal(
    "fetch",
    vi.fn(() => {
      throw new Error("Unexpected external network call");
    }),
  );
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("recordScoreHistory", () => {
  it.each(["seed", "snapshot"])(
    "overwrites a same-day %s with a current scored row on the researched UTC date",
    async (source) => {
      mock.tables["score_history"] = [
        history("a.test", "2026-12-06", 10, "v0-initial", source, true),
      ];
      const { recordScoreHistory } = await import("@/lib/history.server");
      await recordScoreHistory(result("a.test", 50));
      expect(mock.tables["score_history"]).toHaveLength(1);
      expect(mock.tables["score_history"]?.[0]).toMatchObject({
        score: 50,
        snapshot_date: "2026-12-06",
        source: "scored",
        method_version: CURRENT_METHOD_VERSION,
        restated: false,
        weights: { security: 100 },
      });
      expect(fetch).not.toHaveBeenCalled();
    },
  );
  it("catches write errors and logs only a fixed safe message", async () => {
    mock.failure = "score_history";
    const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const { recordScoreHistory } = await import("@/lib/history.server");
    await expect(recordScoreHistory(result("a.test"))).resolves.toBeUndefined();
    expect(log).toHaveBeenCalledExactlyOnceWith(
      "Score history recording failed; lookup result is unaffected.",
    );
  });
});

describe("daily history snapshot", () => {
  it("never overwrites a scored row; carries old methods and flags in-place changes, using strictly earlier history", async () => {
    mock.tables["lookups"] = ["a.test", "b.test", "c.test", "d.test"].map((domain) => ({
      domain,
      result: result(domain),
    }));
    mock.tables["score_history"] = [
      history("a.test", "2026-12-06", 55, "v3-csaf", "scored"),
      history("a.test", "2026-12-04", 40),
      history("b.test", "2026-12-03", 20, "v0-initial"),
      history("b.test", "2026-12-05", 40),
      history("c.test", "2026-12-05", 20),
      history("d.test", "2026-12-07", 40, "v0-initial"),
    ];
    const { runDailyHistorySnapshot } = await import("@/lib/history.server");
    expect(await runDailyHistorySnapshot(new Date("2026-12-05T23:30:00-02:00"))).toEqual({
      inserted: 3,
      skipped: 1,
      ran: true,
    });
    const today = mock.tables["score_history"]?.filter(
      (row) => row["snapshot_date"] === "2026-12-06",
    );
    expect(today).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ domain: "a.test", score: 55, source: "scored", restated: false }),
        expect.objectContaining({
          domain: "b.test",
          score: 40,
          source: "snapshot",
          method_version: "v2-dedupe",
          restated: false,
        }),
        expect.objectContaining({
          domain: "c.test",
          score: 40,
          source: "snapshot",
          method_version: CURRENT_METHOD_VERSION,
          restated: true,
        }),
        expect.objectContaining({
          domain: "d.test",
          method_version: CURRENT_METHOD_VERSION,
          restated: false,
        }),
      ]),
    );
    expect(mock.writes.find((write) => write.table === "methodology_annotations")).toMatchObject({
      options: { onConflict: "key", ignoreDuplicates: true },
    });
    expect(
      mock.tables["methodology_annotations"]?.some((row) => row["key"] === CURRENT_METHOD_VERSION),
    ).toBe(true);
    expect(mock.writes.find((write) => write.table === "score_history")?.options).toEqual({
      onConflict: "domain,snapshot_date",
      ignoreDuplicates: true,
    });
    expect(mock.tables["feed_state"]?.[0]).toMatchObject({
      id: "history_snapshot",
      last_success_at: "2026-12-06T01:30:00.000Z",
    });
    expect(fetch).not.toHaveBeenCalled();
  });
  it("runs once per UTC day and resumes on the next day", async () => {
    mock.tables["lookups"] = [{ domain: "a.test", result: result("a.test") }];
    const { runDailyHistorySnapshot } = await import("@/lib/history.server");
    expect((await runDailyHistorySnapshot(new Date("2026-12-05T01:00:00Z"))).ran).toBe(true);
    const count = mock.writes.length;
    expect(await runDailyHistorySnapshot(new Date("2026-12-05T23:59:59Z"))).toEqual({
      inserted: 0,
      skipped: 0,
      ran: false,
    });
    expect(mock.writes).toHaveLength(count);
    expect((await runDailyHistorySnapshot(new Date("2026-12-06T00:00:00Z"))).ran).toBe(true);
    expect(fetch).not.toHaveBeenCalled();
  });
  it("does no work when another snapshot owns the lease", async () => {
    mock.lease = false;
    const { runDailyHistorySnapshot } = await import("@/lib/history.server");
    expect(await runDailyHistorySnapshot()).toEqual({ inserted: 0, skipped: 0, ran: false });
    expect(mock.writes).toEqual([]);
  });
  it("does not mark failed snapshots successful, releases the lease, and retries without replacing rows", async () => {
    mock.tables["lookups"] = [{ domain: "a.test", result: result("a.test") }];
    mock.failure = "score_history";
    const { runDailyHistorySnapshot } = await import("@/lib/history.server");
    await expect(runDailyHistorySnapshot(new Date("2026-12-06"))).rejects.toThrow();
    expect(mock.tables["feed_state"]).toEqual([]);
    expect(mock.rpc).toHaveBeenLastCalledWith(
      "release_job_lease",
      expect.objectContaining({ p_name: "history_snapshot" }),
    );
    mock.failure = "";
    expect(await runDailyHistorySnapshot(new Date("2026-12-06"))).toEqual({
      inserted: 1,
      skipped: 0,
      ran: true,
    });
  });
  it("reads one day plus missing domains, regardless of how many prior dates exist", async () => {
    const end = Date.parse("2026-12-06");
    mock.tables["score_history"] = Array.from({ length: 365 }, (_, i) =>
      ["a.test", "b.test", "c.test", "d.test"].map((d) =>
        history(d, new Date(end - (i + 1) * 86400000).toISOString().slice(0, 10), 40),
      ),
    ).flat();
    mock.tables["score_history"].push(
      history("gap.test", "2026-01-01", 40, "v1"),
      history("gap.test", "2026-12-02", 40, "v2"),
    );
    mock.tables["lookups"] = ["a.test", "b.test", "gap.test", "fresh.test"].map((domain) => ({
      domain,
      result: result(domain),
    }));
    const { runDailyHistorySnapshot } = await import("@/lib/history.server");
    await runDailyHistorySnapshot(new Date(end));
    expect(mock.pages.filter((p) => p.table === "score_history")).toHaveLength(1);
    expect(
      mock.tables["score_history"].find(
        (row) => row["domain"] === "gap.test" && row["snapshot_date"] === "2026-12-06",
      )?.["method_version"],
    ).toBe("v2");
  });
  it("pages all lookups and previous history in 1000-row batches and skips rows lacking metrics", async () => {
    const domains = Array.from(
      { length: 1001 },
      (_, index) => `company-${String(index).padStart(4, "0")}.test`,
    );
    mock.tables["lookups"] = [
      ...domains.map((domain) => ({ domain, result: result(domain) })),
      { domain: "missing.test", result: {} },
    ];
    mock.tables["score_history"] = domains.map((domain) => history(domain, "2026-12-05", 40));
    const { runDailyHistorySnapshot } = await import("@/lib/history.server");
    expect(await runDailyHistorySnapshot(new Date("2026-12-06"))).toEqual({
      inserted: 1001,
      skipped: 1,
      ran: true,
    });
    for (const table of ["lookups", "score_history"]) {
      expect(mock.pages.filter((p) => p.table === table)).toEqual([
        { table, from: 0, to: 999 },
        { table, from: 0, to: 999 },
      ]);
    }
    expect(
      mock.tables["score_history"]
        ?.filter((row) => row["snapshot_date"] === "2026-12-06")
        .every((row) => row["method_version"] === "v2-dedupe" && row["restated"] === false),
    ).toBe(true);
    expect(fetch).not.toHaveBeenCalled();
  });
  it("persists the current methodology annotation idempotently without overwriting existing rows", async () => {
    const customExisting = {
      key: CURRENT_METHOD_VERSION,
      effective_at: "2026-12-16T21:00:00Z",
      title: "Custom persisted title",
      description: "Keep me",
      impacts: [],
    };
    mock.tables["methodology_annotations"] = [customExisting];
    mock.tables["lookups"] = [{ domain: "a.test", result: result("a.test") }];
    const { runDailyHistorySnapshot } = await import("@/lib/history.server");
    await runDailyHistorySnapshot(new Date("2026-12-06"));
    await runDailyHistorySnapshot(new Date("2026-12-07"));
    expect(mock.tables["methodology_annotations"]).toEqual([customExisting]);
  });

  it("writes the CURRENT_METHOD_VERSION annotation row even when a same-day snapshot already succeeded", async () => {
    const { CURRENT_METHOD_ANNOTATION } = await import("@/lib/history");
    mock.tables["feed_state"] = [
      { id: "history_snapshot", last_success_at: "2026-12-06T01:00:00Z", last_error: null },
    ];
    mock.tables["lookups"] = [{ domain: "a.test", result: result("a.test") }];
    const { runDailyHistorySnapshot } = await import("@/lib/history.server");
    expect(await runDailyHistorySnapshot(new Date("2026-12-06T12:00:00Z"))).toEqual({
      inserted: 0,
      skipped: 0,
      ran: false,
    });
    expect(
      mock.tables["methodology_annotations"]?.some(
        (row) => row["key"] === CURRENT_METHOD_ANNOTATION.key,
      ),
    ).toBe(true);
  });
});

describe("history reads", () => {
  it("scopes company points, sorts dates, derives restatements on method shift, and returns projected annotations only", async () => {
    mock.tables["score_history"] = [
      history("a.test", "2026-12-05", 40, "v3-csaf", "scored"),
      history("b.test", "2026-11-28", 90),
      history("a.test", "2026-11-28", null),
    ];
    const { readCompanyHistory } = await import("@/lib/history.server");
    expect(await readCompanyHistory("a.test")).toEqual({
      points: [
        { date: "2026-11-28", score: null, methodVersion: "v2-dedupe", restated: false },
        { date: "2026-12-05", score: 40, methodVersion: "v3-csaf", restated: true },
      ],
      annotations: [
        {
          key: "v3-csaf",
          effectiveAt: "2026-12-05T00:00:00Z",
          title: "CSAF",
          description: "Vendor fixes",
          impacts: [{ domain: "a.test", before: 40, after: 50 }],
        },
      ],
    });
    expect(fetch).not.toHaveBeenCalled();
  });
  it("reads beyond 1000 history rows, shares a short cache, computes composites and joins movers", async () => {
    mock.tables["score_history"] = [
      ...Array.from({ length: 1000 }, (_, index) =>
        history(`other-${index}.test`, "2026-11-01", null),
      ),
      history("a.test", "2026-11-28", 10),
      history("a.test", "2026-12-05", 40, "v3-csaf"),
      history("b.test", "2026-11-28", 50),
      history("b.test", "2026-12-05", 40),
    ];
    mock.tables["lookups"] = [
      { domain: "a.test", name: "A", logo: "https://a.test/logo.png", industry: "Finance" },
      { domain: "b.test", name: "B", logo: null, industry: null },
    ];
    const { readCompositeHistory, readBiggestMovers } = await import("@/lib/history.server");
    expect((await readCompositeHistory()).series).toEqual([
      { date: "2026-11-28", average: 30, n: 2 },
      { date: "2026-12-05", average: 40, n: 2, restated: true },
    ]);
    const pageCount = mock.pages.length;
    expect((await readBiggestMovers()).movers).toEqual([
      {
        domain: "a.test",
        delta: 30,
        from: "2026-11-28",
        to: "2026-12-05",
        methodChange: true,
        name: "A",
        logo: "https://a.test/logo.png",
        industry: "Finance",
      },
      {
        domain: "b.test",
        delta: -10,
        from: "2026-11-28",
        to: "2026-12-05",
        methodChange: false,
        name: "B",
        logo: null,
        industry: null,
      },
    ]);
    expect(mock.pages).toHaveLength(pageCount);
    expect(mock.pages.filter((p) => p.table === "score_history")).toEqual(
      Array(2).fill({ table: "score_history", from: 0, to: 999 }),
    );
    expect(fetch).not.toHaveBeenCalled();
  });
  it("invalidates cached reads when a score is recorded", async () => {
    const { readCompositeHistory, recordScoreHistory } = await import("@/lib/history.server");
    expect((await readCompositeHistory()).series).toEqual([]);
    await recordScoreHistory(result("a.test", 50));
    expect((await readCompositeHistory()).series).toEqual([
      { date: "2026-12-06", average: 50, n: 1 },
    ]);
  });
  it("coalesces concurrent cold-cache reads and avoids repopulating cache after an intervening write", async () => {
    mock.tables["score_history"] = [
      history("a.test", "2026-11-28", 10),
      history("a.test", "2026-12-05", 40),
    ];
    mock.tables["lookups"] = [{ domain: "a.test", name: "A", logo: null, industry: null }];
    const { readCompositeHistory, readBiggestMovers, recordScoreHistory } =
      await import("@/lib/history.server");
    await Promise.all([readCompositeHistory(), readBiggestMovers()]);
    expect(mock.pages.filter((p) => p.table === "score_history")).toHaveLength(1);

    // Trigger invalidation after reading and verify fresh write is visible on next read.
    await recordScoreHistory(result("b.test", 80));
    const after = await readCompositeHistory();
    expect(after.series.find((point) => point.date === "2026-12-06")).toEqual({
      date: "2026-12-06",
      average: 80,
      n: 1,
    });
  });

  it("repairs unflagged method transitions in score_history once via feed_state", async () => {
    mock.tables["score_history"] = [
      history("a.test", "2026-12-14", 82, "v9-ecosystem-signals", "snapshot", false),
      history("a.test", "2026-12-15", 19, "v10-incident-response", "snapshot", false),
      history("a.test", "2026-12-16", 19, "v10-incident-response", "snapshot", false),
    ];
    const { HISTORY_RESTATED_REPAIR_STATE_ID, repairHistoryRestatementsOnce } =
      await import("@/lib/history.server");
    const first = await repairHistoryRestatementsOnce(new Date("2026-12-16T18:00:00Z"));
    expect(first).toEqual({ updated: 1, ran: true });
    expect(mock.tables["score_history"]?.[1]?.["restated"]).toBe(true);
    expect(mock.tables["score_history"]?.[2]?.["restated"]).toBe(false);
    expect(
      mock.tables["feed_state"]?.some((row) => row["id"] === HISTORY_RESTATED_REPAIR_STATE_ID),
    ).toBe(true);
    const second = await repairHistoryRestatementsOnce(new Date("2026-12-16T19:00:00Z"));
    expect(second).toEqual({ updated: 0, ran: false });
  });

  it("reconciles stale same-day history against the current lookup row in readCompanyHistory", async () => {
    mock.tables["score_history"] = [
      history("okta.com", "2026-12-14", 86, "v9-ecosystem-signals", "snapshot", false),
      history("okta.com", "2026-12-15", 86, "v9-ecosystem-signals", "snapshot", false),
      history("okta.com", "2026-12-16", 87, "v9-ecosystem-signals", "scored", false),
    ];
    mock.tables["lookups"] = [
      {
        domain: "okta.com",
        score: 18,
        incomplete: false,
        scored_at: "2026-12-16T17:36:00Z",
        result: {
          score: 18,
          incomplete: false,
          methodVersion: "v10.4-discovery-floor",
          researchedAt: "2026-12-16T17:36:00Z",
        },
      },
    ];
    const { readCompanyHistory } = await import("@/lib/history.server");
    const out = await readCompanyHistory("okta.com");
    expect(out.points).toEqual([
      { date: "2026-12-14", score: 86, methodVersion: "v9-ecosystem-signals", restated: false },
      { date: "2026-12-15", score: 86, methodVersion: "v9-ecosystem-signals", restated: false },
      { date: "2026-12-16", score: 18, methodVersion: "v10.4-discovery-floor", restated: true },
    ]);
    expect(fetch).not.toHaveBeenCalled();
  });

  it("appends a newer lookup row and ignores incomplete or null lookups in readCompanyHistory", async () => {
    mock.tables["score_history"] = [
      history("new.test", "2026-12-15", 86, "v9-ecosystem-signals", "snapshot", false),
      history("inc.test", "2026-12-15", 86, "v9-ecosystem-signals", "snapshot", false),
    ];
    mock.tables["lookups"] = [
      {
        domain: "new.test",
        score: 22,
        incomplete: false,
        scored_at: "2026-12-16T08:00:00Z",
        result: { methodVersion: "v10.4-discovery-floor" },
      },
      {
        domain: "inc.test",
        score: null,
        incomplete: true,
        scored_at: "2026-12-16T08:00:00Z",
        result: { methodVersion: "v10.4-discovery-floor" },
      },
    ];
    const { readCompanyHistory } = await import("@/lib/history.server");
    expect((await readCompanyHistory("new.test")).points).toEqual([
      { date: "2026-12-15", score: 86, methodVersion: "v9-ecosystem-signals", restated: false },
      { date: "2026-12-16", score: 22, methodVersion: "v10.4-discovery-floor", restated: true },
    ]);
    expect((await readCompanyHistory("inc.test")).points).toEqual([
      { date: "2026-12-15", score: 86, methodVersion: "v9-ecosystem-signals", restated: false },
    ]);
  });
});
