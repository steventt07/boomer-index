import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { runLookup } from "@/lib/boomer.server";
import { evidenceSummary, scoreVulnerabilities, type CveOfficialRecord } from "@/lib/scoring";
import { compareMethods, remediationStats } from "@/lib/scoring-v10";
import { signalSourceTag } from "@/lib/signal-tags";
import {
  MAX_VENDOR_PAGE_SCRAPES,
  buildVendorAdvisoryFixes,
  deriveAdvisoryParentsFromSources,
  mergeVendorAdvisoryFixes,
  parseAdvisoryDate,
  parsePatchReleasePage,
  parseVendorAdvisories,
  selectAdvisoryCandidates,
  selectPatchReleaseCandidates,
} from "@/lib/vendor-advisories";
import {
  clearVendorAdvisoryCaches,
  fetchPatchReleaseAdvisories,
  fetchVendorAdvisories,
} from "@/lib/vendor-advisories.server";

const NOW = Date.parse("2026-12-16T12:00:00Z");

const mock = vi.hoisted(() => ({
  officialRecords: {
    nvd: null,
    sec: null,
    kev: null,
    cves: [] as CveOfficialRecord[],
  } as Record<string, unknown>,
  githubReleases: null as unknown,
  agenticOfficial: null as unknown,
  lookupUpserts: [] as Array<Record<string, unknown>>,
}));

vi.mock("@/lib/official-records.server", () => ({
  fetchOfficialRecords: vi.fn(async () => mock.officialRecords),
  fetchGithubReleases: vi.fn(async () => mock.githubReleases),
}));
vi.mock("@/lib/agentic-registries.server", () => ({
  fetchAgenticOfficialRecords: vi.fn(async () => mock.agenticOfficial),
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
          if (table === "lookups") mock.lookupUpserts.push(row);
          return { error: null };
        },
        update: () => chain,
      };
      return chain;
    },
  },
}));

afterEach(() => {
  vi.useRealTimers();
  clearVendorAdvisoryCaches();
  mock.officialRecords = { nvd: null, sec: null, kev: null, cves: [] };
  mock.githubReleases = null;
  mock.agenticOfficial = null;
  mock.lookupUpserts = [];
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.clearAllMocks();
});

describe("parseAdvisoryDate & parseVendorAdvisories", () => {
  it("parses exact calendar dates and rejects partial or impossible dates", () => {
    expect(parseAdvisoryDate("2026-05-14")).toBe("2026-05-14T00:00:00.000Z");
    expect(parseAdvisoryDate("May 14, 2026")).toBe("2026-05-14T00:00:00.000Z");
    expect(parseAdvisoryDate("14 May 2026")).toBe("2026-05-14T00:00:00.000Z");
    expect(parseAdvisoryDate("2026/05/14")).toBe("2026-05-14T00:00:00.000Z");

    expect(parseAdvisoryDate("2026")).toBeNull();
    expect(parseAdvisoryDate("May 2026")).toBeNull();
    expect(parseAdvisoryDate("2026-02-31")).toBeNull();
    expect(parseAdvisoryDate(null)).toBeNull();
    expect(parseAdvisoryDate("not a date")).toBeNull();
  });

  it("filters junk, future, and >3y entries, enforces same-site https URLs, and caps at 25", () => {
    const pageUrl = "https://trust.okta.com/security-advisories/";
    const list = [
      // fixed_date takes precedence over published_date
      {
        cve_ids: ["cve-2026-1001", "not-a-cve"],
        title: "Adv 1",
        published_date: "2026-05-01",
        fixed_date: "2026-05-10",
        fixed_version: "2026.05.1",
        url: "/security-advisories/adv-1",
      },
      // falls back to published_date when fixed_date is null
      {
        cve_ids: ["CVE-2026-1002"],
        title: "Adv 2",
        published_date: "June 1, 2026",
        fixed_date: null,
        fixed_version: null,
        url: "https://evil.example/phish",
      },
      // rejects HTTP entry URL -> falls back to scraped pageUrl
      {
        cve_ids: ["CVE-2026-1003"],
        title: "Adv 3",
        published_date: "2026-07-01",
        fixed_date: null,
        fixed_version: null,
        url: "http://trust.okta.com/adv-3",
      },
      // rejected: future date
      {
        cve_ids: ["CVE-2027-0001"],
        title: "Future",
        published_date: "2027-01-10",
        fixed_date: null,
        fixed_version: null,
        url: null,
      },
      // rejected: older than 3 years
      {
        cve_ids: ["CVE-2020-0001"],
        title: "Old",
        published_date: "2022-01-01",
        fixed_date: null,
        fixed_version: null,
        url: null,
      },
      // rejected: invalid CVE ID and null date
      {
        cve_ids: ["GHSA-1234"],
        title: "Not CVE",
        published_date: "2026-08-01",
        fixed_date: null,
        fixed_version: null,
        url: null,
      },
      {
        cve_ids: ["CVE-2026-9999"],
        title: "Undated",
        published_date: null,
        fixed_date: null,
        fixed_version: null,
        url: null,
      },
      // 25 more valid items to test the 25-entry cap
      ...Array.from({ length: 25 }, (_, idx) => ({
        cve_ids: [`CVE-2026-${2000 + idx}`],
        title: `Bulk ${idx}`,
        published_date: `2026-01-${String((idx % 28) + 1).padStart(2, "0")}`,
        fixed_date: null,
        fixed_version: null,
        url: null,
      })),
    ];

    const parsed = parseVendorAdvisories({ advisories: list }, pageUrl, "okta.com", NOW);
    expect(parsed).toHaveLength(25);
    expect(parsed[0]).toEqual({
      cveIds: ["CVE-2026-1003"],
      title: "Adv 3",
      fixDate: "2026-07-01T00:00:00.000Z",
      fixedVersion: null,
      url: pageUrl,
    });
    expect(parsed[1]).toEqual({
      cveIds: ["CVE-2026-1002"],
      title: "Adv 2",
      fixDate: "2026-06-01T00:00:00.000Z",
      fixedVersion: null,
      url: pageUrl,
    });
    expect(parsed[2]).toEqual({
      cveIds: ["CVE-2026-1001"],
      title: "Adv 1",
      fixDate: "2026-05-10T00:00:00.000Z",
      fixedVersion: "2026.05.1",
      url: "https://trust.okta.com/security-advisories/adv-1",
    });
  });
});

