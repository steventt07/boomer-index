import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { parseEpss, parseGithubRepoAdvisories, parseOsvFixReferences } from "@/lib/vuln-enrichment";
import { extractGithubAgenticSignals, selectOfficialCveCandidates } from "@/lib/official-records";
import { parseFeedDates } from "@/lib/status-page";
import {
  evidenceSummary,
  scoreAgentic,
  scoreDeployment,
  scoreVulnerabilities,
  type BoomerResult,
} from "@/lib/scoring";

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

describe("FIRST EPSS prioritization and scoring context", () => {
  it("ranks KEV first, then high-EPSS NVD CVEs ahead of newer low-EPSS CVEs", () => {
    const epss = parseEpss({
      data: [
        { cve: "CVE-2026-0001", epss: "0.02" },
        { cve: "CVE-2026-0002", epss: "0.75" },
        { cve: "CVE-2026-0003", epss: "0.25" },
      ],
    });
    expect(epss.get("CVE-2026-0002")).toBe(0.75);

    const selected = selectOfficialCveCandidates(
      {
        vendor: "Cisco",
        total: 1,
        recent: 1,
        windowDays: 1095,
        cves: [{ id: "CVE-2026-0009", dateAdded: "2026-11-01" }],
      },
      {
        total: 4,
        windowDays: 120,
        cves: [
          {
            id: "CVE-2026-0001",
            published: "2026-11-28T00:00:00Z",
            patchListed: false,
            sourceUrl: "https://nvd.nist.gov/vuln/detail/CVE-2026-0001",
          },
          {
            id: "CVE-2026-0003",
            published: "2026-10-15T00:00:00Z",
            patchListed: false,
            sourceUrl: "https://nvd.nist.gov/vuln/detail/CVE-2026-0003",
          },
          {
            id: "CVE-2026-0002",
            published: "2026-10-01T00:00:00Z",
            patchListed: false,
            sourceUrl: "https://nvd.nist.gov/vuln/detail/CVE-2026-0002",
          },
          {
            id: "CVE-2026-0004",
            published: "2026-11-20T00:00:00Z",
            patchListed: false,
            sourceUrl: "https://nvd.nist.gov/vuln/detail/CVE-2026-0004",
          },
        ],
      },
      epss,
    );
    expect(selected.map((c) => c.id)).toEqual([
      "CVE-2026-0009",
      "CVE-2026-0002",
      "CVE-2026-0003",
      "CVE-2026-0001",
      "CVE-2026-0004",
    ]);
    expect(selected[1]?.epss).toBe(0.75);

    const vulnMetric = scoreVulnerabilities({}, NOW, null, [
      {
        id: "CVE-2026-0002",
        published: "2026-10-01T00:00:00Z",
        sourceUrl: "https://nvd.nist.gov/vuln/detail/CVE-2026-0002",
        kev: false,
        fixDate: "2026-10-05T00:00:00Z",
        daysToFix: 4,
        fixSource: "osv-fix",
        fixSourceUrl: "https://github.com/example/app/commit/abcdef1",
        epss: 0.75,
      },
    ]);
    expect(vulnMetric.signals[0]?.text).toBe(
      "CVE-2026-0002: fixed in 4 days (fix date from OSV / GitHub fix) · EPSS 75%",
    );
    expect(vulnMetric.signals[0]?.evidenceLabel).toBe("OSV / GitHub fix");
  });
});

