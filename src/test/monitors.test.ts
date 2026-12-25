import { createHmac } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  ADVISORY_MONITOR_INSTRUCTIONS,
  CONTEXT_MONITOR_WEBHOOK_URL,
  MONITOR_COMPANY_CAP,
  MONITOR_SHARED_TAG,
  STATUS_MONITOR_INSTRUCTIONS,
  buildCreateMonitorPayload,
  buildUpdateMonitorPatch,
  extractCompanyMonitorTargets,
  planMonitorReconciliation,
  selectEligibleCompanies,
  shouldDebounceMonitorRescore,
  verifyContextWebhookSignature,
  type RemoteMonitorRecord,
} from "@/lib/monitors";
import {
  clearMonitorCachesForTest,
  handleContextMonitorWebhook,
  isMonitorsDisabled,
  syncPageMonitors,
} from "@/lib/monitors.server";
import { Route as WebhookRoute } from "@/routes/api/public/webhooks/context-monitor";

type Row = Record<string, unknown>;

const state = vi.hoisted(() => ({
  lookups: [] as Row[],
  lookupAliases: [] as Row[],
  scoreQueue: [] as Row[],
  autoScoreDaily: [] as Row[],
  queueUpserts: [] as Row[],
  leaseBusy: false,
  leaseCalls: [] as Array<{ fn: string; name: string }>,
  failScoreQueueRead: false,
  failScoreQueueWrite: false,
}));

vi.mock("@tanstack/react-router", () => ({
  createFileRoute: () => (config: unknown) => config,
}));

vi.mock("@/integrations/supabase/client.server", () => {
  class MockQuery {
    private table: string;
    private filters: Array<
      | { op: "eq"; col: string; val: unknown }
      | { op: "gte"; col: string; val: unknown }
      | { op: "in"; col: string; val: unknown[] }
      | { op: "not_null"; col: string }
    > = [];
    private orders: Array<{ col: string; ascending: boolean }> = [];
    private rangeBounds: [number, number] | null = null;
    private limitVal: number | null = null;
    private pendingUpsert: Row[] | null = null;

    constructor(table: string) {
      this.table = table;
    }

    select() {
      return this;
    }
    eq(col: string, val: unknown) {
      this.filters.push({ op: "eq", col, val });
      return this;
    }
    gte(col: string, val: unknown) {
      this.filters.push({ op: "gte", col, val });
      return this;
    }
    in(col: string, val: unknown[]) {
      this.filters.push({ op: "in", col, val });
      return this;
    }
    not(col: string, operator: string, value: unknown) {
      if (operator === "is" && value === null) {
        this.filters.push({ op: "not_null", col });
      }
      return this;
    }
    order(col: string, opts?: { ascending?: boolean }) {
      this.orders.push({ col, ascending: opts?.ascending ?? true });
      return this;
    }
    limit(n: number) {
      this.limitVal = n;
      return this;
    }
    range(from: number, to: number) {
      this.rangeBounds = [from, to];
      return this;
    }
    upsert(payload: Row | Row[], opts?: { onConflict?: string }) {
      const rows = Array.isArray(payload) ? payload : [payload];
      this.pendingUpsert = rows;
      if (this.table === "score_queue") {
        if (state.failScoreQueueWrite) return this;
        state.queueUpserts.push(...rows);
        const keyCol = opts?.onConflict ?? "domain";
        for (const row of rows) {
          const idx = state.scoreQueue.findIndex((existing) => existing[keyCol] === row[keyCol]);
          if (idx >= 0) state.scoreQueue[idx] = { ...state.scoreQueue[idx], ...row };
          else state.scoreQueue.push({ ...row });
        }
      } else if (this.table === "auto_score_daily") {
        const keyCol = opts?.onConflict ?? "day";
        for (const row of rows) {
          const idx = state.autoScoreDaily.findIndex(
            (existing) => existing[keyCol] === row[keyCol],
          );
          if (idx >= 0) state.autoScoreDaily[idx] = { ...state.autoScoreDaily[idx], ...row };
          else state.autoScoreDaily.push({ ...row });
        }
      }
      return this;
    }

    private executeRows(): Row[] {
      let source: Row[] = [];
      if (this.table === "lookups") source = state.lookups;
      else if (this.table === "lookup_aliases") source = state.lookupAliases;
      else if (this.table === "score_queue") source = state.scoreQueue;
      else if (this.table === "auto_score_daily") source = state.autoScoreDaily;

      let rows = source.filter((row) =>
        this.filters.every((filter) => {
          if (filter.op === "eq") return row[filter.col] === filter.val;
          if (filter.op === "gte") {
            return String(row[filter.col] ?? "") >= String(filter.val ?? "");
          }
          if (filter.op === "in") return filter.val.includes(row[filter.col]);
          if (filter.op === "not_null") {
            return row[filter.col] !== null && row[filter.col] !== undefined;
          }
          return true;
        }),
      );

      if (this.orders.length > 0) {
        rows = [...rows].sort((a, b) => {
          for (const ord of this.orders) {
            const va = a[ord.col];
            const vb = b[ord.col];
            let cmp = 0;
            if (typeof va === "number" && typeof vb === "number") cmp = va - vb;
            else cmp = String(va ?? "").localeCompare(String(vb ?? ""));
            if (cmp !== 0) return ord.ascending ? cmp : -cmp;
          }
          return 0;
        });
      }

      if (this.rangeBounds) {
        rows = rows.slice(this.rangeBounds[0], this.rangeBounds[1] + 1);
      }
      if (this.limitVal !== null) {
        rows = rows.slice(0, this.limitVal);
      }
      return rows;
    }

    async maybeSingle() {
      if (this.table === "score_queue" && state.failScoreQueueRead) {
        return { data: null, error: { message: "read error" } };
      }
      const rows = this.executeRows();
      return { data: rows[0] ?? null, error: null };
    }

    then(
      onFulfilled: (val: { data: Row[]; error: unknown }) => unknown,
      onRejected?: (err: unknown) => unknown,
    ) {
      if (this.pendingUpsert) {
        const err =
          this.table === "score_queue" && state.failScoreQueueWrite
            ? { message: "write failed" }
            : null;
        return Promise.resolve({ data: err ? [] : this.pendingUpsert, error: err }).then(
          onFulfilled,
          onRejected,
        );
      }
      return Promise.resolve({ data: this.executeRows(), error: null }).then(
        onFulfilled,
        onRejected,
      );
    }
  }

  return {
    supabaseAdmin: {
      from: (table: string) => new MockQuery(table),
      rpc: vi.fn(async (fn: string, args: { p_name: string }) => {
        state.leaseCalls.push({ fn, name: args.p_name });
        if (fn === "acquire_job_lease") {
          return { data: !state.leaseBusy, error: null };
        }
        return { data: undefined, error: null };
      }),
    },
  };
});

