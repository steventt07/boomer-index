import { clearAllServerCachesForTest, invalidateServerCaches } from "@/lib/server-cache";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  drainSubprocessors,
  eligibleSubprocessorList,
  fetchSubprocessorList,
  findSubprocessorPage,
  queueMajorVendors,
  readSubprocessors,
  readSubprocessorsBatch,
  refreshSubprocessors,
} from "@/lib/subprocessors.server";

const db = vi.hoisted(() => {
  type Row = Record<string, unknown>;
  type Filter = { column: string; kind: string; value: unknown };
  const state = {
    tables: {} as Record<string, Row[]>,
    acquired: true,
    writeErrors: [] as string[],
    queries: [] as Query[],
    beforeRead: null as null | ((q: Query) => Promise<void> | void),
    writes: [] as Array<{ table: string; rows: Row[]; options: Record<string, unknown> }>,
  };
  class Query {
    columns = "*";
    filters: Filter[] = [];
    sorts: Array<{ column: string; ascending: boolean }> = [];
    start = 0;
    end = Infinity;
    head = false;
    countWanted = false;
    values: Row[] | null = null;
    options: Record<string, unknown> = {};
    selected = false;
    constructor(readonly table: string) {
      state.queries.push(this);
    }
    select(columns = "*", options: { count?: string; head?: boolean } = {}) {
      this.columns = columns;
      this.head = options.head ?? false;
      this.countWanted = options.count === "exact";
      this.selected = true;
      return this;
    }
    is(column: string, value: unknown) {
      return this.eq(column, value);
    }
    eq(column: string, value: unknown) {
      this.filters.push({ column, value, kind: "eq" });
      return this;
    }
    in(column: string, value: unknown[]) {
      this.filters.push({ column, value, kind: "in" });
      return this;
    }
    gte(column: string, value: unknown) {
      this.filters.push({ column, value, kind: "gte" });
      return this;
    }
    lte(column: string, value: unknown) {
      this.filters.push({ column, value, kind: "lte" });
      return this;
    }
    not(column: string, _operator: string, value: unknown) {
      this.filters.push({ column, value, kind: "not" });
      return this;
    }
    order(column: string, options: { ascending?: boolean } = {}) {
      this.sorts.push({ column, ascending: options.ascending ?? true });
      return this;
    }
    range(start: number, end: number) {
      this.start = start;
      this.end = end;
      return this;
    }
    limit(limit: number) {
      this.end = limit - 1;
      return this;
    }
    upsert(values: Row | Row[], options: Record<string, unknown> = {}) {
      this.values = Array.isArray(values) ? values : [values];
      this.options = options;
      return this;
    }
    async execute(single = false) {
      if (!this.values && state.beforeRead) await state.beforeRead(this);
      let rows = state.tables[this.table] ?? [];
      if (this.values) {
        state.writes.push({ table: this.table, rows: this.values, options: this.options });
        if (state.writeErrors.includes(this.table))
          return { data: null, error: { message: "private database failure" }, count: null };
        const key = this.table === "auto_score_daily" ? "day" : "domain";
        const inserted: Row[] = [];
        for (const input of this.values) {
          const previous = rows.find((row) => row[key] === input[key]);
          if (previous && this.options["ignoreDuplicates"]) continue;
          if (previous) {
            Object.assign(previous, input);
            inserted.push(previous);
          } else {
            const row = { created_at: new Date().toISOString(), attempts: 0, ...input };
            rows.push(row);
            inserted.push(row);
          }
        }
        state.tables[this.table] = rows;
        rows = inserted;
      }
      rows = rows.filter((row) =>
        this.filters.every(({ column, kind, value }) => {
          const actual = row[column] ?? null;
          if (kind === "eq") return actual === value;
          if (kind === "not") return actual !== value;
          if (kind === "in") return Array.isArray(value) && value.includes(actual);
          if (actual === null) return false;
          return kind === "gte" ? String(actual) >= String(value) : String(actual) <= String(value);
        }),
      );
      const count = this.countWanted ? rows.length : null;
      rows = [...rows]
        .sort((a, b) => {
          for (const sort of this.sorts) {
            const compare = String(a[sort.column] ?? "").localeCompare(
              String(b[sort.column] ?? ""),
            );
            if (compare) return sort.ascending ? compare : -compare;
          }
          return 0;
        })
        .slice(this.start, this.end === Infinity ? undefined : this.end + 1);
      if (this.table === "lookups" && this.columns.includes("saved_company:result->company")) {
        rows = rows.map(({ domain, name, logo, incomplete, result }) => {
          const saved = (result ?? {}) as Row;
          return {
            domain,
            name,
            logo,
            incomplete,
            saved_company: saved["company"],
            saved_method: saved["methodVersion"],
            saved_incomplete: saved["incomplete"],
            saved_score: saved["score"],
            saved_raw: saved["rawScore"],
            metrics: saved["metrics"],
          };
        });
      }
      return {
        data: this.head || !this.selected ? null : single ? (rows[0] ?? null) : rows,
        error: null,
        count,
      };
    }
    maybeSingle() {
      return this.execute(true);
    }
    then(
      resolve: (value: Awaited<ReturnType<Query["execute"]>>) => unknown,
      reject: (reason: unknown) => unknown,
    ) {
      return this.execute().then(resolve, reject);
    }
  }
  const rpc = vi.fn(async (_name: string, _args: unknown) => ({
    data: state.acquired,
    error: null,
  }));
  return { state, rpc, from: vi.fn((table: string) => new Query(table)) };
});
vi.mock("@/integrations/supabase/client.server", () => ({ supabaseAdmin: db }));
const client = db as unknown as Parameters<typeof queueMajorVendors>[0];
const NOW = Date.UTC(2026, 11, 5, 19, 55);
const DAY = 86_400_000;
const at = (age: number) => new Date(NOW - age).toISOString();
const vendors = [
  { name: "AWS", key: "aws" },
  { name: "Stripe", key: "stripe" },
  { name: "Cloudflare", key: "cloudflare" },
];
const html = `<table><tr><th>Name</th><th>Description</th><th>Location</th></tr>${vendors.map((v) => `<tr><td>${v.name}</td><td>Hosting</td><td>US</td></tr>`).join("")}</table>`;
const markdown =
  "| Entity | Purpose | Location |\n| --- | --- | --- |\n| AWS | Hosting | US |\n| Stripe | Payments | US |\n| Cloudflare | CDN | US |";
