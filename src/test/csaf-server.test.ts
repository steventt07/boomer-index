import { afterEach, describe, expect, it, vi } from "vitest";
import { fetchCsaf } from "../lib/csaf.server";

const NOW = Date.UTC(2026, 11, 5);
const LISTER = "https://wid.cert-bund.de/.well-known/csaf-aggregator/aggregator.json";
const jsonResponse = (value: unknown) => new Response(JSON.stringify(value), { headers: { "Content-Type": "application/json" } });

function vendorFetch(domain: string) {
  const base = `https://${domain}`;
  return vi.fn(async (input: string | URL | Request) => {
    const url = String(input);
    if (url === `${base}/.well-known/csaf/provider-metadata.json`) {
      return jsonResponse({ metadata_version: "2.0", publisher: { name: "Vendor PSIRT" }, distributions: [{ directory_url: `${base}/csaf/` }] });
    }
    if (url === `${base}/csaf/changes.csv`) return new Response([
      '"2026/A1.json","2026-06-10T00:00:00Z"',
      '"2026/A2.json","2026-06-20T00:00:00Z"',
      '"https://other.example/2026/E.json","2026-07-01T00:00:00Z"',
    ].join("\n"));
    if (url === `${base}/csaf/2026/A1.json` || url === `${base}/csaf/2026/A2.json`) {
      const first = url.endsWith("A1.json");
      return jsonResponse({
        document: { tracking: { id: first ? "A1" : "A2", initial_release_date: first ? "2026-06-10T00:00:00Z" : "2026-06-20T00:00:00Z" } },
        vulnerabilities: [{ cve: first ? "CVE-2026-1001" : "CVE-2026-1002", product_status: { fixed: ["p1"] } }],
      });
    }
    if (url === "https://cveawg.mitre.org/api/cve/CVE-2026-1001") return jsonResponse({ cveMetadata: { datePublished: "2026-05-01T00:00:00Z" } });
    if (url === "https://cveawg.mitre.org/api/cve/CVE-2026-1002") return jsonResponse({ cveMetadata: { datePublished: "2026-06-25T00:00:00Z" } });
    throw new Error(`Unexpected fetch: ${url}`);
  });
}

afterEach(() => vi.unstubAllGlobals());

describe("CSAF network reader", () => {
  it("returns null for HTML/404 discovery and requests only the domain, www domain, and BSI lister", async () => {
    const domain = "csaf-unavailable.example";
    const allowed = [
      `https://${domain}/.well-known/csaf/provider-metadata.json`,
      `https://www.${domain}/.well-known/csaf/provider-metadata.json`,
      LISTER,
    ];
    const mock = vi.fn(async (input: string | URL | Request) => {
      const url = String(input);
      if (url === allowed[0]) return new Response("<html>not CSAF</html>");
      if (url === allowed[1]) return new Response("Not found", { status: 404 });
      return jsonResponse({ csaf_providers: [] });
    });
    vi.stubGlobal("fetch", mock);
    expect(await fetchCsaf(domain, NOW)).toBeNull();
    expect(mock.mock.calls.map(([input]) => String(input))).toEqual(allowed);
  });

  it("reads linked advisories and CVE.org dates, keeping summary URLs on the provider origin", async () => {
    const domain = "csaf-directory.example";
    const mock = vendorFetch(domain);
    vi.stubGlobal("fetch", mock);
    const result = await fetchCsaf(domain, NOW);
    expect(result?.fixes.map((fix) => [fix.id, fix.daysToFix])).toEqual([["CVE-2026-1001", 40], ["CVE-2026-1002", 0]]);
    expect(result?.summary).toEqual({
      providerUrl: `https://${domain}/.well-known/csaf/provider-metadata.json`,
      publisher: "Vendor PSIRT",
      advisoriesRead: 2,
      datedFixes: 2,
      advisoryUrls: [`https://${domain}/csaf/2026/A1.json`, `https://${domain}/csaf/2026/A2.json`],
    });
    expect(mock).toHaveBeenCalledTimes(6);
    expect(mock.mock.calls.some(([input]) => new URL(String(input)).hostname === "other.example")).toBe(false);
  });

  it("makes zero new fetches on a second cached call", async () => {
    const domain = "csaf-cached.example";
    const mock = vendorFetch(domain);
    vi.stubGlobal("fetch", mock);
    const first = await fetchCsaf(domain, NOW);
    expect(first?.fixes).toHaveLength(2);
    mock.mockClear();
    expect(await fetchCsaf(domain, NOW)).toEqual(first);
    expect(mock).not.toHaveBeenCalled();
  });

  it("rejects oversized responses by streamed bytes even without content-length header", async () => {
    const domain = "csaf-oversized.example";
    const oversized = new ReadableStream({
      start(controller) {
        controller.enqueue(new Uint8Array(3_000_001).fill(120));
        controller.close();
      },
    });
    const mock = vi.fn(async (input: string | URL | Request) => {
      const url = String(input);
      if (url === `https://${domain}/.well-known/csaf/provider-metadata.json`) return new Response(oversized);
      if (url === `https://www.${domain}/.well-known/csaf/provider-metadata.json`) return new Response("Not found", { status: 404 });
      return jsonResponse({ csaf_providers: [] });
    });
    vi.stubGlobal("fetch", mock);
    expect(await fetchCsaf(domain, NOW)).toBeNull();
  });
});