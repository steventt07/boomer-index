import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AI_LABS, YC_COMPANIES } from "@/lib/cohorts";
import { queueCohorts, readAllCohorts } from "@/lib/cohorts.server";
import { CURRENT_METHOD_VERSION } from "@/lib/history";

const mock = vi.hoisted(() => ({
  lookups: [] as Array<Record<string, unknown>>,
  queue: [] as Array<Record<string, unknown>>,
  inCalls: [] as Array<{ table: string; count: number }>,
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
  readBrandLogos: vi.fn(async (domains: string[]) => {
    const out = new Map<string, string>();
    if (domains.includes("anthropic.com"))
      out.set("anthropic.com", "https://cdn.example/anthropic.png");
    return out;
  }),
}));

vi.mock("@/integrations/supabase/client.server", () => {
  class Query {
    inDomains: string[] | null = null;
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
    {
      domain: "openai.com",
      name: "OpenAI",
      logo: "https://cdn.example/openai.png",
      score: 40,
      incomplete: false,
      scored_at: "2026-12-06T00:00:00Z",
      method_version: CURRENT_METHOD_VERSION,
    },
    {
      domain: "anthropic.com",
      name: "Anthropic",
      logo: null,
      score: 20,
      incomplete: false,
      scored_at: "2026-12-06T00:00:00Z",
      method_version: CURRENT_METHOD_VERSION,
    },
    {
      domain: "stripe.com",
      name: "Stripe",
      logo: null,
      score: 14,
      incomplete: false,
      scored_at: "2026-12-06T00:00:00Z",
      method_version: CURRENT_METHOD_VERSION,
    },
  ];
  mock.queue = [
    { domain: "x.ai", status: "queued" },
    { domain: "airbnb.com", status: "failed" },
  ];
  mock.inCalls = [];
  mock.upsertCalls = [];
});

afterEach(() => {
  vi.clearAllMocks();
});

