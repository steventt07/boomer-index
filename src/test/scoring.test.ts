import { describe, expect, it } from "vitest";
import {
  AGENTIC_CHECKLIST_POINTS,
  BREACH_AUTO_COOKED_REASON,
  buildScore,
  cadenceScore,
  combine,
  evidenceSummary,
  filterNews,
  fixSpeedPenalty,
  kevVulnerabilityPenalty,
  scoreAgentic,
  scoreHygiene,
  scoreReliability,
  scoreSecurity,
  scoreToolTiers,
  scoreVulnerabilities,
  TOOL_TIERS_NO_DATA_NOTE,
  WEIGHTS,
  type BoomerResult,
  type CveOfficialRecord,
  type Metric,
} from "@/lib/scoring";
import { coverageNote } from "@/lib/metric-evidence";
import { cookedLevel } from "@/lib/levels";
import {
  isAcceptedVulnSourceUrl,
  isCveRegistryUrl,
  isVendorAdvisoryHost,
  resolveSignalLinkLabel,
  signalSourceTag,
} from "@/lib/signal-tags";

const NOW = Date.UTC(2026, 11, 3);
const src = "https://example.com/a";
const officialCve = (id: string, days: number | null): CveOfficialRecord => ({
  id,
  published: "2026-01-01T00:00:00.000Z",
  sourceUrl: `https://nvd.nist.gov/vuln/detail/${id}`,
  kev: false,
  fixDate: days === null ? null : new Date(Date.UTC(2026, 0, 1 + days)).toISOString(),
  daysToFix: days,
  fixSource: days === null ? null : "timeline",
  fixSourceUrl: days === null ? null : `https://cveawg.mitre.org/api/cve/${id}`,
});

