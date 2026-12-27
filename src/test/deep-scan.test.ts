import { CURRENT_METHOD_VERSION } from "@/lib/history";
import { describe, expect, it } from "vitest";
import {
  buildPreviewDossier,
  computeFixPlaybook,
  CREDIT_TOPUP_PACKS,
  isMonetizationEnabled,
  MONITORING_PRESETS,
  quoteMonitoringPlan,
  renderDeepDossierMarkdown,
  sanitizeDeepDossier,
  simulateSelectedFixes,
  WORK_CREDIT_COSTS,
} from "@/lib/deep-scan";
import { buildScore, operatingSubtotal, type BoomerResult } from "@/lib/scoring";

const sampleResult: BoomerResult = {
  company: { name: "Acme Cloud", domain: "acme.test", logo: null },
  industry: "Tech/Cloud",
  score: 48,
  incomplete: false,
  methodVersion: "v7-subprocessor-hacks",
  researchedAt: "2026-12-08T12:00:00Z",
  cached: true,
  missingMetrics: [],
  metrics: [
    {
      key: "security",
      name: "Security posture",
      baseWeight: 45,
      usedWeight: 45,
      score: 49,
      noData: false,
      explanation: "",
      breakdown: [
        { label: "Incident history", points: 0, maxPoints: 65, summary: "0 incidents" },
        { label: "Disclosure & bounty", points: 13, maxPoints: 13, summary: "None verified" },
        { label: "Certifications & audits", points: 14, maxPoints: 14, summary: "None found" },
        { label: "Trust transparency", points: 8, maxPoints: 8, summary: "No public trust page" },
        {
          label: "Sub-processor hacks",
          points: 14,
          maxPoints: 25,
          summary: "1 breached vendor (Okta: critical)",
        },
      ],
      signals: [
        {
          text: "Sub-processor hack (critical, +14 pts): Okta (2026-11-15) — SEC 8-K",
          sourceUrl: "https://www.sec.gov/Archives/edgar/data/1/8k.htm",
        },
      ],
    },
    {
      key: "vulnerabilities",
      name: "Vulnerabilities fixed",
      baseWeight: 15,
      usedWeight: 15,
      score: 40,
      noData: false,
      explanation: "",
      signals: [{ text: "CVE-2026-1: fixed in 80 days", sourceUrl: "https://nvd.nist.gov/1" }],
    },
    {
      key: "deployment",
      name: "Time to deployment",
      baseWeight: 15,
      usedWeight: 15,
      score: 65,
      noData: false,
      explanation: "",
      signals: [],
    },
    {
      key: "reliability",
      name: "Reliability",
      baseWeight: 15,
      usedWeight: 15,
      score: 30,
      noData: false,
      explanation: "",
      signals: [],
    },
    {
      key: "agentic",
      name: "Agentic readiness",
      baseWeight: 10,
      usedWeight: 10,
      score: 65,
      noData: false,
      explanation: "",
      signals: [{ text: "Public API: found", sourceUrl: "https://acme.test/developers" }],
    },
  ],
};

describe("Spreadjam hybrid pricing & Work Credits", () => {
  it("gates monetization strictly to explicit VITE_ENABLE_MONETIZATION=true", () => {
    expect(isMonetizationEnabled(undefined)).toBe(false);
    expect(isMonetizationEnabled("")).toBe(false);
    expect(isMonetizationEnabled("false")).toBe(false);
    expect(isMonetizationEnabled("TRUE")).toBe(true);
    expect(isMonetizationEnabled(" true ")).toBe(true);
  });

  it("scales monitoring plan pricing monotonically across counts and cadences and matches presets", () => {
    expect(WORK_CREDIT_COSTS.trackingScan).toBe(0);
    expect(WORK_CREDIT_COSTS.deepScan).toBe(100);
    expect(CREDIT_TOPUP_PACKS.map((p) => p.priceUsd)).toEqual([39, 149, 499]);

    for (const preset of MONITORING_PRESETS) {
      const q = quoteMonitoringPlan({ companyCount: preset.companyCount, cadence: preset.cadence });
      expect(q.monthlyPriceUsd).toBe(preset.monthlyPriceUsd);
      expect(q.monthlyCredits).toBe(preset.monthlyCredits);
    }

    for (const count of [5, 25, 50, 100]) {
      const weekly = quoteMonitoringPlan({ companyCount: count, cadence: "weekly" });
      const eod = quoteMonitoringPlan({ companyCount: count, cadence: "every_other_day" });
      const daily = quoteMonitoringPlan({ companyCount: count, cadence: "daily" });
      expect(weekly.monthlyPriceUsd).toBeLessThan(eod.monthlyPriceUsd);
      expect(eod.monthlyPriceUsd).toBeLessThan(daily.monthlyPriceUsd);
      expect(weekly.monthlyCredits).toBeLessThan(eod.monthlyCredits);
      expect(eod.monthlyCredits).toBeLessThan(daily.monthlyCredits);
    }
  });
});

