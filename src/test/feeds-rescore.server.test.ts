import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { searchPublicNews } from "@/lib/boomer.server";
import { drainScoreQueue, ingestPublicFeeds } from "@/lib/feeds.server";
import { CURRENT_METHOD_VERSION } from "@/lib/history";

const state = vi.hoisted(() => ({
  lookups: [] as Array<Record<string, unknown>>,
  scoreQueue: [] as Array<Record<string, unknown>>,
  subprocessorLists: [] as Array<Record<string, unknown>>,
  queueUpserts: [] as Array<Record<string, unknown>>,
  queueUpdates: [] as Array<{ domain: unknown; values: Record<string, unknown> }>,
  cisaItems: [] as Array<{
    cveID: string;
    vendorProject: string;
    product: string;
    vulnerabilityName: string;
    dateAdded: string;
  }>,
  dailyHackItems: [] as Array<{
    companyName: string;
    domain: string | null;
    headline: string;
    publishedOn: string;
    breachDate?: string;
    sourceUrl: string;
    origin:
      | "hibp"
      | "sec_8k"
      | "rss:bleepingcomputer"
      | "rss:thehackernews"
      | "rss:krebs"
      | "rss:securityweek"
      | "rss:databreaches";
  }>,
  feedUpserts: [] as Array<Record<string, unknown>>,
  runLookupCalls: [] as string[],
  externalCveItems: [] as Array<{
    companyName: string;
    domain: string | null;
    headline: string;
    cveId: string;
    product: string | null;
    publishedOn: string;
    sourceUrl: string;
    origin: "zero-wire" | "cve-now";
  }>,
}));

vi.mock("@/lib/cisa.server", () => ({
  loadCisaCatalog: vi.fn(async () => state.cisaItems),
}));

vi.mock("@/lib/threat-intel.server", () => ({
  fetchExternalCveFeeds: vi.fn(async () => ({
    items: state.externalCveItems ?? [],
    counts: { zeroWire: 0, cveNow: 0 },
  })),
}));