describe("OSV.dev fix extraction & end-to-end official-records fallback", () => {
  it("extracts GitHub commit references from GIT ranges and FIX references without duplicates", () => {
    const refs = parseOsvFixReferences({
      affected: [
        {
          ranges: [
            {
              type: "GIT",
              repo: "https://github.com/example/core.git",
              events: [{ introduced: "0" }, { fixed: "1234567890abcdef" }],
            },
          ],
        },
      ],
      references: [
        { type: "FIX", url: "https://github.com/example/core/commit/1234567890abcdef" },
        { type: "FIX", url: "https://github.com/example/core/pull/99" },
        { type: "WEB", url: "https://github.com/example/core/releases/tag/v1.2.3" },
      ],
    });
    expect(refs).toEqual([
      {
        kind: "github-commit",
        url: "https://github.com/example/core/commit/1234567890abcdef",
        apiUrl: "https://api.github.com/repos/example/core/commits/1234567890abcdef",
      },
      {
        kind: "github-pr",
        url: "https://github.com/example/core/pull/99",
        apiUrl: "https://api.github.com/repos/example/core/pulls/99",
      },
      {
        kind: "github-release",
        url: "https://github.com/example/core/releases/tag/v1.2.3",
        apiUrl: "https://api.github.com/repos/example/core/releases/tags/v1.2.3",
      },
    ]);
  });

  it("falls back to OSV.dev fix commits inside fetchOfficialRecords when CVE.org has no dated fix", async () => {
    vi.doMock("@/lib/csaf.server", () => ({ fetchCsaf: vi.fn(async () => null) }));
    vi.doMock("@/lib/cisa.server", () => ({ loadCisaCatalog: vi.fn(async () => null) }));

    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string | URL | Request) => {
        const target = String(url);
        if (target.includes("CNAsList.json")) return new Response("[]", { status: 200 });
        if (target.startsWith("https://services.nvd.nist.gov/rest/json/cves/2.0")) {
          return new Response(
            JSON.stringify({
              totalResults: 1,
              vulnerabilities: [
                { cve: { id: "CVE-2026-7777", published: "2026-10-01T00:00:00", references: [] } },
              ],
            }),
            { status: 200 },
          );
        }
        if (target.startsWith("https://api.first.org/data/v1/epss")) {
          return new Response(JSON.stringify({ data: [{ cve: "CVE-2026-7777", epss: "0.42" }] }), {
            status: 200,
          });
        }
        if (target === "https://cveawg.mitre.org/api/cve/CVE-2026-7777") {
          return new Response(
            JSON.stringify({
              cveMetadata: {
                cveId: "CVE-2026-7777",
                state: "PUBLISHED",
                datePublished: "2026-10-01T00:00:00Z",
              },
              containers: { cna: {} },
            }),
            { status: 200 },
          );
        }
        if (target === "https://api.osv.dev/v1/vulns/CVE-2026-7777") {
          return new Response(
            JSON.stringify({
              affected: [
                {
                  ranges: [
                    {
                      type: "GIT",
                      repo: "https://github.com/adobe/sample",
                      events: [{ fixed: "abcdef123456" }],
                    },
                  ],
                },
              ],
            }),
            { status: 200 },
          );
        }
        if (target === "https://api.github.com/repos/adobe/sample/commits/abcdef123456") {
          return new Response(
            JSON.stringify({ commit: { committer: { date: "2026-10-11T00:00:00Z" } } }),
            { status: 200 },
          );
        }
        return new Response("{}", { status: 404 });
      }),
    );

    const { fetchOfficialRecords } = await import("@/lib/official-records.server");
    const out = await fetchOfficialRecords("adobe.com", NOW);
    expect(out.cves).toHaveLength(1);
    expect(out.cves?.[0]).toMatchObject({
      id: "CVE-2026-7777",
      daysToFix: 10,
      fixSource: "osv-fix",
      fixSourceUrl: "https://github.com/adobe/sample/commit/abcdef123456",
      epss: 0.42,
    });
  });
});

describe("GitHub Repo Security Advisories (GHSA)", () => {
  it("parses published advisories with patched versions and joins CVE.org dates with 6h caching", async () => {
    const parsed = parseGithubRepoAdvisories(
      [
        {
          state: "published",
          cve_id: "CVE-2026-1001",
          ghsa_id: "GHSA-aaaa-bbbb-cccc",
          published_at: "2026-10-20T00:00:00Z",
          html_url: "https://github.com/example/app/security/advisories/GHSA-aaaa-bbbb-cccc",
          vulnerabilities: [{ patched_versions: "1.2.3" }],
        },
        {
          state: "published",
          cve_id: "CVE-2026-1002",
          ghsa_id: "GHSA-no-patch",
          published_at: "2026-10-20T00:00:00Z",
          html_url: "https://github.com/example/app/security/advisories/GHSA-no-patch",
          vulnerabilities: [{ patched_versions: "" }],
        },
      ],
      NOW,
    );
    expect(parsed).toHaveLength(1);

    let advCalls = 0;
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string | URL | Request) => {
        const target = String(url);
        if (target.includes("/security-advisories")) {
          advCalls += 1;
          return new Response(
            JSON.stringify([
              {
                state: "published",
                cve_id: "CVE-2026-1001",
                ghsa_id: "GHSA-aaaa-bbbb-cccc",
                published_at: "2026-10-20T00:00:00Z",
                html_url: "https://github.com/example/app/security/advisories/GHSA-aaaa-bbbb-cccc",
                vulnerabilities: [{ patched_versions: "1.2.3" }],
              },
            ]),
            { status: 200 },
          );
        }
        if (target === "https://cveawg.mitre.org/api/cve/CVE-2026-1001") {
          return new Response(
            JSON.stringify({
              cveMetadata: {
                cveId: "CVE-2026-1001",
                state: "PUBLISHED",
                datePublished: "2026-10-10T00:00:00Z",
              },
            }),
            { status: 200 },
          );
        }
        return new Response("{}", { status: 404 });
      }),
    );

    const { fetchGithubRepoAdvisories } = await import("@/lib/vuln-enrichment.server");
    const first = await fetchGithubRepoAdvisories("example", ["app"], NOW);
    expect(first).toEqual([
      {
        id: "CVE-2026-1001",
        published: "2026-10-10T00:00:00.000Z",
        sourceUrl: "https://nvd.nist.gov/vuln/detail/CVE-2026-1001",
        kev: false,
        fixDate: "2026-10-20T00:00:00.000Z",
        daysToFix: 10,
        fixSource: "ghsa-advisory",
        fixSourceUrl: "https://github.com/example/app/security/advisories/GHSA-aaaa-bbbb-cccc",
        fixedVersionSource:
          "https://github.com/example/app/security/advisories/GHSA-aaaa-bbbb-cccc",
      },
    ]);
    expect(advCalls).toBe(1);

    // Cached within 6h
    expect(await fetchGithubRepoAdvisories("example", ["app"], NOW + 60_000)).toEqual(first);
    expect(advCalls).toBe(1);
  });
});