describe("cohorts.server batching and queue interleaving", () => {
  it("reads the deduplicated union of AI Labs + YC in one pass and enriches missing logos", async () => {
    const data = await readAllCohorts();
    const expectedUnique = new Set([...AI_LABS, ...YC_COMPANIES].map((c) => c.domain)).size;
    expect(mock.inCalls).toEqual([
      { table: "lookups", count: expectedUnique },
      { table: "score_queue", count: expectedUnique },
    ]);

    expect(data.aiLabs.coverage).toEqual({
      total: 40,
      scored: 2,
      incomplete: 0,
      queued: 1,
      failed: 0,
      pending: 37,
    });
    expect(data.aiLabs.averageScore).toBe(75);
    expect(data.aiLabs.rows.find((r) => r.domain === "anthropic.com")?.logo).toBe(
      "https://cdn.example/anthropic.png",
    );

    expect(data.yc.coverage).toEqual({
      total: 57,
      scored: 1,
      incomplete: 0,
      queued: 0,
      failed: 1,
      pending: 55,
    });
    expect(data.yc.averageScore).toBe(0);
  });

  it("interleaves pending domains from both cohorts, deduplicates overlaps, and uses ignoreDuplicates", async () => {
    const res = await queueCohorts();
    // Total unique domains across AI_LABS (40) + YC_COMPANIES (57) with 2 overlaps (scale.com, replicate.com) = 95
    // Already scored/queued/failed = openai.com, anthropic.com, stripe.com, x.ai, airbnb.com (5) -> 90 pending
    expect(res.queued).toBe(90);
    expect(res.byCohort["ai-labs"] + res.byCohort.yc).toBe(90);

    const call = mock.upsertCalls[0]!;
    expect(call.options).toEqual({ onConflict: "domain", ignoreDuplicates: true });
    // Ranks 1..2 of ai-labs are scored, so first AI pending is deepmind.google; rank 1..2 of YC are scored/failed, so first YC pending is coinbase.com
    expect(call.rows.slice(0, 4).map((r) => r["domain"])).toEqual([
      "deepmind.google",
      "coinbase.com",
      "mistral.ai",
      "doordash.com",
    ]);
    // Ensure overlapping domains appear once
    const domains = call.rows.map((r) => r["domain"]);
    expect(domains.filter((d) => d === "scale.com")).toHaveLength(1);
    expect(domains.filter((d) => d === "replicate.com")).toHaveLength(1);
  });

  it("re-queues stale pre-v8 cohort lookups after unscored pending cohorts with attempts=0 and skips v8/active/failed", async () => {
    mock.lookups = [
      // Pre-v8 without queue row (eligible for fresh insert with ignoreDuplicates)
      {
        domain: "openai.com",
        name: "OpenAI",
        logo: null,
        score: 40,
        incomplete: false,
        scored_at: "2026-12-01T00:00:00Z",
        method_version: null,
      },
      // Pre-v8 with existing done queue row (eligible for reset upsert without ignoreDuplicates)
      {
        domain: "stripe.com",
        name: "Stripe",
        logo: null,
        score: 14,
        incomplete: false,
        scored_at: "2026-12-02T00:00:00Z",
        method_version: "v3-csaf",
      },
      // Already CURRENT_METHOD_VERSION complete & incomplete -> skipped
      {
        domain: "anthropic.com",
        name: "Anthropic",
        logo: null,
        score: 20,
        incomplete: false,
        scored_at: "2026-12-08T00:00:00Z",
        method_version: CURRENT_METHOD_VERSION,
      },
      {
        domain: "coinbase.com",
        name: "Coinbase",
        logo: null,
        score: null,
        incomplete: true,
        scored_at: "2026-12-08T00:00:00Z",
        method_version: CURRENT_METHOD_VERSION,
      },
      // Pre-v4 but queued/running/failed -> skipped
      {
        domain: "mistral.ai",
        name: "Mistral AI",
        logo: null,
        score: 30,
        incomplete: false,
        scored_at: "2026-12-01T00:00:00Z",
        method_version: null,
      },
      {
        domain: "doordash.com",
        name: "DoorDash",
        logo: null,
        score: 35,
        incomplete: false,
        scored_at: "2026-12-01T00:00:00Z",
        method_version: "v2-dedupe",
      },
      {
        domain: "airbnb.com",
        name: "Airbnb",
        logo: null,
        score: 28,
        incomplete: false,
        scored_at: "2026-12-01T00:00:00Z",
        method_version: null,
      },
    ];
    mock.queue = [
      { domain: "stripe.com", status: "done" },
      { domain: "mistral.ai", status: "queued" },
      { domain: "doordash.com", status: "running" },
      { domain: "airbnb.com", status: "failed" },
    ];

    const res = await queueCohorts();
    // 95 unique - 7 with lookups = 88 unscored pending + 2 stale (openai.com, stripe.com) = 90
    expect(res.queued).toBe(90);

    expect(mock.upsertCalls).toHaveLength(2);
    const [freshCall, doneRequeueCall] = mock.upsertCalls;
    expect(freshCall!.options).toEqual({ onConflict: "domain", ignoreDuplicates: true });
    expect(doneRequeueCall!.options).toEqual({ onConflict: "domain" });

    const pendingFirst = freshCall!.rows[0]!;
    const staleOpenAi = freshCall!.rows.find((r) => r["domain"] === "openai.com")!;
    const staleStripe = doneRequeueCall!.rows.find((r) => r["domain"] === "stripe.com")!;

    expect(pendingFirst["domain"]).toBe("deepmind.google");
    expect(pendingFirst["priority"]).toBe(203);
    expect(pendingFirst["created_at"]).toBeUndefined();
    expect(staleOpenAi["priority"]).toBe(201);
    expect(staleStripe["priority"]).toBe(301);
    expect(staleStripe).toMatchObject({ domain: "stripe.com", status: "queued", attempts: 0 });

    const allQueuedDomains = [...freshCall!.rows, ...doneRequeueCall!.rows].map((r) => r["domain"]);
    expect(allQueuedDomains).not.toContain("anthropic.com");
    expect(allQueuedDomains).not.toContain("coinbase.com");
    expect(allQueuedDomains).not.toContain("mistral.ai");
    expect(allQueuedDomains).not.toContain("doordash.com");
    expect(allQueuedDomains).not.toContain("airbnb.com");
  });
});
