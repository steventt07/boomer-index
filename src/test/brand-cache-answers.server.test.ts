import { afterEach, describe, expect, it, vi } from "vitest";
import {
  AUTHORITATIVE_ANSWER_SOURCES,
  BRAND_CACHE_MS,
  MAX_ANSWER_SOURCES,
  answersBody,
  buildAnswersSources,
  extractBrandSnapshotEic,
  postAnswers,
  readFreshBrandSnapshot,
  researchTask,
  runLookup,
  runUltraResearch,
} from "@/lib/boomer.server";
import { CURRENT_METHOD_ANNOTATION, CURRENT_METHOD_VERSION } from "@/lib/history";
import * as officialServer from "@/lib/official-records.server";
import type { BoomerResult } from "@/lib/scoring";

type Row = Record<string, unknown>;

const state = vi.hoisted(() => ({
  lookups: [] as Row[],
  aliases: [] as Row[],
  lookupUpserts: [] as Row[],
  lookupUpdates: [] as Row[],
  aliasUpserts: [] as Row[],
}));

vi.mock("@/lib/official-records.server", () => ({
  fetchOfficialRecords: vi.fn(async () => ({})),
  fetchGithubReleases: vi.fn(async () => null),
}));
vi.mock("@/lib/agentic-registries.server", () => ({
  fetchAgenticOfficialRecords: vi.fn(async () => null),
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
vi.mock("@/lib/feeds.server", () => ({
  readDomainFeedEvidence: vi.fn(async () => []),
}));
vi.mock("@/lib/history.server", () => ({
  recordScoreHistoryInBackground: vi.fn(),
}));

vi.mock("@/integrations/supabase/client.server", () => {
  class Query {
    private table: string;
    private filters: Array<(row: Row) => boolean> = [];
    private pendingUpdate: Row | null = null;

    constructor(table: string) {
      this.table = table;
    }

    select() {
      return this;
    }

    eq(col: string, val: unknown) {
      this.filters.push((row) => row[col] === val);
      return this;
    }

    gte(col: string, val: string) {
      this.filters.push((row) => typeof row[col] === "string" && String(row[col]) >= val);
      return this;
    }

    ilike(col: string, val: string) {
      const needle = val.toLowerCase();
      this.filters.push((row) => String(row[col] ?? "").toLowerCase() === needle);
      return this;
    }

    limit() {
      return this;
    }

    async insert() {
      return { error: null };
    }

    async upsert(row: Row) {
      if (this.table === "lookups") state.lookupUpserts.push(row);
      if (this.table === "lookup_aliases") state.aliasUpserts.push(row);
      return { error: null };
    }

    update(patch: Row) {
      this.pendingUpdate = patch;
      state.lookupUpdates.push(patch);
      return this;
    }

    private rowsForTable(): Row[] {
      if (this.table === "lookups") return state.lookups;
      if (this.table === "lookup_aliases") return state.aliases;
      return [];
    }

    async maybeSingle() {
      const match = this.rowsForTable().find((row) => this.filters.every((fn) => fn(row))) ?? null;
      return { data: match, error: null };
    }

    then<T = unknown>(
      resolve?: (value: { data: Row[]; count: number; error: null }) => T | PromiseLike<T>,
    ) {
      if (this.pendingUpdate) {
        return Promise.resolve({ data: [], count: 0, error: null }).then(resolve);
      }
      const matched = this.rowsForTable().filter((row) => this.filters.every((fn) => fn(row)));
      return Promise.resolve({ data: matched, count: 0, error: null }).then(resolve);
    }
  }

  return {
    supabaseAdmin: {
      from: (table: string) => new Query(table),
    },
  };
});

const SECRET_KEY = "ctx-secret-should-never-log";

function installFetchStub(options?: {
  brandPayload?: Record<string, unknown>;
  answersHandler?: (
    body: Record<string, unknown>,
    callIndex: number,
  ) => Response | Promise<Response>;
  statusPageDiscoveryUrl?: string | null;
}) {
  const calls: Array<{ url: string; body: Record<string, unknown> | null }> = [];
  let answersCallCount = 0;

  const fetchMock = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
    const target = String(url);
    const parsedBody =
      typeof init?.body === "string" ? (JSON.parse(init.body) as Record<string, unknown>) : null;
    calls.push({ url: target, body: parsedBody });

    if (target.endsWith("/brand/retrieve")) {
      return new Response(
        JSON.stringify(
          options?.brandPayload ?? {
            brand: {
              domain: "acme.test",
              title: "Acme Cloud",
              logos: [{ type: "icon", url: "https://cdn.acme.test/icon.png", width: 128 }],
              industries: { eic: [{ industry: "Technology", subindustry: "Software" }] },
              stock: { ticker: "ACME" },
            },
          },
        ),
        { status: 200 },
      );
    }
    if (target.includes("/v1/web/urls")) {
      const urls = options?.statusPageDiscoveryUrl ? [{ url: options.statusPageDiscoveryUrl }] : [];
      return new Response(JSON.stringify({ urls, key_metadata: { credits_consumed: 1 } }), {
        status: 200,
      });
    }
    if (target.endsWith("/web/answers")) {
      answersCallCount += 1;
      if (options?.answersHandler) {
        return options.answersHandler(parsedBody ?? {}, answersCallCount);
      }
      return new Response(
        JSON.stringify({
          json_content: {
            security_program: { trust_page_url: "https://acme.test/security" },
          },
        }),
        { status: 200 },
      );
    }
    if (target.endsWith("/news/search")) {
      return new Response(JSON.stringify({ data: [] }), { status: 200 });
    }
    return new Response("{}", { status: 404 });
  });

  vi.stubGlobal("fetch", fetchMock);
  return { fetchMock, calls };
}

afterEach(() => {
  state.lookups = [];
  state.aliases = [];
  state.lookupUpserts = [];
  state.lookupUpdates = [];
  state.aliasUpserts = [];
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.clearAllMocks();
  vi.restoreAllMocks();
});

describe("Change 3: 30-day brand/retrieve cache", () => {
  it("skips /brand/retrieve on domain rescore when brandSnapshot is < 30 days old and preserves fetchedAt", async () => {
    vi.useFakeTimers();
    const now = Date.parse("2026-12-16T12:00:00Z");
    vi.setSystemTime(now);
    vi.stubEnv("CONTEXT_DEV_API_KEY", SECRET_KEY);

    const originalFetchedAt = new Date(now - 10 * 86_400_000).toISOString();
    const cachedResult: Partial<BoomerResult> = {
      company: {
        name: "Okta, Inc.",
        domain: "okta.com",
        logo: "https://cdn.okta.com/logo.png",
        brandSnapshot: {
          title: "Okta, Inc.",
          domain: "okta.com",
          logo: "https://cdn.okta.com/logo.png",
          industryRaw: [{ industry: "Technology", subindustry: "Security" }],
          ticker: "OKTA",
          fetchedAt: originalFetchedAt,
        },
      },
      industry: "Tech/Software",
      score: 18,
      incomplete: false,
      methodVersion: "v10.2-review-pending",
      researchedAt: new Date(now - 10 * 86_400_000).toISOString(),
      metrics: [],
      missingMetrics: [],
    };
    state.lookups = [
      {
        domain: "okta.com",
        name: "Okta, Inc.",
        created_at: new Date(now - 10 * 86_400_000).toISOString(),
        result: cachedResult,
      },
    ];

    const { calls } = installFetchStub();
    const res = await runLookup("okta.com", "1.2.3.4", { forceFresh: true, queueJob: true });
    expect(res.ok).toBe(true);
    if (!res.ok) throw new Error("Expected ok result");

    expect(calls.filter((c) => c.url.endsWith("/brand/retrieve"))).toHaveLength(0);
    expect(officialServer.fetchOfficialRecords).toHaveBeenCalledWith(
      "okta.com",
      expect.any(Number),
      { ticker: "OKTA" },
    );
    expect(res.result.company).toEqual({
      name: "Okta, Inc.",
      domain: "okta.com",
      logo: "https://cdn.okta.com/logo.png",
      brandSnapshot: {
        title: "Okta, Inc.",
        domain: "okta.com",
        logo: "https://cdn.okta.com/logo.png",
        industryRaw: [{ industry: "Technology", subindustry: "Security" }],
        ticker: "OKTA",
        fetchedAt: originalFetchedAt,
      },
    });
    expect(state.lookupUpserts[0]).toMatchObject({
      domain: "okta.com",
      name: "Okta, Inc.",
      logo: "https://cdn.okta.com/logo.png",
      industry: "Tech/Software",
      industry_raw: '[{"industry":"Technology","subindustry":"Security"}]',
    });
  });

  it("skips /brand/retrieve for name inputs resolved via lookup_aliases when brandSnapshot is fresh", async () => {
    vi.useFakeTimers();
    const now = Date.parse("2026-12-16T12:00:00Z");
    vi.setSystemTime(now);
    vi.stubEnv("CONTEXT_DEV_API_KEY", SECRET_KEY);

    const fetchedAt = new Date(now - 5 * 86_400_000).toISOString();
    state.aliases = [{ input: "name:okta", domain: "okta.com" }];
    state.lookups = [
      {
        domain: "okta.com",
        name: "Okta",
        created_at: new Date(now - 12 * 86_400_000).toISOString(),
        result: {
          company: {
            name: "Okta",
            domain: "okta.com",
            logo: null,
            brandSnapshot: {
              title: "Okta",
              domain: "okta.com",
              logo: null,
              industryRaw: [{ industry: "Technology" }],
              ticker: "OKTA",
              fetchedAt,
            },
          },
          score: 20,
          incomplete: false,
          metrics: [],
          missingMetrics: [],
        },
      },
    ];

    const { calls } = installFetchStub();
    const res = await runLookup("Okta", "1.2.3.4", { forceFresh: true, queueJob: true });
    expect(res.ok).toBe(true);
    expect(calls.filter((c) => c.url.endsWith("/brand/retrieve"))).toHaveLength(0);
    expect(res.ok && res.result.company.domain).toBe("okta.com");
  });

  it("refetches /brand/retrieve when brandSnapshot is stale (> 30 days or at 30d boundary)", async () => {
    vi.useFakeTimers();
    const now = Date.parse("2026-12-16T12:00:00Z");
    vi.setSystemTime(now);
    vi.stubEnv("CONTEXT_DEV_API_KEY", SECRET_KEY);

    const staleFetchedAt = new Date(now - 31 * 86_400_000).toISOString();
    state.lookups = [
      {
        domain: "acme.test",
        name: "Old Acme",
        created_at: staleFetchedAt,
        result: {
          company: {
            name: "Old Acme",
            domain: "acme.test",
            logo: null,
            brandSnapshot: {
              title: "Old Acme",
              domain: "acme.test",
              logo: null,
              industryRaw: null,
              ticker: null,
              fetchedAt: staleFetchedAt,
            },
          },
          score: 30,
          incomplete: false,
          metrics: [],
          missingMetrics: [],
        },
      },
    ];

    expect(readFreshBrandSnapshot(state.lookups[0]?.["result"], "acme.test", now)).toBeNull();
    expect(
      readFreshBrandSnapshot(
        {
          company: {
            brandSnapshot: {
              title: "Boundary",
              domain: "acme.test",
              logo: null,
              industryRaw: null,
              ticker: null,
              fetchedAt: new Date(now - BRAND_CACHE_MS).toISOString(),
            },
          },
        },
        "acme.test",
        now,
      ),
    ).toBeNull();

    const { calls } = installFetchStub();
    const res = await runLookup("acme.test", "1.2.3.4", { forceFresh: true, queueJob: true });
    expect(res.ok).toBe(true);
    if (!res.ok) throw new Error("Expected ok result");

    expect(calls.filter((c) => c.url.endsWith("/brand/retrieve"))).toHaveLength(1);
    expect(res.result.company.brandSnapshot).toEqual({
      title: "Acme Cloud",
      domain: "acme.test",
      logo: "https://cdn.acme.test/icon.png",
      industryRaw: [{ industry: "Technology", subindustry: "Software" }],
      ticker: "ACME",
      fetchedAt: new Date(now).toISOString(),
    });
  });

  it("refetches /brand/retrieve once for legacy rows without brandSnapshot and stores the snapshot", async () => {
    vi.useFakeTimers();
    const now = Date.parse("2026-12-16T12:00:00Z");
    vi.setSystemTime(now);
    vi.stubEnv("CONTEXT_DEV_API_KEY", SECRET_KEY);

    state.lookups = [
      {
        domain: "acme.test",
        name: "Acme Legacy",
        created_at: new Date(now - 2 * 86_400_000).toISOString(),
        result: {
          company: { name: "Acme Legacy", domain: "acme.test", logo: null },
          score: 25,
          incomplete: false,
          metrics: [],
          missingMetrics: [],
        },
      },
    ];

    const { calls } = installFetchStub();
    const res = await runLookup("acme.test", "1.2.3.4", { forceFresh: true, queueJob: true });
    expect(res.ok).toBe(true);
    if (!res.ok) throw new Error("Expected ok result");

    expect(calls.filter((c) => c.url.endsWith("/brand/retrieve"))).toHaveLength(1);
    expect(res.result.company.brandSnapshot).toEqual({
      title: "Acme Cloud",
      domain: "acme.test",
      logo: "https://cdn.acme.test/icon.png",
      industryRaw: [{ industry: "Technology", subindustry: "Software" }],
      ticker: "ACME",
      fetchedAt: new Date(now).toISOString(),
    });
  });

  it("calls /brand/retrieve by name when there is no lookup_aliases hit", async () => {
    vi.useFakeTimers();
    const now = Date.parse("2026-12-16T12:00:00Z");
    vi.setSystemTime(now);
    vi.stubEnv("CONTEXT_DEV_API_KEY", SECRET_KEY);

    const { calls } = installFetchStub();
    const res = await runLookup("Acme Cloud", "1.2.3.4", { queueJob: true });
    expect(res.ok).toBe(true);
    if (!res.ok) throw new Error("Expected ok result");

    const brandCalls = calls.filter((c) => c.url.endsWith("/brand/retrieve"));
    expect(brandCalls).toHaveLength(1);
    expect(brandCalls[0]?.body).toEqual({ type: "by_name", name: "Acme Cloud", maxSpeed: true });
    expect(res.result.company.brandSnapshot?.domain).toBe("acme.test");
  });

  it("bypasses a fresh brandSnapshot when refreshBrand=true (even without forceFresh)", async () => {
    vi.useFakeTimers();
    const now = Date.parse("2026-12-16T12:00:00Z");
    vi.setSystemTime(now);
    vi.stubEnv("CONTEXT_DEV_API_KEY", SECRET_KEY);

    const freshFetchedAt = new Date(now - 86_400_000).toISOString();
    state.lookups = [
      {
        domain: "acme.test",
        name: "Old Name",
        created_at: freshFetchedAt,
        result: {
          company: {
            name: "Old Name",
            domain: "acme.test",
            logo: null,
            brandSnapshot: {
              title: "Old Name",
              domain: "acme.test",
              logo: null,
              industryRaw: null,
              ticker: null,
              fetchedAt: freshFetchedAt,
            },
          },
          score: 25,
          incomplete: false,
          metrics: [],
          missingMetrics: [],
        },
      },
    ];

    const { calls } = installFetchStub();
    const res = await runLookup("acme.test", "1.2.3.4", {
      refreshBrand: true,
      queueJob: true,
    });
    expect(res.ok).toBe(true);
    if (!res.ok) throw new Error("Expected ok result");

    expect(calls.filter((c) => c.url.endsWith("/brand/retrieve"))).toHaveLength(1);
    expect(res.result.company.name).toBe("Acme Cloud");
    expect(res.result.company.brandSnapshot?.fetchedAt).toBe(new Date(now).toISOString());
  });

  it("validates snapshot domain/title and normalizes stored industryRaw formats", () => {
    const now = Date.parse("2026-12-16T12:00:00Z");
    const freshFetchedAt = new Date(now - 86_400_000).toISOString();
    expect(
      readFreshBrandSnapshot(
        {
          company: {
            brandSnapshot: {
              title: "Other",
              domain: "other.test",
              logo: null,
              industryRaw: null,
              ticker: null,
              fetchedAt: freshFetchedAt,
            },
          },
        },
        "acme.test",
        now,
      ),
    ).toBeNull();
    expect(
      readFreshBrandSnapshot(
        {
          company: {
            brandSnapshot: {
              title: "   ",
              domain: "acme.test",
              logo: null,
              industryRaw: null,
              ticker: null,
              fetchedAt: freshFetchedAt,
            },
          },
        },
        "acme.test",
        now,
      ),
    ).toBeNull();
    expect(extractBrandSnapshotEic('[{"industry":"Finance"}]')).toEqual([{ industry: "Finance" }]);
    expect(extractBrandSnapshotEic({ industry: "Healthcare" })).toEqual([
      { industry: "Healthcare" },
    ]);
    expect(extractBrandSnapshotEic("not-json")).toBeNull();
  });
});

describe("Change 4: authoritative /web/answers sources & 400 fallback", () => {
  it("builds deduplicated sources <= 20 entries and includes off-domain status host only when off-domain", () => {
    const basic = buildAnswersSources("acme.com");
    expect(basic[0]).toBe("acme.com");
    for (const official of AUTHORITATIVE_ANSWER_SOURCES) {
      expect(basic).toContain(official);
    }
    expect(basic.length).toBeLessThanOrEqual(MAX_ANSWER_SOURCES);

    const withOffDomain = buildAnswersSources("www.acme.com", "https://acme.statuspage.io/history");
    expect(withOffDomain).toContain("acme.com");
    expect(withOffDomain).toContain("acme.statuspage.io");
    expect(withOffDomain.length).toBeLessThanOrEqual(MAX_ANSWER_SOURCES);

    const withOnDomain = buildAnswersSources("acme.com", "https://status.acme.com/");
    expect(withOnDomain).not.toContain("status.acme.com");

    const withInvalidStatus = buildAnswersSources("acme.com", "http://127.0.0.1/status");
    expect(withInvalidStatus).not.toContain("127.0.0.1");

    const task = researchTask("Acme", "acme.com", withOffDomain);
    expect(task).toContain("Using only public sources about the company Acme (acme.com)");
    expect(task).toContain("Use only the listed authoritative sources");
    expect(task).toContain("acme.statuspage.io");

    const capped = answersBody(
      task,
      Array.from({ length: 25 }, (_, i) => `host-${i}.example`),
    );
    expect(capped.controls?.sources).toHaveLength(MAX_ANSWER_SOURCES);
  });

  it("sends controls.sources on fast /web/answers (including prior/discovered off-domain status host) and keeps /news/search unrestricted", async () => {
    vi.useFakeTimers();
    const now = Date.parse("2026-12-16T12:00:00Z");
    vi.setSystemTime(now);
    vi.stubEnv("CONTEXT_DEV_API_KEY", SECRET_KEY);

    state.lookups = [
      {
        domain: "acme.test",
        name: "Acme Cloud",
        created_at: new Date(now - 86_400_000).toISOString(),
        result: {
          company: {
            name: "Acme Cloud",
            domain: "acme.test",
            logo: null,
            brandSnapshot: {
              title: "Acme Cloud",
              domain: "acme.test",
              logo: null,
              industryRaw: null,
              ticker: null,
              fetchedAt: new Date(now - 86_400_000).toISOString(),
            },
          },
          discovery: {
            mappedAt: new Date(now - 86_400_000).toISOString(),
            statusPageUrl: "https://acme.statuspage.io",
            changelogUrl: null,
            advisoryPageUrl: null,
            openApiUrl: null,
            developerDocsUrl: null,
            mcpUrl: null,
            creditsUsed: 1,
          },
          score: 25,
          incomplete: false,
          metrics: [],
          missingMetrics: [],
        },
      },
    ];

    const { calls } = installFetchStub();
    const res = await runLookup("acme.test", "1.2.3.4", { forceFresh: true, queueJob: true });
    expect(res.ok).toBe(true);

    const answersCall = calls.find((c) => c.url.endsWith("/web/answers"));
    const newsCall = calls.find((c) => c.url.endsWith("/news/search"));
    expect(answersCall?.body).toBeTruthy();
    const controls = answersCall?.body?.["controls"] as { sources?: string[] } | undefined;
    expect(controls?.sources).toContain("acme.test");
    expect(controls?.sources).toContain("acme.statuspage.io");
    for (const official of AUTHORITATIVE_ANSWER_SOURCES) {
      expect(controls?.sources).toContain(official);
    }
    expect((controls?.sources ?? []).length).toBeLessThanOrEqual(MAX_ANSWER_SOURCES);
    expect(String(answersCall?.body?.["task"] ?? "")).toContain(
      "Use only the listed authoritative sources",
    );

    expect(newsCall?.body).toBeTruthy();
    expect(newsCall?.body).not.toHaveProperty("controls");
  });

  it("sends controls.sources on ultra /web/answers calls, stays <= 20 entries, and retries once on 400", async () => {
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const { calls } = installFetchStub();
    const res = await runUltraResearch("Acme Cloud", "acme.test", SECRET_KEY, {
      statusPageUrl: "https://acme.statuspage.io",
    });
    expect(res.ok).toBe(true);
    const ultraCall = calls.find((c) => c.url.endsWith("/web/answers"));
    expect(ultraCall?.body?.["mode"]).toBe("ultra");
    const controls = ultraCall?.body?.["controls"] as { sources?: string[] } | undefined;
    expect(controls?.sources).toContain("acme.test");
    expect(controls?.sources).toContain("acme.statuspage.io");
    expect((controls?.sources ?? []).length).toBeLessThanOrEqual(MAX_ANSWER_SOURCES);

    const retryCalls = installFetchStub({
      answersHandler: (_body, idx) =>
        idx === 1
          ? new Response("bad controls", { status: 400 })
          : new Response(JSON.stringify({ json_content: {} }), { status: 200 }),
    });
    const retryRes = await runUltraResearch("Acme Cloud", "acme.test", SECRET_KEY);
    expect(retryRes.ok).toBe(true);
    const ultraRetryAnswers = retryCalls.calls.filter((c) => c.url.endsWith("/web/answers"));
    expect(ultraRetryAnswers).toHaveLength(2);
    expect(ultraRetryAnswers[0]?.body).toHaveProperty("controls.sources");
    expect(ultraRetryAnswers[1]?.body).not.toHaveProperty("controls");
    expect(warnSpy).toHaveBeenCalledTimes(1);
  });

  it("retries once without controls on HTTP 400 without logging secrets or response bodies", async () => {
    vi.stubEnv("CONTEXT_DEV_API_KEY", SECRET_KEY);
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => undefined);

    const { calls } = installFetchStub({
      answersHandler: (_body, idx) =>
        idx === 1
          ? new Response(JSON.stringify({ error: "SENSITIVE_UPSTREAM_BODY_DETAIL" }), {
              status: 400,
            })
          : new Response(
              JSON.stringify({
                json_content: {
                  security_program: { trust_page_url: "https://acme.test/security" },
                },
              }),
              { status: 200 },
            ),
    });

    const res = await runLookup("acme.test", "1.2.3.4", { forceFresh: true, queueJob: true });
    expect(res.ok).toBe(true);

    const answersCalls = calls.filter((c) => c.url.endsWith("/web/answers"));
    expect(answersCalls).toHaveLength(2);
    expect(answersCalls[0]?.body).toHaveProperty("controls.sources");
    expect(answersCalls[1]?.body).not.toHaveProperty("controls");

    expect(warnSpy).toHaveBeenCalledTimes(1);
    const warnMsg = String(warnSpy.mock.calls[0]?.[0] ?? "");
    expect(warnMsg).toContain("HTTP 400");
    expect(warnMsg).not.toContain(SECRET_KEY);
    expect(warnMsg).not.toContain("SENSITIVE_UPSTREAM_BODY_DETAIL");

    // Verify postAnswers stops after one fallback retry if the second call also returns 400.
    const doubleFailCalls: Array<Record<string, unknown>> = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_url, init) => {
        doubleFailCalls.push(JSON.parse(String(init?.body)) as Record<string, unknown>);
        return new Response("bad request", { status: 400 });
      }),
    );
    const doubleFail = await postAnswers(
      SECRET_KEY,
      answersBody(researchTask("Acme", "acme.test"), buildAnswersSources("acme.test")),
      5_000,
    );
    expect(doubleFail.status).toBe(400);
    expect(doubleFailCalls).toHaveLength(2);
  });

  it.each([402, 429, 500])("does NOT retry without controls on HTTP %s", async (statusCode) => {
    vi.stubEnv("CONTEXT_DEV_API_KEY", SECRET_KEY);
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    vi.spyOn(console, "warn").mockImplementation(() => undefined);

    const { calls } = installFetchStub({
      answersHandler: () =>
        new Response(JSON.stringify({ error: "blocked" }), { status: statusCode }),
    });

    const res = await runLookup("acme.test", "1.2.3.4", { forceFresh: true, queueJob: true });
    const answersCalls = calls.filter((c) => c.url.endsWith("/web/answers"));
    expect(answersCalls).toHaveLength(1);
    if (statusCode === 402 || statusCode === 429) {
      expect(res).toMatchObject({ ok: false, code: "provider_quota" });
    } else {
      expect(res).toMatchObject({ ok: false, code: "research_failed" });
    }
  });
});

describe("v10.3 methodology annotation", () => {
  it("keeps CURRENT_METHOD_VERSION at v10.3-vendor-advisories and documents authoritative research sources", () => {
    expect(CURRENT_METHOD_VERSION).toBe("v10.3-vendor-advisories");
    expect(CURRENT_METHOD_ANNOTATION.key).toBe("v10.3-vendor-advisories");
    expect(CURRENT_METHOD_ANNOTATION.description).toContain(
      "Research now cites only the company's own site and official registries (NVD, GitHub advisories, SEC, CISA, status pages).",
    );
  });
});