describe("Fix Playbook, simulation & dossier sanitization", () => {
  it("computes deterministic fixes and accurately simulates partial and full selections", () => {
    const playbook = computeFixPlaybook(sampleResult, {
      status: "found",
      sourceUrl: "https://acme.test/subprocessors",
      summary: "Relies on 3 sub-processors; +14 Security posture pts",
      totalPenaltyPoints: 14,
      vendors: [
        {
          name: "Okta",
          linked: { domain: "okta.com", name: "Okta", score: 88, incomplete: false },
          recentBreach: true,
          kev: false,
          hackSeverity: "critical",
          hackPoints: 14,
        },
      ],
    });

    expect(playbook.currentScore).toBe(48);
    expect(playbook.actions.map((a) => a.id)).toEqual(
      expect.arrayContaining([
        "sec-subprocessors",
        "sec-certs",
        "sec-disclosure",
        "deploy-cadence",
        "vuln-remediation",
        "sec-trust-page",
        "agentic-mcp",
        "agentic-openapi",
        "rel-status-page",
      ]),
    );
    expect(playbook.projectedScore).toBeLessThan(20);
    expect(playbook.totalPotentialDrop).toBe(48 - playbook.projectedScore!);

    const quickOnly = simulateSelectedFixes(
      sampleResult,
      ["sec-trust-page", "sec-disclosure"],
      playbook.actions,
    );
    expect(quickOnly.projectedScore).toBe(39);
    expect(quickOnly.delta).toBe(9);
  });

  it("preserves the 81–100 breach floor when simulating fixes on a breached company", () => {
    const breached: BoomerResult = {
      ...sampleResult,
      score: 90,
      autoCookedReason: "Confirmed breach",
      metrics: sampleResult.metrics.map((m) =>
        m.key === "security"
          ? {
              ...m,
              score: 90,
              rawScore: 49,
              breachFloor: true,
            }
          : m,
      ),
    };
    const playbook = computeFixPlaybook(breached);
    expect(playbook.breachFloorActive).toBe(true);
    expect(playbook.projectedScore).toBeGreaterThanOrEqual(81);
    expect(playbook.projectedScore).toBeLessThan(90);
  });

  it("strips unapproved URLs and renders grounded Markdown dossier", () => {
    const allowed = new Set([
      "https://acme.test/trust",
      "https://www.sec.gov/Archives/edgar/data/1/8k.htm",
    ]);
    const sanitized = sanitizeDeepDossier(
      {
        headline: "Acme Cloud audit",
        verdict: "Moderate risk with recoverable quick wins.",
        keyFindings: ["Missing trust portal"],
        claimLedger: [
          {
            claim: "Valid cited claim",
            category: "subprocessors",
            status: "risk",
            impact: "Security +14",
            sources: [
              "https://www.sec.gov/Archives/edgar/data/1/8k.htm",
              "https://evil.example/hallucinated",
            ],
          },
          {
            claim: "Drop me completely",
            category: "security",
            status: "gap",
            impact: "None",
            sources: ["https://hallucinated.example/404"],
          },
        ],
        subprocessorAnalysis: {
          summary: "1 vendor breached",
          criticalVendors: ["Okta"],
          recommendedActions: ["Audit tokens"],
        },
        prioritizedFixes: [
          {
            title: "Launch Trust Page",
            rationale: "Fast win",
            estimatedImpact: "-4 pts",
            owner: "Security",
          },
        ],
      },
      allowed,
      "2026-12-08T12:00:00Z",
      "ultra",
    );

    expect(sanitized?.claimLedger).toHaveLength(1);
    expect(sanitized?.claimLedger[0]?.sources).toEqual([
      "https://www.sec.gov/Archives/edgar/data/1/8k.htm",
    ]);

    const preview = buildPreviewDossier(sampleResult, null, 34);
    const md = renderDeepDossierMarkdown(preview);
    expect(md).toContain("# Boomer Index Deep Research Dossier: Acme Cloud (acme.test)");
    expect(md).toContain("Peer Avg:** 34% cooked");
    expect(md).toContain("## Ranked Fix Playbook");
    expect(md).toContain("https://www.sec.gov/Archives/edgar/data/1/8k.htm");
  });
});

it("keeps missing inputs neutral in current projections and recalculates a blended checklist", () => {
  const now = Date.parse("2026-12-26");
  const build = (hasMcp: boolean) =>
    buildScore(
      {
        security_program: {
          trust_page_url: "https://acme.test/trust",
          sources: ["https://acme.test/trust"],
        },
      },
      [],
      now,
      {
        agentic: {
          isAgentic: {
            score: 80,
            scoreLabel: "Ready",
            reportUrl: "https://is-agentic.com/scan/acme.test",
            scannedAt: new Date(now).toISOString(),
          },
          ...(hasMcp ? { mcpServerUrl: "https://acme.test/mcp" } : {}),
        },
      },
      "Acme",
      "acme.test",
    );
  const base = build(false);
  const result: BoomerResult = {
    ...sampleResult,
    ...base,
    methodVersion: CURRENT_METHOD_VERSION,
    score: 3,
    rawScore: base.score,
  };
  const before = structuredClone(result);
  const { actions } = computeFixPlaybook(result);
  expect(simulateSelectedFixes(result, [], actions)).toEqual({
    projectedScore: base.score,
    delta: 0,
  });
  // The blended penalty goes from round(50 × .65 + 7) to round(33 × .65 + 7).
  expect(actions.find((a) => a.id === "agentic-mcp")?.metricPointsSaved).toBe(12);
  expect(simulateSelectedFixes(result, ["agentic-mcp"], actions).projectedScore).toBe(
    build(true).score,
  );
  const legacyScore = (hasMcp: boolean) =>
    Number(((2 * operatingSubtotal(build(hasMcp).metrics) + 50) / 3).toFixed(6));
  const legacy = { ...result, methodVersion: "v11-ai-native", rawScore: legacyScore(false) };
  expect(simulateSelectedFixes(legacy, [], actions).projectedScore).toBe(legacy.rawScore);
  expect(simulateSelectedFixes(legacy, ["agentic-mcp"], actions).projectedScore).toBe(
    legacyScore(true),
  );
  expect(result).toEqual(before);
});
