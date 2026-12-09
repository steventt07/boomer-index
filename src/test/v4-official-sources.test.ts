import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { extractStockTicker, parseMitreCnas, parseSecTickers } from "@/lib/official-records";

const NOW = Date.parse("2026-12-03T00:00:00Z");

beforeEach(() => {
  vi.doUnmock("@/lib/csaf.server");
  vi.doUnmock("@/lib/cisa.server");
  vi.resetModules();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("extractStockTicker", () => {
  it("normalizes exchange-prefixed strings and object ticker/symbol fields while rejecting invalid inputs", () => {
    expect(extractStockTicker("NASDAQ:OKTA")).toBe("OKTA");
    expect(extractStockTicker("nyse: ibm")).toBe("IBM");
    expect(extractStockTicker({ ticker: "nvda" })).toBe("NVDA");
    expect(extractStockTicker({ symbol: "msft" })).toBe("MSFT");
    expect(extractStockTicker({ stock: "brk.b" })).toBe("BRK.B");
    expect(extractStockTicker("")).toBeNull();
    expect(extractStockTicker({ ticker: "bad ticker!" })).toBeNull();
    expect(extractStockTicker(null)).toBeNull();
  });
});

describe("parseSecTickers", () => {
  it("maps unambiguous uppercase tickers to integer CIKs and drops duplicate tickers", () => {
    const map = parseSecTickers({
      "0": { cik_str: 1660134, ticker: "okta", title: "Okta, Inc." },
      "1": { cik_str: 1001, ticker: "DUP" },
      "2": { cik_str: 1002, ticker: "dup" },
      "3": { cik_str: 0, ticker: "ZERO" },
      "4": { cik_str: 320193, ticker: "AAPL" },
    });
    expect(map.get("OKTA")).toBe(1660134);
    expect(map.get("AAPL")).toBe(320193);
    expect(map.has("DUP")).toBe(false);
    expect(map.has("ZERO")).toBe(false);
  });
});

describe("parseMitreCnas", () => {
  it("extracts CNA contact emails only when the role is CNA and an advisory/disclosure URL verifies the same domain", () => {
    const map = parseMitreCnas([
      {
        CNA: {
          roles: [{ role: "CNA" }],
          advisories: [{ url: "https://security.example.com/advisories" }],
        },
        contact: [{ email: "psirt@example.com" }],
      },
      {
        CNA: {
          roles: [{ role: "Root" }],
          advisories: [{ url: "https://root.example.net/advisories" }],
        },
        contact: [{ email: "security@root.example.net" }],
      },
      {
        CNA: {
          roles: [{ role: "CNA" }],
          disclosurePolicy: [{ url: "https://other-host.example.org/policy" }],
        },
        contact: [{ email: [{ emailAddr: "cna@unverified.example.org" }] }],
      },
    ]);

    expect(map.get("example.com")).toEqual(["psirt@example.com"]);
    expect(map.has("root.example.net")).toBe(false);
    expect(map.has("unverified.example.org")).toBe(false);
  });
});

describe("official-records.server dynamic fallback & NVD 2nd window", () => {
  it("resolves dynamic SEC CIK via ticker, dynamic MITRE CNA, and expands NVD to a second 120-day window when recent CVEs < 12", async () => {
    vi.doMock("@/lib/csaf.server", () => ({ fetchCsaf: vi.fn(async () => null) }));
    vi.doMock("@/lib/cisa.server", () => ({ loadCisaCatalog: vi.fn(async () => null) }));

    const nvdRequests: string[] = [];
    const windowMs = 120 * 86_400_000;
    const expectedPrevEnd = new Date(NOW - windowMs - 1000)
      .toISOString()
      .replace("Z", "+00:00")
      .replace(/\.\d{3}/, ".000");

    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string | URL | Request) => {
        const target = String(url);
        if (target === "https://www.sec.gov/files/company_tickers.json") {
          return new Response(JSON.stringify({ "0": { cik_str: 987654, ticker: "NEWV" } }), {
            status: 200,
          });
        }
        if (target === "https://data.sec.gov/submissions/CIK0000987654.json") {
          return new Response(
            JSON.stringify({
              filings: {
                recent: {
                  form: ["8-K"],
                  items: ["1.05"],
                  filingDate: ["2026-11-01"],
                  accessionNumber: ["0000987654-26-000001"],
                  primaryDocument: ["incident.htm"],
                },
              },
            }),
            { status: 200 },
          );
        }
        if (target.includes("CNAsList.json")) {
          return new Response(
            JSON.stringify([
              {
                CNA: {
                  roles: [{ role: "CNA" }],
                  advisories: [{ url: "https://security.newvendor.example/advisories" }],
                },
                contact: [{ email: "psirt@newvendor.example" }],
              },
            ]),
            { status: 200 },
          );
        }
        if (target.startsWith("https://services.nvd.nist.gov/rest/json/cves/2.0")) {
          nvdRequests.push(target);
          if (nvdRequests.length === 1) {
            return new Response(
              JSON.stringify({
                totalResults: 1,
                vulnerabilities: [
                  {
                    cve: { id: "CVE-2026-5001", published: "2026-10-15T00:00:00", references: [] },
                  },
                ],
              }),
              { status: 200 },
            );
          }
          return new Response(
            JSON.stringify({
              totalResults: 1,
              vulnerabilities: [
                { cve: { id: "CVE-2026-4001", published: "2026-06-15T00:00:00", references: [] } },
              ],
            }),
            { status: 200 },
          );
        }
        if (target.startsWith("https://cveawg.mitre.org/api/cve/")) {
          return new Response(
            JSON.stringify({
              cveMetadata: { state: "PUBLISHED", datePublished: "2026-10-15T00:00:00Z" },
              containers: { cna: {} },
            }),
            { status: 200 },
          );
        }
        return new Response("{}", { status: 404 });
      }),
    );

    const { fetchOfficialRecords } = await import("@/lib/official-records.server");
    const records = await fetchOfficialRecords("newvendor.example", NOW, { ticker: "NEWV" });

    expect(records.sec).toEqual([
      {
        form: "8-K",
        filedAt: "2026-11-01",
        sourceUrl: "https://www.sec.gov/Archives/edgar/data/987654/000098765426000001/incident.htm",
      },
    ]);
    expect(nvdRequests).toHaveLength(2);
    expect(nvdRequests[1]).toContain(`pubEndDate=${encodeURIComponent(expectedPrevEnd)}`);
    expect(records.nvd?.windowDays).toBe(240);
    expect(records.nvd?.total).toBe(2);
    expect(records.nvd?.cves.map((c) => c.id)).toEqual(["CVE-2026-5001", "CVE-2026-4001"]);
  });
});

