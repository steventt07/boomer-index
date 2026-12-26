import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { clearAgenticCachesForTest } from "@/lib/agentic-registries.server";
import { runLookup } from "@/lib/boomer.server";
import { clearGithubCachesForTest } from "@/lib/official-records.server";
import { WEIGHTS } from "@/lib/scoring";

type Row = Record<string, unknown>;

const state = vi.hoisted(() => ({
  lookups: [] as Row[],
  aliases: [] as Row[],
  lookupUpserts: [] as Row[],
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
  fetchChangelogFeed: vi.fn(async () => null),
  fetchStatusPageRecords: vi.fn(async () => null),
}));

vi.mock("@/integrations/supabase/client.server", () => {
  class Query {
    private table: string;
    private filters: Array<(row: Row) => boolean> = [];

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
      return { error: null };
    }

    update() {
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
      const matched = this.rowsForTable().filter((row) => this.filters.every((fn) => fn(row)));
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

const NOW = Date.parse("2026-12-19T17:20:00Z");

function installGitLabFetch(opts: {
  cliDocsResponse?: () => Response | Promise<Response>;
  llmsTxtResponse?: () => Response | Promise<Response>;
  defaultDocsResponse?: () => Response | Promise<Response>;
}) {
  const seenUrls: string[] = [];
  const fetchMock = vi.fn(async (input: string | URL | Request) => {
    const url = String(input);
    seenUrls.push(url);

    if (url.endsWith("/brand/retrieve")) {
      return new Response(JSON.stringify({ brand: { domain: "gitlab.com", title: "GitLab" } }), {
        status: 200,
      });
    }
    if (url.includes("/v1/web/urls")) {
      return new Response(
        JSON.stringify({
          urls: [{ url: "https://docs.gitlab.com/" }],
          key_metadata: { credits_consumed: 1 },
        }),
        { status: 200 },
      );
    }
    if (url.endsWith("/web/answers")) {
      return new Response(
        JSON.stringify({
          json_content: {
            security_program: { trust_page_url: "https://about.gitlab.com/security/" },
            agentic: {
              public_api: true,
              public_api_url: "https://docs.gitlab.com/api/",
              sources: ["https://docs.gitlab.com/api/"],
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
    // GitHub org check returns an org whose blog doesn't match => no_org_accepted
    if (url.startsWith("https://api.github.com/")) {
      return new Response(
        JSON.stringify({
          login: "gitlab",
          type: "Organization",
          blog: "https://unrelated.example",
        }),
        { status: 200 },
      );
    }
    if (url === "https://docs.gitlab.com/llms.txt" && opts.llmsTxtResponse) {
      return opts.llmsTxtResponse();
    }
    if (url === "https://docs.gitlab.com/cli/" && opts.cliDocsResponse) {
      return opts.cliDocsResponse();
    }
    if (
      url.startsWith("https://docs.gitlab.com/") ||
      url.startsWith("https://developer.gitlab.com/") ||
      url.startsWith("https://developers.gitlab.com/")
    ) {
      if (url.endsWith("/llms.txt")) {
        return new Response("Not found", { status: 404 });
      }
      return opts.defaultDocsResponse
        ? opts.defaultDocsResponse()
        : new Response("Not found", { status: 404 });
    }
    if (
      url.startsWith("https://api.apis.guru/") ||
      url.startsWith("https://registry.modelcontextprotocol.io/") ||
      url.startsWith("https://cloud.manufact.com/") ||
      url.startsWith("https://is-agentic.com/")
    ) {
      return new Response("Not found", { status: 404 });
    }
    return new Response("Not found", { status: 404 });
  });
  vi.stubGlobal("fetch", fetchMock);
  return { fetchMock, seenUrls };
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
  vi.stubEnv("CONTEXT_DEV_API_KEY", "test-key");
  clearAgenticCachesForTest();
  clearGithubCachesForTest();
  state.lookups = [];
  state.aliases = [];
  state.lookupUpserts = [];
});

afterEach(() => {
  clearAgenticCachesForTest();
  clearGithubCachesForTest();
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("SDK/CLI docs-site probe in runLookup (GitLab regression)", () => {
  it("finds https://docs.gitlab.com/cli/ when site map lacks /cli, GitHub org is rejected, and research omits SDK URL", async () => {
    installGitLabFetch({
      cliDocsResponse: () =>
        new Response(
          "<html><head><title>GitLab CLI (glab) | GitLab Docs</title></head><body><h1>GitLab CLI</h1><p>Install the official GitLab CLI command-line tool via brew install glab to manage merge requests and pipelines.</p></body></html>",
          { status: 200, headers: { "content-type": "text/html; charset=utf-8" } },
        ),
    });

    const out = await runLookup("gitlab.com", "127.0.0.1", { forceFresh: true, queueJob: true });
    expect(out.ok).toBe(true);
    if (!out.ok) throw new Error("Expected ok result");

    const agentic = out.result.metrics.find((m) => m.key === "agentic");
    expect(agentic?.agenticChecks?.sdkOrCli).toEqual({
      status: "found",
      checkedUrl: "https://docs.gitlab.com/cli/",
      sourceLabel: "Docs site",
    });
    expect(
      agentic?.signals.some(
        (s) =>
          s.text === "SDK/CLI: found (Docs site)" && s.sourceUrl === "https://docs.gitlab.com/cli/",
      ),
    ).toBe(true);

    // An SDK probe cannot supply AI-native evidence.
    expect(WEIGHTS).toEqual({
      aiNative: 100 / 3,
      security: 80 / 3,
      rateOfChange: 10 / 3,
      agentic: 20 / 3,
      hygiene: 10,
      deployment: 20 / 3,
      vulnerabilities: 20 / 3,
      reliability: 20 / 3,
    });
    expect(out.result.metrics.find((m) => m.key === "aiNative")).toMatchObject({
      score: 43.75,
      aiNative: { productCredit: null, deploymentChecks: 3, credit: 12.5 },
      signals: [
        {
          sourceUrl: "https://about.gitlab.com/blog/ai-agents-for-migrating-rate-limiting-system/",
        },
      ],
    });
    expect(out.result.discovery?.sdkDocsUrl).toBeNull();
  });

  it("does not count a soft-404 docs path as found and records docs checkedUrl instead of github.com", async () => {
    installGitLabFetch({
      cliDocsResponse: () =>
        new Response(
          "<html><head><title>404 Page Not Found | GitLab Docs</title></head><body><nav><a href='/cli/'>CLI</a></nav><main><h1>404 Page Not Found</h1><p>Sorry, we couldn't find that page.</p></main></body></html>",
          { status: 200, headers: { "content-type": "text/html" } },
        ),
    });

    const out = await runLookup("gitlab.com", "127.0.0.1", { forceFresh: true, queueJob: true });
    expect(out.ok).toBe(true);
    if (!out.ok) throw new Error("Expected ok result");

    const agentic = out.result.metrics.find((m) => m.key === "agentic");
    expect(agentic?.agenticChecks?.sdkOrCli.status).toBe("not_found");
    expect(agentic?.agenticChecks?.sdkOrCli.checkedUrl).toBe("https://docs.gitlab.com/cli/");
    expect(agentic?.agenticChecks?.sdkOrCli.checkedUrl).not.toBe("https://github.com");
  });

  it("records SDK/CLI unknown (counting against score) instead of not_found when docs hosts cannot be probed", async () => {
    installGitLabFetch({
      cliDocsResponse: () => new Response("Forbidden", { status: 403 }),
      defaultDocsResponse: () => new Response("Forbidden", { status: 403 }),
    });

    const out = await runLookup("gitlab.com", "127.0.0.1", { forceFresh: true, queueJob: true });
    expect(out.ok).toBe(true);
    if (!out.ok) throw new Error("Expected ok result");

    const agentic = out.result.metrics.find((m) => m.key === "agentic");
    expect(agentic?.agenticChecks?.sdkOrCli).toMatchObject({
      status: "unknown",
      note: "HTTP 403",
    });
    expect(agentic?.breakdown?.find((b) => b.label === "SDK/CLI")).toMatchObject({
      status: "unknown",
      points: 7.5,
      maxPoints: 15,
      summary: "Not checked (neutral) · HTTP 403",
    });
  });

  it("uses an owned-host SDK/CLI link from llms.txt without running extra docs-site probes", async () => {
    const { seenUrls } = installGitLabFetch({
      llmsTxtResponse: () =>
        new Response(
          "# GitLab Docs\n\n- [API](https://docs.gitlab.com/api/)\n- [CLI](https://docs.gitlab.com/cli/)\n",
          { status: 200, headers: { "content-type": "text/plain; charset=utf-8" } },
        ),
    });

    const out = await runLookup("gitlab.com", "127.0.0.1", { forceFresh: true, queueJob: true });
    expect(out.ok).toBe(true);
    if (!out.ok) throw new Error("Expected ok result");

    const agentic = out.result.metrics.find((m) => m.key === "agentic");
    expect(agentic?.agenticChecks?.sdkOrCli).toEqual({
      status: "found",
      checkedUrl: "https://docs.gitlab.com/cli/",
      sourceLabel: "llms.txt",
    });
    expect(seenUrls).not.toContain("https://docs.gitlab.com/cli/");
  });
});
