import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { buildScore, scoreSecurity, type BoomerResult } from "@/lib/scoring";
import {
  classifyVendorHackSeverity,
  extractVendorBreach,
  matchSubprocessorDependents,
  parseExposedAccountCount,
  SUBPROCESSOR_MAX_POINTS,
  subprocessorBreachPoints,
} from "@/lib/subprocessors";

const NOW = Date.UTC(2026, 11, 8);
const DAY_MS = 86_400_000;
const src = "https://example.com/security";

describe("parseExposedAccountCount & classifyVendorHackSeverity", () => {
  it("parses abbreviated and comma-delimited account exposure counts", () => {
    expect(parseExposedAccountCount("2.5M accounts exposed")).toBe(2_500_000);
    expect(parseExposedAccountCount("1B records stolen")).toBe(1_000_000_000);
    expect(parseExposedAccountCount("500K users affected")).toBe(500_000);
    expect(parseExposedAccountCount("1,250,000 customer records")).toBe(1_250_000);
    expect(parseExposedAccountCount("No numeric count listed")).toBeNull();
  });

  it("classifies critical, high, moderate, and low incidents accurately while guarding negations", () => {
    expect(
      classifyVendorHackSeverity({
        text: "SEC filing 8-K (2026-12-01): Item 1.05 material cybersecurity incident",
        sourceUrl: "https://www.sec.gov/Archives/edgar/data/1/8k.htm",
      }),
    ).toEqual({ severity: "critical", reason: "SEC 8-K material breach" });

    expect(
      classifyVendorHackSeverity({
        text: "News: Vendor hit by ransomware and extortion gang",
        sourceUrl: "https://bleepingcomputer.com/news/1",
      }),
    ).toEqual({ severity: "critical", reason: "ransomware / extortion" });

    expect(
      classifyVendorHackSeverity({
        text: "Authentication tokens and source code exposed in GitHub intrusion",
        sourceUrl: "https://news.example.com/2",
      }).severity,
    ).toBe("critical");

    expect(
      classifyVendorHackSeverity({
        text: "Verified data breach (2.5M accounts exposed; breached 2026-11-10)",
        sourceUrl: "https://haveibeenpwned.com/PwnedWebsites#Vendor2026",
      }),
    ).toEqual({ severity: "critical", reason: "1M+ accounts exposed" });

    expect(
      classifyVendorHackSeverity({
        text: "Confirmed phishing incident",
        sourceUrl: "https://news.example.com/3",
        breachCount24m: 2,
      }),
    ).toEqual({ severity: "critical", reason: "multiple breaches in 24 months" });

    expect(
      classifyVendorHackSeverity({
        text: "Verified data breach (150K accounts exposed; breached 2026-10-01)",
        sourceUrl: "https://haveibeenpwned.com/PwnedWebsites#Smaller",
      }),
    ).toEqual({ severity: "high", reason: "HIBP verified breach" });

    expect(
      classifyVendorHackSeverity({
        text: "Employee credential compromise disclosed",
        sourceUrl: "https://news.example.com/4",
      }),
    ).toEqual({ severity: "high", reason: "confirmed data breach / hack" });

    // Negated phrase must NOT trigger Critical "customer data exposed", stays Low contained!
    expect(
      classifyVendorHackSeverity({
        text: "Limited internal-only test environment incident; no sign of customer data being breached",
        sourceUrl: "https://vendor.example/blog/update",
      }),
    ).toEqual({ severity: "low", reason: "limited / contained incident" });

    expect(
      classifyVendorHackSeverity({
        text: "Security advisory notice published",
        sourceUrl: "https://vendor.example/advisory",
      }),
    ).toEqual({ severity: "moderate", reason: "disclosed security incident" });
  });

  it("applies exact severity + recency point curves over 5 years", () => {
    expect(subprocessorBreachPoints("critical", "2026-11-01", NOW)).toBe(14);
    expect(subprocessorBreachPoints("high", "2026-11-01", NOW)).toBe(9);
    expect(subprocessorBreachPoints("moderate", "2026-11-01", NOW)).toBe(5);
    expect(subprocessorBreachPoints("low", "2026-11-01", NOW)).toBe(2);

    // 12–36 months ago
    expect(subprocessorBreachPoints("critical", "2025-06-01", NOW)).toBe(10);
    expect(subprocessorBreachPoints("high", "2025-06-01", NOW)).toBe(6);
    expect(subprocessorBreachPoints("moderate", "2025-06-01", NOW)).toBe(3);
    expect(subprocessorBreachPoints("low", "2025-06-01", NOW)).toBe(1);

    // 36–60 months ago
    expect(subprocessorBreachPoints("critical", "2023-06-01", NOW)).toBe(5);
    expect(subprocessorBreachPoints("high", "2023-06-01", NOW)).toBe(3);
    expect(subprocessorBreachPoints("moderate", "2023-06-01", NOW)).toBe(2);
    expect(subprocessorBreachPoints("low", "2023-06-01", NOW)).toBe(1);

    // Expired > 5 years or invalid or future
    expect(subprocessorBreachPoints("critical", "2020-01-01", NOW)).toBe(0);
    expect(subprocessorBreachPoints("critical", "2027-06-01", NOW)).toBe(0);
    expect(subprocessorBreachPoints("critical", "2026-02-30", NOW)).toBe(0);
  });
});