describe("Boomer Index scoring", () => {
  it("security without data makes the result incomplete", () => {
    const r = buildScore(
      { agentic: { public_api: true, openapi_docs: null, mcp_server: null, sources: [src] } },
      [],
      NOW,
    );
    expect(r.score).toBeNull();
    expect(r.incomplete).toBe(true);
  });

  it("security: 4-pillar breakdown scores breach + basic VDP + trust page + SOC 2 and triggers Fully cooked floor", () => {
    const m = scoreSecurity(
      {
        breaches: [{ date: "2026-01-01", summary: "x", source: src }],
        security_program: {
          bug_bounty_or_vdp: true,
          trust_page_url: "https://t.example.com",
          certifications: ["SOC 2 Type II"],
          sources: [src],
        },
      },
      [],
      NOW,
    );
    // Raw 4-pillar subtotal: 22 (recent breach) + 4 (basic VDP) + 9 (14 - 5 SOC 2) + 0 (trust) = 35
    // Confirmed breach floor maps 35 into 81–100: 81 + round(0.35 * 19) = 88
    expect(m.rawScore).toBe(35);
    expect(m.breachFloor).toBe(true);
    expect(m.score).toBe(88);
    expect(m.explanation).toContain("automatic Fully cooked floor");
    expect(m.breakdown).toEqual([
      { label: "Incident history", points: 22, maxPoints: 65, summary: "1 incident in 5 years" },
      {
        label: "Disclosure & bounty",
        points: 4,
        maxPoints: 13,
        summary: "Public VDP / bug bounty",
      },
      { label: "Certifications & audits", points: 9, maxPoints: 14, summary: "SOC 2" },
      {
        label: "Trust transparency",
        points: 0,
        maxPoints: 8,
        summary: "Public trust / security center",
      },
    ]);
  });

  it("drops breaches without a source URL", () => {
    const m = scoreSecurity({ breaches: [{ date: "2025", summary: "x", source: "" }] }, [], NOW);
    expect(m.noData).toBe(true);
  });

  it("missing non-security weights are redistributed proportionally across all available metrics", () => {
    const clean = buildScore(
      {
        security_program: { trust_page_url: "https://t.example.com", sources: [src] },
        agentic: {
          public_api: true,
          openapi_docs: true,
          mcp_server: true,
          sources: ["https://example.com/api-mcp-openapi"],
        },
      },
      [],
      NOW,
    );
    // Clean company: Security 27 (24), Rate of change 100 (20), Agentic 25 (8). Sum = 52.
    // Reweighted: Security 2400/52, Rate of change 2000/52 (<40 cap), Agentic 800/52 (<16 cap).
    // Weighted: (24*27 + 20*100 + 8*25) / 52 = 2848 / 52 = 54.77 -> 55
    expect(clean.score).toBe(55);
    expect(clean.autoCookedReason).toBeUndefined();

    const r = buildScore(
      {
        breaches: [{ date: "2022-01-01", summary: "x", source: src }],
        agentic: {
          public_api: true,
          openapi_docs: true,
          mcp_server: true,
          sources: ["https://example.com/api-mcp-openapi"],
        },
      },
      [],
      NOW,
    );
    const sec = r.metrics.find((m) => m.key === "security")!;
    const ag = r.metrics.find((m) => m.key === "agentic")!;
    const roc = r.metrics.find((m) => m.key === "rateOfChange")!;
    expect(sec.usedWeight).toBeCloseTo(2400 / 52, 6);
    expect(roc.usedWeight).toBeCloseTo(2000 / 52, 6);
    expect(ag.usedWeight).toBeCloseTo(800 / 52, 6);
    // Raw security: 8 (36-60m breach) + 35 (no program) = 43; Rate of change = 100; Agentic = 25
    // Raw weighted = (24*43 + 20*100 + 8*25) / 52 = 3232 / 52 = 62.1538 -> 81 + round(0.621538*19) = 93
    expect(r.score).toBe(93);
    expect(r.autoCookedReason).toBe(BREACH_AUTO_COOKED_REASON);

    const twoAvail = buildScore(
      {
        breaches: [{ date: "2022-01-01", summary: "x", source: src }],
        agentic: {
          public_api: true,
          openapi_docs: true,
          mcp_server: true,
          sources: ["https://example.com/api-mcp-openapi"],
        },
        vulnerabilities: [{ id: "CVE-2026-0001", patched: true, days_to_fix: 5, source: src }],
      },
      [],
      NOW,
      {},
      "Example",
      "example.com",
    );
    // Available base sum: Security 24 + Rate of change 20 + Vulnerabilities 5.6 + Agentic 8 = 57.6.
    // None exceed their 2x cap, so every metric uses 100 * base / 57.6.
    expect(twoAvail.metrics.find((m) => m.key === "security")?.usedWeight).toBeCloseTo(
      2400 / 57.6,
      6,
    );
    expect(twoAvail.metrics.find((m) => m.key === "rateOfChange")?.usedWeight).toBeCloseTo(
      2000 / 57.6,
      6,
    );
    expect(twoAvail.metrics.find((m) => m.key === "vulnerabilities")?.usedWeight).toBeCloseTo(
      560 / 57.6,
      6,
    );
    expect(twoAvail.metrics.find((m) => m.key === "agentic")?.usedWeight).toBeCloseTo(
      800 / 57.6,
      6,
    );
  });

  it("all other optional metrics missing → blends Security (60%) with Rate of change (40% cap)", () => {
    const r = buildScore(
      { breaches: [{ date: "2022-01-01", summary: "x", source: src }] },
      [],
      NOW,
    );
    expect(r.metrics.find((m) => m.key === "security")?.usedWeight).toBeCloseTo(60, 6);
    expect(r.metrics.find((m) => m.key === "rateOfChange")?.usedWeight).toBeCloseTo(40, 6);
    // Raw security = 43, Rate of change (both halves unknown) = 100; rawTotal = 0.6*43 + 0.4*100 = 65.8 -> 81 + round(0.658*19) = 94
    expect(r.score).toBe(94);
    expect(r.autoCookedReason).toBe(BREACH_AUTO_COOKED_REASON);
  });

  it("security enforces a 5-year breach cutoff and applies recency-weighted decay inside Fully cooked", () => {
    const veryRecent = scoreSecurity(
      { breaches: [{ date: "2026-06-01", summary: "x", source: src }] },
      [],
      NOW,
    );
    const midWindow = scoreSecurity(
      { breaches: [{ date: "2024-06-01", summary: "x", source: src }] },
      [],
      NOW,
    );
    const olderWindow = scoreSecurity(
      { breaches: [{ date: "2022-06-01", summary: "x", source: src }] },
      [],
      NOW,
    );
    const expired = scoreSecurity(
      { breaches: [{ date: "2020-01-01", summary: "old", source: src }] },
      [],
      NOW,
    );
    expect(veryRecent.score).toBe(92);
    expect(veryRecent.rawScore).toBe(57);
    expect(veryRecent.explanation).toContain("recency-weighted (within 24 months)");
    expect(midWindow.score).toBe(91);
    expect(olderWindow.score).toBe(89);
    expect(expired.noData).toBe(true);
  });

  it("automatically scores any hacked company Fully cooked (81–100) while preserving monotonic rank order", () => {
    // 1. Even an old single breach + exemplary security controls + 0 on every other metric lands in 81–100.
    const oldWithStrongControls = buildScore(
      {
        breaches: [{ date: "2022-06-01", summary: "Legacy token leak", source: src }],
        security_program: {
          trust_page_url: "https://trust.example.com",
          certifications: ["SOC 2", "ISO 27001"],
          sources: [src],
        },
        vulnerabilities: [{ id: "CVE-2026-0001", patched: true, days_to_fix: 2, source: src }],
        deployment: { release_cadence: "weekly", source: src },
        agentic: {
          public_api: true,
          openapi_docs: true,
          mcp_server: true,
          sources: ["https://example.com/api-mcp-openapi"],
        },
      },
      [],
      NOW,
      {
        security: {
          vdp: { policyUrl: "https://example.com/vdp", offersBounty: true, safeHarbor: "full" },
        },
      },
      "Example",
      "example.com",
    );
    // rawSec = 13 (w=24), rateOfChange = 100 (w=20), vulns = 0 (w=5.6), deploy = 20 (w=6.4), agentic = 25 (w=8); availWeight = 64
    // rawTotal = (24*13 + 20*100 + 6.4*20 + 8*25) / 64 = 2640 / 64 = 41.25 -> 81 + round(0.4125 * 19) = 89
    expect(oldWithStrongControls.score).toBe(89);
    expect(cookedLevel(oldWithStrongControls.score!).state).toBe("Fully cooked");
    expect(oldWithStrongControls.autoCookedReason).toBe(BREACH_AUTO_COOKED_REASON);

    // 2. Recent breach + partial controls ranks strictly higher than old breach + strong controls.
    const recentPartial = buildScore(
      {
        breaches: [{ date: "2026-06-01", summary: "Customer DB breach", source: src }],
        security_program: {
          bug_bounty_or_vdp: true,
          trust_page_url: "https://trust.example.com",
          sources: [src],
        },
      },
      [],
      NOW,
    );
    expect(recentPartial.score).toBeGreaterThan(oldWithStrongControls.score!);
    expect(recentPartial.score).toBeLessThanOrEqual(100);

    // 3. Multiple recent breaches + SEC 8-K + missing controls ranks higher still.
    const severe = buildScore(
      {
        breaches: [
          { date: "2026-06-01", summary: "Ransomware intrusion", source: src },
          { date: "2026-08-01", summary: "Credential dump", source: "https://example.com/b" },
        ],
      },
      [],
      NOW,
      { sec: [{ form: "8-K", filedAt: "2026-08-02", sourceUrl: "https://www.sec.gov/1" }] },
    );
    expect(severe.score).toBeGreaterThan(recentPartial.score!);
    expect(severe.score).toBeLessThanOrEqual(100);

    // 4. Filtered news breach alone and SEC 8-K Item 1.05 alone each trigger Fully cooked.
    const newsOnly = buildScore(
      {},
      [
        {
          title: "Acme hacked by extortion gang",
          url: "https://news.example.com/acme",
          published_at: "2026-05-01",
        },
      ],
      NOW,
      {},
      "Acme",
    );
    expect(newsOnly.score).toBeGreaterThanOrEqual(81);
    expect(newsOnly.autoCookedReason).toBe(BREACH_AUTO_COOKED_REASON);

    const secOnly = buildScore({}, [], NOW, {
      sec: [{ form: "8-K", filedAt: "2026-05-01", sourceUrl: "https://www.sec.gov/8k" }],
    });
    expect(secOnly.score).toBeGreaterThanOrEqual(81);
    expect(secOnly.autoCookedReason).toBe(BREACH_AUTO_COOKED_REASON);
  });

  it("ignores non-breach placeholder strings and stale news, while keeping real breaches with negative sub-clauses", () => {
    const placeholders = buildScore(
      {
        breaches: [
          {
            date: "2026-01-01",
            summary: "No publicly disclosed security breaches found.",
            source: src,
          },
          { date: "2026-01-01", summary: "None reported", source: "https://example.com/b" },
          { date: "2026-01-01", summary: "N/A", source: "https://example.com/c" },
        ],
        security_program: { trust_page_url: "https://trust.example.com", sources: [src] },
      },
      [
        {
          title: "Acme data breach in 2018",
          url: "https://news.example.com/old",
          published_at: "2018-01-01",
        },
      ],
      NOW,
      {},
      "Acme",
    );
    // Security 27 (60%), Rate of change unknown 100 (40% cap): round(0.6*27 + 0.4*100) = 56.
    expect(placeholders.score).toBe(56);
    expect(placeholders.autoCookedReason).toBeUndefined();
    expect(placeholders.metrics.find((m) => m.key === "security")?.breachFloor).toBeUndefined();

    // Real breach headline containing "no sign of customer data" later must STILL trigger the floor.
    const realWithQualification = buildScore(
      {
        breaches: [
          {
            date: "2026-03-01",
            summary: "SAP hit by cyberattack, says no sign of customer data being breached",
            source: src,
          },
        ],
      },
      [],
      NOW,
    );
    // rawSec 57 (60%) + rateOfChange unknown 100 (40%) = 74.2 -> 81 + round(0.742 * 19) = 95
    expect(realWithQualification.score).toBe(95);
    expect(realWithQualification.autoCookedReason).toBe(BREACH_AUTO_COOKED_REASON);
  });

  it("security supports 0 exemplary floor, 100 worst-case ceiling, and graduated certification credits", () => {
    const exemplary = scoreSecurity(
      {
        security_program: {
          trust_page_url: "https://trust.example.com",
          certifications: ["SOC 2 Type II", "ISO/IEC 27001"],
          sources: [src],
        },
      },
      [],
      NOW,
      [],
      "Example",
      {
        vdp: { policyUrl: "https://example.com/vdp", offersBounty: true, safeHarbor: "full" },
        fedramp: {
          productCount: 1,
          highestImpact: "Moderate",
          sourceUrl: "https://marketplace.fedramp.gov/products/FR1",
        },
      },
    );
    expect(exemplary.score).toBe(0);
    expect(exemplary.breakdown?.map((b) => [b.points, b.maxPoints])).toEqual([
      [0, 65],
      [0, 13],
      [0, 14],
      [0, 8],
    ]);

    const worst = scoreSecurity({}, [], NOW, [
      { form: "8-K", filedAt: "2026-02-01", sourceUrl: "https://www.sec.gov/1" },
      { form: "8-K", filedAt: "2026-04-01", sourceUrl: "https://www.sec.gov/2" },
      { form: "8-K", filedAt: "2026-06-01", sourceUrl: "https://www.sec.gov/3" },
    ]);
    expect(worst.score).toBe(100);
    expect(worst.breakdown?.map((b) => [b.points, b.maxPoints])).toEqual([
      [65, 65],
      [13, 13],
      [14, 14],
      [8, 8],
    ]);

    const certPts = (certifications: string[], hasFedramp = false) =>
      scoreSecurity(
        { security_program: { certifications, sources: [src] } },
        [],
        NOW,
        [],
        "Example",
        hasFedramp
          ? {
              fedramp: {
                productCount: 1,
                highestImpact: "High",
                sourceUrl: "https://marketplace.fedramp.gov/products/FR2",
              },
            }
          : null,
      ).breakdown?.find((b) => b.label === "Certifications & audits")?.points;

    expect(certPts(["SOC 2"])).toBe(9);
    expect(certPts(["ISO 27001"])).toBe(10);
    expect(certPts([], true)).toBe(6);
    expect(certPts(["SOC 2", "ISO/IEC 27001"])).toBe(5);
    expect(certPts(["SOC 2", "ISO/IEC 27001"], true)).toBe(0);
  });

  it("vulnerabilities: share unpatched plus fix-speed penalty scaled by patched ratio, old CVEs ignored", () => {
    const m = scoreVulnerabilities(
      {
        vulnerabilities: [
          { id: "CVE-2025-1", patched: true, days_to_fix: 100, source: src },
          { id: "CVE-2025-2", patched: false, source: src },
          { id: "CVE-2019-3", patched: false, source: src },
        ],
      },
      NOW,
      null,
      [],
      null,
      null,
      "example.com",
    );
    expect(m.score).toBe(80);
  });

  it("fixSpeedPenalty maps median fix days to smooth buckets", () => {
    expect(fixSpeedPenalty(7)).toBe(0);
    expect(fixSpeedPenalty(30)).toBe(10);
    expect(fixSpeedPenalty(60)).toBe(25);
    expect(fixSpeedPenalty(90)).toBe(40);
    expect(fixSpeedPenalty(91)).toBe(60);
  });

  it("official records need at least three dated fixes to score alone", () => {
    const m = scoreVulnerabilities({}, NOW, null, [
      officialCve("CVE-2026-1", 10),
      officialCve("CVE-2026-2", 20),
    ]);
    expect(m.noData).toBe(true);
    expect(m.explanation).toContain("found 2");
    expect(m.signals.filter((s) => s.text.includes("fixed in"))).toHaveLength(2);
  });

  it("scores three dated official fixes and reports 30-day and median statistics", () => {
    const m = scoreVulnerabilities({}, NOW, null, [
      officialCve("CVE-2026-1", 10),
      officialCve("CVE-2026-2", 20),
      officialCve("CVE-2026-3", 40),
    ]);
    expect(m.score).toBe(10);
    expect(m.explanation).toContain("fixed within 30 days: 2 of 3");
    expect(m.explanation).toContain("median 20 days");
  });

  it("merges official dated fixes with existing research without dropping its signals", () => {
    const r = { vulnerabilities: [{ id: "CVE-2026-0", patched: false, source: src }] };
    const official = [
      officialCve("CVE-2026-1", 10),
      officialCve("CVE-2026-2", 20),
      officialCve("CVE-2026-3", 30),
    ];
    const m = scoreVulnerabilities(r, NOW, null, official, null, null, "example.com");
    expect(m.score).toBe(33);
    expect(m.signals.some((s) => s.text === "CVE-2026-0: not patched" && s.sourceUrl === src)).toBe(
      true,
    );
  });

  it("excludes a CVE with only a Patch tag and no dated fix", () => {
    const m = scoreVulnerabilities({}, NOW, null, [officialCve("CVE-2026-1", null)]);
    expect(m.noData).toBe(true);
    expect(m.signals.some((s) => s.text === "CVE-2026-1: no dated fix record found")).toBe(true);
  });

  it("excludes advisory-date (Okta CVE-2026-135413) from dated fixes, KEV remediation, and median, and renders fix date not published", () => {
    const advisoryDateCves: CveOfficialRecord[] = [
      {
        id: "CVE-2026-135413",
        published: "2026-06-01T00:00:00.000Z",
        sourceUrl: "https://nvd.nist.gov/vuln/detail/CVE-2026-135413",
        kev: true,
        fixDate: "2026-06-01T00:00:00.000Z",
        daysToFix: 0,
        fixSource: "advisory-date",
        fixSourceUrl: "https://cveawg.mitre.org/api/cve/CVE-2026-135413",
      },
      {
        id: "CVE-2026-135414",
        published: "2026-06-02T00:00:00.000Z",
        sourceUrl: "https://nvd.nist.gov/vuln/detail/CVE-2026-135414",
        kev: false,
        fixDate: "2026-06-02T00:00:00.000Z",
        daysToFix: 0,
        fixSource: "advisory-date",
        fixSourceUrl: "https://cveawg.mitre.org/api/cve/CVE-2026-135414",
      },
      {
        id: "CVE-2026-135415",
        published: "2026-06-03T00:00:00.000Z",
        sourceUrl: "https://nvd.nist.gov/vuln/detail/CVE-2026-135415",
        kev: false,
        fixDate: "2026-06-03T00:00:00.000Z",
        daysToFix: 0,
        fixSource: "advisory-date",
        fixSourceUrl: "https://cveawg.mitre.org/api/cve/CVE-2026-135415",
      },
    ];

    const noKev = scoreVulnerabilities({}, NOW, null, advisoryDateCves);
    expect(noKev.noData).toBe(true);
    expect(noKev.score).toBeNull();
    expect(noKev.explanation).toContain("found 0");
    expect(noKev.signals.some((s) => s.text.includes("fix date from advisory date"))).toBe(false);
    expect(noKev.signals.some((s) => s.text.includes("fixed in 0 days"))).toBe(false);
    const oktaSignal = noKev.signals.find((s) => s.text.startsWith("CVE-2026-135413:"));
    expect(oktaSignal).toEqual({
      text: "CVE-2026-135413: fix date not published",
      sourceUrl: "https://nvd.nist.gov/vuln/detail/CVE-2026-135413",
      moreSources: ["https://cveawg.mitre.org/api/cve/CVE-2026-135413"],
    });

    const withKev = scoreVulnerabilities({}, NOW, null, advisoryDateCves, {
      vendor: "Okta",
      total: 1,
      recent: 1,
      overdue: 1,
      cves: [{ id: "CVE-2026-135413", dateAdded: "2026-06-02", dueDate: "2026-06-23" }],
      windowDays: 1095,
    });
    expect(withKev.noData).toBe(false);
    expect(withKev.score).toBe(47); // 25 baseline + 22 KEV penalty (not counted as dated fixes)
    expect(withKev.explanation).toContain("without 3 dated fixes");
    expect(withKev.explanation).toContain("fixed within 30 days: 0 of 0");
    expect(withKev.signals.some((s) => s.text.includes("advisory date"))).toBe(false);
  });

  it("merges research patched claims with official rows into one line per CVE (GitLab CVE-2023-7028 fixture)", () => {
    const research = {
      vulnerabilities: [
        {
          id: "CVE-2023-7028",
          patched: true,
          source: "https://docs.gitlab.com/ee/security/CVE-2023-7028.html",
        },
      ],
    };
    const officialUndated: CveOfficialRecord[] = [
      {
        id: "CVE-2023-7028",
        published: "2024-01-11T00:00:00.000Z",
        sourceUrl: "https://nvd.nist.gov/vuln/detail/CVE-2023-7028",
        kev: true,
        fixDate: null,
        daysToFix: null,
        fixSource: null,
        fixSourceUrl: null,
      },
    ];

    const mergedUndated = scoreVulnerabilities(
      research,
      NOW,
      null,
      officialUndated,
      null,
      null,
      "gitlab.com",
    );
    const cveLines = mergedUndated.signals.filter((s) => s.text.startsWith("CVE-2023-7028"));
    expect(cveLines).toHaveLength(1);
    expect(cveLines[0]).toEqual({
      text: "CVE-2023-7028: reported patched, no dated fix",
      sourceUrl: "https://docs.gitlab.com/ee/security/CVE-2023-7028.html",
      moreSources: [
        "https://cveawg.mitre.org/api/cve/CVE-2023-7028",
        "https://nvd.nist.gov/vuln/detail/CVE-2023-7028",
      ],
    });
    expect(mergedUndated.signals.some((s) => s.text.includes("no dated fix record found"))).toBe(
      false,
    );

    const officialDated: CveOfficialRecord[] = [
      {
        id: "CVE-2023-7028",
        published: "2024-01-11T00:00:00.000Z",
        sourceUrl: "https://www.cve.org/CVERecord?id=CVE-2023-7028",
        kev: true,
        fixDate: "2024-01-11T00:00:00.000Z",
        daysToFix: 0,
        fixSource: "vendor-advisory",
        fixSourceUrl: "https://about.gitlab.com/releases/2024/01/11/critical-security-release/",
      },
    ];
    const mergedDated = scoreVulnerabilities(
      research,
      NOW,
      null,
      officialDated,
      null,
      null,
      "gitlab.com",
    );
    const datedLines = mergedDated.signals.filter((s) => s.text.startsWith("CVE-2023-7028"));
    expect(datedLines).toHaveLength(1);
    expect(datedLines[0]).toEqual({
      text: "CVE-2023-7028 fixed 2024-01-11 (vendor advisory)",
      sourceUrl: "https://about.gitlab.com/releases/2024/01/11/critical-security-release/",
      sourceLabel: "Vendor advisory",
      evidenceUrl: "https://www.cve.org/CVERecord?id=CVE-2023-7028",
      evidenceLabel: "CVE record",
      moreSources: ["https://docs.gitlab.com/ee/security/CVE-2023-7028.html"],
    });
  });

  it("agentic formula counts only true claims with a matching source or explicit URL", () => {
    const m = scoreAgentic(
      {
        agentic: {
          public_api: true,
          openapi_docs: true,
          mcp_server: true,
          sdk_or_cli: true,
          sources: [
            "https://example.com/developers/api",
            "https://example.com/openapi.json",
            "https://example.com/mcp",
            "https://docs.example.com/sdks",
          ],
        },
      },
      { llmsTxtUrl: "https://example.com/llms.txt" },
      { domain: "example.com" },
    );
    expect(m.score).toBe(0);
    expect(m.signals.map((s) => s.sourceUrl)).toEqual([
      "https://example.com/developers/api",
      "https://example.com/openapi.json",
      "https://example.com/mcp",
      "https://example.com/llms.txt",
      "https://docs.example.com/sdks",
    ]);

    const explicit = scoreAgentic(
      {
        agentic: {
          public_api: true,
          public_api_url: "https://dev.example.com/reference",
          openapi_docs: true,
          openapi_url: "https://dev.example.com/schema.yaml",
          mcp_server: true,
          mcp_server_url: "https://example.com/connect",
          sources: [],
        },
      },
      null,
      { domain: "example.com" },
    );
    // API 25 + OpenAPI 15 + MCP 35 found; llms.txt 10 & SDK/CLI 15 unknown count against score -> 25
    expect(explicit.score).toBe(25);
    expect(explicit.signals).toHaveLength(3);
  });

  it("merges official APIs.guru and MCP Registry records into agentic scoring", () => {
    const m = scoreAgentic(
      {},
      {
        publicApiUrl: "https://developer.example.com",
        openApiUrl: "https://api.apis.guru/v2/specs/example.com/1.0.0/openapi.json",
        mcpServerUrl: "https://mcp.example.com/sse",
      },
    );
    expect(m.noData).toBe(false);
    // API 25 + OpenAPI 15 + MCP 35 found; llms.txt 10 & SDK/CLI 15 unknown count against score -> 25
    expect(m.score).toBe(25);
    expect(m.signals.map((s) => s.text)).toEqual([
      "Public API: found (APIs.guru)",
      "OpenAPI docs: found (APIs.guru)",
      "MCP server: found (MCP Registry)",
    ]);
  });

  it("drops agentic claims supported only by an unrelated security page and counts unknown checks against score", () => {
    const m = scoreAgentic({
      agentic: {
        public_api: true,
        openapi_docs: false,
        mcp_server: true,
        sources: ["https://linear.app/security/vulnerability"],
      },
    });
    expect(m.noData).toBe(false);
    expect(m.score).toBe(100);
    expect(m.signals).toEqual([]);
    expect(m.breakdown?.find((b) => b.label === "OpenAPI docs")?.status).toBe("not_found");
    expect(m.breakdown?.find((b) => b.label === "Public API")).toMatchObject({
      status: "unknown",
      points: 25,
      maxPoints: 25,
    });
  });

  it("returns no agentic data when true claims are unsourced or negatives lack any sources", () => {
    const unsourcedTrue = scoreAgentic({
      agentic: { public_api: true, openapi_docs: null, mcp_server: null, sources: [src] },
    });
    expect(unsourcedTrue.score).toBeNull();
    expect(unsourcedTrue.noData).toBe(true);
    expect(unsourcedTrue.signals).toEqual([]);

    const unsourcedFalse = scoreAgentic({
      agentic: { public_api: false, openapi_docs: false, mcp_server: null, sources: [] },
    });
    expect(unsourcedFalse.score).toBeNull();
    expect(unsourcedFalse.noData).toBe(true);
    expect(unsourcedFalse.signals).toEqual([]);
  });

  it("scores explicit agentic negatives as 100 when backed by sources without emitting absence signals", () => {
    const m = scoreAgentic({
      agentic: {
        public_api: false,
        openapi_docs: false,
        mcp_server: null,
        sources: ["https://example.com/faq"],
      },
    });
    expect(m.score).toBe(100);
    expect(m.signals).toEqual([]);
    expect(m.explanation).toContain("No Public API and OpenAPI docs found");
    expect(m.explanation).toContain(
      "MCP server, llms.txt, and SDK/CLI not checked (counts against score)",
    );
  });

  it("cadence mapping", () => {
    expect(cadenceScore("Weekly releases")).toBe(20);
    expect(cadenceScore("bi-weekly")).toBe(30);
    expect(cadenceScore("Quarterly")).toBe(65);
    expect(cadenceScore("whenever")).toBeNull();
  });

  it("news needs company name and a breach word", () => {
    const kept = filterNews(
      [
        { title: "Okta hacked again", url: "https://n.example.com/1" },
        { title: "Okta launches product", url: "https://n.example.com/2" },
        { title: "Big data breach elsewhere", url: "https://n.example.com/3" },
      ],
      "Okta",
    );
    expect(kept.map((a) => a.url)).toEqual(["https://n.example.com/1"]);
  });
});