const webhookRoutePost = (
  WebhookRoute as unknown as {
    server: { handlers: { POST: (arg: { request: Request }) => Promise<Response> } };
  }
).server.handlers.POST;

function signPayload(rawBody: string, secret: string, timestampSeconds: number): string {
  const sig = createHmac("sha256", secret).update(`${timestampSeconds}.${rawBody}`).digest("hex");
  return `t=${timestampSeconds},v1=${sig}`;
}

function makeLookupRow(
  domain: string,
  opts: {
    score?: number;
    incomplete?: boolean;
    scoredAt?: string;
    createdAt?: string;
    advisoryPageUrl?: string | null;
    vendorAdvisoryPageUrl?: string | null;
    discoveryStatusUrl?: string | null;
    reliabilityStatusUrl?: string | null;
  } = {},
): Row {
  const scoredAt = opts.scoredAt ?? "2026-12-10T00:00:00.000Z";
  const createdAt = opts.createdAt ?? scoredAt;
  const result: Record<string, unknown> = {
    company: { name: domain, domain, logo: null },
    discovery: {
      mappedAt: scoredAt,
      advisoryPageUrl: opts.advisoryPageUrl ?? null,
      statusPageUrl: opts.discoveryStatusUrl ?? null,
      changelogUrl: null,
      openApiUrl: null,
      developerDocsUrl: null,
      mcpUrl: null,
    },
    ...(opts.vendorAdvisoryPageUrl
      ? {
          vendorAdvisories: {
            pageUrl: opts.vendorAdvisoryPageUrl,
            advisoriesRead: 5,
            datedFixes: 2,
          },
        }
      : {}),
    metrics: [
      {
        key: "reliability",
        name: "Reliability",
        baseWeight: 10,
        usedWeight: 10,
        score: opts.reliabilityStatusUrl ? 15 : null,
        noData: !opts.reliabilityStatusUrl,
        explanation: "",
        signals: opts.reliabilityStatusUrl
          ? [
              {
                text: "Public status page (official feed checked)",
                sourceUrl: opts.reliabilityStatusUrl,
              },
            ]
          : [],
      },
    ],
  };

  return {
    domain,
    name: domain,
    score: opts.score ?? 25,
    incomplete: opts.incomplete ?? false,
    scored_at: scoredAt,
    created_at: createdAt,
    result,
  };
}

const originalFetch = globalThis.fetch;
const originalApiKey = process.env["CONTEXT_DEV_API_KEY"];
const originalEnabled = process.env["CONTEXT_MONITORS_ENABLED"];
const originalDisabled = process.env["CONTEXT_MONITORS_DISABLED"];

beforeEach(() => {
  state.lookups = [];
  state.lookupAliases = [];
  state.scoreQueue = [];
  state.autoScoreDaily = [];
  state.queueUpserts = [];
  state.leaseBusy = false;
  state.leaseCalls = [];
  state.failScoreQueueRead = false;
  state.failScoreQueueWrite = false;
  clearMonitorCachesForTest();
  process.env["CONTEXT_DEV_API_KEY"] = "ctx_test_api_key_redacted";
  delete process.env["CONTEXT_MONITORS_ENABLED"];
  delete process.env["CONTEXT_MONITORS_DISABLED"];
});

afterEach(() => {
  globalThis.fetch = originalFetch;
  if (originalApiKey === undefined) delete process.env["CONTEXT_DEV_API_KEY"];
  else process.env["CONTEXT_DEV_API_KEY"] = originalApiKey;
  if (originalEnabled === undefined) delete process.env["CONTEXT_MONITORS_ENABLED"];
  else process.env["CONTEXT_MONITORS_ENABLED"] = originalEnabled;
  if (originalDisabled === undefined) delete process.env["CONTEXT_MONITORS_DISABLED"];
  else process.env["CONTEXT_MONITORS_DISABLED"] = originalDisabled;
  vi.restoreAllMocks();
});

