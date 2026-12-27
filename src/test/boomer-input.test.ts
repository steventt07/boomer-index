import { afterEach, describe, expect, it, vi } from "vitest";
import { normalizeInput, runLookup } from "@/lib/boomer.server";
import * as officialServer from "@/lib/official-records.server";

const mock = vi.hoisted(() => ({
  cachedHit: null as unknown,
  brandResponse: { status: 404, body: {} as unknown },
  answersCalls: 0,
}));

vi.mock("@/lib/official-records.server", () => ({
  fetchOfficialRecords: vi.fn(async () => ({})),
  fetchGithubReleases: vi.fn(async () => null),
}));

vi.mock("@/lib/history.server", () => ({
  recordScoreHistoryInBackground: vi.fn(),
}));

vi.mock("@/integrations/supabase/client.server", () => ({
  supabaseAdmin: {
    rpc: async () => ({ data: true, error: null }),
    from: (table: string) => {
      let queriedDomain: string | null = null;
      const chain = {
        select: () => chain,
        eq: (column: string, value: unknown) => {
          if (column === "domain" && typeof value === "string") queriedDomain = value;
          return chain;
        },
        gte: () => chain,
        ilike: () => chain,
        limit: () => chain,
        upsert: async () => ({ error: null }),
        update: () => chain,
        insert: async () => ({ error: null }),
        maybeSingle: async () => ({
          data:
            table === "lookups" && queriedDomain === "canonical.example" ? mock.cachedHit : null,
          error: null,
        }),
      };
      return chain;
    },
  },
}));

afterEach(() => {
  mock.cachedHit = null;
  mock.brandResponse = { status: 404, body: {} };
  mock.answersCalls = 0;
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.clearAllMocks();
});

describe("normalizeInput", () => {
  it.each([
    ["okta.com", { kind: "domain", value: "okta.com" }],
    ["https://www.okta.com:443/path?x=1", { kind: "domain", value: "okta.com" }],
    ["okta.com.", { kind: "domain", value: "okta.com" }],
    ["a.test", { kind: "domain", value: "a.test" }],
    ["3m.com", { kind: "domain", value: "3m.com" }],
    ["Okta, Inc.", { kind: "name", value: "Okta, Inc." }],
    ["J.P. Morgan", { kind: "name", value: "J.P. Morgan" }],
    ["St. Jude", { kind: "name", value: "St. Jude" }],
    ["127.0.0.1", { kind: "name", value: "127.0.0.1" }],
  ])("normalizes %s", (raw, expected) => {
    expect(normalizeInput(raw)).toEqual(expected);
  });
});