describe("GitHub agentic scan & declared changelog feeds", () => {
  it("extracts verified non-fork MCP and OpenAPI repos and renders (GitHub org) tag", () => {
    const detected = extractGithubAgenticSignals("stripe", [
      { name: "forked-mcp", fork: true, topics: ["mcp"] },
      { name: "ai", topics: ["llm", "mcp"], html_url: "https://github.com/stripe/ai" },
      { name: "stripe-openapi", topics: [], html_url: "https://github.com/stripe/stripe-openapi" },
      { name: "stripe-node", topics: [], html_url: "https://github.com/stripe/stripe-node" },
    ]);
    expect(detected).toEqual({
      mcpServerUrl: "https://github.com/stripe/ai",
      openApiUrl: "https://github.com/stripe/stripe-openapi",
      sdkOrCliUrl: "https://github.com/stripe/stripe-node",
    });

    const metric = scoreAgentic(
      {},
      {
        ...detected,
        openApiSourceLabel: "GitHub org",
        mcpSourceLabel: "GitHub org",
        sdkOrCliSourceLabel: "GitHub",
      },
      { domain: "stripe.com", githubOrg: "stripe" },
    );
    // OpenAPI 15 + MCP 35 + SDK/CLI 15 = 65 found; publicApi 25 + llmsTxt 10 unknown count against score -> 35
    expect(metric.score).toBe(35);
    expect(metric.signals.map((s) => s.text)).toEqual([
      "OpenAPI docs: found (GitHub org)",
      "MCP server: found (GitHub org)",
      "SDK/CLI: found (GitHub)",
    ]);

    // Topic "sdk" alone must not trigger an SDK/CLI match (e.g. siemens/meta-iot2050 BSP).
    expect(
      extractGithubAgenticSignals("siemens", [
        {
          name: "meta-iot2050",
          description: "SIMATIC IOT2050 Isar/Debian Board Support Package",
          topics: ["debian", "iot-gateway", "isar", "sdk"],
          html_url: "https://github.com/siemens/meta-iot2050",
        },
      ]),
    ).toEqual({});

    expect(
      extractGithubAgenticSignals("anthropics", [
        {
          name: "anthropic-sdk-rust",
          description: "Anthropic's client library for the Claude API (public beta)",
          topics: [],
          html_url: "https://github.com/anthropics/anthropic-sdk-rust",
        },
      ]),
    ).toEqual({
      sdkOrCliUrl: "https://github.com/anthropics/anthropic-sdk-rust",
    });
  });

  it("parses Atom changelog dates, scores via declared feed, and reports all new labels in evidenceSummary", async () => {
    const dates = parseFeedDates(
      `<feed><entry><published>2026-11-20T00:00:00Z</published></entry><entry><published>2026-11-10T00:00:00Z</published></entry><entry><published>2026-11-01T00:00:00Z</published></entry></feed>`,
      NOW,
      180,
    );
    expect(dates).toEqual([
      "2026-11-01T00:00:00.000Z",
      "2026-11-10T00:00:00.000Z",
      "2026-11-20T00:00:00.000Z",
    ]);

    const deploy = scoreDeployment(
      {},
      {
        url: "https://example.com/changelog",
        feedUrl: "https://example.com/changelog.atom",
        feedDates: dates,
        markdown: "",
      },
      NOW,
    );
    expect(deploy.score).toBe(20);
    expect(deploy.signals[0]).toEqual({
      text: "Changelog feed: 3 dated releases in the last 180 days, median 10 days apart (latest 2026-11-20)",
      sourceUrl: "https://example.com/changelog",
      moreSources: ["https://example.com/changelog.atom"],
    });

    const result: BoomerResult = {
      company: { name: "Example", domain: "example.com", logo: null },
      industry: null,
      score: 30,
      incomplete: false,
      missingMetrics: [],
      researchedAt: "2026-12-03T00:00:00Z",
      cached: false,
      metrics: [deploy],
    };
    expect(evidenceSummary(result).officialSources).toEqual(["Changelog feed"]);
  });
});