describe("pure monitor planning and signature helpers", () => {
  it("extracts advisory and status targets with fallbacks and skips companies with neither", () => {
    const both = extractCompanyMonitorTargets("Acme.com", {
      discovery: {
        mappedAt: "2026-12-16T00:00:00Z",
        advisoryPageUrl: "https://acme.com/security/advisories#latest",
        statusPageUrl: null,
        changelogUrl: null,
        openApiUrl: null,
        developerDocsUrl: null,
        mcpUrl: null,
        creditsUsed: 1,
      },
      metrics: [
        {
          key: "reliability",
          name: "Reliability",
          baseWeight: 10,
          usedWeight: 10,
          score: 15,
          noData: false,
          explanation: "",
          signals: [{ text: "Public status page", sourceUrl: "https://status.acme.com/" }],
        },
      ],
    });
    expect(both).toEqual([
      {
        key: "acme.com:advisory",
        domain: "acme.com",
        kind: "advisory",
        name: "boomer:acme.com:advisory",
        url: "https://acme.com/security/advisories",
        instructions: ADVISORY_MONITOR_INSTRUCTIONS,
        tags: [MONITOR_SHARED_TAG, "domain:acme.com"],
      },
      {
        key: "acme.com:status",
        domain: "acme.com",
        kind: "status",
        name: "boomer:acme.com:status",
        url: "https://status.acme.com/",
        instructions: STATUS_MONITOR_INSTRUCTIONS,
        tags: [MONITOR_SHARED_TAG, "domain:acme.com"],
      },
    ]);

    const fallbackAdvisory = extractCompanyMonitorTargets("fallback.com", {
      vendorAdvisories: {
        pageUrl: "https://fallback.com/advisories",
        advisoriesRead: 2,
        datedFixes: 1,
      },
    });
    expect(fallbackAdvisory).toHaveLength(1);
    expect(fallbackAdvisory[0]?.url).toBe("https://fallback.com/advisories");

    expect(extractCompanyMonitorTargets("none.com", { metrics: [] })).toEqual([]);
  });

  it("caps eligible companies at 200 preserving board/leaderboard then 14d lookups", () => {
    const board = ["b1.com", "b2.com"];
    const leaderboard = Array.from({ length: 120 }, (_, i) => `l${i}.com`);
    const recent = ["b1.com", ...Array.from({ length: 150 }, (_, i) => `r${i}.com`)];
    const selected = selectEligibleCompanies({
      boardDomains: board,
      leaderboardDomains: leaderboard,
      recentLookupDomains: recent,
    });
    expect(selected).toHaveLength(MONITOR_COMPANY_CAP);
    expect(selected.slice(0, 4)).toEqual(["b1.com", "b2.com", "l0.com", "l1.com"]);
    expect(new Set(selected).size).toBe(MONITOR_COMPANY_CAP);
  });

  it("verifies raw-byte HMAC signatures and builds create/update payloads safely", async () => {
    const rawText = '{  "event": "change.detected",\n "unicode": "café" }';
    const rawBytes = new TextEncoder().encode(rawText);
    const nowMs = Date.UTC(2026, 11, 16, 12, 0, 0);
    const ts = Math.floor(nowMs / 1000);
    const header = signPayload(rawText, "whsec_test_123", ts);

    expect(await verifyContextWebhookSignature(rawBytes, header, "whsec_test_123", nowMs)).toEqual({
      valid: true,
    });
    expect(
      await verifyContextWebhookSignature(
        new TextEncoder().encode(JSON.stringify(JSON.parse(rawText))),
        header,
        "whsec_test_123",
        nowMs,
      ),
    ).toEqual({ valid: false, reason: "signature_mismatch" });

    const desired = extractCompanyMonitorTargets("okta.com", {
      discovery: {
        mappedAt: "2026-12-16T00:00:00Z",
        advisoryPageUrl: "https://trust.okta.com/advisories",
        statusPageUrl: null,
        changelogUrl: null,
        openApiUrl: null,
        developerDocsUrl: null,
        mcpUrl: null,
        creditsUsed: 1,
      },
    })[0]!;
    expect(buildCreateMonitorPayload(desired)).toEqual({
      name: "boomer:okta.com:advisory",
      target: {
        type: "page",
        url: "https://trust.okta.com/advisories",
        instructions: ADVISORY_MONITOR_INSTRUCTIONS,
      },
      change_detection: { type: "semantic" },
      schedule: { type: "interval", frequency: 7, unit: "days" },
      tags: ["boomer-index", "domain:okta.com"],
      webhook: {
        url: CONTEXT_MONITOR_WEBHOOK_URL,
        events: ["change.detected"],
        retry: {},
      },
    });

    const existingSameWebhook: RemoteMonitorRecord = {
      id: "mon_1",
      name: "boomer:okta.com:advisory",
      tags: ["boomer-index", "domain:okta.com"],
      target: {
        type: "page",
        url: "https://trust.okta.com/old-advisories",
        instructions: ADVISORY_MONITOR_INSTRUCTIONS,
      },
      change_detection: { type: "semantic" },
      schedule: { type: "interval", frequency: 7, unit: "days" },
      webhook: { url: CONTEXT_MONITOR_WEBHOOK_URL, events: ["change.detected"] },
    };
    const patch = buildUpdateMonitorPatch(existingSameWebhook, desired);
    expect(patch).toEqual({
      target: {
        type: "page",
        url: "https://trust.okta.com/advisories",
        instructions: ADVISORY_MONITOR_INSTRUCTIONS,
      },
      change_detection: { type: "semantic" },
    });
    expect(patch).not.toHaveProperty("webhook");
  });

  it("ignores non-boomer monitors during reconciliation", () => {
    const desired = extractCompanyMonitorTargets("okta.com", {
      discovery: {
        mappedAt: "2026-12-16T00:00:00Z",
        advisoryPageUrl: "https://trust.okta.com/advisories",
        statusPageUrl: null,
        changelogUrl: null,
        openApiUrl: null,
        developerDocsUrl: null,
        mcpUrl: null,
        creditsUsed: 1,
      },
    });
    const remote: RemoteMonitorRecord[] = [
      { id: "mon_other_bot", name: "other-bot:okta.com", tags: ["other-bot"] },
      {
        id: "mon_stale_boomer",
        name: "boomer:old.com:status",
        tags: ["boomer-index", "domain:old.com"],
      },
    ];
    const plan = planMonitorReconciliation(remote, desired);
    expect(plan.ignoredNonBoomer).toBe(1);
    expect(plan.toDelete.map((m) => m.id)).toEqual(["mon_stale_boomer"]);
    expect(plan.toCreate.map((d) => d.key)).toEqual(["okta.com:advisory"]);
  });
});