import { changelogDates, measuredCadence, scoreDeployment } from "@/lib/scoring";

describe("changelog-measured time to deployment", () => {
  const NOW = Date.parse("2026-12-03T00:00:00Z");
  const page = (markdown: string) => ({ url: "https://example.com/changelog", markdown });

  it("reads ISO and written dates, ignores ones older than 180 days or in the future", () => {
    const d = changelogDates(
      "2026-11-20 · Nov 13, 2026 · 6 November 2026 · 2025-01-01 · 2027-05-05",
      NOW,
    );
    expect(d.map((t) => new Date(t).toISOString().slice(0, 10))).toEqual([
      "2026-11-06",
      "2026-11-13",
      "2026-11-20",
    ]);
  });

  it("maps the median gap to the fixed buckets", () => {
    const days = (...ds: string[]) => ds.map((s) => Date.parse(s));
    expect(measuredCadence(days("2026-11-01", "2026-11-03", "2026-11-05"))!.score).toBe(10);
    expect(measuredCadence(days("2026-10-01", "2026-10-08", "2026-10-15"))!.score).toBe(20);
    expect(measuredCadence(days("2026-08-01", "2026-09-01", "2026-10-01"))!.score).toBe(40);
    expect(measuredCadence(days("2026-06-10", "2026-08-10", "2026-11-10"))!.score).toBe(65);
    expect(measuredCadence(days("2026-11-01", "2026-11-08"))).toBeNull();
  });

  it("a measured changelog wins over the described cadence", () => {
    const r = {
      deployment: {
        changelog_url: "https://example.com/changelog",
        release_cadence: "quarterly",
        source: "https://example.com/about",
      },
    };
    const m = scoreDeployment(r, page("2026-11-20\n2026-11-13\n2026-11-06\n2026-10-30"), NOW);
    expect(m.score).toBe(20);
    expect(m.signals.some((s) => s.text.startsWith("Changelog: 4 dated releases"))).toBe(true);
  });

  it("falls back to the described cadence when too few dates are found", () => {
    const r = {
      deployment: {
        changelog_url: "https://example.com/changelog",
        release_cadence: "quarterly",
        source: "https://example.com/about",
      },
    };
    expect(scoreDeployment(r, page("Released 2026-11-20"), NOW).score).toBe(65);
  });

  it("unions GitHub releases with changelog dates to reach the measured threshold", () => {
    const github = {
      org: "example",
      orgUrl: "https://github.com/example",
      repos: [
        {
          name: "app",
          url: "https://github.com/example/app/releases",
          releaseCount: 2,
          latest: "2026-11-15T00:00:00.000Z",
        },
      ],
      dates: ["2026-11-08T00:00:00.000Z", "2026-11-15T00:00:00.000Z"],
      windowDays: 180,
    };
    const m = scoreDeployment({}, page("Released 2026-11-01"), NOW, github);
    expect(m.score).toBe(20);
    expect(m.noData).toBe(false);
    expect(
      m.signals.some(
        (s) =>
          s.text ===
          "GitHub org example: 2 releases across 1 repos in the last 180 days (latest 2026-11-15)",
      ),
    ).toBe(true);
    expect(m.signals.some((s) => s.sourceUrl === "https://github.com/example/app/releases")).toBe(
      true,
    );
  });

  it("keeps distinct same-day GitHub releases when measuring cadence", () => {
    const github = {
      org: "example",
      orgUrl: "https://github.com/example",
      repos: [
        {
          name: "app",
          url: "https://github.com/example/app/releases",
          releaseCount: 3,
          latest: "2026-11-01T12:00:00.000Z",
        },
      ],
      dates: ["2026-11-01T10:00:00.000Z", "2026-11-01T11:00:00.000Z", "2026-11-01T12:00:00.000Z"],
      windowDays: 180,
    };
    expect(scoreDeployment({}, null, NOW, github).score).toBe(10);
  });

  it("marks a full ten-entry Atom feed as 10+ and the total as at least", () => {
    const github = {
      org: "example",
      orgUrl: "https://github.com/example",
      repos: [
        {
          name: "app",
          url: "https://github.com/example/app/releases",
          releaseCount: 10,
          latest: "2026-11-10T00:00:00.000Z",
        },
      ],
      dates: Array.from(
        { length: 10 },
        (_, index) => `2026-11-${String(index + 1).padStart(2, "0")}T00:00:00.000Z`,
      ),
      windowDays: 180,
    };
    const signals = scoreDeployment({}, null, NOW, github).signals;
    expect(signals[0]?.text).toContain("at least 10 releases");
    expect(signals[1]?.text).toContain("app: 10+ releases");
  });

  it("leaves deployment behavior unchanged when GitHub data is null", () => {
    const withoutGithub = scoreDeployment({}, null, NOW, null);
    expect(withoutGithub.noData).toBe(true);
    expect(withoutGithub.signals).toEqual([]);
    expect(withoutGithub.explanation).toBe("No public release cadence found.");
  });

  it("distinguishes missing source from unmappable cadence in deployment explanation", () => {
    const unsourced = scoreDeployment(
      { deployment: { release_cadence: "Monthly", source: null, changelog_url: null } },
      null,
      NOW,
      null,
    );
    expect(unsourced.noData).toBe(true);
    expect(unsourced.explanation).toBe(
      'Release cadence "Monthly" was reported without a source, so it isn\'t scored.',
    );

    const unmappable = scoreDeployment(
      { deployment: { release_cadence: "whenever", source: "https://example.com/about" } },
      null,
      NOW,
      null,
    );
    expect(unmappable.noData).toBe(true);
    expect(unmappable.explanation).toBe(
      `Release cadence "whenever" couldn't be mapped to a score.`,
    );
  });

  it("skips changelog footer boilerplate and prefers entry lines over prose", () => {
    const markdown = [
      "## v2.3.0 - 2026-11-20",
      "## v2.2.0 - 2026-11-10",
      "## v2.1.0 - 2026-11-01",
      "Read our archive note from 2026-09-01 in prose.",
      "Copyright © 2026-12-01 Example Inc. Privacy Policy · Last modified 2026-12-02",
    ].join("\n");
    expect(
      changelogDates(markdown, NOW).map((t) => new Date(t).toISOString().slice(0, 10)),
    ).toEqual(["2026-11-01", "2026-11-10", "2026-11-20"]);
  });

  it("computes per-repo GitHub median cadence without cross-repo interleaving and picks faster independent stream", () => {
    // Two repos each releasing monthly (~30d gaps), offset by 2 weeks:
    // interleaving would look bi-weekly (15d -> 30 score), per-repo median is 30d -> 40 score.
    const githubMonthly = {
      org: "example",
      orgUrl: "https://github.com/example",
      repos: [
        {
          name: "api",
          url: "https://github.com/example/api/releases",
          releaseCount: 3,
          latest: "2026-11-01T00:00:00.000Z",
          dates: [
            "2026-09-02T00:00:00.000Z",
            "2026-10-02T00:00:00.000Z",
            "2026-11-01T00:00:00.000Z",
          ],
        },
        {
          name: "sdk",
          url: "https://github.com/example/sdk/releases",
          releaseCount: 3,
          latest: "2026-11-16T00:00:00.000Z",
          dates: [
            "2026-09-17T00:00:00.000Z",
            "2026-10-17T00:00:00.000Z",
            "2026-11-16T00:00:00.000Z",
          ],
        },
      ],
      dates: [
        "2026-09-02T00:00:00.000Z",
        "2026-09-17T00:00:00.000Z",
        "2026-10-02T00:00:00.000Z",
        "2026-10-17T00:00:00.000Z",
        "2026-11-01T00:00:00.000Z",
        "2026-11-16T00:00:00.000Z",
      ],
      windowDays: 180,
    };
    const ghOnly = scoreDeployment({}, null, NOW, githubMonthly);
    expect(ghOnly.score).toBe(40);

    // Independent faster changelog (weekly = 20) beats monthly GitHub without interleaving.
    const withWeeklyChangelog = scoreDeployment(
      {},
      page("2026-11-20\n2026-11-13\n2026-11-06"),
      NOW,
      githubMonthly,
    );
    expect(withWeeklyChangelog.score).toBe(20);
  });
});

