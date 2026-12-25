import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FORTUNE_500 } from "@/lib/fortune500";
import { queueFortune500, readFortune500 } from "@/lib/fortune500.server";
import { CURRENT_METHOD_VERSION } from "@/lib/history";

const mock = vi.hoisted(() => ({
  lookups: [] as Array<Record<string, unknown>>,
  queue: [] as Array<Record<string, unknown>>,
  inCalls: [] as Array<{ table: string; count: number }>,
  upserts: [] as Array<Record<string, unknown>>,
  upsertCalls: [] as Array<{ rows: Array<Record<string, unknown>>; options: unknown }>,
}));

vi.mock("@/lib/ranking.server", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/ranking.server")>();
  const { computeRankPool } = await import("@/lib/ranking");
  return {
    ...actual,
    safeGetCachedRankPool: async () =>
      computeRankPool(
        mock.lookups.flatMap((row) => {
          const parsed = actual.parseRankQueryRow(row);
          return parsed ? [parsed] : [];
        }),
      ),
  };
});
vi.mock("@/lib/logos.server", () => ({
  readBrandLogos: vi.fn(async () => new Map<string, string>()),
}));

vi.mock("@/integrations/supabase/client.server", () => {
  class Query {
    inDomains: string[] | null = null;
    pendingUpsert: Array<Record<string, unknown>> | null = null;
    constructor(readonly table: string) {}
    select() {
      return this;
    }
    in(column: string, values: string[]) {
      if (column === "domain") {
        this.inDomains = values;
        mock.inCalls.push({ table: this.table, count: values.length });
      }
      return this;
    }
    upsert(rows: Array<Record<string, unknown>>, options?: unknown) {
      this.pendingUpsert = rows;
      mock.upserts.push(...rows);
      mock.upsertCalls.push({ rows, options });
      return Promise.resolve({ error: null });
    }
    then<T = unknown>(resolve: (value: { data: unknown[]; error: null }) => T) {
      const source = this.table === "lookups" ? mock.lookups : mock.queue;
      const filtered = this.inDomains
        ? source.filter((row) => this.inDomains!.includes(String(row["domain"])))
        : source;
      return Promise.resolve({ data: filtered, error: null }).then(resolve);
    }
  }
  return {
    supabaseAdmin: {
      from: (table: string) => new Query(table),
    },
  };
});

beforeEach(() => {
  mock.lookups = [
    ...Array.from({ length: 1005 }, (_, i) => ({
      domain: `non-f500-${i}.example`,
      name: `Other ${i}`,
      logo: null,
      score: 10,
      incomplete: false,
      scored_at: "2026-12-01T00:00:00Z",
    })),
    {
      domain: FORTUNE_500[0]!.domain,
      name: FORTUNE_500[0]!.company,
      logo: null,
      score: 18,
      incomplete: false,
      scored_at: "2026-12-05T00:00:00Z",
      method_version: CURRENT_METHOD_VERSION,
    },
    {
      domain: FORTUNE_500[499]!.domain,
      name: FORTUNE_500[499]!.company,
      logo: null,
      score: 64,
      incomplete: false,
      scored_at: "2026-12-05T00:00:00Z",
      method_version: CURRENT_METHOD_VERSION,
    },
  ];
  mock.queue = [{ domain: FORTUNE_500[1]!.domain, status: "queued" }];
  mock.inCalls = [];
  mock.upserts = [];
  mock.upsertCalls = [];
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.clearAllMocks();
});

describe("fortune500.server batching", () => {
  it("queries lookups and score_queue in domain chunks <= 200 and resolves rank 1 and 500", async () => {
    const data = await readFortune500();
    expect(data.coverage.scored).toBe(2);
    expect(data.coverage.queued).toBe(1);
    expect(data.coverage.pending).toBe(497);
    expect(data.rows.map((r) => r.rank)).toEqual([1, 2, 500]);

    const lookupBatches = mock.inCalls.filter((c) => c.table === "lookups").map((c) => c.count);
    const queueBatches = mock.inCalls.filter((c) => c.table === "score_queue").map((c) => c.count);
    expect(lookupBatches).toEqual([200, 200, 100]);
    expect(queueBatches).toEqual([200, 200, 100]);
  });

  it("queues remaining Fortune 500 domains using batched state reads", async () => {
    const res = await queueFortune500();
    expect(res).toEqual({ queued: 497, maxRank: 500 });
    expect(mock.upserts).toHaveLength(497);
    expect(mock.upserts[0]?.["domain"]).toBe(FORTUNE_500[2]!.domain);
    expect(mock.inCalls.every((c) => c.count <= 200)).toBe(true);
  });

  it("re-queues stale pre-v8 Fortune 500 lookups after pending ranks with attempts=0 and skips v8/active/failed", async () => {
    vi.stubEnv("FORTUNE_500_MAX_RANK", "6");
    mock.lookups = [
      {
        domain: FORTUNE_500[0]!.domain,
        name: FORTUNE_500[0]!.company,
        logo: null,
        score: 18,
        incomplete: false,
        scored_at: "2026-12-01T00:00:00Z",
        method_version: null,
      },
      {
        domain: FORTUNE_500[1]!.domain,
        name: FORTUNE_500[1]!.company,
        logo: null,
        score: 25,
        incomplete: false,
        scored_at: "2026-12-02T00:00:00Z",
        method_version: "v3-csaf",
      },
      {
        domain: FORTUNE_500[2]!.domain,
        name: FORTUNE_500[2]!.company,
        logo: null,
        score: 30,
        incomplete: false,
        scored_at: "2026-12-08T00:00:00Z",
        method_version: CURRENT_METHOD_VERSION,
      },
      {
        domain: FORTUNE_500[3]!.domain,
        name: FORTUNE_500[3]!.company,
        logo: null,
        score: 35,
        incomplete: false,
        scored_at: "2026-12-01T00:00:00Z",
        method_version: null,
      },
      {
        domain: FORTUNE_500[4]!.domain,
        name: FORTUNE_500[4]!.company,
        logo: null,
        score: 40,
        incomplete: false,
        scored_at: "2026-12-01T00:00:00Z",
        method_version: "v2-dedupe",
      },
    ];
    mock.queue = [
      { domain: FORTUNE_500[1]!.domain, status: "done" },
      { domain: FORTUNE_500[3]!.domain, status: "queued" },
      { domain: FORTUNE_500[4]!.domain, status: "failed" },
    ];

    const res = await queueFortune500();
    // rank 6 is pending (1) + ranks 1, 2 are stale (2) = 3
    expect(res).toEqual({ queued: 3, maxRank: 6 });
    expect(mock.upsertCalls).toHaveLength(2);
    const [freshCall, doneRequeueCall] = mock.upsertCalls;
    expect(freshCall!.options).toEqual({ onConflict: "domain", ignoreDuplicates: true });
    expect(doneRequeueCall!.options).toEqual({ onConflict: "domain" });

    const pendingRank6 = freshCall!.rows.find((r) => r["domain"] === FORTUNE_500[5]!.domain)!;
    const staleRank1 = freshCall!.rows.find((r) => r["domain"] === FORTUNE_500[0]!.domain)!;
    const staleRank2 = doneRequeueCall!.rows.find((r) => r["domain"] === FORTUNE_500[1]!.domain)!;

    expect(staleRank1["priority"]).toBe(401);
    expect(staleRank2["priority"]).toBe(402);
    expect(pendingRank6["priority"]).toBe(406);
    expect(pendingRank6["created_at"]).toBeUndefined();
    expect(staleRank2).toMatchObject({ status: "queued", attempts: 0 });
  });
});