describe("context-monitor webhook handler", () => {
  it("accepts valid raw-body HMAC signatures, caches monitor secret, and enqueues normal priority rescore", async () => {
    const nowMs = Date.UTC(2026, 11, 16, 18, 0, 0);
    const ts = Math.floor(nowMs / 1000);
    const secret = "whsec_live_secret_do_not_log";
    state.lookups = [
      makeLookupRow("okta.com", {
        scoredAt: "2026-12-10T00:00:00.000Z",
        createdAt: "2026-12-10T00:00:00.000Z",
      }),
    ];

    let monitorGetCalls = 0;
    globalThis.fetch = vi.fn(async (input) => {
      const url = String(input);
      if (url === "https://api.context.dev/v1/monitors/mon_okta_adv") {
        monitorGetCalls += 1;
        return Response.json({
          id: "mon_okta_adv",
          name: "boomer:okta.com:advisory",
          tags: ["boomer-index", "domain:okta.com"],
          webhook: { url: CONTEXT_MONITOR_WEBHOOK_URL, events: ["change.detected"], secret },
        });
      }
      throw new Error(`Unexpected fetch: ${url}`);
    }) as typeof fetch;

    const rawBody =
      '{\n  "id": "evt_101",\n  "event": "change.detected",\n  "created_at": "2026-12-16T18:00:00.000Z",\n  "data": {\n    "change": { "id": "chg_1", "monitor_id": "mon_okta_adv" }\n  }\n}';
    const request = new Request(CONTEXT_MONITOR_WEBHOOK_URL, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Context-Event": "change.detected",
        "X-Context-Id": "evt_101",
        "X-Context-Signature": signPayload(rawBody, secret, ts),
      },
      body: rawBody,
    });

    const response = await handleContextMonitorWebhook(request, { nowMs });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ ok: true, enqueued: true, domain: "okta.com" });
    expect(monitorGetCalls).toBe(1);
    expect(state.queueUpserts).toEqual([
      {
        domain: "okta.com",
        company_name: "okta.com",
        status: "queued",
        attempts: 0,
        last_error: null,
        priority: 100,
        updated_at: "2026-12-16T18:00:00.000Z",
      },
    ]);

    // Second delivery for same monitor uses cached secret (still 1 GET call) and deduplicates X-Context-Id.
    const dupResponse = await handleContextMonitorWebhook(
      new Request(CONTEXT_MONITOR_WEBHOOK_URL, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Context-Event": "change.detected",
          "X-Context-Id": "evt_101",
          "X-Context-Signature": signPayload(rawBody, secret, ts),
        },
        body: rawBody,
      }),
      { nowMs: nowMs + 5_000 },
    );
    expect(dupResponse.status).toBe(200);
    expect(await dupResponse.json()).toEqual({ ok: true, deduplicated: true, domain: "okta.com" });
    expect(monitorGetCalls).toBe(1);
    expect(state.queueUpserts).toHaveLength(1);
  });

  it("rejects bad, expired, missing, and malformed signatures with 401 before or during verification", async () => {
    const nowMs = Date.UTC(2026, 11, 16, 18, 0, 0);
    const ts = Math.floor(nowMs / 1000);
    const secret = "whsec_real";

    let fetchCalls = 0;
    globalThis.fetch = vi.fn(async () => {
      fetchCalls += 1;
      return Response.json({
        id: "mon_1",
        name: "boomer:okta.com:advisory",
        tags: ["boomer-index", "domain:okta.com"],
        webhook: { url: CONTEXT_MONITOR_WEBHOOK_URL, secret },
      });
    }) as typeof fetch;

    const payload = JSON.stringify({
      id: "evt_1",
      event: "change.detected",
      data: { change: { monitor_id: "mon_1" } },
    });

    // Missing header
    const missingRes = await handleContextMonitorWebhook(
      new Request(CONTEXT_MONITOR_WEBHOOK_URL, { method: "POST", body: payload }),
      { nowMs },
    );
    expect(missingRes.status).toBe(401);

    // Malformed header
    const malformedRes = await handleContextMonitorWebhook(
      new Request(CONTEXT_MONITOR_WEBHOOK_URL, {
        method: "POST",
        headers: { "X-Context-Signature": "t=abc,v1=xyz" },
        body: payload,
      }),
      { nowMs },
    );
    expect(malformedRes.status).toBe(401);

    // Expired timestamp (>300s)
    const expiredRes = await handleContextMonitorWebhook(
      new Request(CONTEXT_MONITOR_WEBHOOK_URL, {
        method: "POST",
        headers: { "X-Context-Signature": signPayload(payload, secret, ts - 301) },
        body: payload,
      }),
      { nowMs },
    );
    expect(expiredRes.status).toBe(401);

    // Future timestamp (>300s)
    const futureRes = await handleContextMonitorWebhook(
      new Request(CONTEXT_MONITOR_WEBHOOK_URL, {
        method: "POST",
        headers: { "X-Context-Signature": signPayload(payload, secret, ts + 301) },
        body: payload,
      }),
      { nowMs },
    );
    expect(futureRes.status).toBe(401);
    expect(fetchCalls).toBe(0);

    // Wrong signature
    const badSigRes = await handleContextMonitorWebhook(
      new Request(CONTEXT_MONITOR_WEBHOOK_URL, {
        method: "POST",
        headers: { "X-Context-Signature": signPayload(payload, "whsec_wrong", ts) },
        body: payload,
      }),
      { nowMs },
    );
    expect(badSigRes.status).toBe(401);
    expect(fetchCalls).toBe(1);
    expect(state.queueUpserts).toHaveLength(0);
  });

  it("rejects with 401 and logs once when Context.dev does not return webhook.secret", async () => {
    const errLog = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const nowMs = Date.UTC(2026, 11, 16, 18, 0, 0);
    const ts = Math.floor(nowMs / 1000);
    globalThis.fetch = vi.fn(async () =>
      Response.json({
        id: "mon_readonly",
        name: "boomer:okta.com:advisory",
        tags: ["boomer-index", "domain:okta.com"],
        webhook: { url: CONTEXT_MONITOR_WEBHOOK_URL, events: ["change.detected"] },
      }),
    ) as typeof fetch;

    const payload = JSON.stringify({
      id: "evt_readonly",
      event: "change.detected",
      data: { change: { monitor_id: "mon_readonly" } },
    });

    const first = await handleContextMonitorWebhook(
      new Request(CONTEXT_MONITOR_WEBHOOK_URL, {
        method: "POST",
        headers: { "X-Context-Signature": signPayload(payload, "whsec_guess", ts) },
        body: payload,
      }),
      { nowMs },
    );
    const second = await handleContextMonitorWebhook(
      new Request(CONTEXT_MONITOR_WEBHOOK_URL, {
        method: "POST",
        headers: { "X-Context-Signature": signPayload(payload, "whsec_guess", ts) },
        body: payload,
      }),
      { nowMs },
    );
    expect(first.status).toBe(401);
    expect(second.status).toBe(401);
    expect(errLog).toHaveBeenCalledTimes(1);
    expect(state.queueUpserts).toHaveLength(0);
  });

  it("ignores verified webhooks from non-boomer monitors", async () => {
    const nowMs = Date.UTC(2026, 11, 16, 18, 0, 0);
    const ts = Math.floor(nowMs / 1000);
    const secret = "whsec_other_bot";
    globalThis.fetch = vi.fn(async () =>
      Response.json({
        id: "mon_other",
        name: "pricing-watch",
        tags: ["other-bot", "domain:okta.com"],
        webhook: { url: CONTEXT_MONITOR_WEBHOOK_URL, secret },
      }),
    ) as typeof fetch;

    const payload = JSON.stringify({
      id: "evt_other",
      event: "change.detected",
      data: { change: { monitor_id: "mon_other" } },
    });
    const res = await handleContextMonitorWebhook(
      new Request(CONTEXT_MONITOR_WEBHOOK_URL, {
        method: "POST",
        headers: {
          "X-Context-Event": "change.detected",
          "X-Context-Id": "evt_other",
          "X-Context-Signature": signPayload(payload, secret, ts),
        },
        body: payload,
      }),
      { nowMs },
    );
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true, ignored: true, reason: "non_boomer_monitor" });
    expect(state.queueUpserts).toHaveLength(0);
  });

  it("enforces 24h debounce for recently rescored or recently enqueued domains", async () => {
    const nowMs = Date.UTC(2026, 11, 16, 18, 0, 0);
    const ts = Math.floor(nowMs / 1000);
    const secret = "whsec_debounce";

    expect(
      shouldDebounceMonitorRescore({
        lookupScoredAt: "2026-12-16T01:00:00.000Z",
        nowMs,
      }),
    ).toEqual({ debounced: true, reason: "recent_rescore" });
    expect(
      shouldDebounceMonitorRescore({
        lookupScoredAt: "2026-12-10T00:00:00.000Z",
        queueStatus: "queued",
        queueUpdatedAt: "2026-12-16T10:00:00.000Z",
        nowMs,
      }),
    ).toEqual({ debounced: true, reason: "recent_enqueue" });
    expect(
      shouldDebounceMonitorRescore({
        lookupScoredAt: "2026-12-10T00:00:00.000Z",
        queueStatus: "done",
        queueUpdatedAt: "2026-12-16T10:00:00.000Z",
        nowMs,
      }),
    ).toEqual({ debounced: false, reason: null });

    state.lookups = [
      makeLookupRow("recent.com", {
        scoredAt: "2026-12-16T06:00:00.000Z",
        createdAt: "2026-12-16T06:00:00.000Z",
      }),
    ];
    state.scoreQueue = [
      {
        domain: "queued.com",
        company_name: "queued.com",
        status: "queued",
        updated_at: "2026-12-16T12:00:00.000Z",
      },
    ];

    globalThis.fetch = vi.fn(async (input) => {
      const url = String(input);
      if (url.endsWith("/mon_recent")) {
        return Response.json({
          id: "mon_recent",
          name: "boomer:recent.com:status",
          tags: ["boomer-index", "domain:recent.com"],
          webhook: { url: CONTEXT_MONITOR_WEBHOOK_URL, secret },
        });
      }
      return Response.json({
        id: "mon_queued",
        name: "boomer:queued.com:status",
        tags: ["boomer-index", "domain:queued.com"],
        webhook: { url: CONTEXT_MONITOR_WEBHOOK_URL, secret },
      });
    }) as typeof fetch;

    const p1 = JSON.stringify({
      id: "evt_recent",
      event: "change.detected",
      data: { change: { monitor_id: "mon_recent" } },
    });
    const res1 = await handleContextMonitorWebhook(
      new Request(CONTEXT_MONITOR_WEBHOOK_URL, {
        method: "POST",
        headers: {
          "X-Context-Event": "change.detected",
          "X-Context-Id": "evt_recent",
          "X-Context-Signature": signPayload(p1, secret, ts),
        },
        body: p1,
      }),
      { nowMs },
    );
    expect(res1.status).toBe(200);
    expect(await res1.json()).toEqual({
      ok: true,
      debounced: true,
      reason: "recent_rescore",
      domain: "recent.com",
    });

    const p2 = JSON.stringify({
      id: "evt_queued",
      event: "change.detected",
      data: { change: { monitor_id: "mon_queued" } },
    });
    const res2 = await handleContextMonitorWebhook(
      new Request(CONTEXT_MONITOR_WEBHOOK_URL, {
        method: "POST",
        headers: {
          "X-Context-Event": "change.detected",
          "X-Context-Id": "evt_queued",
          "X-Context-Signature": signPayload(p2, secret, ts),
        },
        body: p2,
      }),
      { nowMs },
    );
    expect(res2.status).toBe(200);
    expect(await res2.json()).toEqual({
      ok: true,
      debounced: true,
      reason: "recent_enqueue",
      domain: "queued.com",
    });
    expect(state.queueUpserts).toHaveLength(0);
  });

  it("exposes POST handler on /api/public/webhooks/context-monitor and respects kill switch", async () => {
    expect((WebhookRoute as unknown as { staticData: unknown }).staticData).toEqual({
      sitemap: false,
    });
    process.env["CONTEXT_MONITORS_DISABLED"] = "1";
    const fetchSpy = vi.fn();
    globalThis.fetch = fetchSpy as typeof fetch;

    const res = await webhookRoutePost({
      request: new Request(CONTEXT_MONITOR_WEBHOOK_URL, {
        method: "POST",
        body: "{}",
      }),
    });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true, ignored: true, reason: "disabled" });
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("never logs secrets, signatures, or full webhook payloads", async () => {
    const infoSpy = vi.spyOn(console, "info").mockImplementation(() => undefined);
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const nowMs = Date.UTC(2026, 11, 16, 18, 0, 0);
    const ts = Math.floor(nowMs / 1000);
    const secret = "whsec_never_log_this";
    const payload = JSON.stringify({
      id: "evt_secret_check",
      event: "change.detected",
      data: { change: { monitor_id: "mon_secret_check", summary: "CONFIDENTIAL_DIFF_MARKER" } },
    });
    const sig = signPayload(payload, secret, ts);

    globalThis.fetch = vi.fn(async () =>
      Response.json({
        id: "mon_secret_check",
        name: "boomer:okta.com:status",
        tags: ["boomer-index", "domain:okta.com"],
        webhook: { url: CONTEXT_MONITOR_WEBHOOK_URL, secret },
      }),
    ) as typeof fetch;

    const res = await handleContextMonitorWebhook(
      new Request(CONTEXT_MONITOR_WEBHOOK_URL, {
        method: "POST",
        headers: {
          "X-Context-Event": "change.detected",
          "X-Context-Id": "evt_secret_check",
          "X-Context-Signature": sig,
        },
        body: payload,
      }),
      { nowMs },
    );
    expect(res.status).toBe(200);

    const allLogs = [...infoSpy.mock.calls, ...errorSpy.mock.calls].flat().map(String).join("\n");
    expect(allLogs).not.toContain(secret);
    expect(allLogs).not.toContain(sig);
    expect(allLogs).not.toContain("CONFIDENTIAL_DIFF_MARKER");
    expect(allLogs).not.toContain("ctx_test_api_key_redacted");
  });
});