describe("csaf.server BSI parent-domain lister matching", () => {
  it("matches a vendor parent domain from a listed subdomain while refusing generic 2-label ccTLD suffixes", async () => {
    const providerRequests: string[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string | URL | Request) => {
        const target = String(url);
        if (target === "https://wid.cert-bund.de/.well-known/csaf-aggregator/aggregator.json") {
          return new Response(
            JSON.stringify({
              csaf_providers: [
                {
                  metadata: {
                    url: "https://security.access.redhat.com/csaf/provider-metadata.json",
                    publisher: { namespace: "https://access.redhat.com" },
                  },
                },
                {
                  metadata: {
                    url: "https://sec.co.uk/csaf/provider-metadata.json",
                    publisher: { namespace: "https://sec.co.uk" },
                  },
                },
              ],
            }),
            { status: 200 },
          );
        }
        if (target === "https://security.access.redhat.com/csaf/provider-metadata.json") {
          providerRequests.push(target);
          return new Response(
            JSON.stringify({
              metadata_version: "2.0",
              publisher: { name: "Red Hat Product Security" },
              distributions: [
                { directory_url: "https://security.access.redhat.com/data/csaf/v2/advisories/" },
              ],
            }),
            { status: 200 },
          );
        }
        if (target === "https://security.access.redhat.com/data/csaf/v2/advisories/changes.csv") {
          return new Response('"2026/rhsa-2026_100.json","2026-11-15T00:00:00Z"\n', {
            status: 200,
          });
        }
        if (
          target ===
          "https://security.access.redhat.com/data/csaf/v2/advisories/2026/rhsa-2026_100.json"
        ) {
          return new Response(
            JSON.stringify({
              document: {
                tracking: { id: "RHSA-2026:100", initial_release_date: "2026-11-15T00:00:00Z" },
              },
              vulnerabilities: [{ cve: "CVE-2026-9999", product_status: { fixed: ["pkg-1.0"] } }],
            }),
            { status: 200 },
          );
        }
        if (target === "https://cveawg.mitre.org/api/cve/CVE-2026-9999") {
          return new Response(
            JSON.stringify({ cveMetadata: { datePublished: "2026-11-05T00:00:00Z" } }),
            { status: 200 },
          );
        }
        if (target === "https://sec.co.uk/csaf/provider-metadata.json") {
          providerRequests.push(target);
          return new Response("{}", { status: 200 });
        }
        return new Response("", { status: 404 });
      }),
    );

    const { fetchCsaf } = await import("@/lib/csaf.server");
    const redhat = await fetchCsaf("redhat.com", NOW);
    expect(redhat?.summary.publisher).toBe("Red Hat Product Security");
    expect(redhat?.fixes).toHaveLength(1);
    expect(redhat?.fixes[0]?.daysToFix).toBe(10);

    expect(await fetchCsaf("co.uk", NOW)).toBeNull();
    expect(providerRequests).toEqual([
      "https://security.access.redhat.com/csaf/provider-metadata.json",
    ]);
  });
});