const json = (value: unknown, status = 200) => new Response(JSON.stringify(value), { status });
const list = (
  domain: string,
  status = "found",
  fetchedAt = at(8 * DAY),
  entries: unknown = vendors,
  attempts = 0,
) => ({
  domain,
  status,
  fetched_at: fetchedAt,
  vendors: entries,
  attempts,
  source_url: `https://${domain}/subprocessors`,
  error: null,
  credits: 0,
});
const lookup = (
  domain: string,
  name = domain,
  score: number | null = 30,
  incomplete = false,
  text: string | null = null,
) => ({
  domain,
  name,
  created_at: at(0),
  score,
  incomplete,
  result: {
    company: { domain, name, logo: null },
    score,
    incomplete,
    metrics: [
      { key: "security", signals: text ? [{ text, sourceUrl: `https://${domain}/advisory` }] : [] },
    ],
  },
});
const listRow = (domain: string) =>
  db.state.tables["subprocessor_lists"]?.find((row) => row["domain"] === domain);

beforeEach(() => {
  clearAllServerCachesForTest();
  db.state.beforeRead = null;
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
  vi.stubEnv("CONTEXT_DEV_API_KEY", "unit-test-only-never-log");
  vi.stubEnv("AUTO_SCORE_DAILY_CAP", "100");
  db.state.tables = {
    lookups: [],
    subprocessor_lists: [],
    score_queue: [],
    auto_score_daily: [],
    feed_items: [],
  };
  db.state.acquired = true;
  db.state.writeErrors = [];
  db.state.queries = [];
  db.state.writes = [];
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  vi.clearAllMocks();
});

