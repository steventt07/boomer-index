import { afterEach, describe, expect, it, vi } from "vitest";
import {
  SITE_DISCOVERY_EXCLUDE_URL_REGEX,
  SITE_DISCOVERY_HOST_ROOTS_MAX_LINKS,
  SITE_DISCOVERY_HOST_ROOTS_URL_REGEX,
  SITE_DISCOVERY_MAX_LINKS,
  SITE_DISCOVERY_URL_REGEX,
  advisoryIndexTier,
  classifySiteUrls,
  isAdvisoryLeafUrl,
  isSameSiteHttpsUrl,
  looksLikeAdvisoryPageUrl,
  rankChangelogCandidates,
  registrableDomain,
} from "@/lib/site-discovery";
import { MAP_TIMEOUT_MS, fetchSiteDiscovery } from "@/lib/site-discovery.server";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("site-discovery regex constraints", () => {
  it("keeps RE2 regexes <= 256 chars and free of unsupported lookarounds", () => {
    expect(SITE_DISCOVERY_HOST_ROOTS_MAX_LINKS).toBe(50);
    expect(SITE_DISCOVERY_MAX_LINKS).toBe(100);
    expect(SITE_DISCOVERY_HOST_ROOTS_URL_REGEX.length).toBeLessThanOrEqual(256);
    expect(SITE_DISCOVERY_URL_REGEX.length).toBeLessThanOrEqual(256);
    expect(SITE_DISCOVERY_EXCLUDE_URL_REGEX.length).toBeLessThanOrEqual(256);
    for (const pattern of [
      SITE_DISCOVERY_HOST_ROOTS_URL_REGEX,
      SITE_DISCOVERY_URL_REGEX,
      SITE_DISCOVERY_EXCLUDE_URL_REGEX,
    ]) {
      expect(pattern).not.toMatch(/\(\?(?:=|!|<=|<!)/);
    }
    expect(SITE_DISCOVERY_EXCLUDE_URL_REGEX).toContain("api-reference");
    expect(SITE_DISCOVERY_EXCLUDE_URL_REGEX).toContain("docs/api");
    expect(SITE_DISCOVERY_EXCLUDE_URL_REGEX).toContain("blog");
    expect(SITE_DISCOVERY_EXCLUDE_URL_REGEX).toContain("press");
  });
});

describe("registrableDomain and same-site validation", () => {
  it("handles standard and multi-level public suffixes cleanly", () => {
    expect(registrableDomain("www.hubspot.com")).toBe("hubspot.com");
    expect(registrableDomain("status.okta.com")).toBe("okta.com");
    expect(registrableDomain("trust.vendor.co.uk")).toBe("vendor.co.uk");
  });

  it("allows only same-site https URLs without credentials or non-443 ports", () => {
    expect(isSameSiteHttpsUrl("https://status.hubspot.com/#top", "hubspot.com")).toBe(
      "https://status.hubspot.com/",
    );
    expect(isSameSiteHttpsUrl("https://trust.vendor.co.uk/advisories", "vendor.co.uk")).toBe(
      "https://trust.vendor.co.uk/advisories",
    );
    expect(isSameSiteHttpsUrl("http://status.hubspot.com/", "hubspot.com")).toBeNull();
    expect(isSameSiteHttpsUrl("https://hubspot.com.evil.com/status", "hubspot.com")).toBeNull();
    expect(isSameSiteHttpsUrl("https://evil-hubspot.com/status", "hubspot.com")).toBeNull();
    expect(isSameSiteHttpsUrl("https://user:pass@hubspot.com/status", "hubspot.com")).toBeNull();
    expect(isSameSiteHttpsUrl("https://hubspot.com:8443/status", "hubspot.com")).toBeNull();
  });
});

describe("classifySiteUrls", () => {
  it("classifies HubSpot-style discovery URLs without fabricating or misclassifying trust pages", () => {
    const out = classifySiteUrls(
      [
        "https://status.hubspot.com",
        "https://trust.hubspot.com",
        "https://developers.hubspot.com/changelog",
        "https://developers.hubspot.com/ai-tools/mcp",
        "https://developers.hubspot.com",
        "https://developers.hubspot.com/changelog?page=2",
        "https://status.hubspot.com/history",
      ],
      "hubspot.com",
    );

    expect(out).toEqual({
      statusPageUrl: "https://status.hubspot.com/",
      changelogUrl: "https://developers.hubspot.com/changelog",
      advisoryPageUrls: [],
      openApiUrl: null,
      developerDocsUrl: "https://developers.hubspot.com/",
      mcpUrl: "https://developers.hubspot.com/ai-tools/mcp",
      sdkDocsUrl: null,
      developerHosts: ["developers.hubspot.com"],
    });
    expect(looksLikeAdvisoryPageUrl("https://trust.hubspot.com", "hubspot.com")).toBe(false);
  });

  it("drops locale duplicates and marketplace listings while capturing Okta-style advisories", () => {
    const out = classifySiteUrls(
      [
        "https://www.okta.com/ja-jp/security-advisories/",
        "https://www.okta.com/de-de/changelog/",
        "https://www.okta.com/integrations/slack/",
        "https://www.okta.com/marketplace/app/",
        "https://trust.okta.com/security-advisories/cve-2026-1234/",
        "https://trust.okta.com/security-advisories/",
        "https://developer.okta.com/docs/reference/openapi-spec/",
        "https://developer.okta.com/openapi.json",
        "https://othervendor.com/security-advisories/",
        "http://trust.okta.com/security-advisories/",
      ],
      "okta.com",
    );

    expect(out.advisoryPageUrls).toEqual([
      "https://trust.okta.com/security-advisories/",
      "https://trust.okta.com/security-advisories/cve-2026-1234/",
    ]);
    expect(out.changelogUrl).toBeNull();
    expect(out.openApiUrl).toBe("https://developer.okta.com/openapi.json");
    expect(
      looksLikeAdvisoryPageUrl("https://trust.okta.com/security-advisories/", "okta.com"),
    ).toBe(true);
  });

  it("caps advisoryPageUrls at 3, prefers canonical shortest paths, and never fabricates on empty input", () => {
    const empty = classifySiteUrls([], "acme.example");
    expect(empty).toEqual({
      statusPageUrl: null,
      changelogUrl: null,
      advisoryPageUrls: [],
      openApiUrl: null,
      developerDocsUrl: null,
      mcpUrl: null,
      sdkDocsUrl: null,
      developerHosts: [],
    });

    const many = classifySiteUrls(
      [
        "https://acme.example/security/advisories/2025/item-1",
        "https://acme.example/security-advisories/",
        "https://acme.example/advisories",
        "https://acme.example/psirt",
        "https://psirt.acme.example/",
        "https://acme.example/blog/security-advisories-recap",
      ],
      "acme.example",
    );
    expect(many.advisoryPageUrls).toEqual([
      "https://acme.example/psirt",
      "https://acme.example/advisories",
      "https://acme.example/security-advisories/",
    ]);
    expect(many.advisoryPageUrls).not.toContain(
      "https://acme.example/blog/security-advisories-recap",
    );
  });

  it("prioritizes HubSpot /changelog and Okta /docs/release-notes on developer/docs hosts ahead of generic releases/whats-new", () => {
    const hubspot = classifySiteUrls(
      [
        "https://www.hubspot.com/whats-new",
        "https://www.hubspot.com/releases",
        "https://developers.hubspot.com/changelog/2026-api-update",
        "https://developers.hubspot.com/changelog",
        "https://developers.hubspot.com/changelog?page=2",
        "https://status.hubspot.com",
      ],
      "hubspot.com",
    );
    expect(hubspot.changelogUrl).toBe("https://developers.hubspot.com/changelog");
    expect(hubspot.statusPageUrl).toBe("https://status.hubspot.com/");

    const okta = classifySiteUrls(
      [
        "https://www.okta.com/releases",
        "https://developer.okta.com/docs/release-notes/2026/",
        "https://developer.okta.com/docs/release-notes/",
        "https://status.okta.com/",
      ],
      "okta.com",
    );
    expect(okta.changelogUrl).toBe("https://developer.okta.com/docs/release-notes/");
    expect(okta.statusPageUrl).toBe("https://status.okta.com/");

    const docsVariant = classifySiteUrls(
      ["https://example.com/whats-new", "https://docs.example.com/release-notes/index.html"],
      "example.com",
    );
    expect(docsVariant.changelogUrl).toBe("https://docs.example.com/release-notes/index.html");

    const docsChangelog = classifySiteUrls(
      ["https://example.com/releases", "https://docs.example.com/changelog"],
      "example.com",
    );
    expect(docsChangelog.changelogUrl).toBe("https://docs.example.com/changelog");
  });

  it("drops advisory leaf-only maps (Atlassian Bitbucket) and ranks index pages above leaves", () => {
    const leafOnly = classifySiteUrls(
      [
        "https://support.atlassian.com/bitbucket-cloud/docs/security-advisory-2016-06-17-password-resets",
      ],
      "atlassian.com",
    );
    expect(
      isAdvisoryLeafUrl(
        "https://support.atlassian.com/bitbucket-cloud/docs/security-advisory-2016-06-17-password-resets",
      ),
    ).toBe(true);
    expect(leafOnly.advisoryPageUrls).toEqual([]);

    const mixed = classifySiteUrls(
      [
        "https://support.atlassian.com/bitbucket-cloud/docs/security-advisory-2016-06-17-password-resets",
        "https://www.atlassian.com/trust/security/advisories",
        "https://www.atlassian.com/trust/security",
      ],
      "atlassian.com",
    );
    expect(mixed.advisoryPageUrls).toEqual([
      "https://www.atlassian.com/trust/security/advisories",
      "https://www.atlassian.com/trust/security",
      "https://support.atlassian.com/bitbucket-cloud/docs/security-advisory-2016-06-17-password-resets",
    ]);
    expect(
      advisoryIndexTier("https://www.atlassian.com/trust/security/advisories", "atlassian.com"),
    ).toBe(0);
    expect(advisoryIndexTier("https://www.atlassian.com/trust/security", "atlassian.com")).toBe(2);
    expect(
      advisoryIndexTier(
        "https://support.atlassian.com/bitbucket-cloud/docs/security-advisory-2016-06-17-password-resets",
        "atlassian.com",
      ),
    ).toBeNull();
  });

  it("ranks Slack /release-notes/* ahead of /whats-new while excluding dated article slugs from primary index rank", () => {
    const urls = [
      "https://slack.com/whats-new",
      "https://slack.com/release-notes/mac",
      "https://slack.com/release-notes/windows",
      "https://mcp.slack.com/",
    ];
    const slack = classifySiteUrls(urls, "slack.com");
    expect(slack.mcpUrl).toBe("https://mcp.slack.com/");
    expect(slack.changelogUrl).toBe("https://slack.com/release-notes/mac");
    expect(rankChangelogCandidates(urls, "slack.com", 3)).toEqual([
      "https://slack.com/release-notes/mac",
      "https://slack.com/release-notes/windows",
      "https://slack.com/whats-new",
    ]);

    const withGeneralIndex = [
      "https://slack.com/whats-new",
      "https://slack.com/release-notes/ios",
      "https://slack.com/release-notes/mac",
      "https://slack.com/release-notes",
    ];
    expect(classifySiteUrls(withGeneralIndex, "slack.com").changelogUrl).toBe(
      "https://slack.com/release-notes",
    );
    expect(rankChangelogCandidates(withGeneralIndex, "slack.com", 3)).toEqual([
      "https://slack.com/release-notes",
      "https://slack.com/release-notes/ios",
      "https://slack.com/release-notes/mac",
    ]);
  });

  it("captures platform.* developer hosts and SDK/CLI documentation pages", () => {
    const out = classifySiteUrls(
      [
        "https://platform.openai.com/",
        "https://platform.openai.com/docs/libraries",
        "https://docs.openai.com/sdks",
        "https://openai.com/blog/new-sdk",
      ],
      "openai.com",
    );
    expect(out.developerDocsUrl).toBe("https://platform.openai.com/");
    expect(out.sdkDocsUrl).toBe("https://docs.openai.com/sdks");
    expect(out.developerHosts).toEqual(["docs.openai.com", "platform.openai.com"]);
  });

  it("rejects community, discuss, forum, and Discourse topic URLs from OpenAPI, MCP, SDK, and developer docs", () => {
    const hf = classifySiteUrls(
      [
        "https://discuss.huggingface.co/t/openapi-key-compromised/55556",
        "https://huggingface.co/forum/mcp",
        "https://huggingface.co/discussions/sdks",
        "https://huggingface.co/t/sdk/99",
        "https://huggingface.co/openapi.json",
      ],
      "huggingface.co",
    );
    expect(hf.openApiUrl).toBe("https://huggingface.co/openapi.json");
    expect(hf.mcpUrl).toBeNull();
    expect(hf.sdkDocsUrl).toBeNull();
    expect(hf.developerDocsUrl).toBeNull();

    const openai = classifySiteUrls(
      [
        "https://community.openai.com/t/openapi-spec/123",
        "https://community.openai.com/t/mcp-server/456",
        "https://forums.openai.com/sdks",
        "https://community.openai.com/developers",
        "https://openai.com/docs/openapi-key-compromised",
      ],
      "openai.com",
    );
    expect(openai.openApiUrl).toBeNull();
    expect(openai.mcpUrl).toBeNull();
    expect(openai.sdkDocsUrl).toBeNull();
    expect(openai.developerDocsUrl).toBeNull();
  });
});

describe("fetchSiteDiscovery", () => {
  it("uses a 25s timeout budget for /web/urls", () => {
    expect(MAP_TIMEOUT_MS).toBe(25_000);
  });

  it("runs two parallel GET /web/urls calls (host roots + filtered paths) and merges classified leads", async () => {
    const seenCalls: Array<{
      urlRegex: string | null;
      excludeUrlRegex: string | null;
      maxLinks: string | null;
    }> = [];
    const fetchMock = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
      const target = new URL(String(url));
      expect(init?.method).toBe("GET");
      expect((init?.headers as Record<string, string>)["Authorization"]).toBe("Bearer test-key");
      expect(target.pathname).toBe("/v1/web/urls");
      expect(target.searchParams.get("domain")).toBe("hubspot.com");
      expect(target.searchParams.get("includeSubdomains")).toBe("true");

      const urlRegex = target.searchParams.get("urlRegex");
      const excludeUrlRegex = target.searchParams.get("excludeUrlRegex");
      const maxLinks = target.searchParams.get("maxLinks");
      seenCalls.push({ urlRegex, excludeUrlRegex, maxLinks });

      if (urlRegex === SITE_DISCOVERY_HOST_ROOTS_URL_REGEX) {
        expect(maxLinks).toBe(String(SITE_DISCOVERY_HOST_ROOTS_MAX_LINKS));
        expect(excludeUrlRegex).toBeNull();
        return new Response(
          JSON.stringify({
            success: true,
            urls: [
              { url: "https://status.hubspot.com" },
              { url: "https://mcp.hubspot.com" },
              { url: "https://developers.hubspot.com" },
            ],
            key_metadata: { credits_consumed: 1 },
          }),
          { status: 200 },
        );
      }

      expect(urlRegex).toBe(SITE_DISCOVERY_URL_REGEX);
      expect(excludeUrlRegex).toBe(SITE_DISCOVERY_EXCLUDE_URL_REGEX);
      expect(maxLinks).toBe(String(SITE_DISCOVERY_MAX_LINKS));
      return new Response(
        JSON.stringify({
          success: true,
          urls: [{ url: "https://developers.hubspot.com/changelog" }],
          key_metadata: { credits_consumed: 1 },
        }),
        { status: 200 },
      );
    });
    vi.stubGlobal("fetch", fetchMock);

    const res = await fetchSiteDiscovery(
      "hubspot.com",
      "test-key",
      Date.parse("2026-12-16T12:00:00Z"),
    );
    expect(seenCalls).toHaveLength(2);
    expect(res.ok).toBe(true);
    expect(res.quota).toBe(false);
    expect(res.summary).toEqual({
      mappedAt: "2026-12-16T12:00:00.000Z",
      statusPageUrl: "https://status.hubspot.com/",
      changelogUrl: "https://developers.hubspot.com/changelog",
      advisoryPageUrl: null,
      openApiUrl: null,
      developerDocsUrl: "https://developers.hubspot.com/",
      mcpUrl: "https://mcp.hubspot.com/",
      sdkDocsUrl: null,
      creditsUsed: 2,
    });
    expect(res.changelogUrls).toEqual(["https://developers.hubspot.com/changelog"]);

    // Also verifies non-null sdkDocsUrl is stored in the discovery summary.
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string | URL | Request) => {
        const target = new URL(String(url));
        if (target.searchParams.get("urlRegex") === SITE_DISCOVERY_HOST_ROOTS_URL_REGEX) {
          return new Response(
            JSON.stringify({
              urls: [{ url: "https://docs.example.com/" }],
              key_metadata: { credits_consumed: 1 },
            }),
            { status: 200 },
          );
        }
        return new Response(
          JSON.stringify({
            urls: [{ url: "https://docs.example.com/sdks/" }],
            key_metadata: { credits_consumed: 1 },
          }),
          { status: 200 },
        );
      }),
    );
    const withSdk = await fetchSiteDiscovery(
      "example.com",
      "test-key",
      Date.parse("2026-12-16T12:00:00Z"),
    );
    expect(withSdk.summary?.sdkDocsUrl).toBe("https://docs.example.com/sdks/");
  });

  it("flags 402/429 as quota and degrades neutrally on errors/timeouts without logging the API key", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response("rate limit", { status: 429 })),
    );
    const quota = await fetchSiteDiscovery("acme.test", "secret-api-key-value");
    expect(quota).toEqual({
      ok: false,
      quota: true,
      status: 429,
      discovery: null,
      summary: null,
      changelogUrls: [],
    });

    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(JSON.stringify({ data: [] }), { status: 200 })),
    );
    const malformed = await fetchSiteDiscovery("acme.test", "secret-api-key-value");
    expect(malformed).toEqual({
      ok: false,
      quota: false,
      status: 200,
      discovery: null,
      summary: null,
      changelogUrls: [],
    });

    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        const err = new Error("timed out");
        err.name = "TimeoutError";
        throw err;
      }),
    );
    const failed = await fetchSiteDiscovery("acme.test", "secret-api-key-value");
    expect(failed).toEqual({
      ok: false,
      quota: false,
      status: 0,
      discovery: null,
      summary: null,
      changelogUrls: [],
    });
    expect(warn).toHaveBeenCalled();
    expect(warn.mock.calls.flat().join(" ")).toContain("timeout");
    expect(warn.mock.calls.flat().join(" ")).not.toContain("secret-api-key-value");
  });
});