vi.mock("@/lib/daily-hacks.server", () => ({
  fetchDailyHackFeeds: vi.fn(async () => ({
    items: state.dailyHackItems,
    counts: { hibp: state.dailyHackItems.length, sec8k: 0, rss: 0 },
  })),
  findHibpBreachesForDomain: vi.fn(async () => []),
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
      if (this.table === "feed_items") state.feedUpserts.push(...this.pendingUpsert);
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
        const matched: Array<Record<string, unknown>> = [];
        for (const row of state.scoreQueue) {
          if (this.matches(row)) {
            Object.assign(row, this.pendingUpdate);
            matched.push({ ...row });
          }
        }
        return { data: matched, error: null };
      }
      if (this.pendingUpsert) return { data: this.pendingUpsert, error: null };
      const source =
        this.table === "lookups"
          ? state.lookups
          : this.table === "score_queue"
            ? state.scoreQueue
            : this.table === "subprocessor_lists"
              ? state.subprocessorLists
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
  state.subprocessorLists = [];
  state.queueUpserts = [];
  state.queueUpdates = [];
  state.cisaItems = [];
  state.dailyHackItems = [];
  state.feedUpserts = [];
  state.runLookupCalls = [];
  state.externalCveItems = [];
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

  it("does not enqueue an unchanged same-day report, even when the score is low", async () => {
    const story = {
      companyName: "Adobe",
      domain: "adobe.com",
      headline: "Adobe investigates reported incident",
      publishedOn: "2026-12-08",
      sourceUrl: "https://news.test/a",
      origin: "rss:krebs" as const,
    };
    state.dailyHackItems = [story];
    state.lookups = [
      {
        domain: story.domain,
        score: 23,
        incomplete: false,
        created_at: "2026-12-08T01:00:00Z",
        scored_at: "2026-12-08T01:00:00Z",
        report_revisions: [
          JSON.stringify([story.sourceUrl, story.publishedOn, story.origin, story.headline]),
        ],
      },
    ];
    await ingestPublicFeeds();
    expect(state.queueUpserts).toHaveLength(0);
    state.dailyHackItems = [{ ...story, headline: "Updated report" }];
    await ingestPublicFeeds();
    expect(state.queueUpserts).toHaveLength(1);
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

  it("short-circuits as done without calling runLookup only when lookups.created_at >= score_queue.updated_at AND methodVersion is current", async () => {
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
        method_version: CURRENT_METHOD_VERSION,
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

  it("does NOT skip queue items whose cached lookup is from an older method version", async () => {
    state.scoreQueue = [
      {
        domain: "oldco.com",
        company_name: "OldCo",
        status: "queued",
        attempts: 0,
        updated_at: "2026-12-06T08:00:00.000Z",
      },
    ];
    state.lookups = [
      {
        domain: "oldco.com",
        incomplete: false,
        score: 40,
        method_version: "v8-hygiene-kev",
        created_at: "2026-12-08T08:00:00.000Z",
      },
    ];

    const drained = await drainScoreQueue(1);
    expect(drained).toEqual({ drained: 1, reason: "drained" });
    expect(state.runLookupCalls).toEqual(["oldco.com"]);
  });

  it("ingests daily HIBP/SEC/RSS hacks under source='news', urgent-queues with priority=0, and caps external HIBP domains at 25", async () => {
    state.dailyHackItems = [
      {
        companyName: "Adobe",
        domain: "adobe.com",
        headline: "Verified data breach (1M accounts exposed; breached 2026-12-01)",
        publishedOn: "2026-12-08",
        breachDate: "2026-12-01",
        sourceUrl: "https://haveibeenpwned.com/PwnedWebsites#Adobe2026",
        origin: "hibp",
      },
      {
        companyName: "Cisco",
        domain: "cisco.com",
        headline: "SEC Form 8-K (Item 1.05): Material cybersecurity incident disclosed",
        publishedOn: "2026-12-08",
        sourceUrl: "https://www.sec.gov/Archives/edgar/data/858877/000085887726000001/csco.htm",
        origin: "sec_8k",
      },
      ...Array.from({ length: 30 }, (_, index) => ({
        companyName: `External Co ${index}`,
        domain: `ext-${String(index).padStart(2, "0")}.test`,
        headline: "Verified data breach (10K accounts exposed; breached 2026-12-02)",
        publishedOn: `2026-11-${String((index % 28) + 1).padStart(2, "0")}`,
        breachDate: "2026-12-02",
        sourceUrl: `https://haveibeenpwned.com/PwnedWebsites#Ext${index}`,
        origin: "hibp" as const,
      })),
    ];

    state.lookups = [
      // Unseen same-day report needs a refresh.
      {
        domain: "adobe.com",
        name: "Adobe",
        incomplete: false,
        score: 35,
        scored_at: "2026-12-08T01:00:00.000Z",
        created_at: "2026-12-08T01:00:00.000Z",
      },
      // A high score cannot prove that the same-day report was seen.
      {
        domain: "cisco.com",
        name: "Cisco",
        incomplete: false,
        score: 92,
        scored_at: "2026-12-08T01:00:00.000Z",
        created_at: "2026-12-08T01:00:00.000Z",
      },
    ];

    const summary = await ingestPublicFeeds();
    expect(summary?.hackItems).toBe(32);

    // feed_items keeps source="news" for Lovable schema compatibility and records origin in product
    expect(state.feedUpserts[0]).toMatchObject({
      source: "news",
      domain: "adobe.com",
      cve_id: null,
      product: "hibp",
    });

    const queuedDomains = state.queueUpserts.map((row) => row["domain"]);
    expect(queuedDomains).toContain("adobe.com");
    expect(queuedDomains).toContain("cisco.com");
    // Two directory domains plus the 25 capped external HIBP domains.
    expect(state.queueUpserts).toHaveLength(27);
    expect(state.queueUpserts[0]?.["priority"]).toBe(0);
    expect(state.queueUpserts[0]?.["created_at"]).toBeUndefined();
    expect(state.queueUpserts[0]?.["attempts"]).toBe(0);
  });

  it("skips paid searchPublicNews when includePaidNews=false while still ingesting free daily hacks and CISA", async () => {
    state.dailyHackItems = [
      {
        companyName: "Adobe",
        domain: "adobe.com",
        headline: "Verified data breach (1M accounts exposed; breached 2026-12-01)",
        publishedOn: "2026-12-08",
        breachDate: "2026-12-01",
        sourceUrl: "https://haveibeenpwned.com/PwnedWebsites#AdobeFree",
        origin: "hibp",
      },
    ];
    const summary = await ingestPublicFeeds({ includePaidNews: false });
    expect(summary?.hackItems).toBe(1);
    expect(vi.mocked(searchPublicNews)).not.toHaveBeenCalled();
  });

  it("cascade-queues downstream companies whose listed sub-processor suffers a newer daily hack", async () => {
    state.dailyHackItems = [
      {
        companyName: "Okta",
        domain: "okta.com",
        headline: "SEC Form 8-K (Item 1.05): Material cybersecurity incident disclosed",
        publishedOn: "2026-12-08",
        sourceUrl: "https://www.sec.gov/Archives/edgar/data/1660134/0001/okta8k.htm",
        origin: "sec_8k",
      },
    ];
    state.subprocessorLists = [
      {
        domain: "dependent-client.example",
        status: "found",
        vendors: [
          { name: "Okta, Inc.", key: "okta" },
          { name: "Stripe", key: "stripe" },
        ],
      },
      {
        domain: "already-fresh.example",
        status: "found",
        vendors: [{ name: "Okta", key: "okta" }],
      },
    ];
    state.lookups = [
      {
        domain: "dependent-client.example",
        name: "Dependent Client",
        incomplete: false,
        score: 18,
        scored_at: "2026-12-06T12:00:00.000Z",
        created_at: "2026-12-06T12:00:00.000Z",
      },
      {
        domain: "already-fresh.example",
        name: "Already Fresh",
        incomplete: false,
        score: 32,
        scored_at: "2026-12-08T09:00:00.000Z",
        created_at: "2026-12-08T09:00:00.000Z",
      },
    ];

    await ingestPublicFeeds({ includePaidNews: false });
    const queued = state.queueUpserts.map((r) => r["domain"]);
    expect(queued).toContain("okta.com");
    expect(queued).toContain("dependent-client.example");
    expect(queued).not.toContain("already-fresh.example");
    const dependentRow = state.queueUpserts.find((r) => r["domain"] === "dependent-client.example");
    expect(dependentRow?.["status"]).toBe("queued");
    // Cascade re-queue must not jump ahead of urgent direct breaches (priority=0)
    expect(dependentRow?.["priority"]).toBe(100);
    expect(state.queueUpserts.every((row) => row["attempts"] === 0)).toBe(true);
  });

  it("ingests Zero Wire and cve.now CVEs under source='cisa' with real cve_id and deduplicates against CISA KEV", async () => {
    state.cisaItems = [
      {
        cveID: "CVE-2026-1001",
        vendorProject: "Cisco",
        product: "IOS XR",
        vulnerabilityName: "Cisco IOS XR RCE",
        dateAdded: "2026-12-08",
      },
    ];
    state.externalCveItems = [
      {
        companyName: "Cisco",
        domain: "cisco.com",
        headline: "Duplicate Cisco advisory",
        cveId: "CVE-2026-1001",
        product: "IOS XR",
        publishedOn: "2026-12-08",
        sourceUrl: "https://radar.cloudflare.com/zero-wire/cisco-dup",
        origin: "zero-wire",
      },
      {
        companyName: "JetBrains",
        domain: "jetbrains.com",
        headline: "JetBrains TeamCity authentication bypass",
        cveId: "CVE-2026-136858",
        product: "TeamCity",
        publishedOn: "2026-12-08",
        sourceUrl: "https://cve.now/CVE-2026-136858",
        origin: "cve-now",
      },
    ];

    const summary = await ingestPublicFeeds({ includePaidNews: false });
    expect(summary?.items).toBe(2);

    const jetbrainsFeedRow = state.feedUpserts.find((r) => r["cve_id"] === "CVE-2026-136858");
    expect(jetbrainsFeedRow).toMatchObject({
      source: "cisa",
      domain: "jetbrains.com",
      cve_id: "CVE-2026-136858",
      product: "TeamCity",
    });

    const dupRows = state.feedUpserts.filter((r) => r["cve_id"] === "CVE-2026-1001");
    expect(dupRows).toHaveLength(1);
    expect(dupRows[0]?.["source_url"]).toBe("https://nvd.nist.gov/vuln/detail/CVE-2026-1001");

    const jetbrainsQueue = state.queueUpserts.find((r) => r["domain"] === "jetbrains.com");
    expect(jetbrainsQueue?.["status"]).toBe("queued");
    // CVE rows must NEVER jump ahead into urgent breach priority=0
    expect(jetbrainsQueue?.["priority"]).toBe(100);
  });
});
