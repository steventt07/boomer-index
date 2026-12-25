import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CURRENT_METHOD_VERSION } from "@/lib/history";
import type { BoomerResult } from "@/lib/scoring";

const dbMock = vi.hoisted(() => ({
  lookupsInBatches: [] as string[][],
  feedInBatches: [] as string[][],
  subListInBatches: [] as string[][],
  feedStateReads: 0,
  queueCohortsCalls: 0,
  queueF500Calls: 0,
}));

function sampleBoomerResult(domain: string, name: string, score: number): BoomerResult {
  return {
    company: { name, domain, logo: `https://${domain}/logo.png` },
    industry: "Tech/Cloud",
    score,
    incomplete: false,
    methodVersion: CURRENT_METHOD_VERSION,
    researchedAt: "2026-12-09T12:00:00Z",
    cached: false,
    missingMetrics: [],
    metrics: [
      {
        key: "security",
        name: "Security posture",
        baseWeight: 40,
        usedWeight: 40,
        score,
        noData: false,
        explanation: "Verified.",
        signals: [{ text: "SEC clean", sourceUrl: `https://${domain}/security` }],
      },
    ],
  };
}

vi.mock("@/lib/cohorts.server", () => ({
  readAllCohorts: vi.fn(async () => ({})),
  queueCohorts: vi.fn(async () => {
    dbMock.queueCohortsCalls += 1;
    return { queued: 0, byCohort: { "ai-labs": 0, yc: 0 } };
  }),
}));

vi.mock("@/lib/fortune500.server", () => ({
  readFortune500: vi.fn(async () => ({})),
  queueFortune500: vi.fn(async () => {
    dbMock.queueF500Calls += 1;
    return { queued: 0, maxRank: 500 };
  }),
}));

vi.mock("@/lib/logos.server", () => ({
  fillMissingLogos: vi.fn(async () => 0),
  readBrandLogos: vi.fn(async () => new Map<string, string>()),
}));

vi.mock("@/integrations/supabase/client.server", () => {
  const savedRows = [
    {
      domain: "stripe.com",
      name: "Stripe",
      result: sampleBoomerResult("stripe.com", "Stripe", 14),
      incomplete: false,
    },
    {
      domain: "cloudflare.com",
      name: "Cloudflare",
      result: sampleBoomerResult("cloudflare.com", "Cloudflare", 18),
      incomplete: false,
    },
  ];

  class Query {
    private inDomains: string[] | null = null;
    constructor(readonly table: string) {}
    select() {
      return this;
    }
    eq() {
      return this;
    }
    not() {
      return this;
    }
    is() {
      return this;
    }
    gte() {
      return this;
    }
    lte() {
      return this;
    }
    order() {
      return this;
    }
    limit() {
      return this;
    }
    range() {
      return this;
    }
    in(col: string, values: string[]) {
      if (col === "domain") {
        this.inDomains = values;
        if (this.table === "lookups") dbMock.lookupsInBatches.push(values);
        if (this.table === "feed_items") dbMock.feedInBatches.push(values);
        if (this.table === "subprocessor_lists") dbMock.subListInBatches.push(values);
      }
      return this;
    }
    maybeSingle() {
      if (this.table === "feed_state") {
        dbMock.feedStateReads += 1;
        return Promise.resolve({
          data: { last_ingest_at: new Date().toISOString() },
          error: null,
        });
      }
      return Promise.resolve({ data: null, error: null });
    }
    then<T = unknown>(resolve: (val: { data: unknown[]; error: null }) => T) {
      if (this.table === "lookups") {
        const filtered = this.inDomains
          ? savedRows.filter((r) => this.inDomains!.includes(r.domain))
          : savedRows.map(({ domain, name, result }) => ({
              domain,
              name,
              method_version: result.methodVersion,
              score: result.score,
              incomplete: false,
            }));
        return Promise.resolve({ data: filtered, error: null }).then(resolve);
      }
      return Promise.resolve({ data: [], error: null }).then(resolve);
    }
  }

  return {
    supabaseAdmin: {
      from: (table: string) => new Query(table),
    },
  };
});

import { clearMaintainThrottleForTest, maintainPublicFeeds } from "@/lib/feeds.server";
import { clearLiveHygieneCacheForTest, runLiveHygieneAudit } from "@/lib/hygiene.server";
import { runStackAudit } from "@/lib/stack-audit.server";