describe("sequential brand resolution before paid research", () => {
  it("does not call /web/answers when brand/retrieve returns 404", async () => {
    vi.stubEnv("CONTEXT_DEV_API_KEY", "test-key");
    mock.brandResponse = { status: 404, body: {} };
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string | URL | Request) => {
        if (String(url).endsWith("/web/answers")) {
          mock.answersCalls += 1;
          return new Response(JSON.stringify({ json_content: {} }), { status: 200 });
        }
        return new Response(JSON.stringify(mock.brandResponse.body), {
          status: mock.brandResponse.status,
        });
      }),
    );

    const res = await runLookup("missing.example", "test", { queueJob: true });
    expect(res).toEqual({
      ok: false,
      code: "not_found",
      message: "Couldn't find that company. Try its domain, like okta.com.",
    });
    expect(mock.answersCalls).toBe(0);
  });

  it("does not call /web/answers when resolved domain hits the lookups cache", async () => {
    vi.stubEnv("CONTEXT_DEV_API_KEY", "test-key");
    mock.brandResponse = {
      status: 200,
      body: { brand: { domain: "canonical.example", title: "Canonical" } },
    };
    mock.cachedHit = {
      result: {
        company: { name: "Canonical", domain: "canonical.example", logo: null },
        industry: null,
        score: 20,
        incomplete: false,
        metrics: [],
        missingMetrics: [],
        researchedAt: "2026-12-05T00:00:00Z",
        cached: false,
      },
    };
    let lookupCalls = 0;
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string | URL | Request) => {
        if (String(url).endsWith("/web/answers")) {
          mock.answersCalls += 1;
          return new Response(JSON.stringify({ json_content: {} }), { status: 200 });
        }
        lookupCalls += 1;
        return new Response(JSON.stringify(mock.brandResponse.body), { status: 200 });
      }),
    );

    const res = await runLookup("alias.example", "test", { queueJob: true });
    expect(res.ok && res.result.cached).toBe(true);
    expect(lookupCalls).toBe(1);
    expect(mock.answersCalls).toBe(0);
  });

  it("forwards brand.stock ticker to fetchOfficialRecords", async () => {
    vi.stubEnv("CONTEXT_DEV_API_KEY", "test-key");
    mock.brandResponse = {
      status: 200,
      body: {
        brand: {
          domain: "okta.com",
          title: "Okta",
          stock: { exchange: "NASDAQ", ticker: "OKTA" },
        },
      },
    };
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string | URL | Request) => {
        const u = String(url);
        if (u.endsWith("/brand/retrieve")) {
          return new Response(JSON.stringify(mock.brandResponse.body), { status: 200 });
        }
        if (u.endsWith("/web/answers")) {
          mock.answersCalls += 1;
          return new Response(
            JSON.stringify({
              json_content: { security_program: { trust_page_url: "https://okta.com/security" } },
            }),
            { status: 200 },
          );
        }
        if (u.endsWith("/news/search")) {
          return new Response(JSON.stringify({ data: [] }), { status: 200 });
        }
        return new Response("{}", { status: 404 });
      }),
    );

    const res = await runLookup("okta.com", "test", { forceFresh: true, queueJob: true });
    expect(res.ok).toBe(true);
    expect(mock.answersCalls).toBe(1);
    expect(officialServer.fetchOfficialRecords).toHaveBeenCalledWith(
      "okta.com",
      expect.any(Number),
      { ticker: "OKTA" },
    );
  });

  it("uses a declared changelog Atom feed without spending a paid /web/scrape credit", async () => {
    vi.stubEnv("CONTEXT_DEV_API_KEY", "test-key");
    let scrapeCalls = 0;
    const daysAgo = (d: number) => new Date(Date.now() - d * 86_400_000).toISOString();
    mock.brandResponse = {
      status: 200,
      body: { brand: { domain: "changelogfeed.example", title: "ChangelogFeed" } },
    };

    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string | URL | Request) => {
        const u = String(url);
        if (u.endsWith("/brand/retrieve")) {
          return new Response(JSON.stringify(mock.brandResponse.body), { status: 200 });
        }
        if (u.endsWith("/web/answers")) {
          return new Response(
            JSON.stringify({
              json_content: {
                security_program: { trust_page_url: "https://changelogfeed.example/security" },
                deployment: { changelog_url: "https://changelogfeed.example/changelog" },
              },
            }),
            { status: 200 },
          );
        }
        if (u.endsWith("/news/search")) {
          return new Response(JSON.stringify({ data: [] }), { status: 200 });
        }
        if (u.endsWith("/web/scrape")) {
          scrapeCalls += 1;
          return new Response("{}", { status: 500 });
        }
        if (u === "https://changelogfeed.example/changelog") {
          return new Response(
            '<link rel="alternate" type="application/atom+xml" href="/changelog.atom">',
            {
              status: 200,
            },
          );
        }
        if (u === "https://changelogfeed.example/changelog.atom") {
          return new Response(
            `<feed>
              <entry><published>${daysAgo(2)}</published></entry>
              <entry><published>${daysAgo(9)}</published></entry>
              <entry><published>${daysAgo(16)}</published></entry>
            </feed>`,
            { status: 200 },
          );
        }
        return new Response("{}", { status: 404 });
      }),
    );

    const res = await runLookup("changelogfeed.example", "test", {
      forceFresh: true,
      queueJob: true,
    });
    expect(res.ok).toBe(true);
    expect(scrapeCalls).toBe(0);
    if (res.ok) {
      const deploy = res.result.metrics.find((m) => m.key === "deployment");
      expect(deploy?.score).toBe(20);
      expect(deploy?.signals.some((s) => s.text.includes("Changelog feed: 3 dated releases"))).toBe(
        true,
      );
    }
  });
});
