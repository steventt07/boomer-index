import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  assessEvidence,
  PUBLIC_METRICS_GUARANTEES,
  PUBLIC_SIGNAL_CATEGORIES,
  PUBLIC_SIGNAL_SOURCES,
  PUBLIC_SOURCE_COUNT,
} from "@/lib/public-metrics";
import { clearLiveHygieneCacheForTest } from "@/lib/hygiene.server";
import {
  clearLivePublicSignalsCacheForTest,
  runLivePublicSignalsCheck,
} from "@/lib/public-signals.server";
import { evidenceSummary, type BoomerResult } from "@/lib/scoring";

const cachedMock = vi.hoisted(() => ({
  getCachedCompanyLookup: vi.fn(async (_domain: string) => ({
    ok: false as const,
    code: "not_found" as const,
    message: "Not scored yet",
  })),
}));

vi.mock("@/lib/cached-reads.server", () => ({
  getCachedCompanyLookup: cachedMock.getCachedCompanyLookup,
}));

function makeResult(overrides: Partial<BoomerResult> = {}): BoomerResult {
  return {
    company: { name: "Acme Cloud", domain: "acme.test", logo: null },
    industry: "Tech/Cloud",
    score: 22,
    incomplete: false,
    methodVersion: "v9-ecosystem-signals",
    researchedAt: "2026-12-10T10:00:00Z",
    cached: true,
    missingMetrics: [],
    metrics: [
      {
        key: "security",
        name: "Security posture",
        baseWeight: 40,
        usedWeight: 40,
        score: 12,
        noData: false,
        explanation: "Clean.",
        signals: [
          { text: "Bug bounty (Disclose.io)", sourceUrl: "https://disclose.io/acme" },
          { text: "SEC filing (8-K)", sourceUrl: "https://www.sec.gov/1" },
        ],
      },
      {
        key: "hygiene",
        name: "Email & web hygiene",
        baseWeight: 15,
        usedWeight: 15,
        score: 0,
        noData: false,
        explanation: "DMARC reject.",
        signals: [
          {
            text: "DMARC: p=reject",
            sourceUrl: "https://dns.google/resolve?name=_dmarc.acme.test",
            evidenceLabel: "DNS",
          },
          {
            text: "security.txt valid",
            sourceUrl: "https://acme.test/.well-known/security.txt",
            evidenceLabel: "security.txt",
          },
        ],
      },
      {
        key: "vulnerabilities",
        name: "Vulnerabilities fixed",
        baseWeight: 15,
        usedWeight: 15,
        score: 15,
        noData: false,
        explanation: "Patched quickly.",
        signals: [
          {
            text: "CVE-2026-0001 fixed in 5d",
            sourceUrl: "https://www.cve.org/CVERecord?id=CVE-2026-0001",
            evidenceLabel: "CVE.org timeline",
          },
        ],
      },
      {
        key: "agentic",
        name: "Agentic readiness",
        baseWeight: 10,
        usedWeight: 10,
        score: 20,
        noData: false,
        explanation: "Is Agentic checked.",
        signals: [
          {
            text: "Is Agentic (Vercel/Ora): 80/100",
            sourceUrl: "https://is-agentic.com/scan/acme.test",
            evidenceLabel: "Is Agentic",
          },
        ],
      },
    ],
    ...overrides,
  };
}

