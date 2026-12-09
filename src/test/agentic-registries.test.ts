import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  parseApisGuru,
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
    });
    expect(fetchMock).toHaveBeenCalledTimes(2);

    // Within 6h MCP / 24h APIs.guru windows -> served completely from caches.
    expect(await fetchAgenticOfficialRecords("example.com", NOW + 60_000)).toEqual(hit);
    expect(fetchMock).toHaveBeenCalledTimes(2);

    // Unknown domain with failing MCP returns null cleanly without throwing.
    expect(await fetchAgenticOfficialRecords("failing.example", NOW + 60_000)).toBeNull();
  });
});
