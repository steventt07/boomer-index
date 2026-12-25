import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { runLookup } from "@/lib/boomer.server";
import {
  GITHUB_SNAPSHOT_MAX_AGE_MS,
  buildGithubEvidenceSnapshot,
  extractPriorOutages,
  mergeOutageEvidence,
  readReusableGithubSnapshot,
  resolveGithubEvidence,
} from "@/lib/evidence-snapshots";
import { CURRENT_METHOD_VERSION } from "@/lib/history";
import { clearGithubCachesForTest } from "@/lib/official-records.server";
import { type BoomerResult, type StatusPageRecords } from "@/lib/scoring";

type Row = Record<string, unknown>;

const state = vi.hoisted(() => ({
  lookups: [] as Row[],
  aliases: [] as Row[],
  lookupUpserts: [] as Row[],
  statusPage: null as StatusPageRecords | null,
}));

vi.mock("@/lib/cisa.server", () => ({
  loadCisaCatalog: vi.fn(async () => null),
}));
vi.mock("@/lib/csaf.server", () => ({
  fetchCsaf: vi.fn(async () => null),
}));
vi.mock("@/lib/vuln-enrichment.server", () => ({
  fetchEpssScores: vi.fn(async () => new Map<string, number>()),
  fetchOsvFixReferences: vi.fn(async () => []),
  fetchGithubRepoAdvisories: vi.fn(async () => []),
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
vi.mock("@/lib/feeds.server", () => ({
  readDomainFeedEvidence: vi.fn(async () => []),
}));
vi.mock("@/lib/history.server", () => ({
  recordScoreHistoryInBackground: vi.fn(),
}));
vi.mock("@/lib/status-page.server", () => ({
  fetchStatusPageRecords: vi.fn(async () => state.statusPage),
  fetchChangelogFeed: vi.fn(async () => null),
}));

vi.mock("@/integrations/supabase/client.server", () => {
  class Query {
    private filters: Array<(row: Row) => boolean> = [];
    constructor(readonly table: string) {}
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
      if (this.table === "lookups") {
        state.lookupUpserts.push(row);
        const idx = state.lookups.findIndex((r) => r["domain"] === row["domain"]);
        if (idx >= 0) state.lookups[idx] = row;
        else state.lookups.push(row);
      }
      if (this.table === "lookup_aliases") {
        const idx = state.aliases.findIndex((r) => r["input"] === row["input"]);
        if (idx >= 0) state.aliases[idx] = row;
        else state.aliases.push(row);
      }
      return { error: null };
    }
    update() {
      return this;
    }
    private rows(): Row[] {
      if (this.table === "lookups") return state.lookups;
      if (this.table === "lookup_aliases") return state.aliases;
      return [];
    }
    async maybeSingle() {
      const match = this.rows().find((row) => this.filters.every((fn) => fn(row))) ?? null;
      return { data: match, error: null };
    }
    then<T = unknown>(resolve?: (val: { data: Row[]; count: number; error: null }) => T) {
      const matched = this.rows().filter((row) => this.filters.every((fn) => fn(row)));
      return Promise.resolve({ data: matched, count: 0, error: null }).then(resolve);
    }
  }
  return {
    supabaseAdmin: {
      rpc: async () => ({ data: true, error: null }),
      from: (table: string) => new Query(table),
    },
  };
});

const BASE_NOW = Date.parse("2026-12-16T21:00:00.000Z");

function atomFeed(org: string, repo: string, daysAgoList: number[], nowMs: number): string {
  const entries = daysAgoList
    .map((daysAgo, idx) => {
      const iso = new Date(nowMs - daysAgo * 86_400_000).toISOString();
      return `<entry><updated>${iso}</updated><link href="https://github.com/${org}/${repo}/releases/tag/v1.${idx}" /><title>v1.${idx}</title></entry>`;
    })
    .join("");
  return `<?xml version="1.0" encoding="UTF-8"?><feed xmlns="http://www.w3.org/2005/Atom">${entries}</feed>`;
}

function installFetch(opts: {
  githubMode: "ok" | "empty" | "rate_limit" | "no_org_accepted";
  notableOutages?: Array<{ date: string; summary: string; source: string }>;
  nowMs?: number;
}) {
  const refNow = opts.nowMs ?? BASE_NOW;
  const pushedAt = new Date(refNow - 86_400_000).toISOString();
  return vi.fn(async (input: string | URL | Request) => {
    const url = String(input);
    if (url.endsWith("/brand/retrieve")) {
      return new Response(JSON.stringify({ brand: { domain: "okta.com", title: "Okta" } }), {
        status: 200,
      });
    }
    if (url.includes("/v1/web/urls")) {
      return new Response(JSON.stringify({ urls: [] }), { status: 200 });
    }
    if (url.endsWith("/web/answers")) {
      return new Response(
        JSON.stringify({
          json_content: {
            security_program: { trust_page_url: "https://trust.okta.com/" },
            reliability: {
              status_page_url: "https://status.okta.com/",
              notable_outages: opts.notableOutages ?? [],
            },
          },
        }),
        { status: 200 },
      );
    }
    if (url.endsWith("/news/search")) {
      return new Response(JSON.stringify({ data: [] }), { status: 200 });
    }
    if (url.endsWith("/web/scrape")) {
      return new Response(JSON.stringify({ markdown: { success: false } }), { status: 200 });
    }
    if (url.startsWith("https://api.github.com/orgs/")) {
      if (opts.githubMode === "rate_limit") {
        return new Response(JSON.stringify({ message: "API rate limit exceeded" }), {
          status: 403,
          headers: { "x-ratelimit-remaining": "0" },
        });
      }
      if (opts.githubMode === "no_org_accepted") {
        return new Response(
          JSON.stringify({ login: "okta", type: "Organization", blog: "https://not-okta.example" }),
          { status: 200 },
        );
      }
      if (url === "https://api.github.com/orgs/okta") {
        return new Response(
          JSON.stringify({ login: "okta", type: "Organization", blog: "https://okta.com" }),
          { status: 200 },
        );
      }
      if (url.includes("/repos?")) {
        if (opts.githubMode === "empty") {
          return new Response(JSON.stringify([]), { status: 200 });
        }
        return new Response(
          JSON.stringify([
            {
              name: "okta-mcp-server",
              pushed_at: pushedAt,
              topics: ["mcp"],
              html_url: "https://github.com/okta/okta-mcp-server",
            },
            {
              name: "okta-openapi-spec",
              pushed_at: pushedAt,
              topics: ["openapi"],
              html_url: "https://github.com/okta/okta-openapi-spec",
            },
            {
              name: "okta-sdk-js",
              pushed_at: pushedAt,
              topics: ["sdk"],
              html_url: "https://github.com/okta/okta-sdk-js",
            },
          ]),
          { status: 200 },
        );
      }
    }
    if (url.startsWith("https://github.com/okta/") && url.endsWith("/releases.atom")) {
      const repo = url.split("/")[4]!;
      if (repo === "okta-mcp-server") {
        return new Response(atomFeed("okta", repo, [30, 20, 10], refNow), { status: 200 });
      }
      return new Response(atomFeed("okta", repo, [5], refNow), { status: 200 });
    }
    return new Response("Not found", { status: 404 });
  });
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(BASE_NOW);
  clearGithubCachesForTest();
  state.lookups = [];
  state.aliases = [];
  state.lookupUpserts = [];
  state.statusPage = null;
});

afterEach(() => {
  clearGithubCachesForTest();
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("GitHub stale-while-error snapshot reuse", () => {
  it("persists a live GitHub snapshot, reuses it on 403 when < 30 days old with as-of dates, and overrides on live success", async () => {
    vi.stubEnv("CONTEXT_DEV_API_KEY", "test-key");
    vi.spyOn(console, "warn").mockImplementation(() => undefined);

    // 1. Live GitHub read succeeds -> persists snapshot with no reused flag
    vi.stubGlobal("fetch", installFetch({ githubMode: "ok" }));
    const live = await runLookup("okta.com", "127.0.0.1", { forceFresh: true, queueJob: true });
    expect(live.ok).toBe(true);
    if (!live.ok) throw new Error("Expected live lookup");

    expect(live.result.methodVersion).toBe(CURRENT_METHOD_VERSION);
    expect(live.result.evidenceSnapshots?.github).toMatchObject({
      org: "okta",
      activeRepos: ["okta-mcp-server", "okta-openapi-spec", "okta-sdk-js"],
      agentic: {
        mcpServerUrl: "https://github.com/okta/okta-mcp-server",
        openApiUrl: "https://github.com/okta/okta-openapi-spec",
        sdkOrCliUrl: "https://github.com/okta/okta-sdk-js",
      },
      fetchedAt: "2026-12-16T21:00:00.000Z",
    });
    expect(live.result.evidenceSnapshots?.github?.reused).toBeUndefined();
    const liveDeploy = live.result.metrics.find((m) => m.key === "deployment");
    expect(liveDeploy?.noData).toBe(false);
    expect(liveDeploy?.signals.some((s) => s.text.includes("(GitHub, as of"))).toBe(false);

    // 2. Advance 10 days -> cold isolate (clearGithubCachesForTest) + GitHub returns 403 -> reuses snapshot
    const tenDaysLater = BASE_NOW + 10 * 86_400_000;
    vi.setSystemTime(tenDaysLater);
    clearGithubCachesForTest();
    vi.stubGlobal("fetch", installFetch({ githubMode: "rate_limit", nowMs: tenDaysLater }));

    const reused = await runLookup("okta.com", "127.0.0.1", { forceFresh: true, queueJob: true });
    expect(reused.ok).toBe(true);
    if (!reused.ok) throw new Error("Expected reused lookup");

    expect(reused.result.evidenceSnapshots?.github).toMatchObject({
      org: "okta",
      fetchedAt: "2026-12-16T21:00:00.000Z",
      reused: true,
    });

    const reusedDeploy = reused.result.metrics.find((m) => m.key === "deployment");
    expect(reusedDeploy?.noData).toBe(false);
    expect(reusedDeploy?.score).toBe(liveDeploy?.score);
    const ghDeploySignals = (reusedDeploy?.signals ?? []).filter((s) =>
      s.sourceUrl.includes("github.com/okta"),
    );
    expect(ghDeploySignals.length).toBeGreaterThanOrEqual(2);
    expect(ghDeploySignals.every((s) => s.text.endsWith("(GitHub, as of 2026-12-16)"))).toBe(true);

    const reusedAgentic = reused.result.metrics.find((m) => m.key === "agentic");
    expect(
      reusedAgentic?.signals.some(
        (s) =>
          s.text === "OpenAPI docs: found (GitHub, as of 2026-12-16)" &&
          s.sourceUrl === "https://github.com/okta/okta-openapi-spec",
      ),
    ).toBe(true);
    expect(
      reusedAgentic?.signals.some(
        (s) =>
          s.text === "MCP server: found (GitHub, as of 2026-12-16)" &&
          s.sourceUrl === "https://github.com/okta/okta-mcp-server",
      ),
    ).toBe(true);
    expect(
      reusedAgentic?.signals.some(
        (s) =>
          s.text === "SDK/CLI: found (GitHub, as of 2026-12-16)" &&
          s.sourceUrl === "https://github.com/okta/okta-sdk-js",
      ),
    ).toBe(true);

    // 3. Live read succeeds with an empty result -> overrides snapshot and does NOT reuse
    const twelveDaysLater = BASE_NOW + 12 * 86_400_000;
    vi.setSystemTime(twelveDaysLater);
    clearGithubCachesForTest();
    vi.stubGlobal("fetch", installFetch({ githubMode: "empty", nowMs: twelveDaysLater }));

    const liveEmpty = await runLookup("okta.com", "127.0.0.1", {
      forceFresh: true,
      queueJob: true,
    });
    expect(liveEmpty.ok).toBe(true);
    if (!liveEmpty.ok) throw new Error("Expected live empty lookup");
    expect(liveEmpty.result.evidenceSnapshots?.github?.reused).toBeUndefined();
    expect(liveEmpty.result.evidenceSnapshots?.github?.repos).toEqual([]);
    expect(liveEmpty.result.metrics.find((m) => m.key === "deployment")?.noData).toBe(true);
    const emptyAgentic = liveEmpty.result.metrics.find((m) => m.key === "agentic");
    // Verified GitHub org returned 0 repos -> sdkOrCli not_found and remaining unknown checks count with full penalty -> 100.
    expect(emptyAgentic?.noData).toBe(false);
    expect(emptyAgentic?.score).toBe(100);
    expect(emptyAgentic?.agenticChecks?.sdkOrCli.status).toBe("not_found");
  });

  it("never reuses snapshots >= 30 days old, mismatched orgs, or when live org check rejected", async () => {
    vi.stubEnv("CONTEXT_DEV_API_KEY", "test-key");
    vi.spyOn(console, "warn").mockImplementation(() => undefined);

    const oldSnapshot = buildGithubEvidenceSnapshot(
      {
        org: "okta",
        orgUrl: "https://github.com/okta",
        repos: [
          {
            name: "okta-sdk",
            url: "https://github.com/okta/okta-sdk/releases",
            releaseCount: 3,
            latest: "2026-12-10T00:00:00.000Z",
            dates: [
              "2026-11-20T00:00:00.000Z",
              "2026-11-30T00:00:00.000Z",
              "2026-12-10T00:00:00.000Z",
            ],
          },
        ],
        dates: ["2026-11-20T00:00:00.000Z", "2026-11-30T00:00:00.000Z", "2026-12-10T00:00:00.000Z"],
        windowDays: 180,
        activeRepos: ["okta-sdk"],
        agentic: { mcpServerUrl: "https://github.com/okta/okta-mcp" },
      },
      BASE_NOW,
    );

    const priorOk: Partial<BoomerResult> = {
      company: { name: "Okta", domain: "okta.com", logo: null },
      evidenceSnapshots: { github: oldSnapshot },
    };

    // Expired at exactly 30 days
    expect(
      readReusableGithubSnapshot(
        priorOk,
        "okta.com",
        "Okta",
        BASE_NOW + GITHUB_SNAPSHOT_MAX_AGE_MS,
      ),
    ).toBeNull();

    // Org mismatch (snapshot org no longer accepted for domain)
    const priorWrongOrg: Partial<BoomerResult> = {
      company: { name: "Okta", domain: "okta.com", logo: null },
      evidenceSnapshots: {
        github: { ...oldSnapshot, org: "unrelated-org" },
      },
    };
    expect(
      readReusableGithubSnapshot(priorWrongOrg, "okta.com", "Okta", BASE_NOW + 86_400_000),
    ).toBeNull();

    // Explicit no_org_accepted never reuses snapshot
    expect(
      resolveGithubEvidence({
        liveGithub: null,
        outcome: "no_org_accepted",
        priorResult: priorOk,
        domain: "okta.com",
        companyName: "Okta",
        now: BASE_NOW + 86_400_000,
      }).records,
    ).toBeNull();

    // End-to-end 31-day-old stored lookup + 403 -> not reused
    state.lookups = [
      {
        domain: "okta.com",
        result: priorOk,
      },
    ];
    const thirtyOneDays = BASE_NOW + 31 * 86_400_000;
    vi.setSystemTime(thirtyOneDays);
    vi.stubGlobal("fetch", installFetch({ githubMode: "rate_limit", nowMs: thirtyOneDays }));

    const res = await runLookup("okta.com", "127.0.0.1", { forceFresh: true, queueJob: true });
    expect(res.ok).toBe(true);
    if (!res.ok) throw new Error("Expected ok");
    expect(res.result.evidenceSnapshots?.github).toBeUndefined();
    expect(res.result.metrics.find((m) => m.key === "deployment")?.noData).toBe(true);
    const rejectedAgentic = res.result.metrics.find((m) => m.key === "agentic");
    expect(rejectedAgentic?.noData).toBe(false);
    expect(rejectedAgentic?.score).toBe(100);
    expect(rejectedAgentic?.agenticChecks?.sdkOrCli.status).toBe("unknown");
  });
});

describe("Outage history merging across nondeterministic research runs", () => {
  it("retains the 2025-10-09 outage from the previous stored result inside 2 years, prefers status feed, and drops after 2 years", async () => {
    vi.stubEnv("CONTEXT_DEV_API_KEY", "test-key");

    // Seed stored v10.4-like row with the 2025-10-09 outage in reliability signals (no evidenceSnapshots)
    state.lookups = [
      {
        domain: "okta.com",
        result: {
          company: { name: "Okta", domain: "okta.com", logo: null },
          methodVersion: "v10.4-discovery-floor",
          metrics: [
            {
              key: "reliability",
              name: "Reliability",
              baseWeight: 10,
              usedWeight: 10,
              score: 30,
              noData: false,
              explanation: "1 notable outage in 2 years; publishes a status page.",
              signals: [
                { text: "Public status page", sourceUrl: "https://status.okta.com/" },
                {
                  text: "Outage (2025-10-09): Okta Identity Engine disruption",
                  sourceUrl: "https://status.okta.com/incidents/1009",
                },
              ],
            },
          ],
        },
      },
    ];

    // New lookup at 2026-12-16 where research returns only out-of-window 2023-06-30 & 2024-05-01 (and statusPage is null)
    vi.stubGlobal(
      "fetch",
      installFetch({
        githubMode: "empty",
        notableOutages: [
          {
            date: "2023-06-30",
            summary: "Older 2023 outage",
            source: "https://status.okta.com/incidents/0630",
          },
          {
            date: "2024-05-01",
            summary: "Older 2024 outage",
            source: "https://status.okta.com/incidents/0501",
          },
        ],
      }),
    );

    const res = await runLookup("okta.com", "127.0.0.1", { forceFresh: true, queueJob: true });
    expect(res.ok).toBe(true);
    if (!res.ok) throw new Error("Expected ok");

    const rel = res.result.metrics.find((m) => m.key === "reliability");
    expect(rel?.score).toBe(30);
    expect(
      rel?.signals.some(
        (s) =>
          s.text === "Outage (2025-10-09): Okta Identity Engine disruption" &&
          s.sourceUrl === "https://status.okta.com/incidents/1009",
      ),
    ).toBe(true);
    expect(res.result.evidenceSnapshots?.outages).toEqual([
      {
        date: "2025-10-09",
        summary: "Okta Identity Engine disruption",
        source: "https://status.okta.com/incidents/1009",
      },
    ]);

    // Status feed outage on same (date, canonical source) takes precedence over prior/research
    state.statusPage = {
      statusPageUrl: "https://status.okta.com/",
      feedUrl: "https://status.okta.com/history.atom",
      outages: [
        {
          date: "2025-10-09",
          summary: "Official feed: Okta Identity Engine outage",
          sourceUrl: "https://status.okta.com/incidents/1009/",
        },
      ],
    };
    const withFeed = await runLookup("okta.com", "127.0.0.1", { forceFresh: true, queueJob: true });
    expect(withFeed.ok).toBe(true);
    if (!withFeed.ok) throw new Error("Expected ok");
    const relWithFeed = withFeed.result.metrics.find((m) => m.key === "reliability");
    expect(relWithFeed?.score).toBe(30);
    expect(
      relWithFeed?.signals.filter((s) => s.text.startsWith("Outage (2025-10-09):")),
    ).toHaveLength(1);
    expect(
      relWithFeed?.signals.some((s) =>
        s.text.includes("Official feed: Okta Identity Engine outage"),
      ),
    ).toBe(true);

    // After 730 days past 2025-10-09 (e.g. 2027-10-15), 2025-10-09 is dropped cleanly
    state.statusPage = null;
    const expiredNow = Date.parse("2027-10-15T00:00:00.000Z");
    vi.setSystemTime(expiredNow);
    vi.stubGlobal("fetch", installFetch({ githubMode: "empty", nowMs: expiredNow }));

    const expiredRes = await runLookup("okta.com", "127.0.0.1", {
      forceFresh: true,
      queueJob: true,
    });
    expect(expiredRes.ok).toBe(true);
    if (!expiredRes.ok) throw new Error("Expected ok");
    const relExpired = expiredRes.result.metrics.find((m) => m.key === "reliability");
    expect(relExpired?.score).toBe(15);
    expect(relExpired?.signals.some((s) => s.text.includes("2025-10-09"))).toBe(false);
    expect(expiredRes.result.evidenceSnapshots?.outages).toEqual([]);
  });

  it("extracts and dedupes outages strictly by (date, canonical source) in pure helpers", () => {
    const prior = extractPriorOutages(
      {
        company: { name: "Okta", domain: "okta.com", logo: null },
        evidenceSnapshots: {
          outages: [
            {
              date: "2025-10-09",
              summary: "Auth degradation",
              source: "https://status.okta.com/incidents/42/",
            },
          ],
        },
      },
      BASE_NOW,
      "okta.com",
    );
    expect(prior).toHaveLength(1);

    const merged = mergeOutageEvidence({
      statusOutages: [
        {
          date: "2025-10-09",
          summary: "Status feed summary",
          sourceUrl: "https://status.okta.com/incidents/42?utm_source=feed",
        },
      ],
      researchOutages: [
        {
          date: "2025-10-09",
          summary: "Research summary",
          source: "https://status.okta.com/incidents/42",
        },
        {
          date: "2025-10",
          summary: "Partial date must drop",
          source: "https://status.okta.com/incidents/99",
        },
      ],
      priorOutages: prior,
      now: BASE_NOW,
    });
    expect(merged).toEqual([
      {
        date: "2025-10-09",
        summary: "Status feed summary",
        source: "https://status.okta.com/incidents/42?utm_source=feed",
      },
    ]);
  });
});
