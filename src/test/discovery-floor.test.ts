import { afterEach, describe, expect, it, vi } from "vitest";
import { runLookup } from "@/lib/boomer.server";

import { fetchStatusPageRecords } from "@/lib/status-page.server";

const state = vi.hoisted(() => ({
  lookupUpserts: [] as Array<Record<string, unknown>>,
}));

vi.mock("@/lib/official-records.server", () => ({
  fetchOfficialRecords: vi.fn(async () => ({ nvd: null, sec: null, kev: null, cves: [] })),
  fetchGithubReleases: vi.fn(async () => null),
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
  fetchStatusPageRecords: vi.fn(async (url: string) => ({
    statusPageUrl: url,
    feedUrl: `${url.replace(/\/$/, "")}/history.atom`,
    outages: [],
  })),
  fetchChangelogFeed: vi.fn(async () => null),
}));
vi.mock("@/integrations/supabase/client.server", () => ({
  supabaseAdmin: {
    rpc: async () => ({ data: true, error: null }),
    from: (table: string) => {
      const chain = {
        select: () => chain,
        eq: () => chain,
        gte: () => chain,
        ilike: () => chain,
        limit: () => chain,
        maybeSingle: async () => ({ data: null, error: null }),
        insert: async () => ({ error: null }),
        upsert: async (row: Record<string, unknown>) => {
          if (table === "lookups") state.lookupUpserts.push(row);
          return { error: null };
        },
        update: () => chain,
      };
      return chain;
    },
  },
}));

afterEach(() => {
  state.lookupUpserts = [];
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.clearAllMocks();
  vi.restoreAllMocks();
});

const OKTA_STYLE_RESEARCH = {
  security_program: {
    bug_bounty_or_vdp: true,
    trust_page_url: "https://trust.okta.com/",
    certifications: ["SOC 2", "ISO 27001", "FedRAMP"],
    sources: ["https://trust.okta.com/compliance/"],
  },
  reliability: {
    status_page_url: "https://status.okta.com/",
    notable_outages: [],
  },
  deployment: {
    changelog_url: "https://developer.okta.com/docs/release-notes/",
    release_cadence: "weekly",
    source: "https://developer.okta.com/docs/release-notes/",
  },
  agentic: {
    public_api: true,
    public_api_url: "https://developer.okta.com/docs/api/",
    openapi_docs: true,
    openapi_url: "https://developer.okta.com/openapi.json",
    mcp_server: true,
    mcp_server_url: "https://mcp.okta.com/",
    sources: [
      "https://developer.okta.com/docs/api/",
      "https://developer.okta.com/openapi.json",
      "https://mcp.okta.com/",
    ],
  },
};

function stubLookupFetch(options: {
  brandDomain?: string;
  brandTitle?: string;
  research?: Record<string, unknown>;
  urlsResponse?: () => Response | Promise<Response>;
}) {
  const brandDomain = options.brandDomain ?? "okta.com";
  const brandTitle = options.brandTitle ?? "Okta";
  const events: string[] = [];
  const fetchMock = vi.fn(async (url: string | URL | Request, _init?: RequestInit) => {
    const target = String(url);
    if (target.endsWith("/brand/retrieve")) {
      events.push("brand");
      return new Response(
        JSON.stringify({
          brand: {
            domain: brandDomain,
            title: brandTitle,
            ...(brandDomain === "okta.com" ? { stock: { ticker: "OKTA" } } : {}),
          },
        }),
        { status: 200 },
      );
    }
    if (target.includes("/v1/web/urls")) {
      events.push("urls");
      if (options.urlsResponse) return options.urlsResponse();
      return new Response(JSON.stringify({ urls: [] }), { status: 200 });
    }
    if (target.endsWith("/web/answers")) {
      events.push("answers");
      return new Response(
        JSON.stringify({ json_content: options.research ?? OKTA_STYLE_RESEARCH }),
        { status: 200 },
      );
    }
    if (target.endsWith("/news/search")) {
      events.push("news");
      return new Response(JSON.stringify({ data: [] }), { status: 200 });
    }
    if (target.endsWith("/web/scrape")) {
      events.push("scrape");
      return new Response(JSON.stringify({ markdown: { success: false } }), { status: 200 });
    }
    return new Response("{}", { status: 404 });
  });
  vi.stubGlobal("fetch", fetchMock);
  return { fetchMock, events };
}