beforeEach(() => {
  dbMock.lookupsInBatches = [];
  dbMock.feedInBatches = [];
  dbMock.subListInBatches = [];
  dbMock.feedStateReads = 0;
  dbMock.queueCohortsCalls = 0;
  dbMock.queueF500Calls = 0;
  clearMaintainThrottleForTest();
  clearLiveHygieneCacheForTest();
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("reliability and query batching", () => {
  it("batches multi-domain stack audits without per-domain N+1 queries", async () => {
    const res = await runStackAudit(["stripe.com", "cloudflare.com", "unscored.test"]);
    expect(res.ok).toBe(true);
    if (!res.ok) return;

    expect(res.audit.scoredCount).toBe(2);
    expect(res.audit.unscoredCount).toBe(1);
    // Two comparable companies rank at 0 and 100, regardless of raw points.
    expect(res.audit.stackScore).toBe(50);

    // 1 batched lookups query for the 3 domains + 1 supplier batch for the two confirmed reports
    expect(dbMock.lookupsInBatches).toHaveLength(1);
    expect(dbMock.lookupsInBatches[0]).toEqual(["stripe.com", "cloudflare.com", "unscored.test"]);
    expect(dbMock.subListInBatches).toHaveLength(1);
    expect(dbMock.subListInBatches[0]).toEqual(["stripe.com", "cloudflare.com"]);
  });

  it("coalesces concurrent maintainPublicFeeds calls and enforces the 5-minute cooldown", async () => {
    const now = Date.now();
    const [first, concurrent] = await Promise.all([
      maintainPublicFeeds(now),
      maintainPublicFeeds(now),
    ]);
    expect(first).toEqual({ ok: true, ingested: false, drained: 0 });
    expect(concurrent).toEqual({ ok: true, ingested: false, drained: 0 });
    expect(dbMock.feedStateReads).toBe(1);
    expect(dbMock.queueCohortsCalls).toBe(1);
    expect(dbMock.queueF500Calls).toBe(1);

    // Call 2 minutes later is skipped immediately via cooldown
    const throttled = await maintainPublicFeeds(now + 2 * 60_000);
    expect(throttled).toEqual({ ok: true, ingested: false, drained: 0 });
    expect(dbMock.feedStateReads).toBe(1);
    expect(dbMock.queueCohortsCalls).toBe(1);

    // Call after 5+ minutes runs again
    await maintainPublicFeeds(now + 6 * 60_000);
    expect(dbMock.feedStateReads).toBe(2);
    expect(dbMock.queueCohortsCalls).toBe(2);
  });

  it("coalesces concurrent runLiveHygieneAudit lookups into a single DoH/security.txt roundtrip", async () => {
    let releaseFirst!: () => void;
    const gate = new Promise<void>((resolve) => {
      releaseFirst = resolve;
    });

    const fetchSpy = vi.fn(async (input: string | URL | Request) => {
      await gate;
      const url = String(input);
      if (url.includes("_dmarc.acme.test")) {
        return Response.json({
          Status: 0,
          AD: true,
          Answer: [{ type: 16, data: '"v=DMARC1; p=reject"' }],
        });
      }
      if (url.includes("type=TXT")) {
        return Response.json({
          Status: 0,
          AD: true,
          Answer: [{ type: 16, data: '"v=spf1 -all"' }],
        });
      }
      if (url.includes("type=CAA")) {
        return Response.json({ Status: 3, AD: false });
      }
      return new Response("Not Found", { status: 404 });
    });
    vi.stubGlobal("fetch", fetchSpy);

    const p1 = runLiveHygieneAudit("acme.test");
    const p2 = runLiveHygieneAudit("www.acme.test");
    releaseFirst();

    const [r1, r2] = await Promise.all([p1, p2]);
    expect(r1.ok).toBe(true);
    expect(r2.ok).toBe(true);
    // Only 4 passive fetches total across both concurrent requests
    expect(fetchSpy).toHaveBeenCalledTimes(4);

    // Subsequent call hits 10m in-memory cache with 0 extra fetches
    const r3 = await runLiveHygieneAudit("acme.test");
    expect(r3.ok && r3.audit.cached).toBe(true);
    expect(fetchSpy).toHaveBeenCalledTimes(4);
  });
});