describe("selectAdvisoryCandidates, buildVendorAdvisoryFixes & mergeVendorAdvisoryFixes", () => {
  it("orders discovery URLs ahead of trust_page_url and filters non-advisory trust pages", () => {
    expect(
      selectAdvisoryCandidates(
        ["https://trust.okta.com/security-advisories/"],
        "https://trust.okta.com/",
        "okta.com",
      ),
    ).toEqual(["https://trust.okta.com/security-advisories/"]);

    expect(
      selectAdvisoryCandidates([], "https://security.vendor.com/security-bulletins", "vendor.com"),
    ).toEqual(["https://security.vendor.com/security-bulletins"]);

    expect(selectAdvisoryCandidates([], "https://trust.hubspot.com/", "hubspot.com")).toEqual([]);
  });

  it("derives advisory index parent paths from real research vulnerability URLs without guessing", () => {
    expect(
      deriveAdvisoryParentsFromSources(
        [
          "https://nvd.nist.gov/vuln/detail/CVE-2026-135413",
          "https://trust.okta.com/security-advisories/okta-ad-agent-vuln/",
          "https://trust.okta.com/security-advisories/okta-verify-macos/",
          "https://www.okta.com/blog/security-post/",
        ],
        "okta.com",
      ),
    ).toEqual(["https://trust.okta.com/security-advisories/"]);

    expect(
      selectAdvisoryCandidates(null, "https://trust.okta.com/", "okta.com", [
        "https://trust.okta.com/security-advisories/okta-ad-agent-vuln/",
        "https://nvd.nist.gov/vuln/detail/CVE-2026-135413",
      ]),
    ).toEqual(["https://trust.okta.com/security-advisories/"]);

    // Never guesses URLs when only off-domain or non-advisory sources exist
    expect(
      selectAdvisoryCandidates(null, "https://trust.okta.com/", "okta.com", [
        "https://nvd.nist.gov/vuln/detail/CVE-2026-135413",
        "https://www.okta.com/blog/security-update",
      ]),
    ).toEqual([]);
  });

  it("upgrades existing advisory-date records in-place when vendor-advisory has a vendor-stated date", () => {
    const existingAdvisoryDate: CveOfficialRecord[] = [
      {
        id: "CVE-2026-135413",
        published: "2026-06-01T00:00:00.000Z",
        sourceUrl: "https://nvd.nist.gov/vuln/detail/CVE-2026-135413",
        kev: true,
        fixDate: "2026-06-01T00:00:00.000Z",
        daysToFix: 0,
        fixSource: "advisory-date",
        fixSourceUrl: "https://cveawg.mitre.org/api/cve/CVE-2026-135413",
        epss: 0.35,
      },
    ];
    const vendorFixes: CveOfficialRecord[] = [
      {
        id: "CVE-2026-135413",
        published: "2026-06-01T00:00:00.000Z",
        sourceUrl: "https://www.cve.org/CVERecord?id=CVE-2026-135413",
        kev: false,
        fixDate: "2026-06-11T00:00:00.000Z",
        daysToFix: 10,
        fixSource: "vendor-advisory",
        fixSourceUrl: "https://trust.okta.com/security-advisories/okta-ad-agent",
      },
    ];
    const upgraded = mergeVendorAdvisoryFixes(existingAdvisoryDate, vendorFixes);
    expect(upgraded).toHaveLength(1);
    expect(upgraded[0]).toMatchObject({
      id: "CVE-2026-135413",
      kev: true,
      epss: 0.35,
      daysToFix: 10,
      fixSource: "vendor-advisory",
      fixSourceUrl: "https://trust.okta.com/security-advisories/okta-ad-agent",
    });
  });

  it("drops CVEs without CVE.org publish dates and never overrides existing dated fixes", () => {
    const entries = [
      {
        cveIds: ["CVE-2026-1001", "CVE-2026-1002", "CVE-2026-1003"],
        title: "Quarterly batch",
        fixDate: "2026-06-15T00:00:00.000Z",
        fixedVersion: null,
        url: "https://trust.okta.com/security-advisories/",
      },
    ];
    const published = new Map([
      ["CVE-2026-1001", "2026-06-01T00:00:00.000Z"],
      ["CVE-2026-1002", "2026-06-10T00:00:00.000Z"],
      // CVE-2026-1003 missing CVE.org publish date -> dropped
    ]);
    const { fixes } = buildVendorAdvisoryFixes(entries, published, NOW, {
      kevIds: new Set(["CVE-2026-1002"]),
      epssById: new Map([["CVE-2026-1002", 0.42]]),
    });

    expect(fixes).toEqual([
      {
        id: "CVE-2026-1001",
        published: "2026-06-01T00:00:00.000Z",
        sourceUrl: "https://www.cve.org/CVERecord?id=CVE-2026-1001",
        kev: false,
        fixDate: "2026-06-15T00:00:00.000Z",
        daysToFix: 14,
        fixSource: "vendor-advisory",
        fixSourceUrl: "https://trust.okta.com/security-advisories/",
      },
      {
        id: "CVE-2026-1002",
        published: "2026-06-10T00:00:00.000Z",
        sourceUrl: "https://www.cve.org/CVERecord?id=CVE-2026-1002",
        kev: true,
        fixDate: "2026-06-15T00:00:00.000Z",
        daysToFix: 5,
        fixSource: "vendor-advisory",
        fixSourceUrl: "https://trust.okta.com/security-advisories/",
        epss: 0.42,
      },
    ]);

    const existing: CveOfficialRecord[] = [
      {
        id: "CVE-2026-1001",
        published: "2026-06-01T00:00:00.000Z",
        sourceUrl: "https://www.cve.org/CVERecord?id=CVE-2026-1001",
        kev: false,
        fixDate: "2026-06-03T00:00:00.000Z",
        daysToFix: 2,
        fixSource: "csaf-advisory",
        fixSourceUrl: "https://trust.okta.com/csaf/1.json",
      },
      {
        id: "CVE-2026-1002",
        published: "2026-06-10T00:00:00.000Z",
        sourceUrl: "https://nvd.nist.gov/vuln/detail/CVE-2026-1002",
        kev: true,
        fixDate: null,
        daysToFix: null,
        fixSource: null,
        fixSourceUrl: null,
        epss: 0.42,
      },
    ];
    const merged = mergeVendorAdvisoryFixes(existing, fixes);
    expect(merged).toHaveLength(2);
    expect(merged[0]?.fixSource).toBe("csaf-advisory");
    expect(merged[0]?.daysToFix).toBe(2);
    expect(merged[1]?.fixSource).toBe("vendor-advisory");
    expect(merged[1]?.daysToFix).toBe(5);
    expect(merged[1]?.kev).toBe(true);
    expect(merged[1]?.epss).toBe(0.42);
  });
});