describe("reliability status feed and deduplication", () => {
  const NOW = Date.UTC(2026, 11, 3);

  it("merges official status feed outages, deduplicates matching incidents, and credits official feed checks", () => {
    const m = scoreReliability(
      {
        reliability: {
          status_page_url: "https://status.example.com",
          notable_outages: [
            {
              date: "2026-10-10",
              summary: "Example API database gateway outage",
              source: "https://news.example.com/outage",
            },
          ],
        },
      },
      NOW,
      {
        statusPageUrl: "https://status.example.com",
        feedUrl: "https://status.example.com/history.atom",
        outages: [
          {
            date: "2026-10-10",
            summary: "Example API database gateway outage",
            sourceUrl: "https://status.example.com/incidents/42",
          },
          {
            date: "2026-11-05",
            summary: "Example dashboard login latency degraded",
            sourceUrl: "https://status.example.com/incidents/43",
          },
        ],
      },
      "Example",
    );
    expect(m.noData).toBe(false);
    // 2 grouped outages (one deduplicated across news + status page, one unique): 30 + 2*15 - 15 = 45
    expect(m.score).toBe(45);
    expect(m.signals[0]).toEqual({
      text: "Public status page (official feed checked)",
      sourceUrl: "https://status.example.com",
      moreSources: ["https://status.example.com/history.atom"],
    });
    expect(m.signals).toHaveLength(3);
  });
});