describe("discovery and exact public-page reading", () => {
  it("searches with the requested body and keeps at most two unique, approved URLs in ranked order", async () => {
    const fetchMock = vi.fn(async () =>
      json({
        results: [
          { url: "https://evil.example/subprocessors" },
          { url: "https://trust.client.example/" },
          { url: "https://client.example/subprocessors" },
          { url: "https://client.example/subprocessors" },
          { url: "https://client.safebase.io/sub-processors" },
          { url: "https://client.example/legal/subprocessor-list" },
        ],
      }),
    );
    vi.stubGlobal("fetch", fetchMock);
    expect(
      await findSubprocessorPage({ domain: "client.example", title: "Client" }, "unit-test-key"),
    ).toEqual({
      urls: ["https://client.example/subprocessors", "https://client.safebase.io/sub-processors"],
      quota: false,
      credits: 1,
    });
    expect(fetchMock).toHaveBeenCalledWith(
      "https://api.context.dev/v1/web/search",
      expect.objectContaining({
        method: "POST",
        body: JSON.stringify({ query: "Client sub-processors list", numResults: 10 }),
      }),
    );
  });
  it("searches, parses the plain HTML table, and stores a found list for one credit", async () => {
    const fetchMock = vi.fn(async (url: unknown) =>
      String(url).endsWith("/web/search")
        ? json({ results: [{ url: "https://client.example/subprocessors" }] })
        : new Response(html),
    );
    vi.stubGlobal("fetch", fetchMock);
    expect(await refreshSubprocessors("client.example", "Client")).toEqual({
      domain: "client.example",
      status: "found",
      vendors: 3,
      credits: 1,
      quota: false,
      persisted: true,
    });
    expect(listRow("client.example")).toMatchObject({
      status: "found",
      source_url: "https://client.example/subprocessors",
      vendor_count: 3,
      method: "html",
      credits: 1,
      attempts: 0,
    });
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(fetchMock).toHaveBeenLastCalledWith(
      "https://client.example/subprocessors",
      expect.objectContaining({
        redirect: "manual",
        headers: { "User-Agent": "BoomerIndexBot/1.0 (+https://boomerindex.com)" },
      }),
    );
  });
  it("uses the exact nested markdown scrape response for an SPA, adding one credit", async () => {
    const fetchMock = vi.fn(async (url: unknown) => {
      if (String(url).endsWith("/web/search"))
        return json({ results: [{ url: "https://linear.app/subprocessors" }] });
      if (String(url).endsWith("/web/scrape"))
        return json({ markdown: { success: true, data: markdown } });
      return new Response('<html><div id="app"></div></html>');
    });
    vi.stubGlobal("fetch", fetchMock);
    expect(await refreshSubprocessors("linear.app", "Linear")).toMatchObject({
      status: "found",
      credits: 2,
      vendors: 3,
    });
    expect(listRow("linear.app")).toMatchObject({ method: "scrape", credits: 2 });
    expect(fetchMock).toHaveBeenLastCalledWith(
      "https://api.context.dev/v1/web/scrape",
      expect.objectContaining({
        body: JSON.stringify({
          url: "https://linear.app/subprocessors",
          formats: { markdown: true },
        }),
      }),
    );
  });
  it("records a search miss as not_found for one credit without guessing or fetching a path", async () => {
    const fetchMock = vi.fn(async () => json({ results: [] }));
    vi.stubGlobal("fetch", fetchMock);
    expect(await refreshSubprocessors("client.example", "Client")).toMatchObject({
      status: "not_found",
      credits: 1,
      vendors: 0,
    });
    expect(listRow("client.example")).toMatchObject({
      source_url: null,
      vendors: [],
      method: null,
      attempts: 0,
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
  it("tries the second candidate only after the first remains unparseable, and counts every scrape used", async () => {
    const fetchMock = vi.fn(async (url: unknown, init?: RequestInit) => {
      if (String(url).endsWith("/web/search"))
        return json({
          results: [
            { url: "https://client.example/subprocessors" },
            { url: "https://client.example/legal/subprocessors" },
          ],
        });
      if (String(url).endsWith("/web/scrape"))
        return json({
          markdown: {
            success: true,
            data: JSON.parse(String(init?.body))["url"].includes("/legal/")
              ? markdown
              : "# Empty shell",
          },
        });
      return new Response("<div>Empty shell</div>");
    });
    vi.stubGlobal("fetch", fetchMock);
    expect(await refreshSubprocessors("client.example", "Client")).toMatchObject({
      status: "found",
      credits: 3,
    });
    expect(listRow("client.example")?.["source_url"]).toBe(
      "https://client.example/legal/subprocessors",
    );
    expect(fetchMock).toHaveBeenCalledTimes(5);
  });
  it("leaves source_url null after fetched candidates still have no parseable vendors", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: unknown) =>
        String(url).endsWith("/web/search")
          ? json({ results: [{ url: "https://client.example/subprocessors" }] })
          : String(url).endsWith("/web/scrape")
            ? json({ markdown: { success: true, data: "# No list" } })
            : new Response("<html></html>"),
      ),
    );
    expect(await refreshSubprocessors("client.example", "Client")).toMatchObject({
      status: "not_found",
      credits: 2,
    });
    expect(listRow("client.example")?.["source_url"]).toBeNull();
  });
  it("follows at most three approved redirects with one 15-second signal, including canonical paths", async () => {
    const urls = [
      "https://client.example/subprocessors",
      "https://trust.client.example/canonical",
      "https://client.safebase.io/canonical",
      "https://client.example/final",
    ];
    const fetchMock = vi.fn(async (url: unknown) => {
      const index = urls.indexOf(String(url));
      return index < 3
        ? new Response(null, { status: 302, headers: { location: urls[index + 1] ?? "" } })
        : new Response(html);
    });
    vi.stubGlobal("fetch", fetchMock);
    const timeout = vi.spyOn(AbortSignal, "timeout");
    expect(await fetchSubprocessorList(urls[0] ?? "", { domain: "client.example" })).toMatchObject({
      method: "html",
      credits: 0,
      vendors: expect.any(Array),
    });
    expect(fetchMock).toHaveBeenCalledTimes(4);
    expect(timeout).toHaveBeenCalledWith(15_000);
  });
  it.each([
    "http://client.example/subprocessors",
    "https://evil.example/subprocessors",
    "https://client.example:8443/subprocessors",
    "https://client.example@evil.example/subprocessors",
  ])("rejects unsafe redirect %s without fetching the next hop", async (redirect) => {
    const fetchMock = vi.fn(
      async () => new Response(null, { status: 302, headers: { location: redirect } }),
    );
    vi.stubGlobal("fetch", fetchMock);
    await expect(fetchSubprocessorList("https://client.example/subprocessors")).rejects.toThrow(
      "not approved",
    );
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
  it("stops a fourth redirect and refuses an initial non-HTTPS URL", async () => {
    const fetchMock = vi.fn(
      async () => new Response(null, { status: 302, headers: { location: "/next" } }),
    );
    vi.stubGlobal("fetch", fetchMock);
    await expect(fetchSubprocessorList("https://client.example/subprocessors")).rejects.toThrow(
      "redirect limit",
    );
    expect(fetchMock).toHaveBeenCalledTimes(4);
    fetchMock.mockClear();
    await expect(fetchSubprocessorList("http://client.example/subprocessors")).rejects.toThrow(
      "not approved",
    );
    expect(fetchMock).not.toHaveBeenCalled();
  });
  it("enforces 2 MB by streamed bytes, not just a claimed content length", async () => {
    const fetchMock = vi.fn(async () => new Response("x".repeat(2 * 1024 * 1024 + 1)));
    vi.stubGlobal("fetch", fetchMock);
    await expect(fetchSubprocessorList("https://client.example/subprocessors")).rejects.toThrow(
      "2 MB",
    );
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
  it("stores only sanitized failures, increments attempts, and never leaks a provider key", async () => {
    db.state.tables["subprocessor_lists"] = [
      list("client.example", "error", at(2 * 3_600_000), [], 2),
    ];
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        throw new Error("unit-test-only-never-log raw provider failure");
      }),
    );
    expect(await refreshSubprocessors("client.example", "Client")).toMatchObject({
      status: "error",
      credits: 1,
      persisted: true,
    });
    const row = listRow("client.example");
    expect(row?.["attempts"]).toBe(3);
    expect(String(row?.["error"]).length).toBeLessThanOrEqual(200);
    expect(JSON.stringify(row)).not.toContain("unit-test-only-never-log");
  });
});

describe("leased drain, retries, and unchanged automatic cap", () => {
  it("uses no-row first, then oldest eligible rows, including incomplete companies", async () => {
    db.state.tables["lookups"] = [
      lookup("old.example"),
      lookup("fresh.example"),
      lookup("new.example", "New", null, true),
      lookup("retry.example"),
      lookup("exhausted.example"),
    ];
    db.state.tables["subprocessor_lists"] = [
      list("old.example"),
      list("fresh.example", "found", at(DAY)),
      list("retry.example", "error", at(2 * 3_600_000), [], 2),
      list("exhausted.example", "error", at(2 * 3_600_000), [], 3),
    ];
    const fetchMock = vi.fn(async () => json({ results: [] }));
    vi.stubGlobal("fetch", fetchMock);
    const info = vi.spyOn(console, "info").mockImplementation(() => {});
    expect(await drainSubprocessors()).toMatchObject({ processed: 3, notFound: 3, credits: 3 });
    expect(
      db.state.writes
        .filter((w) => w.table === "subprocessor_lists")
        .map((w) => w.rows[0]?.["domain"]),
    ).toEqual(["new.example", "old.example", "retry.example"]);
    expect(db.rpc).toHaveBeenCalledWith(
      "acquire_job_lease",
      expect.objectContaining({ p_name: "subprocessor_drain", p_seconds: 900 }),
    );
    expect(db.rpc).toHaveBeenCalledWith(
      "release_job_lease",
      expect.objectContaining({ p_name: "subprocessor_drain" }),
    );
    expect(info).toHaveBeenCalledTimes(3);
  });
  it("requires an hour for error retries, stops at three, and resets after the seven-day window", async () => {
    const state = (status: string, age: number, attempts: number) => ({
      domain: "client.example",
      status,
      fetched_at: at(age),
      attempts,
    });
    expect(eligibleSubprocessorList(null, NOW)).toBe(true);
    expect(eligibleSubprocessorList(state("error", 3_600_000, 1), NOW)).toBe(false);
    expect(eligibleSubprocessorList(state("error", 3_600_001, 2), NOW)).toBe(true);
    expect(eligibleSubprocessorList(state("error", 2 * DAY, 3), NOW)).toBe(false);
    expect(eligibleSubprocessorList(state("error", 7 * DAY + 1, 3), NOW)).toBe(true);
    expect(eligibleSubprocessorList(state("found", 7 * DAY, 0), NOW)).toBe(false);
    expect(eligibleSubprocessorList(state("not_found", 7 * DAY + 1, 0), NOW)).toBe(true);
    db.state.tables["subprocessor_lists"] = [list("client.example", "error", at(8 * DAY), [], 3)];
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        throw new Error("upstream");
      }),
    );
    await refreshSubprocessors("client.example", "Client");
    expect(listRow("client.example")?.["attempts"]).toBe(1);
  });
  it.each([402, 429])(
    "stops after HTTP %s, shares the existing daily pause, and charges no rejected search",
    async (status) => {
      db.state.tables["lookups"] = [lookup("a.example"), lookup("b.example")];
      db.state.tables["auto_score_daily"] = [
        { day: "2026-12-05", scored_count: 4, stopped_at: null },
      ];
      const fetchMock = vi.fn(async () => json({ error: "quota" }, status));
      vi.stubGlobal("fetch", fetchMock);
      vi.spyOn(console, "info").mockImplementation(() => {});
      expect(await drainSubprocessors()).toMatchObject({
        processed: 1,
        errors: 1,
        credits: 0,
        reason: "provider_quota",
      });
      expect(fetchMock).toHaveBeenCalledTimes(1);
      expect(db.state.tables["auto_score_daily"]?.[0]).toMatchObject({
        scored_count: 4,
        stop_reason: "provider_quota (sub-processors)",
        stopped_at: at(0),
      });
    },
  );
  it("retains the paid search unit when a fallback scrape is quota-rejected", async () => {
    db.state.tables["lookups"] = [lookup("client.example")];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: unknown) =>
        String(url).endsWith("/web/search")
          ? json({ results: [{ url: "https://client.example/subprocessors" }] })
          : String(url).endsWith("/web/scrape")
            ? json({}, 402)
            : new Response("<div>SPA shell</div>"),
      ),
    );
    vi.spyOn(console, "info").mockImplementation(() => {});
    expect(await drainSubprocessors()).toMatchObject({
      processed: 1,
      credits: 1,
      reason: "provider_quota",
    });
    expect(listRow("client.example")?.["credits"]).toBe(1);
  });
  it("honors a lower cap using today's found, missing, and error rows, not provider credits", async () => {
    vi.stubEnv("AUTO_SCORE_DAILY_CAP", "2");
    db.state.tables["lookups"] = [lookup("a.example"), lookup("b.example"), lookup("c.example")];
    db.state.tables["subprocessor_lists"] = [list("unrelated.example", "error", at(0), [], 3)];
    const fetchMock = vi.fn(async () => json({ results: [] }));
    vi.stubGlobal("fetch", fetchMock);
    vi.spyOn(console, "info").mockImplementation(() => {});
    expect(await drainSubprocessors()).toMatchObject({
      processed: 1,
      credits: 1,
      reason: "daily_cap",
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(
      db.state.queries.some(
        (q) =>
          q.table === "subprocessor_lists" &&
          q.head &&
          q.countWanted &&
          q.filters.some(
            (f) => f.column === "fetched_at" && f.value === "2026-12-05T00:00:00.000Z",
          ),
      ),
    ).toBe(true);
    expect(db.rpc.mock.calls.some(([name]) => name === "claim_auto_score_slot")).toBe(false);
  });
  it("keeps the hard maximum at 1000 even when the secret is higher", async () => {
    vi.stubEnv("AUTO_SCORE_DAILY_CAP", "1500");
    db.state.tables["lookups"] = [lookup("client.example")];
    db.state.tables["subprocessor_lists"] = Array.from({ length: 1000 }, (_, i) =>
      list(`count${i}.example`, "not_found", at(0), []),
    );
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    expect(await drainSubprocessors()).toMatchObject({ processed: 0, reason: "daily_cap" });
    expect(fetchMock).not.toHaveBeenCalled();
  });
  it("does nothing when stopped today or another drain has the lease", async () => {
    db.state.tables["auto_score_daily"] = [{ day: "2026-12-05", stopped_at: at(0) }];
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    expect(await drainSubprocessors()).toMatchObject({ processed: 0, reason: "provider_pause" });
    db.state.acquired = false;
    expect(await drainSubprocessors()).toMatchObject({ processed: 0, reason: "lease_busy" });
    expect(fetchMock).not.toHaveBeenCalled();
  });
  it("defaults to six sequential companies and stops if a write fails", async () => {
    db.state.tables["lookups"] = Array.from({ length: 8 }, (_, i) => lookup(`company${i}.example`));
    const fetchMock = vi.fn(async () => json({ results: [] }));
    vi.stubGlobal("fetch", fetchMock);
    vi.spyOn(console, "info").mockImplementation(() => {});
    expect(await drainSubprocessors()).toMatchObject({ processed: 6, credits: 6 });
    db.state.tables["subprocessor_lists"] = [];
    db.state.writeErrors = ["subprocessor_lists"];
    fetchMock.mockClear();
    expect(await drainSubprocessors()).toMatchObject({
      processed: 1,
      errors: 1,
      notFound: 0,
      reason: "write_failed",
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});

describe("major-vendor queueing", () => {
  const oneVendor = (key: string, name = key) => [
    { key, name },
    { key, name },
    { key: "unmapped supplier", name: "Unmapped supplier" },
  ];
  it("requires three distinct found company lists, deduplicates aliases, and is idempotent", async () => {
    db.state.tables["subprocessor_lists"] = [
      list("one.example", "found", at(0), oneVendor("aws", "AWS")),
      list("two.example", "found", at(0), oneVendor("aws", "AWS")),
      list("error.example", "error", at(0), oneVendor("aws")),
    ];
    expect(await queueMajorVendors(client)).toEqual({ queued: 0 });
    db.state.tables["subprocessor_lists"]?.push(
      list("three.example", "found", at(0), [
        ...oneVendor("aws", "AWS"),
        { key: "amazon web services", name: "Amazon Web Services" },
      ]),
    );
    expect(await queueMajorVendors(client)).toEqual({ queued: 1 });
    expect(db.state.tables["score_queue"]?.[0]).toMatchObject({
      domain: "amazon.com",
      company_name: "AWS",
      status: "queued",
    });
    expect(await queueMajorVendors(client)).toEqual({ queued: 0 });
    expect(db.state.writes.find((w) => w.table === "score_queue")?.options).toEqual({
      onConflict: "domain",
      ignoreDuplicates: true,
    });
  });
  it("never overwrites any existing queue row, including failed/running/done, or queues a fresh complete score", async () => {
    const entries = ["aws", "stripe", "cloudflare", "anthropic", "elasticsearch"].map((key) => ({
      key,
      name: key,
    }));
    db.state.tables["subprocessor_lists"] = ["one", "two", "three"].map((n) =>
      list(`${n}.example`, "found", at(0), entries),
    );
    db.state.tables["score_queue"] = [
      { domain: "amazon.com", status: "failed" },
      { domain: "stripe.com", status: "running" },
      { domain: "cloudflare.com", status: "done" },
    ];
    db.state.tables["lookups"] = [
      lookup("anthropic.com", "Anthropic", 20, false),
      lookup("elastic.co", "Elastic", null, true),
    ];
    expect(await queueMajorVendors(client)).toEqual({ queued: 1 });
    expect(db.state.tables["score_queue"]?.map((row) => [row["domain"], row["status"]])).toEqual([
      ["amazon.com", "failed"],
      ["stripe.com", "running"],
      ["cloudflare.com", "done"],
      ["elastic.co", "queued"],
    ]);
  });
  it("reads found lists beyond the 1000-row page and caps new jobs at ten", async () => {
    const keys = [
      "aws",
      "stripe",
      "cloudflare",
      "anthropic",
      "elasticsearch",
      "github",
      "snowflake",
      "twilio",
      "mongodb",
      "okta",
      "sentry",
      "fastly",
    ];
    db.state.tables["subprocessor_lists"] = Array.from({ length: 1001 }, (_, i) =>
      list(`a${String(i).padStart(4, "0")}.example`, "found", at(0), oneVendor("unmapped")),
    );
    for (const n of ["one", "two", "three"])
      db.state.tables["subprocessor_lists"]?.push(
        list(
          `z${n}.example`,
          "found",
          at(0),
          keys.map((key) => ({ key, name: key })),
        ),
      );
    expect(await queueMajorVendors(client)).toEqual({ queued: 10 });
    expect(db.state.tables["score_queue"]).toHaveLength(10);
    expect(
      db.state.queries
        .filter((q) => q.table === "subprocessor_lists")
        .some((q) => q.start === 1000),
    ).toBe(true);
  });
  it("deduplicates cloud aliases by their approved parent domain without treating a different saved domain as fresh", async () => {
    const entries = [
      { key: "aws", name: "AWS" },
      { key: "amazon web services", name: "Amazon Web Services" },
    ];
    db.state.tables["subprocessor_lists"] = ["one", "two", "three"].map((n) =>
      list(`${n}.example`, "found", at(0), entries),
    );
    db.state.tables["lookups"] = [lookup("aws.amazon.com", "Amazon Web Services", 30, false)];
    expect(await queueMajorVendors(client)).toEqual({ queued: 1 });
    expect(db.state.tables["score_queue"]).toHaveLength(1);
    expect(db.state.tables["score_queue"]?.[0]).toMatchObject({
      domain: "amazon.com",
      company_name: "Amazon Web Services",
      status: "queued",
    });
  });
  it("keeps the existing seven-day fresh-complete cutoff, including its exact boundary", async () => {
    const entries = ["aws", "stripe", "cloudflare"].map((key) => ({ key, name: key }));
    db.state.tables["subprocessor_lists"] = ["one", "two", "three"].map((n) =>
      list(`${n}.example`, "found", at(0), entries),
    );
    db.state.tables["lookups"] = [
      { ...lookup("amazon.com"), created_at: at(7 * DAY) },
      { ...lookup("stripe.com"), created_at: at(7 * DAY + 1) },
      lookup("cloudflare.com", "Cloudflare", 30, true),
    ];
    expect(await queueMajorVendors(client)).toEqual({ queued: 2 });
    expect(db.state.tables["score_queue"]?.map((row) => row["domain"]).sort()).toEqual([
      "cloudflare.com",
      "stripe.com",
    ]);
  });
});

describe("public database-only vendor reads", () => {
  it("uses only exact identities, complete saved scores and dated CISA rows, then sorts linked/flagged first", async () => {
    db.state.tables["lookups"] = [
      lookup("client.example", "Client"),
      {
        ...lookup(
          "amazon.com",
          "Amazon",
          40,
          false,
          "Disclosed incident (2026-11-01): public record",
        ),
        logo: "https://media.brand.dev/amazon.png",
      },
      lookup("stripe.com", "Stripe", 80, true),
      lookup("exact.example", "Exact Vendor, Inc.", 20),
      lookup("similar.example", "Unknown Vendor South", 99),
    ];
    db.state.tables["subprocessor_lists"] = [
      list("client.example", "found", at(0), [
        { name: "Unknown Vendor", key: "unknown vendor" },
        { name: "Stripe", key: "stripe" },
        { name: "AWS", key: "aws", purpose: "Hosting", location: "US" },
        { name: "Exact Vendor LLC", key: "exact vendor" },
        { name: "Elasticsearch", key: "elasticsearch" },
      ]),
    ];
    db.state.tables["feed_items"] = [
      {
        id: "a",
        domain: "elastic.co",
        source: "cisa",
        cve_id: "CVE-2026-1",
        published_on: "2026-12-01",
      },
      {
        id: "b",
        domain: "stripe.com",
        source: "cisa",
        cve_id: "CVE-2026-2",
        published_on: new Date(NOW - 91 * DAY).toISOString().slice(0, 10),
      },
      {
        id: "c",
        domain: "amazon.com",
        source: "news",
        cve_id: "CVE-2026-3",
        published_on: "2026-12-01",
      },
    ];
    const fetchMock = vi.fn(() => {
      throw new Error("No provider calls in reads");
    });
    vi.stubGlobal("fetch", fetchMock);
    const result = await readSubprocessors("client.example");
    expect(result.status).toBe("found");
    expect(result.totalPenaltyPoints).toBe(5);
    expect(result.summary).toBe(
      "Relies on 5 sub-processors; 1 had breaches in the last 24 months; average vendor score 30 (across 2 scored vendors); +5 Security posture pts",
    );
    expect(result.vendors.find((v) => v.name === "AWS")).toMatchObject({
      purpose: "Hosting",
      location: "US",
      linked: {
        domain: "amazon.com",
        logo: "https://media.brand.dev/amazon.png",
        score: 40,
        incomplete: false,
      },
      recentBreach: true,
      kev: false,
      hackSeverity: "moderate",
      hackPoints: 5,
    });
    expect(result.vendors.find((v) => v.name === "Stripe")?.linked).toMatchObject({
      score: null,
      incomplete: true,
    });
    expect(result.vendors.find((v) => v.name === "Exact Vendor LLC")?.linked?.domain).toBe(
      "exact.example",
    );
    expect(result.vendors.find((v) => v.name === "Elasticsearch")).toMatchObject({
      linked: null,
      kev: true,
    });
    expect(result.vendors.at(-1)).toMatchObject({
      name: "Unknown Vendor",
      linked: null,
      recentBreach: false,
      kev: false,
    });
    expect(
      db.state.queries
        .filter(
          (q) =>
            q.table === "lookups" &&
            q.columns.split(", ").includes("result") &&
            !q.columns.includes("method_version:result->>methodVersion"),
        )
        .every((q) =>
          q.filters.some(
            (f) =>
              f.kind === "in" && Array.isArray(f.value) && !f.value.includes("similar.example"),
          ),
        ),
    ).toBe(true);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(db.state.writes).toHaveLength(0);
  });
  it("counts OTHER distinct found lists using the company's own name and allowed aliases", async () => {
    db.state.tables["lookups"] = [lookup("amazon.com", "Amazon, Inc.")];
    db.state.tables["subprocessor_lists"] = [
      list("one.example", "found", at(0), [
        { name: "AWS", key: "aws" },
        { name: "AWS", key: "aws" },
      ]),
      list("two.example", "found", at(0), [
        { name: "Amazon Web Services", key: "amazon web services" },
      ]),
      list("three.example", "found", at(0), [{ name: "Amazon", key: "amazon" }]),
      list("amazon.com", "found", at(0), [{ name: "AWS", key: "aws" }]),
      list("missing.example", "not_found", at(0), vendors),
    ];
    expect((await readSubprocessors("amazon.com")).usedByCount).toBe(3);
  });
  it("returns pending for no row or errors, never exposes error text, and returns neutral not_found", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(() => {
        throw new Error("No paid calls");
      }),
    );
    expect(await readSubprocessors("client.example")).toEqual({
      status: "pending",
      sourceUrl: null,
      fetchedAt: null,
      summary: null,
      usedByCount: 0,
      vendors: [],
    });
    db.state.tables["subprocessor_lists"] = [
      { ...list("client.example", "error", at(0), []), error: "PRIVATE_ERROR_AND_KEY" },
    ];
    expect(JSON.stringify(await readSubprocessors("client.example"))).not.toContain(
      "PRIVATE_ERROR_AND_KEY",
    );
    db.state.tables["subprocessor_lists"] = [list("client.example", "not_found", at(0), [])];
    expect(await readSubprocessors("client.example")).toMatchObject({
      status: "not_found",
      sourceUrl: null,
      fetchedAt: at(0),
      summary: null,
      vendors: [],
    });
    expect(fetch).not.toHaveBeenCalled();
  });
  it("does not block vendor evidence on a slow reverse directory, or publish partial counts", async () => {
    db.state.tables["lookups"] = [
      lookup("amazon.com", "Amazon"),
      lookup("client.example", "My App"),
    ];
    db.state.tables["subprocessor_lists"] = [
      list("client.example", "found", at(0), [{ name: "AWS", key: "aws" }]),
      list("second.example", "found", at(0), [{ name: "My App", key: "my app" }]),
    ];
    let release!: () => void;
    const blocked = new Promise<void>((done) => {
      release = done;
    });
    let evidence = 0,
      returned = false;
    db.state.beforeRead = (q) => {
      if (q.table === "subprocessor_lists" && q.columns === "domain, vendors") return blocked;
      if (q.columns.includes("saved_company:result->company")) evidence++;
      return undefined;
    };
    const single = readSubprocessors("client.example").then((value) => {
      returned = true;
      return value;
    });
    let batch: ReturnType<typeof readSubprocessorsBatch>;
    try {
      await vi.waitFor(() => expect(evidence).toBe(1));
      batch = readSubprocessorsBatch(["client.example", "amazon.com", "client.example"]);
      await vi.waitFor(() => expect(evidence).toBe(2));
      expect(returned).toBe(false);
    } finally {
      release();
    }
    const actual = await single,
      grouped = await batch;
    expect(grouped.get("client.example")).toEqual(actual);
    expect(actual.usedByCount).toBe(1);
    expect(grouped.get("amazon.com")?.usedByCount).toBe(1);
    expect(db.state.queries.filter((q) => q.columns === "domain, vendors")).toHaveLength(1);
    expect(db.state.queries.filter((q) => q.columns === "domain, name")).toHaveLength(1);
    db.state.tables["subprocessor_lists"].pop();
    invalidateServerCaches({ scopes: ["supplier-directory"] });
    expect((await readSubprocessors("client.example")).usedByCount).toBe(0);
    expect(db.state.queries.filter((q) => q.columns === "domain, vendors")).toHaveLength(2);
  });
  it("never guesses between two exact normalized-name matches", async () => {
    db.state.tables["lookups"] = [
      lookup("one.example", "Shared Cloud LLC"),
      lookup("two.example", "Shared Cloud Inc."),
    ];
    db.state.tables["subprocessor_lists"] = [
      list("client.example", "found", at(0), [{ name: "Shared Cloud", key: "shared cloud" }]),
    ];
    expect((await readSubprocessors("client.example")).vendors[0]?.linked).toBeNull();
  });
  it("pages through names and found lists while loading only matched saved result domains", async () => {
    db.state.tables["lookups"] = Array.from({ length: 1001 }, (_, i) =>
      lookup(`a${String(i).padStart(4, "0")}.example`, `Unrelated ${i}`),
    );
    db.state.tables["lookups"]?.push(lookup("zlate.example", "Late Vendor, Inc.", 22));
    db.state.tables["subprocessor_lists"] = Array.from({ length: 1001 }, (_, i) =>
      list(`a${String(i).padStart(4, "0")}.example`, "found", at(0), [
        { name: "Unmapped", key: "unmapped" },
      ]),
    );
    for (const domain of ["zclient.example", "zone.example", "ztwo.example"])
      db.state.tables["subprocessor_lists"]?.push(
        list(domain, "found", at(0), [{ name: "Late Vendor LLC", key: "late vendor" }]),
      );
    const fetchMock = vi.fn(() => {
      throw new Error("No external reads");
    });
    vi.stubGlobal("fetch", fetchMock);
    expect((await readSubprocessors("zlate.example")).usedByCount).toBe(3);
    expect((await readSubprocessors("zclient.example")).vendors[0]?.linked).toMatchObject({
      domain: "zlate.example",
      score: 22,
      incomplete: false,
    });
    const projected = db.state.queries.filter(
      (q) => q.table === "lookups" && q.columns.includes("metrics:result->metrics"),
    );
    expect(projected).toHaveLength(1);
    expect(db.state.queries.some((q) => q.columns.split(/,\s*/).includes("result"))).toBe(false);
    expect(
      projected.every((q) =>
        q.filters.some(
          (f) =>
            f.kind === "in" &&
            Array.isArray(f.value) &&
            f.value.length === 1 &&
            f.value[0] === "zlate.example",
        ),
      ),
    ).toBe(true);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