describe("scoring integration with vendor-advisory fixes", () => {
  const vendorPage = "https://trust.okta.com/security-advisories/";
  const vendorFixes: CveOfficialRecord[] = [
    {
      id: "CVE-2026-1001",
      published: "2026-05-01T00:00:00.000Z",
      sourceUrl: "https://www.cve.org/CVERecord?id=CVE-2026-1001",
      kev: true,
      fixDate: "2026-05-06T00:00:00.000Z",
      daysToFix: 5,
      fixSource: "vendor-advisory",
      fixSourceUrl: vendorPage,
    },
    {
      id: "CVE-2026-1002",
      published: "2026-06-01T00:00:00.000Z",
      sourceUrl: "https://www.cve.org/CVERecord?id=CVE-2026-1002",
      kev: false,
      fixDate: "2026-06-11T00:00:00.000Z",
      daysToFix: 10,
      fixSource: "vendor-advisory",
      fixSourceUrl: vendorPage,
    },
    {
      id: "CVE-2026-1003",
      published: "2026-07-01T00:00:00.000Z",
      sourceUrl: "https://www.cve.org/CVERecord?id=CVE-2026-1003",
      kev: false,
      fixDate: "2026-07-21T00:00:00.000Z",
      daysToFix: 20,
      fixSource: "vendor-advisory",
      fixSourceUrl: vendorPage,
    },
  ];

  it("scores Vulnerabilities fixed in v9 & v10 and emits vendor-advisory signals", () => {
    const kev = {
      vendor: "Okta",
      total: 1,
      recent: 1,
      overdue: 1,
      cves: [{ id: "CVE-2026-1001", dateAdded: "2026-05-02", dueDate: "2026-05-23" }],
      windowDays: 1095,
    };
    const v9Metric = scoreVulnerabilities({}, NOW, null, vendorFixes, kev);
    expect(v9Metric.noData).toBe(false);
    expect(v9Metric.score).toBe(32); // speedPenalty(10)=10 + kevPenalty(15+7=22) = 32
    const advisorySignal = v9Metric.signals.find((s) =>
      s.text.startsWith("CVE-2026-1001 fixed 2026-05-06 (vendor advisory)"),
    );
    expect(advisorySignal).toBeDefined();
    expect(advisorySignal?.sourceUrl).toBe(vendorPage);
    expect(advisorySignal?.sourceLabel).toBe("Vendor advisory");
    expect(advisorySignal?.evidenceUrl).toBe("https://www.cve.org/CVERecord?id=CVE-2026-1001");
    expect(advisorySignal?.evidenceLabel).toBe("CVE record");
    expect(signalSourceTag(advisorySignal!, "okta.com")).toEqual({
      label: "Vendor advisory",
      official: true,
    });
    expect(
      evidenceSummary({
        company: { name: "Okta", domain: "okta.com", logo: null },
        industry: null,
        score: 32,
        incomplete: false,
        metrics: [v9Metric],
        missingMetrics: [],
        researchedAt: new Date(NOW).toISOString(),
        cached: false,
      }).officialSources,
    ).toContain("Vendor advisory");

    const stats = remediationStats({}, { cves: vendorFixes, kev }, NOW);
    expect(stats.mode).toBe("lag");
    expect(stats.dated).toBe(3);
    expect(stats.p50).toBe(10);
    expect(stats.kevDated).toBe(1);
    expect(stats.kevOverdueUndated).toBe(0);
    expect(stats.score).toBe(10);

    const compared = compareMethods(
      {
        company: { name: "Okta", domain: "okta.com", logo: null },
        industry: null,
        score: 20,
        incomplete: false,
        metrics: [
          {
            key: "security",
            name: "Security posture",
            baseWeight: 40,
            usedWeight: 72.7,
            score: 10,
            noData: false,
            explanation: "",
            signals: [],
          },
          v9Metric,
        ],
        missingMetrics: [],
        researchedAt: new Date(NOW).toISOString(),
        cached: false,
      },
      { security_program: { trust_page_url: "https://trust.okta.com" } },
      { cves: vendorFixes, kev },
      [],
      NOW,
    );
    expect(compared.fixes.dated).toBe(3);
    expect(compared.metrics.find((m) => m.key === "vulnerabilities")?.score).toBe(10);
  });

  it("stays no data when no advisory page exists and fewer than 3 dated fixes are found", () => {
    const empty = scoreVulnerabilities({}, NOW, null, vendorFixes.slice(0, 2), null);
    expect(empty.noData).toBe(true);
    expect(empty.score).toBeNull();
  });
});

