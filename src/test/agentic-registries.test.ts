import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  buildLlmsTxtCandidateHosts,
  extractHomepageDeveloperHosts,
  isOfficialSdkOrCliUrl,
  isValidLlmsTxtBody,
  parseApisGuru,
  parseIsAgenticReport,
  parseManufactCatalogForDomain,
  parseMcpRegistryForDomain,
  reverseDomainPrefix,
} from "@/lib/agentic-registries";

const NOW = Date.parse("2026-12-03T00:00:00Z");

beforeEach(() => {
  vi.resetModules();
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("parseApisGuru", () => {
  it("prefers the preferred version, indexes exact provider domains, and maps subdomains without overwriting exact keys", () => {
    const map = parseApisGuru({
      "example.com": {
        preferred: "v2",
        versions: {
          v1: { swaggerUrl: "https://example.com/v1/openapi.json" },
          v2: {
            swaggerUrl: "https://api.apis.guru/v2/specs/example.com/v2/openapi.json",
            info: { "x-origin": [{ url: "https://developers.example.com" }] },
          },
        },
      },
      "api.acme.com:payments": {
        preferred: "1.0",
        versions: {
          "1.0": {
            swaggerYamlUrl: "https://acme.com/payments.yaml",
            externalDocs: { url: "https://docs.acme.com/payments" },
          },
        },
      },
      "api.example.com": {
        preferred: "1.0",
        versions: {
          "1.0": { swaggerUrl: "https://api.example.com/override.json" },
        },
      },
    });

    expect(map.get("example.com")).toEqual({
      apiUrl: "https://developers.example.com/",
      specUrl: "https://api.apis.guru/v2/specs/example.com/v2/openapi.json",
    });
    expect(map.get("acme.com")).toEqual({
      apiUrl: "https://docs.acme.com/payments",
      specUrl: "https://acme.com/payments.yaml",
    });
  });
});

describe("reverseDomainPrefix and parseMcpRegistryForDomain", () => {
  it("normalizes www and trailing dots before reversing domain labels", () => {
    expect(reverseDomainPrefix("www.api.linear.app.")).toBe("app.linear.api");
    expect(reverseDomainPrefix("okta.com")).toBe("com.okta");
  });

  it("matches verified reverse-DNS names, owned website/remotes hosts, and blocks GitHub impersonation", () => {
    const registry = {
      servers: [
        {
          server: {
            name: "com.example/mcp-server",
            websiteUrl: "https://docs.example.com/mcp",
          },
        },
        {
          server: {
            name: "io.github.randomuser/cool-mcp",
            websiteUrl: "https://github.com/randomuser/cool-mcp",
          },
        },
        {
          server: {
            name: "community/acme-wrapper",
            remotes: [{ url: "https://mcp.acme.com/sse" }],
          },
        },
        {
          server: {
            name: "random/other-tool",
            websiteUrl: "http://other.org/mcp",
          },
        },
        {
          server: {
            name: "net.httpfallback/mcp",
            websiteUrl: "http://httpfallback.net/mcp",
          },
        },
      ],
    };

    expect(parseMcpRegistryForDomain(registry, "example.com")).toEqual({
      mcpServerUrl: "https://docs.example.com/mcp",
      mcpServerName: "com.example/mcp-server",
    });
    expect(parseMcpRegistryForDomain(registry, "acme.com")).toEqual({
      mcpServerUrl: "https://mcp.acme.com/sse",
      mcpServerName: "community/acme-wrapper",
    });
    expect(parseMcpRegistryForDomain(registry, "github.com")).toBeNull();
    expect(parseMcpRegistryForDomain(registry, "other.org")).toBeNull();
    expect(parseMcpRegistryForDomain(registry, "httpfallback.net")).toEqual({
      mcpServerUrl: "https://registry.modelcontextprotocol.io/v0/servers?search=httpfallback.net",
      mcpServerName: "net.httpfallback/mcp",
    });
  });
});

describe("fetchAgenticOfficialRecords", () => {
  it("combines APIs.guru and MCP Registry results, caches both, and stays neutral on partial failures", async () => {
    const fetchMock = vi.fn(async (url: string | URL | Request) => {
      const target = String(url);
      if (target.startsWith("https://api.apis.guru/")) {
        return new Response(
          JSON.stringify({
            "example.com": {
              preferred: "1.0",
              versions: {
                "1.0": {
                  swaggerUrl: "https://api.apis.guru/v2/specs/example.com/1.0/openapi.json",
                  externalDocs: { url: "https://developer.example.com" },
                },
              },
            },
          }),
          { status: 200 },
        );
      }
      if (target.includes("search=example.com")) {
        return new Response(
          JSON.stringify({
            servers: [
              { server: { name: "com.example/mcp", websiteUrl: "https://mcp.example.com" } },
            ],
          }),
          { status: 200 },
        );
      }
      if (target.startsWith("https://is-agentic.com/api/v1/report")) {
        if (target.includes("example.com") && !target.includes("failing.example")) {
          return new Response(
            JSON.stringify({
              display_target: "example.com",
              report_url: "https://is-agentic.com/scan/example.com",
              score: 78,
              score_label: "Mostly ready",
              scanned_at: "2026-12-09T20:00:00Z",
            }),
            { status: 200 },
          );
        }
        return new Response(JSON.stringify({ detail: "Not found" }), { status: 404 });
      }
      if (target.startsWith("https://cloud.manufact.com/api/v1/public/catalog/search")) {
        if (target.includes("q=example")) {
          return new Response(
            JSON.stringify({
              items: [
                {
                  slug: "example-mcp",
                  name: "Example MCP",
                  url: "https://mcp.example.com/sse",
                  score: 84,
                  curated: true,
                },
              ],
            }),
            { status: 200 },
          );
        }
        return new Response("upstream down", { status: 503 });
      }
      if (target.startsWith("https://example.com/llms.txt")) {
        return new Response("# Example\n\n- [API Docs](https://docs.example.com/api)\n", {
          status: 200,
          headers: { "content-type": "text/plain; charset=utf-8" },
        });
      }
      if (target.startsWith("https://failing.example/llms.txt")) {
        return new Response("Forbidden", { status: 403 });
      }
      if (
        target.startsWith("https://docs.failing.example/llms.txt") ||
        target.startsWith("https://developers.failing.example/llms.txt") ||
        target.startsWith("https://www.failing.example/llms.txt") ||
        target.startsWith("https://platform.failing.example/llms.txt") ||
        target.startsWith("https://developer.failing.example/llms.txt") ||
        target.startsWith("https://api.failing.example/llms.txt")
      ) {
        return new Response("Forbidden", { status: 403 });
      }
      if (target.includes("search=failing.example")) {
        return new Response("upstream down", { status: 503 });
      }
      return new Response(JSON.stringify({ servers: [] }), { status: 200 });
    });
    vi.stubGlobal("fetch", fetchMock);

    const { fetchAgenticOfficialRecords } = await import("@/lib/agentic-registries.server");
    const hit = await fetchAgenticOfficialRecords("www.example.com", NOW);
    expect(hit).toEqual({
      publicApiUrl: "https://developer.example.com/",
      openApiUrl: "https://api.apis.guru/v2/specs/example.com/1.0/openapi.json",
      mcpServerUrl: "https://mcp.example.com/",
      mcpServerName: "com.example/mcp",
      llmsTxtUrl: "https://example.com/llms.txt",
      llmsTxtSourceLabel: "llms.txt",
      isAgentic: {
        score: 78,
        scoreLabel: "Mostly ready",
        reportUrl: "https://is-agentic.com/scan/example.com",
        scannedAt: "2026-12-09T20:00:00Z",
        scannedHost: "example.com",
      },
      manufactMcp: {
        name: "Example MCP",
        slug: "example-mcp",
        serverUrl: "https://mcp.example.com/sse",
        catalogUrl: "https://manufact.com/mcp-catalog/example-mcp",
        score: 84,
        curated: true,
      },
      checks: {
        publicApi: {
          status: "found",
          checkedUrl: "https://developer.example.com/",
          sourceLabel: "APIs.guru",
        },
        openApi: {
          status: "found",
          checkedUrl: "https://api.apis.guru/v2/specs/example.com/1.0/openapi.json",
          sourceLabel: "APIs.guru",
        },
        mcp: {
          status: "found",
          checkedUrl: "https://mcp.example.com/",
          sourceLabel: "MCP Registry",
        },
        llmsTxt: {
          status: "found",
          checkedUrl: "https://example.com/llms.txt",
          sourceLabel: "llms.txt",
        },
        isAgentic: {
          status: "found",
          checkedUrl: "https://is-agentic.com/scan/example.com",
          sourceLabel: "Is Agentic",
        },
      },
    });
    expect(fetchMock).toHaveBeenCalledTimes(5);

    // Within 6h MCP/Is Agentic/Manufact/llms.txt & 24h APIs.guru windows -> served completely from caches.
    expect(await fetchAgenticOfficialRecords("example.com", NOW + 60_000)).toEqual(hit);
    expect(fetchMock).toHaveBeenCalledTimes(5);

    // Failing MCP/Manufact/llms.txt mark unknown; APIs.guru absence leaves publicApi unknown & openApi not_found; Is Agentic 404 marks not_found.
    const failing = await fetchAgenticOfficialRecords("failing.example", NOW + 60_000);
    expect(failing?.checks?.mcp?.status).toBe("unknown");
    expect(failing?.checks?.llmsTxt?.status).toBe("unknown");
    expect(failing?.checks?.publicApi?.status).toBe("unknown");
    expect(failing?.checks?.publicApi?.checkedUrl).toBeNull();
    expect(failing?.checks?.openApi?.status).toBe("not_found");
    expect(failing?.checks?.isAgentic?.status).toBe("not_found");
  });
});

describe("parseIsAgenticReport and parseManufactCatalogForDomain", () => {
  it("validates matching target domains on Is Agentic and ignores { data: [] } stubs", () => {
    expect(parseIsAgenticReport({ data: [] }, "stripe.com")).toBeNull();
    expect(
      parseIsAgenticReport(
        {
          target: "https://other.com",
          display_target: "other.com",
          report_url: "https://is-agentic.com/scan/other.com",
          score: 80,
          score_label: "Strong",
        },
        "stripe.com",
      ),
    ).toBeNull();

    expect(
      parseIsAgenticReport(
        {
          target: "https://stripe.com",
          display_target: "stripe.com",
          report_url: "https://is-agentic.com/scan/stripe.com",
          score: 71,
          score_label: "Ready with a few material gaps",
          scanned_at: "2026-12-09T22:35:37.428Z",
        },
        "stripe.com",
      ),
    ).toEqual({
      score: 71,
      scoreLabel: "Ready with a few material gaps",
      reportUrl: "https://is-agentic.com/scan/stripe.com",
      scannedAt: "2026-12-09T22:35:37.428Z",
      scannedHost: "stripe.com",
    });
  });

  it("matches domain-owned Manufact servers and rejects trycloudflare/shared tunnels", () => {
    expect(parseManufactCatalogForDomain({ data: [] }, "stripe.com")).toBeNull();
    expect(
      parseManufactCatalogForDomain(
        {
          items: [
            {
              slug: "cloudflare-tunnel-spoof",
              name: "Random Tunnel",
              url: "https://foo.trycloudflare.com/mcp",
              score: 95,
              curated: true,
            },
            {
              slug: "third-party-stripe",
              name: "Community Stripe",
              url: "https://run.mcp-use.com/stripe",
              score: 99,
              curated: false,
            },
          ],
        },
        "cloudflare.com",
      ),
    ).toBeNull();

    expect(
      parseManufactCatalogForDomain(
        {
          items: [
            {
              slug: "stripe",
              name: "stripe-mcp",
              url: "https://mcp.stripe.com/",
              score: 71,
              curated: true,
            },
          ],
        },
        "stripe.com",
      ),
    ).toEqual({
      name: "stripe-mcp",
      slug: "stripe",
      serverUrl: "https://mcp.stripe.com/",
      catalogUrl: "https://manufact.com/mcp-catalog/stripe",
      score: 71,
      curated: true,
    });
  });

  it("matches HubSpot mcp.hubspot.com by repository URL, dot/slash reverse-DNS, and reverse-DNS search fallback", async () => {
    expect(
      parseMcpRegistryForDomain(
        {
          servers: [
            {
              server: {
                name: "com.hubspot.developers/crm-mcp",
                repository: { url: "https://mcp.hubspot.com/crm", source: "web" },
              },
            },
          ],
        },
        "hubspot.com",
      ),
    ).toEqual({
      mcpServerUrl: "https://mcp.hubspot.com/crm",
      mcpServerName: "com.hubspot.developers/crm-mcp",
    });

    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string | URL | Request) => {
        const target = String(url);
        if (target.includes("search=hubspot.com")) {
          return new Response(JSON.stringify({ servers: [] }), { status: 200 });
        }
        if (target.includes("search=com.hubspot")) {
          return new Response(
            JSON.stringify({
              servers: [
                {
                  server: {
                    name: "com.hubspot/mcp",
                    websiteUrl: "https://mcp.hubspot.com/",
                  },
                },
              ],
            }),
            { status: 200 },
          );
        }
        return new Response(JSON.stringify({ data: [] }), { status: 200 });
      }),
    );
    const { fetchAgenticOfficialRecords } = await import("@/lib/agentic-registries.server");
    const hit = await fetchAgenticOfficialRecords("hubspot.com", NOW);
    expect(hit).toMatchObject({
      mcpServerUrl: "https://mcp.hubspot.com/",
      mcpServerName: "com.hubspot/mcp",
    });
  });
});

