import { describe, it, expect } from "vitest";
import { ANNUAL_CONTROLS } from "@/lib/annual-controls.server";
import { reviewedAnnualControl, withReviewedControls } from "@/lib/control-review.server";
import {
  BASELINE_METHOD_VERSION,
  CURRENT_METHOD_VERSION,
  SHADOW_METHOD_VERSION,
  canReuseMethod,
} from "@/lib/history";
import { attachTrial, presentLookup } from "@/lib/scoring-trial.server";
import { assessEvidence } from "@/lib/public-metrics";
import { buildScore, type BoomerResult } from "@/lib/scoring";
import { signalSourceTag } from "@/lib/signal-tags";
import { evaluateTrustPolicy, parseTrustPolicyParams } from "@/lib/trust-policy";
import { evaluateStackAudit, parseStackAuditPolicy } from "@/lib/stack-audit";
import { flagVendorFromResult } from "@/lib/subprocessors";
import { isLookupCurrentAndComplete } from "@/lib/backfill";

const now = Date.parse("2026-12-16T12:00:00Z");
function fixture(domain = "aecom.com"): BoomerResult {
  return {
    company: { name: "Test", domain, logo: null },
    industry: null,
    cached: true,
    researchedAt: new Date(now).toISOString(),
    methodVersion: SHADOW_METHOD_VERSION,
    ...buildScore({}, [], now),
  };
}
describe("documented security controls", () => {
  it("checks each reviewed annual source and rejects lookalikes, stale and future evidence", () => {
    expect(new Set(ANNUAL_CONTROLS.map((t) => t[0])).size).toBe(ANNUAL_CONTROLS.length);
    for (const [domain, issuer, cik, filedOn, kind, url] of ANNUAL_CONTROLS) {
      expect(reviewedAnnualControl(domain, now)).toMatchObject({
        issuer,
        cik,
        filedOn,
        url,
        control: expect.any(String),
      });
      expect(kind).toBeTruthy();
      expect(reviewedAnnualControl(domain, Date.parse(filedOn) - 1)).toBeNull();
      expect(reviewedAnnualControl(domain, Date.parse(filedOn) + 549 * 86400000)).toBeNull();
    }
    expect(reviewedAnnualControl("aecom.com.other.example", now)).toBeNull();
    expect(reviewedAnnualControl("other.example", now)).toBeNull();
  });
  it("keeps all 35 control points and labels the source without implying an incident", () => {
    const base = fixture();
    const out = withReviewedControls(base, now);
    expect(base.score).toBeNull();
    expect(out).toMatchObject({
      methodVersion: CURRENT_METHOD_VERSION,
      incomplete: false,
      score: 47.6,
    });
    const sec = out.metrics.find((m) => m.key === "security")!;
    expect(sec.score).toBe(35);
    expect(sec.usedWeight).toBeCloseTo(16);
    expect(sec.signals).toHaveLength(1);
    expect(signalSourceTag(sec.signals[0]!)).toEqual({ label: "SEC 10-K", official: true });
    expect(flagVendorFromResult(out, now).recentBreach).toBe(false);
    expect(assessEvidence(out)).toMatchObject({ confidence: "limited", label: "Limited evidence" });
    expect(withReviewedControls(out, now)).toEqual(out);
    // Isolate the limit check with a known percentile in an eligible pool.
    const ranked = {
      ...out,
      score: 61,
      rankPool: {
        asOf: new Date().toISOString(),
        size: 101,
        methodVersion: CURRENT_METHOD_VERSION,
      },
    };
    const defaultGate = evaluateTrustPolicy(ranked, null, parseTrustPolicyParams({}));
    expect(defaultGate).toMatchObject({
      pass: false,
      breached: false,
      evidence: { confidence: "limited" },
    });
    const gate = evaluateTrustPolicy(ranked, null, parseTrustPolicyParams({ maxScore: 65 }));
    expect(gate).toMatchObject({
      pass: true,
      breached: false,
      evidence: { confidence: "limited" },
    });
    const batch = evaluateStackAudit(
      [{ domain: out.company.domain, result: ranked, subprocessors: null }],
      parseStackAuditPolicy({ maxScore: 65 }),
      "https://example.test",
    );
    expect(batch.vendors[0]).toMatchObject({ pass: true, limitedEvidence: true });
    expect(batch.markdownReport).toContain("limited evidence");
    const urgent = {
      ...ranked,
      incidentWatch: { level: "urgent" as const, stale: false, asOf: "2026-12-16", incidents: [] },
    };
    expect(evaluateTrustPolicy(urgent, null, parseTrustPolicyParams({})).pass).toBe(false);
  });
  it("keeps the paired experiment unchanged with and without a recording window", () => {
    const domain = "aecom.com";
    const base = { ...fixture(domain), methodVersion: BASELINE_METHOD_VERSION };
    const stored = attachTrial(base, { domain, now }, null, true);
    expect(stored.score).toBe(47.6);
    expect(stored._trial?.latest).toMatchObject({
      score: null,
      methodVersion: SHADOW_METHOD_VERSION,
      baseline: null,
    });
    const publicCard = presentLookup(stored, [], now);
    expect(publicCard.score).toBe(47.6);
    expect(publicCard).not.toHaveProperty("_trial");
    const closed = attachTrial(base, { domain, now }, null, false);
    expect(closed.score).toBe(47.6);
    expect(closed._trial).toBeUndefined();
  });
  it("does not invent eligibility, displace stronger evidence or replace incident history", () => {
    expect(withReviewedControls(fixture("unknown.example"), now).incomplete).toBe(true);
    const verified = fixture();
    Object.assign(verified, {
      ...buildScore({ security_program: { trust_page_url: "https://aecom.com/trust" } }, [], now),
    });
    const out = withReviewedControls(verified, now);
    expect(out.score).toBe(verified.score);
    expect(out.annualControl).toBeUndefined();
    const incident = { ...verified, confirmedIncident: true };
    expect(withReviewedControls(incident, now).score).toBe(incident.score);
  });
  it("removes a mismatched trust page and a non-security certificate from this review", () => {
    for (const [domain, url] of [
      ["energytransfer.com", "https://getenergy.com/trust-center/vulnerability-disclosure"],
      [
        "ingredion.com",
        "https://www.ingredion.com/content/dam/ingredion/technical-documents/na/ISO%209001%20Certificate%20Winston%20-Salem.pdf",
      ],
    ] as const) {
      const base = fixture(domain);
      const m = base.metrics.find((v) => v.key === "security")!;
      m.score = 20;
      m.noData = false;
      m.signals = [
        {
          text:
            domain === "ingredion.com"
              ? "Certifications: ISO 9001"
              : "Public trust / security page",
          sourceUrl: url,
        },
      ];
      const out = withReviewedControls(base, now);
      expect(out.score).toBe(47.6);
      expect(out.annualControl?.url).toContain("www.sec.gov/");
      expect(JSON.stringify(out.metrics)).not.toContain(url);
    }
  });
  it("guards unresolved retries against namesakes, generic pages and unrelated certificates", () => {
    const domain = "vendor.example";
    for (const [sourceUrl, text, valid] of [
      ["https://vendor.example.other/security", "Public trust / security page", false],
      ["https://vendor.example/privacy", "Public trust / security page", false],
      ["https://vendor.example/certs", "Certifications: ISO 9001", false],
      [
        "https://vendor.example/security",
        "No public bug bounty or disclosure program found",
        false,
      ],
      ["https://trust.vendor.example/", "Public trust / security page", true],
      ["https://vendor.example/certificates", "Certifications: ISO 27001", true],
    ] as const) {
      const base = fixture(domain);
      const sec = base.metrics.find((m) => m.key === "security")!;
      Object.assign(sec, {
        signals: [{ text, sourceUrl }],
        score: 21,
        noData: false,
        usedWeight: 100,
      });
      Object.assign(base, { score: 21, incomplete: false });
      const out = withReviewedControls(base, now, true);
      expect(out.incomplete).toBe(!valid);
      expect(out.score).toBe(valid ? 21 : null);
    }
  });
  it("treats earlier v10 inputs as stale so the queue rescores them under v10.4-discovery-floor", () => {
    expect(canReuseMethod(SHADOW_METHOD_VERSION, CURRENT_METHOD_VERSION)).toBe(false);
    expect(canReuseMethod("v10.1-documented-controls", CURRENT_METHOD_VERSION)).toBe(false);
    expect(canReuseMethod("v10.1-review-pending", CURRENT_METHOD_VERSION)).toBe(false);
    expect(canReuseMethod("v10.2-review-pending", CURRENT_METHOD_VERSION)).toBe(false);
    expect(canReuseMethod("v10.3-vendor-advisories", CURRENT_METHOD_VERSION)).toBe(false);
    expect(canReuseMethod(BASELINE_METHOD_VERSION, CURRENT_METHOD_VERSION)).toBe(false);
    expect(canReuseMethod(CURRENT_METHOD_VERSION, CURRENT_METHOD_VERSION)).toBe(true);
    expect(
      isLookupCurrentAndComplete(
        { incomplete: false, score: 0, method_version: SHADOW_METHOD_VERSION },
        CURRENT_METHOD_VERSION,
      ),
    ).toBe(false);
    expect(
      isLookupCurrentAndComplete(
        { incomplete: false, score: 0, method_version: CURRENT_METHOD_VERSION },
        CURRENT_METHOD_VERSION,
      ),
    ).toBe(true);
  });
});