describe("public metrics provenance catalog and evidence assessment", () => {
  beforeEach(() => {
    clearLiveHygieneCacheForTest();
    clearLivePublicSignalsCacheForTest();
    cachedMock.getCachedCompanyLookup.mockReset();
    cachedMock.getCachedCompanyLookup.mockResolvedValue({
      ok: false,
      code: "not_found",
      message: "Not scored yet",
    });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("assigns High, Moderate, and Limited confidence tiers deterministically while staying a superset of evidenceSummary", () => {
    const highResult = makeResult();
    const high = assessEvidence(highResult);
    expect(high.confidence).toBe("high");
    expect(high.label).toBe("High confidence");
    expect(high.scoredMetrics).toBe(4);
    expect(high.signalCount).toBe(6);
    expect(high.officialSignalCount).toBe(6);
    expect(high.officialSharePct).toBe(100);
    expect(high.independentSourceCount).toBeGreaterThanOrEqual(4);
    expect(high.officialSources).toEqual(evidenceSummary(highResult).officialSources);

    const moderate = assessEvidence(
      makeResult({
        metrics: highResult.metrics
          .slice(0, 2)
          .map((m, idx) =>
            idx === 1
              ? { ...m, signals: [{ text: "Press note", sourceUrl: "https://news.example/1" }] }
              : m,
          ),
      }),
    );
    expect(moderate.confidence).toBe("moderate");
    expect(moderate.label).toBe("Moderate confidence");
    expect(moderate.officialSignalCount).toBe(2);
    expect(moderate.officialSharePct).toBe(67);

    const limitedIncomplete = assessEvidence(
      makeResult({
        score: null,
        incomplete: true,
        metrics: highResult.metrics.slice(0, 1),
      }),
    );
    expect(limitedIncomplete.confidence).toBe("limited");
    expect(limitedIncomplete.label).toBe("Limited public data");
  });

  it("maintains a consistent, zero-probing HTTPS public source catalog", () => {
    expect(PUBLIC_SOURCE_COUNT).toBe(PUBLIC_SIGNAL_SOURCES.length);
    expect(PUBLIC_SOURCE_COUNT).toBeGreaterThanOrEqual(24);
    expect(PUBLIC_METRICS_GUARANTEES).toHaveLength(4);
    expect(PUBLIC_METRICS_GUARANTEES.map((item) => item.title)).toContain(
      "Vendor-reported results receive less credit",
    );

    const ids = new Set<string>();
    const categoryIds = new Set(PUBLIC_SIGNAL_CATEGORIES.map((c) => c.id));
    for (const src of PUBLIC_SIGNAL_SOURCES) {
      expect(ids.has(src.id)).toBe(false);
      ids.add(src.id);
      expect(categoryIds.has(src.category)).toBe(true);
      expect(src.url.startsWith("https://")).toBe(true);
      expect(src.zeroProbing).toBe(true);
    }
    expect(PUBLIC_SIGNAL_SOURCES.some((s) => s.liveFreeCheck)).toBe(true);
  });

  it("runs free live public signals check across DNS, security.txt, and Agentic registries with 0 paid credits", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string | URL | Request) => {
        const url = String(input);
        if (
          url.startsWith("https://cloudflare-dns.com/dns-query") &&
          url.includes("_dmarc.example.com")
        ) {
          return Response.json({
            Status: 0,
            AD: true,
            Answer: [{ type: 16, data: '"v=DMARC1; p=reject"' }],
          });
        }
        if (url.startsWith("https://cloudflare-dns.com/dns-query") && url.includes("type=TXT")) {
          return Response.json({
            Status: 0,
            AD: true,
            Answer: [{ type: 16, data: '"v=spf1 -all"' }],
          });
        }
        if (url.startsWith("https://cloudflare-dns.com/dns-query") && url.includes("type=CAA")) {
          return Response.json({
            Status: 0,
            AD: true,
            Answer: [{ type: 257, data: '0 issue "letsencrypt.org"' }],
          });
        }
        if (url === "https://example.com/.well-known/security.txt") {
          return new Response("Contact: mailto:sec@example.com\nExpires: 2028-01-01T00:00:00Z\n", {
            status: 200,
            headers: { "content-type": "text/plain" },
          });
        }
        if (url.startsWith("https://api.apis.guru/")) {
          return Response.json({
            "example.com": {
              preferred: "1.0",
              versions: {
                "1.0": {
                  swaggerUrl: "https://api.apis.guru/v2/specs/example.com/1.0/openapi.json",
                  externalDocs: { url: "https://developer.example.com" },
                },
              },
            },
          });
        }
        if (url.startsWith("https://registry.modelcontextprotocol.io/")) {
          return Response.json({
            servers: [
              { server: { name: "com.example/mcp", websiteUrl: "https://mcp.example.com" } },
            ],
          });
        }
        if (url.startsWith("https://is-agentic.com/api/v1/report")) {
          return Response.json({
            display_target: "example.com",
            report_url: "https://is-agentic.com/scan/example.com",
            score: 80,
            score_label: "Ready",
          });
        }
        if (url.startsWith("https://cloud.manufact.com/")) {
          return Response.json({
            items: [
              {
                slug: "example-mcp",
                name: "Example MCP",
                url: "https://mcp.example.com/sse",
                score: 90,
                curated: true,
              },
            ],
          });
        }
        return new Response("", { status: 404 });
      }),
    );

    const invalid = await runLivePublicSignalsCheck("localhost");
    expect(invalid).toEqual({
      ok: false,
      code: "invalid_domain",
      message: "Enter a valid public domain, e.g. stripe.com.",
    });

    const now = new Date("2026-12-10T10:00:00Z");
    const first = await runLivePublicSignalsCheck("https://www.example.com/docs", now);
    expect(first.ok).toBe(true);
    if (!first.ok) return;

    expect(first.audit.domain).toBe("example.com");
    expect(first.audit.cached).toBe(false);
    expect(first.audit.passive).toBe(true);
    expect(first.audit.paidCreditsUsed).toBe(0);
    expect(first.audit.hygiene.metric.score).toBe(0);
    expect(first.audit.agentic.metric.noData).toBe(false);
    // Checklist 18 (10 missing + 7.5 unknown), blended with the external penalty of 20.
    expect(first.audit.agentic.metric.score).toBe(19);
    expect(first.audit.cachedSnapshot.indexed).toBe(false);
    expect(first.audit.liveSignalCount).toBeGreaterThanOrEqual(7);
    expect(first.audit.liveSourcesChecked).toContain("Is Agentic (Vercel/Ora)");
    expect(first.audit.liveSourcesChecked).toContain("Manufact MCP Catalog");
    expect(first.audit.liveSourcesChecked).toContain("llms.txt");

    // Second call within 10m returns cached result cleanly
    const second = await runLivePublicSignalsCheck("example.com", new Date(now.getTime() + 60_000));
    expect(second.ok).toBe(true);
    if (!second.ok) return;
    expect(second.audit.cached).toBe(true);
  });
});