describe("fetchVendorAdvisories server helper", () => {
  it("scrapes JSON advisories, fetches CVE.org dates, and handles 402/429 and failures", async () => {
    const fetchMock = vi.fn(async (url: string | URL | Request) => {
      const target = String(url);
      if (target === "https://api.context.dev/v1/web/scrape") {
        return new Response(
          JSON.stringify({
            json: {
              requested: true,
              success: true,
              data: {
                advisories: [
                  {
                    cve_ids: ["CVE-2026-1001", "CVE-2026-1002"],
                    title: "Auth bypass",
                    published_date: "2026-06-15",
                    fixed_date: null,
                    fixed_version: "1.2.3",
                    url: "https://trust.okta.com/security-advisories/auth",
                  },
                ],
              },
            },
          }),
          { status: 200 },
        );
      }
      if (target.includes("CVE-2026-1001")) {
        return new Response(
          JSON.stringify({ cveMetadata: { datePublished: "2026-06-05T00:00:00Z" } }),
          { status: 200 },
        );
      }
      return new Response("Not found", { status: 404 });
    });
    vi.stubGlobal("fetch", fetchMock);

    const res = await fetchVendorAdvisories(
      "https://trust.okta.com/security-advisories/",
      "okta.com",
      "test-key",
      NOW,
    );
    expect(res.ok).toBe(true);
    expect(res.creditsUsed).toBe(5);
    expect(res.summary).toEqual({
      pageUrl: "https://trust.okta.com/security-advisories/",
      advisoriesRead: 1,
      datedFixes: 1,
    });
    expect(res.fixes).toHaveLength(1);
    expect(res.fixes[0]).toMatchObject({
      id: "CVE-2026-1001",
      daysToFix: 10,
      fixSource: "vendor-advisory",
      fixSourceUrl: "https://trust.okta.com/security-advisories/auth",
    });

    clearVendorAdvisoryCaches();
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response("quota", { status: 402 })),
    );
    const quota = await fetchVendorAdvisories(
      "https://trust.okta.com/security-advisories/",
      "okta.com",
      "test-key",
      NOW,
    );
    expect(quota.quota).toBe(true);
    expect(quota.creditsUsed).toBe(0);
  });
});