describe("llms.txt, official SDK/CLI validation, and developer-host Is Agentic", () => {
  it("validates llms.txt bodies, extracts homepage dev hosts, and restricts official SDK/CLI URLs", () => {
    expect(isValidLlmsTxtBody("# Acme\n\n- [Docs](https://docs.acme.com)", "text/plain")).toBe(
      true,
    );
    expect(isValidLlmsTxtBody("- [API](https://acme.com/api)", "text/markdown")).toBe(true);
    expect(
      isValidLlmsTxtBody("<!doctype html><html><body>Not found</body></html>", "text/html"),
    ).toBe(false);
    expect(isValidLlmsTxtBody("# 404 Not Found\n", "text/plain")).toBe(false);
    expect(isValidLlmsTxtBody('{"error":"missing"}', "application/json")).toBe(false);

    const hosts = extractHomepageDeveloperHosts(
      '<a href="https://docs.acme.com/">Docs</a><a href="https://blog.acme.com/">Blog</a><a href="https://platform.acme.com/api">Platform</a><a href="https://docs.other.com/">Other</a>',
      "acme.com",
    );
    expect(hosts).toEqual(["docs.acme.com", "platform.acme.com"]);
    expect(buildLlmsTxtCandidateHosts("acme.com", hosts).slice(0, 4)).toEqual([
      "acme.com",
      "docs.acme.com",
      "platform.acme.com",
      "developers.acme.com",
    ]);

    expect(
      isOfficialSdkOrCliUrl("https://github.com/acme/acme-sdk", {
        domain: "acme.com",
        githubOrg: "acme",
      }),
    ).toBe(true);
    expect(
      isOfficialSdkOrCliUrl("https://github.com/thirdparty/acme-sdk", {
        domain: "acme.com",
        githubOrg: "acme",
      }),
    ).toBe(false);
    expect(isOfficialSdkOrCliUrl("https://docs.acme.com/sdks", { domain: "acme.com" })).toBe(true);
    expect(
      isOfficialSdkOrCliUrl("https://www.npmjs.com/package/@acme/sdk", { domain: "acme.com" }),
    ).toBe(true);
    expect(
      isOfficialSdkOrCliUrl("https://www.npmjs.com/package/@acme/unofficial-sdk", {
        domain: "acme.com",
      }),
    ).toBe(false);
    expect(
      isOfficialSdkOrCliUrl("https://pypi.org/project/acme-sdk/", { domain: "acme.com" }),
    ).toBe(true);
    expect(
      isOfficialSdkOrCliUrl("https://pypi.org/project/random-wrapper/", { domain: "acme.com" }),
    ).toBe(false);
  });

  it("handles apex hit, docs.<domain> hit, foreign redirect rejection (cursor -> docs.grok.com), HTML body, 403 unknown, and 6-request cap", async () => {
    const { clearAgenticCachesForTest, fetchLlmsTxtForDomain, MAX_LLMS_TXT_REQUESTS } =
      await import("@/lib/agentic-registries.server");

    // 1. Apex hit
    clearAgenticCachesForTest();
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string | URL | Request) => {
        if (String(url) === "https://alpha.example/llms.txt") {
          return new Response("# Alpha\n> Summary\n- [Docs](https://alpha.example/docs)\n", {
            status: 200,
            headers: { "content-type": "text/plain" },
          });
        }
        return new Response("Not found", { status: 404 });
      }),
    );
    expect(await fetchLlmsTxtForDomain("alpha.example", { now: NOW })).toEqual({
      url: "https://alpha.example/llms.txt",
      host: "alpha.example",
      check: {
        status: "found",
        checkedUrl: "https://alpha.example/llms.txt",
        sourceLabel: "llms.txt",
      },
    });

    // 2. Found only on docs.<domain>
    clearAgenticCachesForTest();
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string | URL | Request) => {
        const target = String(url);
        if (target === "https://docs.beta.example/llms.txt") {
          return new Response("# Beta Docs\n- [API](https://docs.beta.example/api)\n", {
            status: 200,
            headers: { "content-type": "text/markdown" },
          });
        }
        return new Response("Not found", { status: 404 });
      }),
    );
    expect(
      await fetchLlmsTxtForDomain("beta.example", {
        developerHosts: ["docs.beta.example"],
        now: NOW,
      }),
    ).toEqual({
      url: "https://docs.beta.example/llms.txt",
      host: "docs.beta.example",
      check: {
        status: "found",
        checkedUrl: "https://docs.beta.example/llms.txt",
        sourceLabel: "llms.txt",
      },
    });

    // 3. Foreign redirect (cursor.com -> docs.grok.com) is rejected and noted, never fetched
    clearAgenticCachesForTest();
    const cursorFetch = vi.fn(async (url: string | URL | Request) => {
      const target = String(url);
      if (target === "https://cursor.com/llms.txt") {
        return new Response(null, {
          status: 302,
          headers: { location: "https://docs.grok.com/llms.txt" },
        });
      }
      return new Response("Not found", { status: 404 });
    });
    vi.stubGlobal("fetch", cursorFetch);
    const cursorRes = await fetchLlmsTxtForDomain("cursor.com", { now: NOW });
    expect(cursorRes).toEqual({
      url: null,
      host: null,
      check: {
        status: "not_found",
        checkedUrl: "https://cursor.com/llms.txt",
        note: "Redirected to external host docs.grok.com (not counted)",
      },
    });
    expect(cursorFetch.mock.calls.length).toBeLessThanOrEqual(MAX_LLMS_TXT_REQUESTS);
    expect(cursorFetch.mock.calls.some(([u]) => String(u).includes("docs.grok.com"))).toBe(false);

    // 4. HTML error page returned with HTTP 200 => not_found
    clearAgenticCachesForTest();
    vi.stubGlobal(
      "fetch",
      vi.fn(
        async () =>
          new Response("<!doctype html><html><title>Oops</title><body>404</body></html>", {
            status: 200,
            headers: { "content-type": "text/html" },
          }),
      ),
    );
    expect((await fetchLlmsTxtForDomain("html.example", { now: NOW })).check.status).toBe(
      "not_found",
    );

    // 5. HTTP 403 => unknown (never not_found)
    clearAgenticCachesForTest();
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response("Blocked", { status: 403 })),
    );
    expect(await fetchLlmsTxtForDomain("blocked.example", { now: NOW })).toMatchObject({
      url: null,
      check: { status: "unknown", note: "HTTP 403" },
    });
  });

  it("picks a better developer-host Is Agentic report when the apex scan is weak (<70) and labels scannedHost", async () => {
    const { clearAgenticCachesForTest, fetchAgenticOfficialRecords } =
      await import("@/lib/agentic-registries.server");
    clearAgenticCachesForTest();
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string | URL | Request) => {
        const target = String(url);
        if (target.includes("is-agentic.com") && target.includes("platform.lab.example")) {
          return new Response(
            JSON.stringify({
              display_target: "platform.lab.example",
              report_url: "https://is-agentic.com/scan/platform.lab.example",
              score: 82,
              score_label: "Strong",
              scanned_at: "2026-12-18T00:00:00Z",
            }),
            { status: 200 },
          );
        }
        if (target.includes("is-agentic.com") && target.includes("lab.example")) {
          return new Response(
            JSON.stringify({
              display_target: "lab.example",
              report_url: "https://is-agentic.com/scan/lab.example",
              score: 48,
              score_label: "Weak",
              scanned_at: "2026-12-18T00:00:00Z",
            }),
            { status: 200 },
          );
        }
        return new Response("Not found", { status: 404 });
      }),
    );

    const records = await fetchAgenticOfficialRecords("lab.example", NOW, {
      developerHosts: ["platform.lab.example"],
    });
    expect(records?.isAgentic).toMatchObject({
      score: 82,
      scannedHost: "platform.lab.example",
      reportUrl: "https://is-agentic.com/scan/platform.lab.example",
    });
    expect(records?.checks?.isAgentic).toMatchObject({
      status: "found",
      note: "Scanned platform.lab.example",
    });
  });

  it("finds docs.gitlab.com/llms.txt despite developer.gitlab.com redirecting to docs.gitlab.com/api/", async () => {
    const { clearAgenticCachesForTest, fetchLlmsTxtForDomain } =
      await import("@/lib/agentic-registries.server");
    clearAgenticCachesForTest();
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string | URL | Request) => {
        const target = String(url);
        if (target === "https://developer.gitlab.com/llms.txt") {
          return new Response(null, {
            status: 301,
            headers: { location: "https://docs.gitlab.com/api/" },
          });
        }
        if (target === "https://docs.gitlab.com/api/") {
          return new Response("<!doctype html><html><body>API docs</body></html>", {
            status: 200,
            headers: { "content-type": "text/html" },
          });
        }
        if (target === "https://docs.gitlab.com/llms.txt") {
          return new Response("# GitLab Documentation\n\n- [API](https://docs.gitlab.com/api/)\n", {
            status: 200,
            headers: { "content-type": "text/plain; charset=utf-8" },
          });
        }
        return new Response("Not found", { status: 404 });
      }),
    );

    const res = await fetchLlmsTxtForDomain("gitlab.com", {
      developerHosts: ["developer.gitlab.com", "docs.gitlab.com"],
      now: NOW,
    });
    expect(res).toEqual({
      url: "https://docs.gitlab.com/llms.txt",
      host: "docs.gitlab.com",
      check: {
        status: "found",
        checkedUrl: "https://docs.gitlab.com/llms.txt",
        sourceLabel: "llms.txt",
      },
    });
  });

  it("resolves verified company aliases for Anthropic and Slack while still blocking cursor -> docs.grok.com", async () => {
    const { clearAgenticCachesForTest, fetchLlmsTxtForDomain } =
      await import("@/lib/agentic-registries.server");

    // Anthropic: docs.anthropic.com/llms.txt -> 301 platform.claude.com/docs/llms.txt
    clearAgenticCachesForTest();
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string | URL | Request) => {
        const target = String(url);
        if (target === "https://docs.anthropic.com/llms.txt") {
          return new Response(null, {
            status: 301,
            headers: { location: "https://platform.claude.com/docs/llms.txt" },
          });
        }
        if (target === "https://platform.claude.com/docs/llms.txt") {
          return new Response(
            "# Anthropic Developer Documentation\n\n- [API](https://platform.claude.com/docs)\n",
            { status: 200, headers: { "content-type": "text/plain; charset=utf-8" } },
          );
        }
        return new Response("Not found", { status: 404 });
      }),
    );
    expect(
      await fetchLlmsTxtForDomain("anthropic.com", {
        developerHosts: ["docs.anthropic.com"],
        now: NOW,
      }),
    ).toEqual({
      url: "https://platform.claude.com/docs/llms.txt",
      host: "platform.claude.com",
      check: {
        status: "found",
        checkedUrl: "https://platform.claude.com/docs/llms.txt",
        sourceLabel: "llms.txt",
      },
    });

    // Anthropic SDK/CLI alias checks
    expect(
      isOfficialSdkOrCliUrl("https://github.com/anthropics/anthropic-sdk-typescript", {
        domain: "anthropic.com",
      }),
    ).toBe(true);
    expect(
      isOfficialSdkOrCliUrl("https://www.npmjs.com/package/@anthropic-ai/sdk", {
        domain: "anthropic.com",
      }),
    ).toBe(true);
    expect(
      isOfficialSdkOrCliUrl("https://www.npmjs.com/package/@anthropic-ai/unofficial-sdk", {
        domain: "anthropic.com",
      }),
    ).toBe(false);
    expect(
      isOfficialSdkOrCliUrl("https://platform.claude.com/docs/en/api/client-sdks", {
        domain: "anthropic.com",
      }),
    ).toBe(true);
    expect(
      isOfficialSdkOrCliUrl("https://github.com/thirdparty/anthropic-sdk-typescript", {
        domain: "anthropic.com",
      }),
    ).toBe(false);

    // Slack SDK & docs.slack.dev alias checks
    expect(
      isOfficialSdkOrCliUrl("https://github.com/slackapi/node-slack-sdk", {
        domain: "slack.com",
      }),
    ).toBe(true);
    expect(
      isOfficialSdkOrCliUrl("https://docs.slack.dev/tools/node-slack-sdk/", {
        domain: "slack.com",
      }),
    ).toBe(true);
    expect(
      isOfficialSdkOrCliUrl("https://www.npmjs.com/package/@slack/web-api", {
        domain: "slack.com",
      }),
    ).toBe(true);

    // x.ai owns docs.grok.com; cursor.com does NOT.
    clearAgenticCachesForTest();
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string | URL | Request) => {
        const target = String(url);
        if (target === "https://docs.x.ai/llms.txt") {
          return new Response(null, {
            status: 301,
            headers: { location: "https://docs.grok.com/llms.txt" },
          });
        }
        if (target === "https://docs.grok.com/llms.txt") {
          return new Response("# xAI Docs\n\n- [API](https://docs.grok.com)\n", {
            status: 200,
            headers: { "content-type": "text/plain" },
          });
        }
        return new Response("Not found", { status: 404 });
      }),
    );
    expect(
      await fetchLlmsTxtForDomain("x.ai", { developerHosts: ["docs.x.ai"], now: NOW }),
    ).toMatchObject({
      url: "https://docs.grok.com/llms.txt",
      host: "docs.grok.com",
      check: { status: "found" },
    });
  });

  it("leaves both publicApi and openApi unknown when APIs.guru fetch fails", async () => {
    const { clearAgenticCachesForTest, fetchAgenticOfficialRecords } =
      await import("@/lib/agentic-registries.server");
    clearAgenticCachesForTest();
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string | URL | Request) => {
        const target = String(url);
        if (target.startsWith("https://api.apis.guru/")) {
          return new Response("Service unavailable", { status: 503 });
        }
        return new Response("Not found", { status: 404 });
      }),
    );
    const res = await fetchAgenticOfficialRecords("down.example", NOW);
    expect(res?.checks?.publicApi?.status).toBe("unknown");
    expect(res?.checks?.openApi?.status).toBe("unknown");
  });
});