describe("syncPageMonitors cron reconciler", () => {
  it("treats monitors as disabled unless CONTEXT_MONITORS_ENABLED is exactly '1' or 'true' and keeps CONTEXT_MONITORS_DISABLED as a hard kill", () => {
    expect(isMonitorsDisabled({})).toBe(true);
    for (const val of ["", "0", "false", "yes", "TRUE", " 1 "]) {
      expect(isMonitorsDisabled({ CONTEXT_MONITORS_ENABLED: val })).toBe(true);
    }
    expect(isMonitorsDisabled({ CONTEXT_MONITORS_ENABLED: "1" })).toBe(false);
    expect(isMonitorsDisabled({ CONTEXT_MONITORS_ENABLED: "true" })).toBe(false);
    expect(
      isMonitorsDisabled({ CONTEXT_MONITORS_ENABLED: "1", CONTEXT_MONITORS_DISABLED: "1" }),
    ).toBe(true);
    expect(
      isMonitorsDisabled({ CONTEXT_MONITORS_ENABLED: "true", CONTEXT_MONITORS_DISABLED: "1" }),
    ).toBe(true);
    expect(
      isMonitorsDisabled({ CONTEXT_MONITORS_ENABLED: "1", CONTEXT_MONITORS_DISABLED: "true" }),
    ).toBe(true);
    expect(
      isMonitorsDisabled({ CONTEXT_MONITORS_ENABLED: "1", CONTEXT_MONITORS_DISABLED: "0" }),
    ).toBe(false);
  });

  it("is disabled by default without touching DB or context.dev API", async () => {
    state.lookups = [
      makeLookupRow("okta.com", {
        advisoryPageUrl: "https://trust.okta.com/advisories",
      }),
    ];
    const fetchSpy = vi.fn();
    globalThis.fetch = fetchSpy as typeof fetch;

    const summary = await syncPageMonitors();
    expect(summary).toEqual({
      ok: true,
      reason: "disabled",
      eligibleCompanies: 0,
      desiredMonitors: 0,
      existingBoomerMonitors: 0,
      ignoredNonBoomer: 0,
      created: 0,
      updated: 0,
      deleted: 0,
      unchanged: 0,
      errors: 0,
    });
    expect(state.leaseCalls).toEqual([]);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("respects kill switch CONTEXT_MONITORS_DISABLED=1 over CONTEXT_MONITORS_ENABLED=1 without touching DB or API", async () => {
    process.env["CONTEXT_MONITORS_ENABLED"] = "1";
    process.env["CONTEXT_MONITORS_DISABLED"] = "1";
    const fetchSpy = vi.fn();
    globalThis.fetch = fetchSpy as typeof fetch;

    const summary = await syncPageMonitors();
    expect(summary.reason).toBe("disabled");
    expect(state.leaseCalls).toEqual([]);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("caps eligible companies at 200 and enforces 10-creates and 10-deletes limits, updates URLs, and ignores non-boomer monitors", async () => {
    process.env["CONTEXT_MONITORS_ENABLED"] = "1";
    const nowMs = Date.UTC(2026, 11, 16, 18, 0, 0);
    // Build 220 complete companies with advisory URLs + 5 companies with neither URL.
    state.lookups = [
      ...Array.from({ length: 220 }, (_, i) => {
        const domain = `co-${String(i).padStart(3, "0")}.com`;
        return makeLookupRow(domain, {
          score: i + 1,
          scoredAt: "2026-12-10T00:00:00.000Z",
          advisoryPageUrl: `https://${domain}/security-advisories`,
        });
      }),
      ...Array.from({ length: 5 }, (_, i) =>
        makeLookupRow(`no-pages-${i}.com`, {
          score: 500 + i,
          scoredAt: "2026-12-10T00:00:00.000Z",
        }),
      ),
    ];

    const createdNames: string[] = [];
    const deletedIds: string[] = [];
    const patchedBodies: Array<{ id: string; body: Record<string, unknown> }> = [];

    const page1Monitors: RemoteMonitorRecord[] = [
      {
        id: "mon_keep_update",
        name: "boomer:co-000.com:advisory",
        tags: ["boomer-index", "domain:co-000.com"],
        target: {
          type: "page",
          url: "https://co-000.com/old-advisories",
          instructions: ADVISORY_MONITOR_INSTRUCTIONS,
        },
        change_detection: { type: "semantic" },
        schedule: { type: "interval", frequency: 7, unit: "days" },
        webhook: { url: CONTEXT_MONITOR_WEBHOOK_URL, events: ["change.detected"] },
      },
      {
        id: "mon_foreign",
        name: "other-bot:co-000.com",
        tags: ["other-bot"],
      },
    ];
    const page2Monitors: RemoteMonitorRecord[] = Array.from({ length: 12 }, (_, i) => ({
      id: `mon_stale_${String(i).padStart(2, "0")}`,
      name: `boomer:stale-${i}.com:status`,
      tags: ["boomer-index", `domain:stale-${i}.com`],
    }));

    globalThis.fetch = vi.fn(async (input, init) => {
      const url = String(input);
      const method = init?.method ?? "GET";
      if (method === "GET" && url.includes("/monitors?")) {
        if (url.includes("cursor=page2")) {
          return Response.json({ data: page2Monitors, has_more: false, next_cursor: null });
        }
        expect(url).toContain("tags=boomer-index");
        return Response.json({ data: page1Monitors, has_more: true, next_cursor: "page2" });
      }
      if (method === "DELETE") {
        deletedIds.push(url.split("/").pop()!);
        return Response.json({ deleted: true });
      }
      if (method === "PATCH") {
        patchedBodies.push({
          id: url.split("/").pop()!,
          body: JSON.parse(String(init?.body)) as Record<string, unknown>,
        });
        return Response.json({ id: url.split("/").pop()! });
      }
      if (method === "POST" && url === "https://api.context.dev/v1/monitors") {
        const body = JSON.parse(String(init?.body)) as { name: string };
        createdNames.push(body.name);
        return Response.json({ id: `mon_new_${createdNames.length}` }, { status: 201 });
      }
      throw new Error(`Unexpected fetch: ${method} ${url}`);
    }) as typeof fetch;

    const summary = await syncPageMonitors({ nowMs });
    // 5 no-pages-* rows sit in the "most cooked" top-10 board slice and are skipped for having neither URL.
    expect(summary).toEqual({
      ok: true,
      reason: "synced",
      eligibleCompanies: 200,
      desiredMonitors: 195,
      existingBoomerMonitors: 13,
      ignoredNonBoomer: 0,
      created: 10,
      updated: 1,
      deleted: 10,
      unchanged: 0,
      errors: 0,
    });
    expect(deletedIds).toHaveLength(10);
    expect(deletedIds).not.toContain("mon_foreign");
    expect(createdNames).toHaveLength(10);
    expect(patchedBodies).toEqual([
      {
        id: "mon_keep_update",
        body: {
          target: {
            type: "page",
            url: "https://co-000.com/security-advisories",
            instructions: ADVISORY_MONITOR_INSTRUCTIONS,
          },
          change_detection: { type: "semantic" },
        },
      },
    ]);
  });

  it("checks the shared provider stop again after listing and before any remote edit", async () => {
    process.env["CONTEXT_MONITORS_ENABLED"] = "1";
    const nowMs = Date.UTC(2026, 11, 16, 18);
    state.lookups = [
      makeLookupRow("okta.com", { advisoryPageUrl: "https://trust.okta.com/advisories" }),
    ];
    const list = vi.fn(async () => {
      state.autoScoreDaily = [
        { day: "2026-12-16", stopped_at: "2026-12-16T18:00:00.000Z", stop_reason: "quota" },
      ];
      return Response.json({ data: [] });
    });
    globalThis.fetch = list as typeof fetch;
    const result = await syncPageMonitors({ nowMs });
    expect(result.reason).toBe("provider_pause");
    expect(list).toHaveBeenCalledTimes(1);
  });

  it("skips sync when auto_score_daily is paused and pauses on 402/429", async () => {
    process.env["CONTEXT_MONITORS_ENABLED"] = "true";
    const nowMs = Date.UTC(2026, 11, 16, 18, 0, 0);
    state.autoScoreDaily = [
      { day: "2026-12-16", stopped_at: "2026-12-16T10:00:00.000Z", stop_reason: "quota" },
    ];
    const fetchSpy = vi.fn();
    globalThis.fetch = fetchSpy as typeof fetch;

    const paused = await syncPageMonitors({ nowMs });
    expect(paused.reason).toBe("provider_pause");
    expect(fetchSpy).not.toHaveBeenCalled();

    // Now unpause and return 429 during list
    state.autoScoreDaily = [];
    state.lookups = [
      makeLookupRow("okta.com", {
        advisoryPageUrl: "https://trust.okta.com/advisories",
      }),
    ];
    globalThis.fetch = vi.fn(
      async () => new Response("rate limit", { status: 429 }),
    ) as typeof fetch;

    const quotaRes = await syncPageMonitors({ nowMs });
    expect(quotaRes.ok).toBe(false);
    expect(quotaRes.reason).toBe("provider_quota");
    expect(state.autoScoreDaily[0]?.["stop_reason"]).toContain("402 or 429");
  });

  it("includes incomplete 14-day user-looked-up domains and pauses on 402 during create", async () => {
    process.env["CONTEXT_MONITORS_ENABLED"] = "1";
    const nowMs = Date.UTC(2026, 11, 16, 18, 0, 0);
    state.lookups = [
      makeLookupRow("recent-incomplete.com", {
        incomplete: true,
        scoredAt: "2026-12-10T00:00:00.000Z",
        createdAt: "2026-12-15T00:00:00.000Z",
        reliabilityStatusUrl: "https://status.recent-incomplete.com/",
      }),
      makeLookupRow("old-incomplete.com", {
        incomplete: true,
        scoredAt: "2026-11-01T00:00:00.000Z",
        createdAt: "2026-11-01T00:00:00.000Z",
        reliabilityStatusUrl: "https://status.old-incomplete.com/",
      }),
    ];
    state.lookupAliases = [
      {
        input: "name:recent incomplete",
        domain: "recent-incomplete.com",
        created_at: "2026-12-15T00:00:00.000Z",
      },
      {
        input: "name:old incomplete",
        domain: "old-incomplete.com",
        created_at: "2026-11-01T00:00:00.000Z",
      },
    ];

    const createdTargets: string[] = [];
    globalThis.fetch = vi.fn(async (input, init) => {
      const url = String(input);
      const method = init?.method ?? "GET";
      if (method === "GET" && url.includes("/monitors?")) {
        return Response.json({ data: [], has_more: false, next_cursor: null });
      }
      if (method === "POST" && url === "https://api.context.dev/v1/monitors") {
        const body = JSON.parse(String(init?.body)) as { name: string };
        createdTargets.push(body.name);
        return new Response("Payment Required", { status: 402 });
      }
      throw new Error(`Unexpected fetch: ${method} ${url}`);
    }) as typeof fetch;

    const res = await syncPageMonitors({ nowMs });
    expect(createdTargets).toEqual(["boomer:recent-incomplete.com:status"]);
    expect(res.ok).toBe(false);
    expect(res.reason).toBe("provider_quota");
    expect(res.eligibleCompanies).toBe(1);
    expect(state.autoScoreDaily[0]?.["stop_reason"]).toContain("402 or 429");
  });
});