describe("runLookup end-to-end site-map + vendor advisories integration", () => {
  // runLookup reads the real clock, and advisories older than three calendar years are ignored.
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(NOW);
  });

  it("runs discovery in parallel, applies agentic/advisory fallbacks, and persists summaries", async () => {
    vi.stubEnv("CONTEXT_DEV_API_KEY", "test-key");
    const fetchMock = vi.fn(async (url: string | URL | Request) => {
      const target = String(url);
      if (target.endsWith("/brand/retrieve")) {
        return new Response(JSON.stringify({ brand: { domain: "acme.test", title: "Acme" } }), {
          status: 200,
        });
      }
      if (target.includes("/v1/web/urls")) {
        return new Response(
          JSON.stringify({
            urls: [
              { url: "https://trust.acme.test/security-advisories/" },
              { url: "https://developers.acme.test/ai-tools/mcp" },
              { url: "https://developers.acme.test/openapi.json" },
            ],
            key_metadata: { credits_consumed: 1 },
          }),
          { status: 200 },
        );
      }
      if (target.endsWith("/web/answers")) {
        return new Response(
          JSON.stringify({
            json_content: {
              security_program: { trust_page_url: "https://trust.acme.test" },
            },
          }),
          { status: 200 },
        );
      }
      if (target.endsWith("/news/search")) {
        return new Response(JSON.stringify({ data: [] }), { status: 200 });
      }
      if (target.endsWith("/web/scrape")) {
        return new Response(
          JSON.stringify({
            json: {
              requested: true,
              success: true,
              data: {
                advisories: [
                  {
                    cve_ids: ["CVE-2026-4001", "CVE-2026-4002", "CVE-2026-4003"],
                    title: "Batch fix",
                    published_date: new Date(Date.now() - 5 * 86_400_000)
                      .toISOString()
                      .slice(0, 10),
                    fixed_date: null,
                    fixed_version: "2.0",
                    url: "https://trust.acme.test/security-advisories/",
                  },
                ],
              },
            },
          }),
          { status: 200 },
        );
      }
      if (target.startsWith("https://cveawg.mitre.org/api/cve/")) {
        return new Response(
          JSON.stringify({
            cveMetadata: {
              datePublished: new Date(Date.now() - 12 * 86_400_000).toISOString(),
            },
          }),
          { status: 200 },
        );
      }
      return new Response("Not found", { status: 404 });
    });
    vi.stubGlobal("fetch", fetchMock);

    const out = await runLookup("acme.test", "127.0.0.1", { forceFresh: true, queueJob: true });
    expect(out.ok).toBe(true);
    if (!out.ok) throw new Error("Expected ok result");

    expect(out.result.discovery).toMatchObject({
      advisoryPageUrl: "https://trust.acme.test/security-advisories/",
      openApiUrl: "https://developers.acme.test/openapi.json",
      mcpUrl: "https://developers.acme.test/ai-tools/mcp",
      creditsUsed: 2,
    });
    expect(out.result.vendorAdvisories).toEqual({
      pageUrl: "https://trust.acme.test/security-advisories/",
      advisoriesRead: 1,
      datedFixes: 3,
    });

    const vulnMetric = out.result.metrics.find((m) => m.key === "vulnerabilities");
    expect(vulnMetric?.noData).toBe(false);
    expect(vulnMetric?.signals.some((s) => s.text.includes("(vendor advisory)"))).toBe(true);

    const agenticMetric = out.result.metrics.find((m) => m.key === "agentic");
    expect(agenticMetric?.signals.some((s) => s.text.includes("Site map (context.dev)"))).toBe(
      true,
    );
    expect(mock.lookupUpserts).toHaveLength(1);
  });

  it("skips advisory scraping (0 scrape credits) when >= 3 dated fixes already exist", async () => {
    vi.stubEnv("CONTEXT_DEV_API_KEY", "test-key");
    mock.officialRecords = {
      nvd: null,
      sec: null,
      kev: null,
      cves: [1, 2, 3].map((i) => ({
        id: `CVE-2026-500${i}`,
        published: "2026-05-01T00:00:00.000Z",
        sourceUrl: `https://www.cve.org/CVERecord?id=CVE-2026-500${i}`,
        kev: false,
        fixDate: "2026-05-10T00:00:00.000Z",
        daysToFix: 9,
        fixSource: "csaf-advisory" as const,
        fixSourceUrl: `https://acme.test/csaf/${i}.json`,
      })),
    };

    const fetchMock = vi.fn(async (url: string | URL | Request) => {
      const target = String(url);
      if (target.endsWith("/brand/retrieve")) {
        return new Response(JSON.stringify({ brand: { domain: "acme.test", title: "Acme" } }), {
          status: 200,
        });
      }
      if (target.includes("/v1/web/urls")) {
        return new Response(
          JSON.stringify({
            urls: [{ url: "https://trust.acme.test/security-advisories/" }],
          }),
          { status: 200 },
        );
      }
      if (target.endsWith("/web/answers")) {
        return new Response(
          JSON.stringify({
            json_content: { security_program: { trust_page_url: "https://trust.acme.test" } },
          }),
          { status: 200 },
        );
      }
      return new Response(JSON.stringify({ data: [] }), { status: 200 });
    });
    vi.stubGlobal("fetch", fetchMock);

    const out = await runLookup("acme.test", "127.0.0.1", { forceFresh: true, queueJob: true });
    expect(out.ok).toBe(true);
    expect(fetchMock.mock.calls.some(([url]) => String(url).endsWith("/web/scrape"))).toBe(false);
  });

  it("still runs one vendor-advisory scrape when existing CVEs only have advisory-date fixes and discovery is null", async () => {
    vi.stubEnv("CONTEXT_DEV_API_KEY", "test-key");
    mock.officialRecords = {
      nvd: null,
      sec: null,
      kev: null,
      cves: [1, 2, 3].map((i) => ({
        id: `CVE-2026-600${i}`,
        published: "2026-05-01T00:00:00.000Z",
        sourceUrl: `https://nvd.nist.gov/vuln/detail/CVE-2026-600${i}`,
        kev: false,
        fixDate: "2026-05-01T00:00:00.000Z",
        daysToFix: 0,
        fixSource: "advisory-date" as const,
        fixSourceUrl: `https://cveawg.mitre.org/api/cve/CVE-2026-600${i}`,
      })),
    };

    const scrapeBodies: Array<Record<string, unknown>> = [];
    const fetchMock = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
      const target = String(url);
      if (target.endsWith("/brand/retrieve")) {
        return new Response(JSON.stringify({ brand: { domain: "okta.com", title: "Okta" } }), {
          status: 200,
        });
      }
      if (target.includes("/v1/web/urls")) {
        return new Response("timeout", { status: 504 });
      }
      if (target.endsWith("/web/answers")) {
        return new Response(
          JSON.stringify({
            json_content: {
              security_program: { trust_page_url: "https://trust.okta.com/" },
              vulnerabilities: [
                {
                  id: "CVE-2026-6001",
                  patched: true,
                  source: "https://trust.okta.com/security-advisories/cve-2026-6001/",
                },
              ],
            },
          }),
          { status: 200 },
        );
      }
      if (target.endsWith("/news/search")) {
        return new Response(JSON.stringify({ data: [] }), { status: 200 });
      }
      if (target.endsWith("/web/scrape")) {
        scrapeBodies.push(JSON.parse(String(init?.body)) as Record<string, unknown>);
        return new Response(
          JSON.stringify({
            json: {
              requested: true,
              success: true,
              data: {
                advisories: [
                  {
                    cve_ids: ["CVE-2026-6001", "CVE-2026-6002", "CVE-2026-6003"],
                    title: "Okta advisories",
                    published_date: "2026-05-11",
                    fixed_date: null,
                    fixed_version: null,
                    url: "https://trust.okta.com/security-advisories/cve-2026-6001/",
                  },
                ],
              },
            },
          }),
          { status: 200 },
        );
      }
      return new Response("Not found", { status: 404 });
    });
    vi.stubGlobal("fetch", fetchMock);

    const out = await runLookup("okta.com", "127.0.0.1", { forceFresh: true, queueJob: true });
    expect(out.ok).toBe(true);
    if (!out.ok) throw new Error("Expected ok result");
    expect(scrapeBodies).toHaveLength(1);
    expect(scrapeBodies[0]?.["url"]).toBe("https://trust.okta.com/security-advisories/");
    expect(out.result.vendorAdvisories).toEqual({
      pageUrl: "https://trust.okta.com/security-advisories/",
      advisoriesRead: 1,
      datedFixes: 3,
    });
  });

  it("propagates provider_quota on 402/429 from /web/urls or vendor-advisory /web/scrape", async () => {
    vi.stubEnv("CONTEXT_DEV_API_KEY", "test-key");
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string | URL | Request) => {
        const target = String(url);
        if (target.endsWith("/brand/retrieve")) {
          return new Response(JSON.stringify({ brand: { domain: "acme.test", title: "Acme" } }), {
            status: 200,
          });
        }
        if (target.includes("/v1/web/urls")) {
          return new Response("quota", { status: 429 });
        }
        if (target.endsWith("/web/answers")) {
          return new Response(
            JSON.stringify({
              json_content: { security_program: { trust_page_url: "https://acme.test" } },
            }),
            { status: 200 },
          );
        }
        return new Response(JSON.stringify({ data: [] }), { status: 200 });
      }),
    );

    const out = await runLookup("acme.test", "127.0.0.1", { forceFresh: true, queueJob: true });
    expect(out).toEqual({
      ok: false,
      code: "provider_quota",
      message: "Our research provider is at its limit. Please try again tomorrow.",
    });
  });

  it("ignores advisory-date records in the Okta scrape gate so vendor-advisory fixes still run", async () => {
    vi.stubEnv("CONTEXT_DEV_API_KEY", "test-key");
    // 4 existing advisory-date records must NOT satisfy the <3 dated-fix gate
    mock.officialRecords = {
      nvd: null,
      sec: null,
      kev: null,
      cves: [1, 2, 3, 4].map((i) => ({
        id: `CVE-2026-710${i}`,
        published: "2026-06-01T00:00:00.000Z",
        sourceUrl: `https://nvd.nist.gov/vuln/detail/CVE-2026-710${i}`,
        kev: false,
        fixDate: "2026-06-01T00:00:00.000Z",
        daysToFix: 0,
        fixSource: "advisory-date" as const,
        fixSourceUrl: `https://cveawg.mitre.org/api/cve/CVE-2026-710${i}`,
      })),
    };

    const scrapeBodies: Array<Record<string, unknown>> = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
        const target = String(url);
        if (target.endsWith("/brand/retrieve")) {
          return new Response(JSON.stringify({ brand: { domain: "okta.com", title: "Okta" } }), {
            status: 200,
          });
        }
        if (target.includes("/v1/web/urls")) {
          return new Response(JSON.stringify({ urls: [] }), { status: 200 });
        }
        if (target.endsWith("/web/answers")) {
          return new Response(
            JSON.stringify({
              json_content: {
                security_program: { trust_page_url: "https://trust.okta.com/" },
                vulnerabilities: [
                  {
                    id: "CVE-2026-7101",
                    patched: null,
                    days_to_fix: null,
                    source: "https://trust.okta.com/security-advisories/okta-adv-1/",
                  },
                  {
                    id: "CVE-2026-7102",
                    patched: null,
                    days_to_fix: null,
                    source: "https://trust.okta.com/security-advisories/okta-adv-2/",
                  },
                ],
              },
            }),
            { status: 200 },
          );
        }
        if (target.endsWith("/news/search")) {
          return new Response(JSON.stringify({ data: [] }), { status: 200 });
        }
        if (target.endsWith("/web/scrape")) {
          scrapeBodies.push(JSON.parse(String(init?.body)) as Record<string, unknown>);
          return new Response(
            JSON.stringify({
              json: {
                requested: true,
                success: true,
                data: {
                  advisories: [
                    {
                      cve_ids: ["CVE-2026-7101", "CVE-2026-7102", "CVE-2026-7103"],
                      title: "Okta Advisory Index Fix",
                      published_date: "2026-06-10",
                      fixed_date: "2026-06-11",
                      fixed_version: "2026.06",
                      url: "https://trust.okta.com/security-advisories/okta-adv-1/",
                    },
                  ],
                },
              },
            }),
            { status: 200 },
          );
        }
        return new Response("Not found", { status: 404 });
      }),
    );

    const out = await runLookup("okta.com", "127.0.0.1", { forceFresh: true, queueJob: true });
    expect(out.ok).toBe(true);
    if (!out.ok) throw new Error("Expected ok");
    expect(scrapeBodies).toHaveLength(1);
    expect(scrapeBodies[0]?.["url"]).toBe("https://trust.okta.com/security-advisories/");
    const vulns = out.result.metrics.find((m) => m.key === "vulnerabilities");
    expect(
      vulns?.signals.some((s) =>
        s.text.includes("CVE-2026-7101 fixed 2026-06-11 (vendor advisory)"),
      ),
    ).toBe(true);
  });

  it("scrapes GitLab patch-release candidates, emits ONE dated line per CVE, and never invents missing dates", () => {
    const parsed = parsePatchReleasePage(
      {
        release_date: "2024-01-11",
        published_date: null,
        title: "GitLab Patch Release: 16.7.2",
        cve_ids: ["CVE-2023-7028"],
      },
      "https://docs.gitlab.com/releases/patches/patch-release-gitlab-16-7-2-released/",
      "gitlab.com",
      NOW,
    );
    expect(parsed).toHaveLength(1);
    expect(parsed[0]).toMatchObject({
      cveIds: ["CVE-2023-7028"],
      fixDate: "2024-01-11T00:00:00.000Z",
    });

    // Missing date on page => never invented
    expect(
      parsePatchReleasePage(
        {
          release_date: null,
          published_date: null,
          title: "Undated patch",
          cve_ids: ["CVE-2023-7028"],
        },
        "https://docs.gitlab.com/releases/patches/undated/",
        "gitlab.com",
        NOW,
      ),
    ).toEqual([]);

    const candidates = selectPatchReleaseCandidates(
      [
        {
          id: "CVE-2023-7028",
          patched: null,
          days_to_fix: null,
          source: "https://docs.gitlab.com/releases/patches/patch-release-gitlab-16-7-2-released/",
        },
      ],
      [],
      "gitlab.com",
      NOW,
    );
    expect(candidates).toEqual([
      "https://docs.gitlab.com/releases/patches/patch-release-gitlab-16-7-2-released/",
    ]);
  });

  it("runs GitLab end-to-end patch-release scrape, caches 0-advisory Atlassian skips, and caps scrapes at MAX_VENDOR_PAGE_SCRAPES (2)", async () => {
    vi.stubEnv("CONTEXT_DEV_API_KEY", "test-key");
    const gitlabPage =
      "https://docs.gitlab.com/releases/patches/patch-release-gitlab-16-7-2-released/";
    mock.officialRecords = {
      nvd: null,
      sec: null,
      kev: null,
      cves: [
        {
          id: "CVE-2023-7028",
          published: "2024-01-11T00:00:00.000Z",
          sourceUrl: "https://www.cve.org/CVERecord?id=CVE-2023-7028",
          kev: true,
          fixDate: null,
          daysToFix: null,
          fixSource: null,
          fixSourceUrl: null,
        },
      ],
    };

    const scrapeUrls: string[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
        const target = String(url);
        if (target.endsWith("/brand/retrieve")) {
          return new Response(
            JSON.stringify({ brand: { domain: "gitlab.com", title: "GitLab" } }),
            {
              status: 200,
            },
          );
        }
        if (target.includes("/v1/web/urls")) {
          return new Response(JSON.stringify({ urls: [] }), { status: 200 });
        }
        if (target.endsWith("/web/answers")) {
          return new Response(
            JSON.stringify({
              json_content: {
                security_program: { trust_page_url: "https://about.gitlab.com/security/" },
                vulnerabilities: [
                  { id: "CVE-2023-7028", patched: null, days_to_fix: null, source: gitlabPage },
                  {
                    id: "CVE-2024-1111",
                    patched: null,
                    days_to_fix: null,
                    source: "https://about.gitlab.com/releases/2024/02/01/p1/",
                  },
                  {
                    id: "CVE-2024-2222",
                    patched: null,
                    days_to_fix: null,
                    source: "https://about.gitlab.com/releases/2024/03/01/p2/",
                  },
                ],
              },
            }),
            { status: 200 },
          );
        }
        if (target.endsWith("/news/search")) {
          return new Response(JSON.stringify({ data: [] }), { status: 200 });
        }
        if (target.endsWith("/web/scrape")) {
          const body = JSON.parse(String(init?.body)) as { url: string };
          scrapeUrls.push(body.url);
          if (body.url === gitlabPage) {
            return new Response(
              JSON.stringify({
                json: {
                  requested: true,
                  success: true,
                  data: {
                    release_date: "2024-01-11",
                    published_date: null,
                    title: "GitLab Critical Patch Release: 16.7.2",
                    cve_ids: ["CVE-2023-7028"],
                  },
                },
              }),
              { status: 200 },
            );
          }
          return new Response(
            JSON.stringify({
              json: {
                requested: true,
                success: true,
                data: { release_date: null, published_date: null, title: null, cve_ids: [] },
              },
            }),
            { status: 200 },
          );
        }
        return new Response("Not found", { status: 404 });
      }),
    );

    const out = await runLookup("gitlab.com", "127.0.0.1", { forceFresh: true, queueJob: true });
    expect(out.ok).toBe(true);
    if (!out.ok) throw new Error("Expected ok");
    expect(scrapeUrls.length).toBeLessThanOrEqual(MAX_VENDOR_PAGE_SCRAPES);
    expect(scrapeUrls).toContain(gitlabPage);

    const vulns = out.result.metrics.find((m) => m.key === "vulnerabilities");
    const cveLines = (vulns?.signals ?? []).filter((s) => s.text.includes("CVE-2023-7028"));
    expect(cveLines).toHaveLength(1);
    expect(cveLines[0]?.text).toBe("CVE-2023-7028 fixed 2024-01-11 (vendor advisory)");
    expect(cveLines[0]?.sourceUrl).toBe(gitlabPage);

    // Atlassian leaf-only URL must never be selected; 0-advisory index page is skipped on retry within cache window
    expect(
      selectAdvisoryCandidates(
        [
          "https://support.atlassian.com/bitbucket-cloud/docs/security-advisory-2016-06-17-password-resets",
        ],
        "https://www.atlassian.com/trust/security",
        "atlassian.com",
      ),
    ).toEqual([]);

    let indexScrapes = 0;
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        indexScrapes += 1;
        return new Response(
          JSON.stringify({ json: { requested: true, success: true, data: { advisories: [] } } }),
          { status: 200 },
        );
      }),
    );
    await fetchVendorAdvisories(
      "https://www.atlassian.com/trust/security/advisories",
      "atlassian.com",
      "test-key",
      NOW,
    );
    await fetchVendorAdvisories(
      "https://www.atlassian.com/trust/security/advisories",
      "atlassian.com",
      "test-key",
      NOW + 60_000,
    );
    expect(indexScrapes).toBe(1);

    // Confirm fetchPatchReleaseAdvisories uses the cache seamlessly too
    clearVendorAdvisoryCaches();
    let patchCalls = 0;
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string | URL | Request) => {
        const u = String(url);
        if (u.endsWith("/web/scrape")) {
          patchCalls += 1;
          return new Response(
            JSON.stringify({
              json: {
                requested: true,
                success: true,
                data: {
                  release_date: "2026-10-01",
                  published_date: null,
                  title: "Patch",
                  cve_ids: ["CVE-2026-9001"],
                },
              },
            }),
            { status: 200 },
          );
        }
        return new Response(
          JSON.stringify({ cveMetadata: { datePublished: "2026-09-25T00:00:00Z" } }),
          { status: 200 },
        );
      }),
    );
    const pr = await fetchPatchReleaseAdvisories(gitlabPage, "gitlab.com", "test-key", NOW);
    expect(pr.fixes[0]?.daysToFix).toBe(6);
    expect(patchCalls).toBe(1);
  });

  it("scrapes the derived trailing-slash index first for 4 Okta leaf URLs, then at most 1 undated leaf (<= 2 scrapes total)", async () => {
    vi.stubEnv("CONTEXT_DEV_API_KEY", "test-key");
    const oktaLeaves = [
      {
        id: "CVE-2024-0980",
        url: "https://trust.okta.com/security-advisories/okta-verify-windows-auto-update-arbitrary-code-execution-cve-2024-0980/",
      },
      {
        id: "CVE-2023-0093",
        url: "https://trust.okta.com/security-advisories/okta-ad-agent-cve-2023-0093/",
      },
      {
        id: "CVE-2024-2001",
        url: "https://trust.okta.com/security-advisories/okta-verify-macos-escalation/",
      },
      {
        id: "CVE-2025-3002",
        url: "https://trust.okta.com/security-advisories/okta-fastpass-bypass/",
      },
    ];

    expect(
      selectAdvisoryCandidates(
        ["https://trust.okta.com/security-advisories"],
        "https://trust.okta.com/",
        "okta.com",
        oktaLeaves.map((l) => l.url),
      )[0],
    ).toBe("https://trust.okta.com/security-advisories/");

    // Case A: index returns 1 dated fix (CVE-2024-0980), then at most 1 leaf for still-undated CVE-2023-0093
    const scrapeUrlsA: string[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
        const target = String(url);
        if (target.endsWith("/brand/retrieve")) {
          return new Response(JSON.stringify({ brand: { domain: "okta.com", title: "Okta" } }), {
            status: 200,
          });
        }
        if (target.includes("/v1/web/urls")) {
          return new Response(JSON.stringify({ urls: [] }), { status: 200 });
        }
        if (target.endsWith("/web/answers")) {
          return new Response(
            JSON.stringify({
              json_content: {
                security_program: { trust_page_url: "https://trust.okta.com/" },
                vulnerabilities: oktaLeaves.map((l) => ({
                  id: l.id,
                  patched: null,
                  days_to_fix: null,
                  source: l.url,
                })),
              },
            }),
            { status: 200 },
          );
        }
        if (target.endsWith("/news/search")) {
          return new Response(JSON.stringify({ data: [] }), { status: 200 });
        }
        if (target.endsWith("/web/scrape")) {
          const body = JSON.parse(String(init?.body)) as { url: string };
          scrapeUrlsA.push(body.url);
          if (body.url === "https://trust.okta.com/security-advisories/") {
            return new Response(
              JSON.stringify({
                json: {
                  requested: true,
                  success: true,
                  data: {
                    advisories: [
                      {
                        cve_ids: ["CVE-2024-0980"],
                        title: "Okta Verify Windows",
                        published_date: "2024-03-26",
                        fixed_date: "2024-03-26",
                        fixed_version: "5.1.1",
                        url: oktaLeaves[0]!.url,
                      },
                    ],
                  },
                },
              }),
              { status: 200 },
            );
          }
          return new Response(
            JSON.stringify({
              json: {
                requested: true,
                success: true,
                data: {
                  release_date: "2023-03-10",
                  published_date: null,
                  title: "Okta AD Agent",
                  cve_ids: ["CVE-2023-0093"],
                },
              },
            }),
            { status: 200 },
          );
        }
        if (target.startsWith("https://cveawg.mitre.org/api/cve/CVE-2024-0980")) {
          return new Response(
            JSON.stringify({ cveMetadata: { datePublished: "2024-03-20T00:00:00Z" } }),
            { status: 200 },
          );
        }
        if (target.startsWith("https://cveawg.mitre.org/api/cve/CVE-2023-0093")) {
          return new Response(
            JSON.stringify({ cveMetadata: { datePublished: "2023-03-01T00:00:00Z" } }),
            { status: 200 },
          );
        }
        return new Response("Not found", { status: 404 });
      }),
    );

    const outA = await runLookup("okta.com", "127.0.0.1", { forceFresh: true, queueJob: true });
    expect(outA.ok).toBe(true);
    expect(scrapeUrlsA).toEqual([
      "https://trust.okta.com/security-advisories/",
      oktaLeaves[1]!.url,
    ]);
    expect(scrapeUrlsA.length).toBeLessThanOrEqual(MAX_VENDOR_PAGE_SCRAPES);

    // Case B: index returns 0 advisories -> falls back to 1 leaf, never exceeding 2 scrapes
    clearVendorAdvisoryCaches();
    mock.officialRecords = { nvd: null, sec: null, kev: null, cves: [] };
    const scrapeUrlsB: string[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
        const target = String(url);
        if (target.endsWith("/brand/retrieve")) {
          return new Response(JSON.stringify({ brand: { domain: "okta.com", title: "Okta" } }), {
            status: 200,
          });
        }
        if (target.includes("/v1/web/urls")) {
          return new Response(JSON.stringify({ urls: [] }), { status: 200 });
        }
        if (target.endsWith("/web/answers")) {
          return new Response(
            JSON.stringify({
              json_content: {
                security_program: { trust_page_url: "https://trust.okta.com/" },
                vulnerabilities: oktaLeaves.map((l) => ({
                  id: l.id,
                  patched: null,
                  days_to_fix: null,
                  source: l.url,
                })),
              },
            }),
            { status: 200 },
          );
        }
        if (target.endsWith("/news/search")) {
          return new Response(JSON.stringify({ data: [] }), { status: 200 });
        }
        if (target.endsWith("/web/scrape")) {
          const body = JSON.parse(String(init?.body)) as { url: string };
          scrapeUrlsB.push(body.url);
          if (body.url === "https://trust.okta.com/security-advisories/") {
            return new Response(
              JSON.stringify({
                json: { requested: true, success: true, data: { advisories: [] } },
              }),
              { status: 200 },
            );
          }
          return new Response(
            JSON.stringify({
              json: {
                requested: true,
                success: true,
                data: {
                  release_date: "2024-03-26",
                  published_date: null,
                  title: "Okta Verify Windows",
                  cve_ids: ["CVE-2024-0980"],
                },
              },
            }),
            { status: 200 },
          );
        }
        if (target.startsWith("https://cveawg.mitre.org/api/cve/CVE-2024-0980")) {
          return new Response(
            JSON.stringify({ cveMetadata: { datePublished: "2024-03-20T00:00:00Z" } }),
            { status: 200 },
          );
        }
        return new Response("Not found", { status: 404 });
      }),
    );

    const outB = await runLookup("okta.com", "127.0.0.1", { forceFresh: true, queueJob: true });
    expect(outB.ok).toBe(true);
    expect(scrapeUrlsB).toEqual([
      "https://trust.okta.com/security-advisories/",
      oktaLeaves[0]!.url,
    ]);
    expect(scrapeUrlsB.length).toBeLessThanOrEqual(MAX_VENDOR_PAGE_SCRAPES);
  });
});