describe("extractVendorBreach & scoring contagion", () => {
  it("extracts vendor breaches from saved result + feed hacks while ignoring transitive Sub-processor signals", () => {
    const vendorResult: BoomerResult = {
      company: { name: "Okta", domain: "okta.com", logo: null },
      industry: "Security",
      score: 88,
      incomplete: false,
      researchedAt: "2026-12-08T00:00:00Z",
      cached: true,
      missingMetrics: [],
      metrics: [
        {
          key: "security",
          name: "Security posture",
          baseWeight: 45,
          usedWeight: 45,
          score: 88,
          noData: false,
          explanation: "",
          signals: [
            {
              text: "Sub-processor hack (critical, +14 pts): AWS (2026-11-20) — transitive must be ignored",
              sourceUrl: "https://example.com/aws",
            },
            {
              text: "Disclosed incident (2025-10-01): Limited non-customer incident",
              sourceUrl: "https://okta.com/security/advisory-2025",
            },
          ],
        },
      ],
    };

    const feedHacks = [
      {
        headline: "SEC Form 8-K (Item 1.05): Material cybersecurity incident",
        published_on: "2026-11-15",
        source_url: "https://www.sec.gov/Archives/edgar/data/1/okta-8k.htm",
        product: "sec_8k",
      },
    ];

    const extracted = extractVendorBreach(
      { name: "Okta", domain: "okta.com", purpose: "SSO" },
      vendorResult,
      feedHacks,
      NOW,
    );
    expect(extracted).toMatchObject({
      vendorName: "Okta",
      vendorDomain: "okta.com",
      vendorScore: 88,
      purpose: "SSO",
      severity: "critical",
      severityReason: "SEC 8-K material breach",
      incidentDate: "2026-11-15",
      points: 14,
      breachCount24m: 2,
    });
  });

  it("adds graduated sub-processor hack points (0–25) to Security without triggering direct breach floor", () => {
    const clean = scoreSecurity(
      {
        security_program: {
          trust_page_url: "https://acme.test/trust",
          bug_bounty_or_vdp: true,
          certifications: ["SOC 2", "ISO 27001"],
          sources: [src],
        },
      },
      [],
      NOW,
      [],
      "Acme",
    );
    expect(clean.score).toBe(9);
    expect(clean.breakdown).toHaveLength(4);

    const withOneCriticalVendor = scoreSecurity(
      {
        security_program: {
          trust_page_url: "https://acme.test/trust",
          bug_bounty_or_vdp: true,
          certifications: ["SOC 2", "ISO 27001"],
          sources: [src],
        },
      },
      [],
      NOW,
      [],
      "Acme",
      null,
      [
        {
          vendorName: "Okta",
          vendorDomain: "okta.com",
          vendorScore: 90,
          severity: "critical",
          severityReason: "SEC 8-K material breach",
          incidentDate: "2026-11-15",
          incidentSummary: "SEC Form 8-K Item 1.05",
          sourceUrl: "https://www.sec.gov/1",
          breachCount24m: 1,
          points: 14,
        },
      ],
    );
    expect(withOneCriticalVendor.score).toBe(23);
    expect(withOneCriticalVendor.breachFloor).toBeUndefined();
    expect(withOneCriticalVendor.breakdown).toHaveLength(5);
    expect(withOneCriticalVendor.breakdown?.[4]).toMatchObject({
      label: "Sub-processor hacks",
      points: 14,
      maxPoints: SUBPROCESSOR_MAX_POINTS,
    });
    expect(
      withOneCriticalVendor.signals.some((s) =>
        s.text.startsWith("Sub-processor hack (critical, +14 pts): Okta"),
      ),
    ).toBe(true);

    // Three vendors (+14 + 9 + 5 = 28) cap strictly at +25
    const builtCapped = buildScore(
      {
        security_program: { trust_page_url: "https://acme.test/trust", sources: [src] },
      },
      [],
      NOW,
      {
        subprocessorBreaches: [
          {
            vendorName: "V1",
            vendorDomain: "v1.test",
            vendorScore: 88,
            severity: "critical",
            severityReason: "ransomware",
            incidentDate: "2026-11-01",
            incidentSummary: "V1 ransomware",
            sourceUrl: "https://news.example/1",
            breachCount24m: 1,
            points: 14,
          },
          {
            vendorName: "V2",
            vendorDomain: "v2.test",
            vendorScore: 84,
            severity: "high",
            severityReason: "HIBP verified breach",
            incidentDate: "2026-10-01",
            incidentSummary: "V2 breach",
            sourceUrl: "https://haveibeenpwned.com/PwnedWebsites#V2",
            breachCount24m: 1,
            points: 9,
          },
          {
            vendorName: "V3",
            vendorDomain: "v3.test",
            vendorScore: 70,
            severity: "moderate",
            severityReason: "incident",
            incidentDate: "2026-09-01",
            incidentSummary: "V3 incident",
            sourceUrl: "https://news.example/3",
            breachCount24m: 1,
            points: 5,
          },
        ],
      },
      "Acme",
    );
    // Security baseline without vendors: 0 incidents + 13 no-bounty + 14 no-certs + 0 trust = 27. +25 sub-processor cap = 52!
    // Rate of change (both halves unknown = 100) caps at 40%, Security takes 60%: round(0.6 * 52 + 0.4 * 100) = 71.
    expect(builtCapped.score).toBe(71);
    expect(builtCapped.autoCookedReason).toBeUndefined();

    // Missing direct company evidence stays noData even with vendor breaches
    const noDirectEvidence = scoreSecurity({}, [], NOW, [], "Acme", null, [
      {
        vendorName: "V1",
        vendorDomain: "v1.test",
        vendorScore: 88,
        severity: "critical",
        severityReason: "ransomware",
        incidentDate: "2026-11-01",
        incidentSummary: "V1 ransomware",
        sourceUrl: "https://news.example/1",
        breachCount24m: 1,
        points: 14,
      },
    ]);
    expect(noDirectEvidence.noData).toBe(true);
  });
});

describe("matchSubprocessorDependents & feed cascade queueing", () => {
  it("matches exact VENDOR_DOMAINS and unique normalized lookup names without ambiguous guesses", () => {
    const lists = [
      {
        domain: "client-a.example",
        vendors: [
          { name: "AWS", key: "aws" },
          { name: "Unique Vendor", key: "unique vendor" },
        ],
      },
      {
        domain: "client-b.example",
        vendors: [{ name: "Ambiguous", key: "ambiguous" }],
      },
      {
        domain: "amazon.com",
        vendors: [{ name: "AWS", key: "aws" }],
      },
    ];
    const lookupNames = [
      { domain: "unique.example", name: "Unique Vendor Inc." },
      { domain: "amb1.example", name: "Ambiguous LLC" },
      { domain: "amb2.example", name: "Ambiguous Corp" },
    ];
    const hacked = new Set(["amazon.com", "unique.example", "amb1.example"]);

    const matched = matchSubprocessorDependents(lists, hacked, lookupNames);
    expect(matched.get("client-a.example")).toEqual(["amazon.com", "unique.example"]);
    expect(matched.has("client-b.example")).toBe(false);
    expect(matched.has("amazon.com")).toBe(false);
  });
});