describe("discovery floor", () => {
  it.each([
    {
      label: "null discovery (timeout/error)",
      urlsResponse: () => {
        throw new Error("discovery timeout");
      },
    },
    {
      label: "empty discovery ({ urls: [] })",
      urlsResponse: () =>
        new Response(JSON.stringify({ urls: [], key_metadata: { credits_consumed: 1 } }), {
          status: 200,
        }),
    },
    {
      label: "different discovery URLs",
      urlsResponse: () =>
        new Response(
          JSON.stringify({
            urls: [
              { url: "https://status.alt.okta.com/" },
              { url: "https://docs.okta.com/changelog" },
              { url: "https://developers.okta.com/" },
              { url: "https://developers.okta.com/swagger.yaml" },
              { url: "https://developers.okta.com/ai/mcp" },
            ],
            key_metadata: { credits_consumed: 1 },
          }),
          { status: 200 },
        ),
    },
  ])(
    "preserves every research-derived URL (status, changelog, MCP, public API, OpenAPI, trust, certs) with $label",
    async ({ urlsResponse }) => {
      vi.stubEnv("CONTEXT_DEV_API_KEY", "test-key");
      const { fetchMock } = stubLookupFetch({ urlsResponse });

      const out = await runLookup("okta.com", "127.0.0.1", { forceFresh: true, queueJob: true });
      expect(out.ok).toBe(true);
      if (!out.ok) throw new Error("Expected ok result");

      const signalUrls = new Set(
        out.result.metrics.flatMap((m) => m.signals.map((s) => s.sourceUrl)),
      );
      expect(signalUrls).toContain("https://status.okta.com/");
      expect(signalUrls).toContain("https://developer.okta.com/docs/release-notes/");
      expect(signalUrls).toContain("https://developer.okta.com/docs/api/");
      expect(signalUrls).toContain("https://developer.okta.com/openapi.json");
      expect(signalUrls).toContain("https://mcp.okta.com/");
      expect(signalUrls).toContain("https://trust.okta.com/");
      expect(signalUrls).toContain("https://trust.okta.com/compliance/");

      const security = out.result.metrics.find((m) => m.key === "security");
      expect(security?.signals.some((s) => s.text.includes("SOC 2, ISO 27001, FedRAMP"))).toBe(
        true,
      );

      const scrapeBodies = fetchMock.mock.calls
        .filter(([u]) => String(u).endsWith("/web/scrape"))
        .map(([, init]) => JSON.parse(String(init?.body)) as { url?: string });
      expect(
        scrapeBodies.some((b) => b.url === "https://developer.okta.com/docs/release-notes/"),
      ).toBe(true);
      expect(scrapeBodies.some((b) => b.url === "https://docs.okta.com/changelog")).toBe(false);
      expect(fetchStatusPageRecords).toHaveBeenCalledWith(
        "https://status.okta.com/",
        expect.any(Number),
      );
      expect(fetchStatusPageRecords).not.toHaveBeenCalledWith(
        "https://status.alt.okta.com/",
        expect.any(Number),
      );
    },
  );

  it("only adds missing URLs from discovery when research leaves them null", async () => {
    vi.stubEnv("CONTEXT_DEV_API_KEY", "test-key");
    stubLookupFetch({
      research: {
        security_program: { trust_page_url: "https://trust.okta.com/" },
      },
      urlsResponse: () =>
        new Response(
          JSON.stringify({
            urls: [
              { url: "https://status.okta.com/" },
              { url: "https://developer.okta.com/docs/release-notes/" },
              { url: "https://developers.okta.com/" },
              { url: "https://developer.okta.com/openapi.json" },
              { url: "https://mcp.okta.com/" },
            ],
            key_metadata: { credits_consumed: 1 },
          }),
          { status: 200 },
        ),
    });

    const out = await runLookup("okta.com", "127.0.0.1", { forceFresh: true, queueJob: true });
    expect(out.ok).toBe(true);
    if (!out.ok) throw new Error("Expected ok result");

    const reliability = out.result.metrics.find((m) => m.key === "reliability");
    expect(reliability?.signals.some((s) => s.sourceUrl === "https://status.okta.com/")).toBe(true);

    const agentic = out.result.metrics.find((m) => m.key === "agentic");
    const agenticUrls = new Set(agentic?.signals.map((s) => s.sourceUrl));
    expect(agenticUrls).toContain("https://developers.okta.com/");
    expect(agenticUrls).toContain("https://developer.okta.com/openapi.json");
    expect(agenticUrls).toContain("https://mcp.okta.com/");
  });

  it("runs /web/urls in parallel with /web/answers and /news/search without blocking them", async () => {
    vi.stubEnv("CONTEXT_DEV_API_KEY", "test-key");
    const releaseUrls: Array<(value: Response) => void> = [];
    let urlsStarted = 0;
    let urlsSettled = 0;
    let urlsStartedBeforeAnswersResolved = false;
    let answersResolvedWhileUrlsPending = false;

    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string | URL | Request) => {
        const target = String(url);
        if (target.endsWith("/brand/retrieve")) {
          return new Response(JSON.stringify({ brand: { domain: "okta.com", title: "Okta" } }), {
            status: 200,
          });
        }
        if (target.includes("/v1/web/urls")) {
          urlsStarted += 1;
          return new Promise<Response>((resolve) => {
            releaseUrls.push((res) => {
              urlsSettled += 1;
              resolve(res);
            });
          });
        }
        if (target.endsWith("/web/answers")) {
          // Yield two microtasks so Promise.all initiates both parallel /web/urls calls.
          await Promise.resolve();
          await Promise.resolve();
          urlsStartedBeforeAnswersResolved = urlsStarted === 2;
          answersResolvedWhileUrlsPending = urlsStarted === 2 && urlsSettled === 0;
          setTimeout(() => {
            for (const release of releaseUrls) {
              release(new Response(JSON.stringify({ urls: [] }), { status: 200 }));
            }
          }, 0);
          return new Response(JSON.stringify({ json_content: OKTA_STYLE_RESEARCH }), {
            status: 200,
          });
        }
        if (target.endsWith("/news/search")) {
          return new Response(JSON.stringify({ data: [] }), { status: 200 });
        }
        if (target.endsWith("/web/scrape")) {
          return new Response(JSON.stringify({ markdown: { success: false } }), { status: 200 });
        }
        return new Response("{}", { status: 404 });
      }),
    );

    const out = await runLookup("okta.com", "127.0.0.1", { forceFresh: true, queueJob: true });
    expect(out.ok).toBe(true);
    expect(urlsStartedBeforeAnswersResolved).toBe(true);
    expect(answersResolvedWhileUrlsPending).toBe(true);
  });

  it("Discovery Floor 2 adds real registry/map MCP, Slack release-notes changelog, and GitLab status host without guessing", async () => {
    vi.stubEnv("CONTEXT_DEV_API_KEY", "test-key");
    const { fetchAgenticOfficialRecords } = await import("@/lib/agentic-registries.server");

    // 1. HubSpot: mcp.hubspot.com from official MCP registry + developers.hubspot.com/changelog
    vi.mocked(fetchAgenticOfficialRecords).mockResolvedValueOnce({
      mcpServerUrl: "https://mcp.hubspot.com/",
      mcpServerName: "com.hubspot/hubspot-mcp",
    });
    stubLookupFetch({
      brandDomain: "hubspot.com",
      brandTitle: "HubSpot",
      research: {
        security_program: { trust_page_url: "https://trust.hubspot.com/" },
      },
      urlsResponse: () =>
        new Response(
          JSON.stringify({
            urls: [
              { url: "https://status.hubspot.com/" },
              { url: "https://developers.hubspot.com/changelog" },
            ],
            key_metadata: { credits_consumed: 1 },
          }),
          { status: 200 },
        ),
    });
    const hubspot = await runLookup("hubspot.com", "127.0.0.1", {
      forceFresh: true,
      queueJob: true,
    });
    expect(hubspot.ok).toBe(true);
    if (!hubspot.ok) throw new Error("Expected ok");
    const hubspotUrls = new Set(
      hubspot.result.metrics.flatMap((m) => m.signals.map((s) => s.sourceUrl)),
    );
    expect(hubspotUrls).toContain("https://mcp.hubspot.com/");
    expect(hubspotUrls).toContain("https://developers.hubspot.com/changelog");
    expect(hubspotUrls).toContain("https://status.hubspot.com/");

    // 2. Slack: map finds mcp.slack.com and ranks release-notes/mac ahead of /whats-new
    const daysAgo = (d: number) => new Date(Date.now() - d * 86_400_000).toISOString().slice(0, 10);
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
        const target = String(url);
        if (target.endsWith("/brand/retrieve")) {
          return new Response(JSON.stringify({ brand: { domain: "slack.com", title: "Slack" } }), {
            status: 200,
          });
        }
        if (target.includes("/v1/web/urls")) {
          const parsed = new URL(target);
          if (!parsed.searchParams.has("excludeUrlRegex")) {
            return new Response(JSON.stringify({ urls: ["https://mcp.slack.com/"] }), {
              status: 200,
            });
          }
          return new Response(
            JSON.stringify({
              urls: ["https://slack.com/whats-new", "https://slack.com/release-notes/mac"],
            }),
            { status: 200 },
          );
        }
        if (target.endsWith("/web/answers")) {
          return new Response(
            JSON.stringify({
              json_content: {
                security_program: { trust_page_url: "https://slack.com/trust" },
                deployment: { changelog_url: "https://slack.com/whats-new", release_cadence: null },
              },
            }),
            { status: 200 },
          );
        }
        if (target.endsWith("/news/search")) {
          return new Response(JSON.stringify({ data: [] }), { status: 200 });
        }
        if (target.endsWith("/web/scrape")) {
          const body = JSON.parse(String(init?.body)) as { url?: string };
          if (body.url === "https://slack.com/whats-new") {
            return new Response(
              JSON.stringify({ markdown: { success: true, data: "# What's new\nOverview page." } }),
              { status: 200 },
            );
          }
          if (body.url === "https://slack.com/release-notes/mac") {
            return new Response(
              JSON.stringify({
                markdown: {
                  success: true,
                  data: `- ${daysAgo(2)} Release 4.41\n- ${daysAgo(10)} Release 4.40\n- ${daysAgo(18)} Release 4.39`,
                },
              }),
              { status: 200 },
            );
          }
        }
        return new Response("{}", { status: 404 });
      }),
    );
    const slack = await runLookup("slack.com", "127.0.0.1", { forceFresh: true, queueJob: true });
    expect(slack.ok).toBe(true);
    if (!slack.ok) throw new Error("Expected ok");
    const slackDeploy = slack.result.metrics.find((m) => m.key === "deployment");
    expect(slackDeploy?.noData).toBe(false);
    expect(
      slackDeploy?.signals.some((s) => s.sourceUrl === "https://slack.com/release-notes/mac"),
    ).toBe(true);
    const slackAgentic = slack.result.metrics.find((m) => m.key === "agentic");
    expect(slackAgentic?.signals.some((s) => s.sourceUrl === "https://mcp.slack.com/")).toBe(true);

    // 3. GitLab: map finds status.gitlab.com; even if Atom/RSS feed check returns null, real map URL is cited
    vi.mocked(fetchStatusPageRecords).mockResolvedValueOnce(null);
    stubLookupFetch({
      brandDomain: "gitlab.com",
      brandTitle: "GitLab",
      research: {
        security_program: { trust_page_url: "https://about.gitlab.com/security/" },
      },
      urlsResponse: () =>
        new Response(JSON.stringify({ urls: [{ url: "https://status.gitlab.com/" }] }), {
          status: 200,
        }),
    });
    const gitlab = await runLookup("gitlab.com", "127.0.0.1", { forceFresh: true, queueJob: true });
    expect(gitlab.ok).toBe(true);
    if (!gitlab.ok) throw new Error("Expected ok");
    const gitlabRel = gitlab.result.metrics.find((m) => m.key === "reliability");
    expect(gitlabRel?.noData).toBe(false);
    expect(gitlabRel?.signals.some((s) => s.sourceUrl === "https://status.gitlab.com/")).toBe(true);
  });
});