describe("evidenceSummary", () => {
  it("counts scored metrics, total signals, and distinct official sources in canonical order", () => {
    const result: BoomerResult = {
      company: { name: "Example", domain: "example.com", logo: null },
      industry: null,
      score: 40,
      incomplete: false,
      missingMetrics: ["Time to Deployment"],
      researchedAt: "2026-12-03T00:00:00Z",
      cached: false,
      metrics: [
        {
          key: "security",
          name: "Security Incidents & Posture",
          baseWeight: 60,
          usedWeight: 60,
          score: 50,
          noData: false,
          explanation: "",
          signals: [
            {
              text: "SEC filing 8-K (2026-01-01): Item 1.05 material cybersecurity incident",
              sourceUrl: "https://www.sec.gov/1",
            },
          ],
        },
        {
          key: "agentic",
          name: "Agentic Support",
          baseWeight: 10,
          usedWeight: 13.33,
          score: 0,
          noData: false,
          explanation: "",
          signals: [
            { text: "OpenAPI docs: found (APIs.guru)", sourceUrl: "https://api.apis.guru/spec" },
            { text: "MCP server: found (MCP Registry)", sourceUrl: "https://mcp.example.com" },
          ],
        },
        {
          key: "deployment",
          name: "Time to Deployment",
          baseWeight: 10,
          usedWeight: 0,
          score: null,
          noData: true,
          explanation: "",
          signals: [],
        },
        {
          key: "vulnerabilities",
          name: "Vulnerabilities Fixed",
          baseWeight: 10,
          usedWeight: 13.33,
          score: 10,
          noData: false,
          explanation: "",
          signals: [
            {
              text: "CISA KEV lists 1 CVE",
              sourceUrl: "https://www.cisa.gov/known-exploited-vulnerabilities-catalog",
            },
            { text: "NVD sample: 2 CVEs", sourceUrl: "https://nvd.nist.gov/vuln/search" },
            {
              text: "Vendor CSAF feed (Example): 3 advisories",
              sourceUrl: "https://example.com/csaf",
            },
          ],
        },
        {
          key: "reliability",
          name: "Reliability",
          baseWeight: 10,
          usedWeight: 13.33,
          score: 15,
          noData: false,
          explanation: "",
          signals: [
            {
              text: "Public status page (official feed checked)",
              sourceUrl: "https://status.example.com",
            },
          ],
        },
      ],
    };
    expect(evidenceSummary(result)).toEqual({
      scoredMetrics: 4,
      totalMetrics: 5,
      signalCount: 7,
      officialSources: [
        "SEC",
        "NVD",
        "CISA KEV",
        "CSAF",
        "Status feed",
        "APIs.guru",
        "MCP Registry",
      ],
    });

    const withHibp: BoomerResult = {
      ...result,
      metrics: result.metrics.map((m) =>
        m.key === "security"
          ? {
              ...m,
              signals: [
                ...m.signals,
                {
                  text: "Verified data breach",
                  sourceUrl: "https://haveibeenpwned.com/PwnedWebsites#Ex",
                },
              ],
            }
          : m,
      ),
    };
    expect(evidenceSummary(withHibp).officialSources).toEqual([
      "SEC",
      "HIBP",
      "NVD",
      "CISA KEV",
      "CSAF",
      "Status feed",
      "APIs.guru",
      "MCP Registry",
    ]);
  });

  it("applies CISA KEV penalties (0-35), scores active KEV vendors with < 3 dated fixes, and ignores historical-only KEV without dated fixes", () => {
    expect(kevVulnerabilityPenalty(null)).toBe(0);
    expect(
      kevVulnerabilityPenalty({
        vendor: "Acme",
        total: 2,
        recent: 0,
        overdue: 0,
        cves: [],
        windowDays: 1095,
      }),
    ).toBe(0);
    expect(
      kevVulnerabilityPenalty({
        vendor: "Acme",
        total: 1,
        recent: 1,
        overdue: 0,
        cves: [],
        windowDays: 1095,
      }),
    ).toBe(7);
    expect(
      kevVulnerabilityPenalty({
        vendor: "Acme",
        total: 2,
        recent: 1,
        overdue: 1,
        cves: [],
        windowDays: 1095,
      }),
    ).toBe(22);
    expect(
      kevVulnerabilityPenalty({
        vendor: "Acme",
        total: 6,
        recent: 4,
        overdue: 3,
        cves: [],
        windowDays: 1095,
      }),
    ).toBe(35);

    const historicalOnly = scoreVulnerabilities({}, NOW, null, [officialCve("CVE-2026-1001", 5)], {
      vendor: "Acme",
      total: 2,
      recent: 0,
      overdue: 0,
      cves: [],
      windowDays: 1095,
    });
    expect(historicalOnly.noData).toBe(true);
    expect(historicalOnly.score).toBeNull();

    const activeKevFewFixes = scoreVulnerabilities(
      {},
      NOW,
      null,
      [officialCve("CVE-2026-1001", 5)],
      { vendor: "Acme", total: 2, recent: 1, overdue: 1, cves: [], windowDays: 1095 },
    );
    expect(activeKevFewFixes.noData).toBe(false);
    expect(activeKevFewFixes.score).toBe(47); // 25 baseline + 22 KEV penalty

    const zeroDayFixesPlusKev = scoreVulnerabilities(
      {},
      NOW,
      null,
      [
        officialCve("CVE-2026-1001", 0),
        officialCve("CVE-2026-1002", 0),
        officialCve("CVE-2026-1003", 0),
      ],
      { vendor: "Acme", total: 2, recent: 1, overdue: 1, cves: [], windowDays: 1095 },
    );
    expect(zeroDayFixesPlusKev.score).toBe(22);
  });

  it("caps non-security reweighting at 2x baseWeight and routes overflow back to Security posture", () => {
    expect(
      WEIGHTS.toolTiers +
        WEIGHTS.security +
        WEIGHTS.rateOfChange +
        WEIGHTS.hygiene +
        WEIGHTS.vulnerabilities +
        WEIGHTS.deployment +
        WEIGHTS.reliability +
        WEIGHTS.agentic,
    ).toBe(100);
    const customMetrics: Metric[] = [
      {
        key: "security",
        name: "Security posture",
        baseWeight: 20,
        usedWeight: 0,
        score: 50,
        noData: false,
        explanation: "",
        signals: [],
      },
      {
        key: "hygiene",
        name: "Email & web hygiene",
        baseWeight: 10,
        usedWeight: 0,
        score: 0,
        noData: false,
        explanation: "",
        signals: [],
      },
      {
        key: "agentic",
        name: "Agentic readiness",
        baseWeight: 10,
        usedWeight: 0,
        score: 100,
        noData: true,
        explanation: "",
        signals: [],
      },
      {
        key: "deployment",
        name: "Time to deployment",
        baseWeight: 20,
        usedWeight: 0,
        score: null,
        noData: true,
        explanation: "",
        signals: [],
      },
      {
        key: "vulnerabilities",
        name: "Vulnerabilities fixed",
        baseWeight: 20,
        usedWeight: 0,
        score: null,
        noData: true,
        explanation: "",
        signals: [],
      },
      {
        key: "reliability",
        name: "Reliability",
        baseWeight: 20,
        usedWeight: 0,
        score: null,
        noData: true,
        explanation: "",
        signals: [],
      },
    ];
    // Available weights: security (20) + hygiene (10) = 30.
    // Raw proportional: security = 66.67, hygiene = 33.33 -> 2x cap on hygiene = 20, overflow 13.33 routes to security -> security = 80.
    const combined = combine(customMetrics);
    expect(customMetrics[1]!.usedWeight).toBe(20);
    expect(customMetrics[0]!.usedWeight).toBeCloseTo(80, 6);
    expect(combined.score).toBe(40); // 80% * 50 + 20% * 0
    expect(scoreHygiene(null).noData).toBe(true);
  });

  it("blends Is Agentic readiness 65/35 with official API/OpenAPI/MCP checklist, scores standalone Is Agentic, and records Manufact MCP", () => {
    // Standalone Is Agentic when traditional checklist has no data (score 71 -> 29 cooked)
    const standalone = scoreAgentic(
      {},
      {
        isAgentic: {
          score: 71,
          scoreLabel: "Ready with a few material gaps",
          reportUrl: "https://is-agentic.com/scan/stripe.com",
          scannedAt: "2026-12-09T22:35:37.428Z",
        },
      },
    );
    expect(standalone.noData).toBe(false);
    expect(standalone.score).toBe(29);
    expect(standalone.signals[0]?.sourceUrl).toBe("https://is-agentic.com/scan/stripe.com");

    // Checklist: API 25 + OpenAPI 15 + MCP 35 found (llms.txt 10 & SDK/CLI 15 unknown count against score) -> 25 cooked; Is Agentic 80 (20 cooked) -> Math.round(25 * 0.65 + 20 * 0.35) = 23
    const blended = scoreAgentic(
      {},
      {
        publicApiUrl: "https://docs.stripe.com/api",
        openApiUrl: "https://github.com/stripe/openapi",
        isAgentic: {
          score: 80,
          scoreLabel: "Strong",
          reportUrl: "https://is-agentic.com/scan/stripe.com",
          scannedAt: null,
        },
        manufactMcp: {
          name: "stripe-mcp",
          slug: "stripe",
          serverUrl: "https://mcp.stripe.com/",
          catalogUrl: "https://manufact.com/mcp-catalog/stripe",
          score: 71,
          curated: true,
        },
      },
    );
    expect(blended.score).toBe(23);

    const full = buildScore(
      {
        security_program: {
          trust_page_url: "https://stripe.com/security",
          sources: ["https://stripe.com/security"],
        },
      },
      [],
      NOW,
      {
        agentic: {
          publicApiUrl: "https://docs.stripe.com/api",
          openApiUrl: "https://github.com/stripe/openapi",
          isAgentic: {
            score: 80,
            scoreLabel: "Strong",
            reportUrl: "https://is-agentic.com/scan/stripe.com",
            scannedAt: null,
          },
          manufactMcp: {
            name: "stripe-mcp",
            slug: "stripe",
            serverUrl: "https://mcp.stripe.com/",
            catalogUrl: "https://manufact.com/mcp-catalog/stripe",
            score: 71,
            curated: true,
          },
        },
      },
      "Stripe",
      "stripe.com",
    );
    const ev = evidenceSummary({
      company: { name: "Stripe", domain: "stripe.com", logo: null },
      industry: null,
      ...full,
      researchedAt: "2026-12-03T00:00:00Z",
      cached: false,
    });
    expect(ev.officialSources).toContain("Manufact");
    expect(ev.officialSources).toContain("Is Agentic");
  });

  it("explains Atlassian-style cooked agentic score 25 with direction and inputs (Readiness 76/100 + API/OpenAPI/MCP + unknown penalty)", () => {
    const atlassian = scoreAgentic(
      {
        agentic: {
          public_api: true,
          openapi_docs: true,
          mcp_server: true,
          sources: [
            "https://developer.atlassian.com/",
            "https://developer.atlassian.com/cloud/jira/platform/swagger-v3.v3.json",
            "https://support.atlassian.com/rovo/docs/getting-started-with-the-atlassian-remote-mcp-server/",
          ],
        },
      },
      {
        isAgentic: {
          score: 76,
          scoreLabel: "Ready",
          reportUrl: "https://is-agentic.com/scan/atlassian.com",
          scannedAt: "2026-12-10T00:00:00Z",
        },
      },
    );

    // Checklist API 25 + OpenAPI 15 + MCP 35 found (llms.txt 10 & SDK/CLI 15 unknown count against score) -> 25 cooked; Is Agentic 76 -> 24 cooked; Math.round(25*0.65 + 24*0.35) = 25
    expect(atlassian.score).toBe(25);
    expect(atlassian.explanation).toBe(
      "Readiness 76/100 from Is Agentic; API, OpenAPI, MCP found; llms.txt, SDK/CLI not checked (counts against score); cooked score 25 (lower = more ready).",
    );
  });

  it("validates v10.10 weights (24/24/20/8/6.4/6.4/5.6/5.6), Tool tiers No data, Rate of change, Agentic checklist split, and caps", () => {
    expect(AGENTIC_CHECKLIST_POINTS).toEqual({
      publicApi: 25,
      openApi: 15,
      mcp: 35,
      llmsTxt: 10,
      sdkOrCli: 15,
    });
    expect(Object.values(AGENTIC_CHECKLIST_POINTS).reduce((sum, p) => sum + p, 0)).toBe(100);
    expect(WEIGHTS).toEqual({
      toolTiers: 24,
      security: 24,
      rateOfChange: 20,
      agentic: 8,
      hygiene: 6.4,
      deployment: 6.4,
      vulnerabilities: 5.6,
      reliability: 5.6,
    });
    expect(Object.values(WEIGHTS).reduce((sum, w) => sum + w, 0)).toBeCloseTo(100, 10);

    // Every scored result includes Tool tiers with noData: true, score: null, usedWeight: 0, no sources.
    const scored = buildScore({}, [], NOW);
    const tt = scored.metrics.find((m) => m.key === "toolTiers");
    expect(tt).toEqual({
      key: "toolTiers",
      name: "Tool tiers",
      baseWeight: 24,
      usedWeight: 0,
      score: null,
      noData: true,
      explanation: TOOL_TIERS_NO_DATA_NOTE,
      signals: [],
    });
    expect(scored.metrics).toHaveLength(8);
    expect(scored.missingMetrics).toContain("Tool tiers");
    expect(coverageNote(scored.metrics)).toContain("Tool tiers");

    // Only Tool tiers missing and all 7 other metrics present => exact proportional effective weights (100/76).
    const toolTiersOnlyMissing: Metric[] = [
      scoreToolTiers(),
      {
        key: "security",
        name: "Security posture",
        baseWeight: WEIGHTS.security,
        usedWeight: 0,
        score: 20,
        noData: false,
        explanation: "",
        signals: [],
      },
      {
        key: "rateOfChange",
        name: "Rate of change",
        baseWeight: WEIGHTS.rateOfChange,
        usedWeight: 0,
        score: 40,
        noData: false,
        explanation: "",
        signals: [],
      },
      {
        key: "agentic",
        name: "Agentic readiness",
        baseWeight: WEIGHTS.agentic,
        usedWeight: 0,
        score: 30,
        noData: false,
        explanation: "",
        signals: [],
      },
      {
        key: "hygiene",
        name: "Email & web hygiene",
        baseWeight: WEIGHTS.hygiene,
        usedWeight: 0,
        score: 10,
        noData: false,
        explanation: "",
        signals: [],
      },
      {
        key: "deployment",
        name: "Time to deployment",
        baseWeight: WEIGHTS.deployment,
        usedWeight: 0,
        score: 15,
        noData: false,
        explanation: "",
        signals: [],
      },
      {
        key: "vulnerabilities",
        name: "Vulnerabilities fixed",
        baseWeight: WEIGHTS.vulnerabilities,
        usedWeight: 0,
        score: 25,
        noData: false,
        explanation: "",
        signals: [],
      },
      {
        key: "reliability",
        name: "Reliability",
        baseWeight: WEIGHTS.reliability,
        usedWeight: 0,
        score: 5,
        noData: false,
        explanation: "",
        signals: [],
      },
    ];
    const allSevenCombined = combine(toolTiersOnlyMissing);
    expect(allSevenCombined.incomplete).toBe(false);
    expect(allSevenCombined.missingMetrics).toEqual(["Tool tiers"]);
    expect(toolTiersOnlyMissing.find((m) => m.key === "toolTiers")?.usedWeight).toBe(0);
    expect(toolTiersOnlyMissing.find((m) => m.key === "security")?.usedWeight).toBeCloseTo(
      2400 / 76,
      6,
    );
    expect(toolTiersOnlyMissing.find((m) => m.key === "rateOfChange")?.usedWeight).toBeCloseTo(
      2000 / 76,
      6,
    );
    expect(toolTiersOnlyMissing.find((m) => m.key === "agentic")?.usedWeight).toBeCloseTo(
      800 / 76,
      6,
    );
    expect(toolTiersOnlyMissing.find((m) => m.key === "hygiene")?.usedWeight).toBeCloseTo(
      640 / 76,
      6,
    );
    expect(toolTiersOnlyMissing.find((m) => m.key === "deployment")?.usedWeight).toBeCloseTo(
      640 / 76,
      6,
    );
    expect(toolTiersOnlyMissing.find((m) => m.key === "vulnerabilities")?.usedWeight).toBeCloseTo(
      560 / 76,
      6,
    );
    expect(toolTiersOnlyMissing.find((m) => m.key === "reliability")?.usedWeight).toBeCloseTo(
      560 / 76,
      6,
    );
    expect(toolTiersOnlyMissing.reduce((sum, m) => sum + m.usedWeight, 0)).toBeCloseTo(100, 6);

    // Agentic missing + only Security (24) & Hygiene (6.4) available -> Hygiene 6.4*100/30.4 = 21.05 caps at 12.8 (2x6.4), Security = 87.2.
    const missingAgentic: Metric[] = [
      scoreToolTiers(),
      {
        key: "security",
        name: "Security posture",
        baseWeight: WEIGHTS.security,
        usedWeight: 0,
        score: 20,
        noData: false,
        explanation: "",
        signals: [],
      },
      {
        key: "rateOfChange",
        name: "Rate of change",
        baseWeight: WEIGHTS.rateOfChange,
        usedWeight: 0,
        score: null,
        noData: true,
        explanation: "",
        signals: [],
      },
      {
        key: "hygiene",
        name: "Email & web hygiene",
        baseWeight: WEIGHTS.hygiene,
        usedWeight: 0,
        score: 50,
        noData: false,
        explanation: "",
        signals: [],
      },
      {
        key: "vulnerabilities",
        name: "Vulnerabilities fixed",
        baseWeight: WEIGHTS.vulnerabilities,
        usedWeight: 0,
        score: null,
        noData: true,
        explanation: "",
        signals: [],
      },
      {
        key: "deployment",
        name: "Time to deployment",
        baseWeight: WEIGHTS.deployment,
        usedWeight: 0,
        score: null,
        noData: true,
        explanation: "",
        signals: [],
      },
      {
        key: "reliability",
        name: "Reliability",
        baseWeight: WEIGHTS.reliability,
        usedWeight: 0,
        score: null,
        noData: true,
        explanation: "",
        signals: [],
      },
      {
        key: "agentic",
        name: "Agentic readiness",
        baseWeight: WEIGHTS.agentic,
        usedWeight: 0,
        score: null,
        noData: true,
        explanation: "",
        signals: [],
      },
    ];
    combine(missingAgentic);
    expect(missingAgentic.find((m) => m.key === "agentic")?.usedWeight).toBe(0);
    expect(missingAgentic.find((m) => m.key === "hygiene")?.usedWeight).toBeCloseTo(12.8, 6);
    expect(missingAgentic.find((m) => m.key === "security")?.usedWeight).toBeCloseTo(87.2, 6);
  });

  it("caps Agentic at 16% effective weight (2x base 8) and routes overflow to Security", () => {
    // Case 1: Agentic (8) + Security (24) only => raw Agentic 25% caps at 16%, overflow 9% routes to Security (84%).
    const cappedWithOverflow: Metric[] = [
      scoreToolTiers(),
      {
        key: "security",
        name: "Security posture",
        baseWeight: WEIGHTS.security,
        usedWeight: 0,
        score: 20,
        noData: false,
        explanation: "",
        signals: [],
      },
      {
        key: "hygiene",
        name: "Email & web hygiene",
        baseWeight: WEIGHTS.hygiene,
        usedWeight: 0,
        score: null,
        noData: true,
        explanation: "",
        signals: [],
      },
      {
        key: "vulnerabilities",
        name: "Vulnerabilities fixed",
        baseWeight: WEIGHTS.vulnerabilities,
        usedWeight: 0,
        score: null,
        noData: true,
        explanation: "",
        signals: [],
      },
      {
        key: "deployment",
        name: "Time to deployment",
        baseWeight: WEIGHTS.deployment,
        usedWeight: 0,
        score: null,
        noData: true,
        explanation: "",
        signals: [],
      },
      {
        key: "reliability",
        name: "Reliability",
        baseWeight: WEIGHTS.reliability,
        usedWeight: 0,
        score: null,
        noData: true,
        explanation: "",
        signals: [],
      },
      {
        key: "agentic",
        name: "Agentic readiness",
        baseWeight: WEIGHTS.agentic,
        usedWeight: 0,
        score: 100,
        noData: false,
        explanation: "",
        signals: [],
      },
    ];
    const overflowCombined = combine(cappedWithOverflow);
    expect(cappedWithOverflow.find((m) => m.key === "agentic")?.usedWeight).toBeCloseTo(16, 6);
    expect(cappedWithOverflow.find((m) => m.key === "security")?.usedWeight).toBeCloseTo(84, 6);
    expect(overflowCombined.score).toBe(33); // 0.84 * 20 + 0.16 * 100 = 32.8 -> 33

    // Case 2: Real WEIGHTS with Security missing and only Agentic present => Agentic caps at 16%, result stays incomplete.
    const securityMissing: Metric[] = [
      scoreToolTiers(),
      {
        key: "security",
        name: "Security posture",
        baseWeight: WEIGHTS.security,
        usedWeight: 0,
        score: null,
        noData: true,
        explanation: "",
        signals: [],
      },
      {
        key: "hygiene",
        name: "Email & web hygiene",
        baseWeight: WEIGHTS.hygiene,
        usedWeight: 0,
        score: null,
        noData: true,
        explanation: "",
        signals: [],
      },
      {
        key: "vulnerabilities",
        name: "Vulnerabilities fixed",
        baseWeight: WEIGHTS.vulnerabilities,
        usedWeight: 0,
        score: null,
        noData: true,
        explanation: "",
        signals: [],
      },
      {
        key: "deployment",
        name: "Time to deployment",
        baseWeight: WEIGHTS.deployment,
        usedWeight: 0,
        score: null,
        noData: true,
        explanation: "",
        signals: [],
      },
      {
        key: "reliability",
        name: "Reliability",
        baseWeight: WEIGHTS.reliability,
        usedWeight: 0,
        score: null,
        noData: true,
        explanation: "",
        signals: [],
      },
      {
        key: "agentic",
        name: "Agentic readiness",
        baseWeight: WEIGHTS.agentic,
        usedWeight: 0,
        score: 50,
        noData: false,
        explanation: "",
        signals: [],
      },
    ];
    const missingCombined = combine(securityMissing);
    expect(securityMissing.find((m) => m.key === "agentic")?.usedWeight).toBeCloseTo(16, 6);
    expect(securityMissing.find((m) => m.key === "security")?.usedWeight).toBe(0);
    expect(missingCombined.score).toBeNull();
    expect(missingCombined.incomplete).toBe(true);
  });

  it("scores unknown Agentic checks with full penalty (all-unknown => 100), preserves unknown status, and drops third-party SDK URLs", () => {
    const completedNone = scoreAgentic(
      {},
      {
        checks: {
          publicApi: { status: "not_found", checkedUrl: "https://api.apis.guru/v2/list.json" },
          openApi: { status: "not_found", checkedUrl: "https://api.apis.guru/v2/list.json" },
          mcp: {
            status: "not_found",
            checkedUrl: "https://registry.modelcontextprotocol.io/v0/servers",
          },
          llmsTxt: { status: "not_found", checkedUrl: "https://acme.example/llms.txt" },
          sdkOrCli: { status: "not_found", checkedUrl: "https://github.com/acme" },
          isAgentic: { status: "not_found", checkedUrl: "https://is-agentic.com/api/v1/report" },
        },
      },
      { domain: "acme.example" },
    );
    expect(completedNone.noData).toBe(false);
    expect(completedNone.score).toBe(100);
    expect(completedNone.breakdown?.every((b) => b.status === "not_found")).toBe(true);

    // All five unknown => Agentic checklist scores 100 (not No data) and keeps status "unknown".
    const allUnknown = scoreAgentic(
      {},
      {
        checks: {
          publicApi: { status: "unknown", checkedUrl: "https://api.apis.guru/v2/list.json" },
          openApi: { status: "unknown", checkedUrl: "https://api.apis.guru/v2/list.json" },
          mcp: {
            status: "unknown",
            checkedUrl: "https://registry.modelcontextprotocol.io/v0/servers",
          },
          llmsTxt: {
            status: "unknown",
            checkedUrl: "https://acme.example/llms.txt",
            note: "HTTP 403",
          },
          sdkOrCli: { status: "unknown", checkedUrl: null },
          isAgentic: { status: "unknown", checkedUrl: "https://is-agentic.com/api/v1/report" },
        },
      },
      { domain: "acme.example" },
    );
    expect(allUnknown.noData).toBe(false);
    expect(allUnknown.score).toBe(100);
    expect(allUnknown.breakdown?.find((b) => b.label === "llms.txt")).toMatchObject({
      status: "unknown",
      points: 10,
      maxPoints: 10,
      summary: "Not checked (counts against score) · HTTP 403",
    });

    // Unknown check (llms.txt HTTP 403) carries its full penalty in the 100-point denominator, same as not_found.
    const unknownPenalized = scoreAgentic(
      {},
      {
        publicApiUrl: "https://acme.example/api",
        openApiUrl: "https://acme.example/openapi.json",
        checks: {
          mcp: {
            status: "not_found",
            checkedUrl: "https://registry.modelcontextprotocol.io/v0/servers",
          },
          llmsTxt: {
            status: "unknown",
            checkedUrl: "https://acme.example/llms.txt",
            note: "HTTP 403",
          },
          sdkOrCli: { status: "not_found", checkedUrl: "https://github.com/acme" },
        },
      },
      { domain: "acme.example" },
    );
    // Found: API 25 + OpenAPI 15 = 40. Denominator: all five checks = 100.
    // Cooked = round(100 * (1 - 40 / 100)) = 60.
    expect(unknownPenalized.score).toBe(60);
    expect(unknownPenalized.breakdown?.find((b) => b.label === "llms.txt")).toMatchObject({
      status: "unknown",
      points: 10,
      maxPoints: 10,
      summary: "Not checked (counts against score) · HTTP 403",
    });

    // Found MCP (35) and unknown SDK/CLI (15), others not_found => denominator 100, foundPoints 35, score 65.
    const mcpFoundSdkUnknown = scoreAgentic(
      {},
      {
        mcpServerUrl: "https://mcp.acme.example/",
        checks: {
          publicApi: { status: "not_found", checkedUrl: "https://acme.example/" },
          openApi: { status: "not_found", checkedUrl: "https://api.apis.guru/v2/list.json" },
          llmsTxt: { status: "not_found", checkedUrl: "https://acme.example/llms.txt" },
          sdkOrCli: { status: "unknown", checkedUrl: null },
        },
      },
      { domain: "acme.example" },
    );
    expect(mcpFoundSdkUnknown.noData).toBe(false);
    expect(mcpFoundSdkUnknown.score).toBe(65);
    expect(mcpFoundSdkUnknown.agenticChecks?.sdkOrCli.status).toBe("unknown");
    expect(mcpFoundSdkUnknown.breakdown?.find((b) => b.label === "SDK/CLI")).toMatchObject({
      status: "unknown",
      points: 15,
      maxPoints: 15,
      summary: "Not checked (counts against score)",
    });
    expect(
      mcpFoundSdkUnknown.breakdown
        ?.filter((b) => b.label !== "Is Agentic")
        .reduce((sum, b) => sum + b.maxPoints, 0),
    ).toBe(100);
    expect(
      mcpFoundSdkUnknown.breakdown
        ?.filter((b) => b.status === "found")
        .reduce((sum, b) => sum + b.maxPoints, 0),
    ).toBe(35);

    // No checks at all and no Is Agentic report => still No data.
    const emptyNoReport = scoreAgentic({}, null, { domain: "acme.example" });
    expect(emptyNoReport.noData).toBe(true);
    expect(emptyNoReport.score).toBeNull();

    // Unknown checks now count toward minimum checklist threshold, so checklist (100) blends 65/35 with Is Agentic (20 cooked) => 72.
    const oneCompletedWithIsAgentic = scoreAgentic(
      {},
      {
        isAgentic: {
          score: 80,
          scoreLabel: "Strong",
          reportUrl: "https://is-agentic.com/scan/acme.example",
          scannedAt: null,
        },
        checks: {
          llmsTxt: { status: "not_found", checkedUrl: "https://acme.example/llms.txt" },
          publicApi: { status: "unknown", checkedUrl: null },
          openApi: { status: "unknown", checkedUrl: null },
          mcp: { status: "unknown", checkedUrl: null },
          sdkOrCli: { status: "unknown", checkedUrl: null },
        },
      },
      { domain: "acme.example" },
    );
    expect(oneCompletedWithIsAgentic.noData).toBe(false);
    expect(oneCompletedWithIsAgentic.score).toBe(72);

    const oneCompletedOnly = scoreAgentic(
      {},
      {
        checks: {
          llmsTxt: { status: "not_found", checkedUrl: "https://acme.example/llms.txt" },
          publicApi: { status: "unknown", checkedUrl: null },
          openApi: { status: "unknown", checkedUrl: null },
          mcp: { status: "unknown", checkedUrl: null },
          sdkOrCli: { status: "unknown", checkedUrl: null },
        },
      },
      { domain: "acme.example" },
    );
    expect(oneCompletedOnly.noData).toBe(false);
    expect(oneCompletedOnly.score).toBe(100);

    // Forum URLs must be rejected from OpenAPI / MCP claims.
    const forumRejected = scoreAgentic(
      {
        agentic: {
          openapi_docs: true,
          openapi_url: "https://discuss.huggingface.co/t/openapi-key-compromised/55556",
          mcp_server: true,
          mcp_server_url: "https://community.openai.com/t/mcp-server/1234",
          sources: [
            "https://discuss.huggingface.co/t/openapi-key-compromised/55556",
            "https://community.openai.com/t/mcp-server/1234",
          ],
        },
      },
      null,
      { domain: "huggingface.co" },
    );
    expect(forumRejected.noData).toBe(true);
    expect(forumRejected.score).toBeNull();
    expect(forumRejected.signals).toEqual([]);

    const verifiedSdk = scoreAgentic(
      { agentic: { sdk_or_cli: true, sdk_or_cli_url: "https://github.com/acme/acme-sdk" } },
      { llmsTxtUrl: "https://docs.acme.example/llms.txt" },
      { domain: "acme.example", githubOrg: "acme" },
    );
    // SDK/CLI 15 + llms.txt 10 = 25 found; remaining 3 unknown (75) count against score -> 75.
    expect(verifiedSdk.score).toBe(75);
    expect(verifiedSdk.signals.map((s) => s.text)).toEqual([
      "llms.txt: found (docs.acme.example)",
      "SDK/CLI: found (GitHub)",
    ]);

    const thirdPartySdk = scoreAgentic(
      { agentic: { sdk_or_cli: true, sdk_or_cli_url: "https://github.com/randomuser/acme-sdk" } },
      null,
      { domain: "acme.example", githubOrg: "acme" },
    );
    expect(thirdPartySdk.noData).toBe(true);
    expect(thirdPartySdk.score).toBeNull();
    expect(thirdPartySdk.signals).toEqual([]);
  });

  it("drops unnamed placeholder subprocessor breaches in scoreSecurity while keeping real vendors", () => {
    const m = scoreSecurity(
      {
        security_program: {
          trust_page_url: "https://acme.example/trust",
          sources: ["https://acme.example/trust"],
        },
      },
      [],
      NOW,
      [],
      "Acme",
      null,
      [
        {
          vendorName: "AI Service Provider",
          vendorDomain: "placeholder.example",
          vendorScore: 50,
          severity: "high",
          severityReason: "disclosed breach",
          points: 9,
          incidentDate: "2026-08-01",
          incidentSummary: "Placeholder breach",
          sourceUrl: "https://hibp.example/placeholder",
          breachCount24m: 1,
        },
        {
          vendorName: "Okta",
          vendorDomain: "okta.com",
          vendorScore: 55,
          severity: "high",
          severityReason: "disclosed breach",
          points: 9,
          incidentDate: "2026-08-01",
          incidentSummary: "Real vendor breach",
          sourceUrl: "https://hibp.example/okta",
          breachCount24m: 1,
        },
      ],
    );

    expect(m.signals.some((s) => s.text.includes("AI Service Provider"))).toBe(false);
    expect(m.signals.some((s) => s.text.includes("Okta"))).toBe(true);
  });

  it("assigns Vendor advisory only to company/CNA domains and CVE record to cve.org/cveawg/nvd/mitre links", () => {
    const oktaFixUrl =
      "https://trust.okta.com/security-advisories/okta-verify-windows-auto-update-arbitrary-code-execution-cve-2024-0980/";
    const cveOrgUrl = "https://www.cve.org/CVERecord?id=CVE-2024-0980";
    const m = scoreVulnerabilities(
      {},
      NOW,
      null,
      [
        {
          id: "CVE-2024-0980",
          published: "2024-03-20T00:00:00.000Z",
          sourceUrl: cveOrgUrl,
          kev: false,
          fixDate: "2024-03-26T00:00:00.000Z",
          daysToFix: 6,
          fixSource: "vendor-advisory",
          fixSourceUrl: oktaFixUrl,
        },
      ],
      null,
      null,
      "okta.com",
    );
    expect(m.signals[0]).toMatchObject({
      text: "CVE-2024-0980 fixed 2024-03-26 (vendor advisory)",
      sourceUrl: oktaFixUrl,
      sourceLabel: "Vendor advisory",
      evidenceUrl: cveOrgUrl,
      evidenceLabel: "CVE record",
    });
    expect(signalSourceTag(m.signals[0]!, "okta.com")).toEqual({
      label: "Vendor advisory",
      official: true,
    });

    expect(resolveSignalLinkLabel(oktaFixUrl, "Vendor advisory", "okta.com")).toBe(
      "Vendor advisory",
    );
    expect(resolveSignalLinkLabel(cveOrgUrl, "Vendor advisory", "okta.com")).toBe("CVE record");
    expect(
      resolveSignalLinkLabel(
        "https://cveawg.mitre.org/api/cve/CVE-2024-0980",
        "Vendor advisory",
        "okta.com",
      ),
    ).toBe("CVE record");
    expect(
      resolveSignalLinkLabel(
        "https://nvd.nist.gov/vuln/detail/CVE-2024-0980",
        "Vendor advisory",
        "okta.com",
      ),
    ).toBe("CVE record");
    expect(isCveRegistryUrl("https://www.cve.org/CVERecord?id=CVE-2024-0980")).toBe(true);
    expect(isVendorAdvisoryHost(oktaFixUrl, "okta.com")).toBe(true);
    expect(isVendorAdvisoryHost("https://security.emc.com/advisories/1", "dell.com")).toBe(true);
    expect(isVendorAdvisoryHost("https://bleepingcomputer.com/news/okta", "okta.com")).toBe(false);
    expect(
      resolveSignalLinkLabel(
        "https://bleepingcomputer.com/news/okta",
        "Vendor advisory",
        "okta.com",
      ),
    ).toBe("bleepingcomputer.com");
    expect(
      signalSourceTag(
        {
          text: "CVE-2024-0980 fixed 2024-03-26",
          sourceUrl: cveOrgUrl,
          evidenceLabel: "Vendor advisory",
        },
        "okta.com",
      ),
    ).toEqual({ label: "CVE.org", official: true });
  });

  it("drops third-party PoC/blog vulnerability sources (e.g. GitLab CVE-2023-2825 on Occamsec) and keeps only accepted vendor/registry/verified-org sources", () => {
    const pocUrl = "https://github.com/Occamsec/CVE-2023-2825";
    const vendorUrl =
      "https://about.gitlab.com/releases/2023/05/23/critical-security-release-gitlab-16-0-1-released/";

    // Accepted sources
    expect(isAcceptedVulnSourceUrl(vendorUrl, { domain: "gitlab.com" })).toBe(true);
    expect(
      isAcceptedVulnSourceUrl("https://security.emc.com/advisories/1", { domain: "dell.com" }),
    ).toBe(true);
    expect(
      isAcceptedVulnSourceUrl("https://github.com/gitlabhq/gitlabhq/security/advisories/GHSA-1", {
        domain: "gitlab.com",
        githubOrg: "gitlabhq",
      }),
    ).toBe(true);
    expect(
      isAcceptedVulnSourceUrl("https://nvd.nist.gov/vuln/detail/CVE-2023-2825", {
        domain: "gitlab.com",
      }),
    ).toBe(true);
    expect(
      isAcceptedVulnSourceUrl("https://www.cve.org/CVERecord?id=CVE-2023-2825", {
        domain: "gitlab.com",
      }),
    ).toBe(true);
    expect(
      isAcceptedVulnSourceUrl("https://cveawg.mitre.org/api/cve/CVE-2023-2825", {
        domain: "gitlab.com",
      }),
    ).toBe(true);
    expect(
      isAcceptedVulnSourceUrl("https://www.cisa.gov/known-exploited-vulnerabilities-catalog", {
        domain: "gitlab.com",
      }),
    ).toBe(true);
    expect(
      isAcceptedVulnSourceUrl("https://github.com/advisories/GHSA-1234-5678-90ab", {
        domain: "gitlab.com",
      }),
    ).toBe(true);
    expect(
      isAcceptedVulnSourceUrl("https://osv.dev/vulnerability/GHSA-1234-5678-90ab", {
        domain: "gitlab.com",
      }),
    ).toBe(true);
    expect(
      isAcceptedVulnSourceUrl("https://docs.github.com/en/code-security", {
        domain: "github.com",
        githubOrg: "github",
      }),
    ).toBe(true);
    expect(
      isAcceptedVulnSourceUrl("https://github.com/github/advisory-database", {
        domain: "github.com",
        githubOrg: "github",
      }),
    ).toBe(true);

    // Rejected sources
    expect(isAcceptedVulnSourceUrl(pocUrl, { domain: "gitlab.com" })).toBe(false);
    expect(isAcceptedVulnSourceUrl(pocUrl, { domain: "gitlab.com", githubOrg: "gitlabhq" })).toBe(
      false,
    );
    expect(isAcceptedVulnSourceUrl(pocUrl, { domain: "github.com", githubOrg: "github" })).toBe(
      false,
    );
    expect(
      isAcceptedVulnSourceUrl("https://bleepingcomputer.com/news/security/gitlab-cve-2023-2825/", {
        domain: "gitlab.com",
      }),
    ).toBe(false);
    expect(
      isAcceptedVulnSourceUrl("https://gitlab-security.evil.example/CVE-2023-2825", {
        domain: "gitlab.com",
      }),
    ).toBe(false);
    expect(
      isAcceptedVulnSourceUrl("http://about.gitlab.com/releases/2023/05/23/", {
        domain: "gitlab.com",
      }),
    ).toBe(false);

    // Research-only CVE with only Occamsec PoC is completely dropped (no score, no signal)
    const droppedOnly = scoreVulnerabilities(
      { vulnerabilities: [{ id: "CVE-2023-2825", patched: true, days_to_fix: 1, source: pocUrl }] },
      NOW,
      null,
      [],
      null,
      null,
      "gitlab.com",
      "gitlabhq",
    );
    expect(droppedOnly.noData).toBe(true);
    expect(droppedOnly.score).toBeNull();
    expect(droppedOnly.signals).toEqual([]);

    // Paired with an undated official record: Occamsec is dropped, never added to moreSources or treated as patched
    const officialUndated: CveOfficialRecord = {
      id: "CVE-2023-2825",
      published: "2023-05-24T00:00:00.000Z",
      sourceUrl: "https://nvd.nist.gov/vuln/detail/CVE-2023-2825",
      kev: true,
      fixDate: null,
      daysToFix: null,
      fixSource: null,
      fixSourceUrl: null,
    };
    const pairedUndated = scoreVulnerabilities(
      { vulnerabilities: [{ id: "CVE-2023-2825", patched: true, source: pocUrl }] },
      NOW,
      null,
      [officialUndated],
      null,
      null,
      "gitlab.com",
      "gitlabhq",
    );
    expect(pairedUndated.noData).toBe(true);
    expect(pairedUndated.signals).toEqual([
      {
        text: "CVE-2023-2825: no dated fix record found",
        sourceUrl: "https://cveawg.mitre.org/api/cve/CVE-2023-2825",
      },
    ]);

    // Mixed Occamsec + accepted vendor source for same CVE keeps only the accepted vendor source
    const mixed = scoreVulnerabilities(
      {
        vulnerabilities: [
          { id: "CVE-2023-2825", patched: true, days_to_fix: 2, source: pocUrl },
          { id: "CVE-2023-2825", patched: true, days_to_fix: 2, source: vendorUrl },
        ],
      },
      NOW,
      null,
      [],
      null,
      null,
      "gitlab.com",
      "gitlabhq",
    );
    expect(mixed.noData).toBe(false);
    expect(mixed.signals).toEqual([
      {
        text: "CVE-2023-2825: patched · 2 days to fix",
        sourceUrl: vendorUrl,
      },
    ]);

    // buildScore wires official.github.org so verified org repos are accepted while third-party repos stay dropped
    const built = buildScore(
      {
        security_program: { trust_page_url: "https://about.gitlab.com/security/" },
        vulnerabilities: [
          { id: "CVE-2023-2825", patched: true, days_to_fix: 2, source: pocUrl },
          {
            id: "CVE-2024-0402",
            patched: true,
            days_to_fix: 3,
            source: "https://github.com/gitlabhq/gitlabhq/security/advisories/GHSA-1",
          },
        ],
      },
      [],
      NOW,
      {
        github: {
          org: "gitlabhq",
          orgUrl: "https://github.com/gitlabhq",
          repos: [],
          dates: [],
          windowDays: 180,
        },
      },
      "GitLab",
      "gitlab.com",
    );
    const vulnMetric = built.metrics.find((m) => m.key === "vulnerabilities")!;
    expect(vulnMetric.signals).toEqual([
      {
        text: "CVE-2024-0402: patched · 3 days to fix",
        sourceUrl: "https://github.com/gitlabhq/gitlabhq/security/advisories/GHSA-1",
      },
    ]);
  });
});
