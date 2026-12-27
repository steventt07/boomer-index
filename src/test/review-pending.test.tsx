import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { UnifiedLeaderboard } from "@/components/unified-leaderboard";
import { buildCompanyPageHead } from "@/lib/company-seo";
import { ALL_INDUSTRIES } from "@/lib/industry-stats";
import { REVIEWS_2026_12 } from "@/lib/incident-reviews-2026-12";
import { INCIDENT_REVIEWS } from "@/lib/incident-reviews.server";
import { reconcileIncidents, watchFor } from "@/lib/incident-watch";
import { toLeaderboardRow } from "@/lib/leaderboard";
import { handleMcpJsonRpc, type McpServerDependencies } from "@/lib/mcp-server";
import { assessEvidence } from "@/lib/public-metrics";
import {
  assessReviewPending,
  assessThinEvidence,
  REVIEW_PENDING_BADGE,
  THIN_EVIDENCE_TAG,
} from "@/lib/review-pending";
import { CURRENT_METHOD_VERSION } from "@/lib/history";
import {
  buildMarkdownSummary,
  buildScoreBadgeSvg,
  buildScoreCardSvg,
  buildSharePostText,
} from "@/lib/share-card";
import { evaluateTrustPolicy, parseTrustPolicyParams } from "@/lib/trust-policy";
import type { BoomerResult } from "@/lib/scoring";

afterEach(() => {
  cleanup();
});

const NOW_MS = Date.parse("2026-12-16T18:00:00Z");

function makeResult(overrides: Partial<BoomerResult> = {}): BoomerResult {
  return {
    company: { name: "Acme Cloud", domain: "acme.test", logo: null },
    industry: "Tech/Cloud",
    score: 12,
    incomplete: false,
    methodVersion: CURRENT_METHOD_VERSION,
    researchedAt: "2026-12-16T12:00:00Z",
    cached: true,
    missingMetrics: [],
    metrics: [
      {
        key: "security",
        name: "Security posture",
        baseWeight: 40,
        usedWeight: 40,
        score: 8,
        noData: false,
        explanation: "Clean.",
        signals: [{ text: "Public trust / security page", sourceUrl: "https://acme.test/trust" }],
      },
      {
        key: "hygiene",
        name: "Email & web hygiene",
        baseWeight: 15,
        usedWeight: 15,
        score: 0,
        noData: false,
        explanation: "DMARC reject.",
        signals: [],
      },
      {
        key: "vulnerabilities",
        name: "Vulnerabilities fixed",
        baseWeight: 15,
        usedWeight: 15,
        score: 15,
        noData: false,
        explanation: "Patched quickly.",
        signals: [],
      },
      {
        key: "deployment",
        name: "Time to deployment",
        baseWeight: 10,
        usedWeight: 10,
        score: 20,
        noData: false,
        explanation: "Releases weekly.",
        signals: [],
      },
    ],
    ...overrides,
  };
}

describe("Fix 2: assessReviewPending", () => {
  it("flags unreviewed SEC 8-K Item 1.05 filings within 5 years and ignores filings past 5 years", () => {
    const filingResult = makeResult({
      incidentWatch: {
        level: "review",
        asOf: "2026-12-16",
        stale: false,
        incidents: [1, 2, 3].map((n) => ({
          id: `https://www.sec.gov/Archives/edgar/data/1/filing-${n}.htm`,
          domain: "acme.test",
          service: "acme.test",
          sources: [`https://www.sec.gov/Archives/edgar/data/1/filing-${n}.htm`],
          occurredOn: null,
          publishedOn: `2025-0${n}-01`,
          reviewedOn: "2026-12-16",
          firstSeen: `2025-0${n}-01`,
          basis: "filing",
          role: "unclear",
          finding: "reported",
          status: "unknown",
          impact: null,
          headline: "Material incident",
        })),
      },
    });
    const assessed = assessReviewPending(filingResult, NOW_MS);
    expect(assessed.pending).toBe(true);
    expect(assessed.reasons).toEqual(["3 SEC 8-K Item 1.05 filings, not reviewed yet"]);
    expect(assessed.details[0]?.sources).toHaveLength(3);

    const oldFilingResult = makeResult({
      incidentWatch: {
        level: "none",
        asOf: "2026-12-16",
        stale: false,
        incidents: [
          {
            id: "https://www.sec.gov/Archives/edgar/data/1/old.htm",
            domain: "acme.test",
            service: "acme.test",
            sources: ["https://www.sec.gov/Archives/edgar/data/1/old.htm"],
            occurredOn: null,
            publishedOn: "2020-01-01",
            reviewedOn: "2026-12-16",
            firstSeen: "2020-01-01",
            basis: "filing",
            role: "unclear",
            finding: "reported",
            status: "unknown",
            impact: null,
          },
        ],
      },
    });
    expect(assessReviewPending(oldFilingResult, NOW_MS)).toEqual({
      pending: false,
      reasons: [],
      details: [],
    });
  });

  it("flags unreviewed direct breach reports within 3 years while ignoring supplier-only, availability, and disputed items", () => {
    const reported = makeResult({
      incidentWatch: {
        level: "review",
        asOf: "2026-12-16",
        stale: false,
        incidents: [
          {
            id: "https://news.example/breach",
            domain: "acme.test",
            service: "acme.test",
            sources: ["https://news.example/breach"],
            occurredOn: null,
            publishedOn: "2025-10-01",
            reviewedOn: "2026-12-16",
            firstSeen: "2025-10-01",
            basis: "report",
            role: "unclear",
            finding: "reported",
            status: "unknown",
            impact: null,
            headline: "Acme Cloud confirms customer data breach",
          },
        ],
      },
    });
    expect(assessReviewPending(reported, NOW_MS)).toMatchObject({
      pending: true,
      reasons: ["1 reported security incident, not reviewed yet"],
    });

    const signalFallback = makeResult({
      metrics: makeResult().metrics.map((m) =>
        m.key === "security"
          ? {
              ...m,
              signals: [
                {
                  text: "Disclosed incident (2025-04-01): Ransomware attack",
                  sourceUrl: "https://acme.test/notice",
                },
                {
                  text: "Sub-processor hack (critical, +14 pts): Vendor (2025-05-01) — Vendor incident",
                  sourceUrl: "https://vendor.example/1",
                },
                {
                  text: "News: Cloud outage disrupts service (2025-06-01)",
                  sourceUrl: "https://news.example/outage",
                },
                {
                  text: "News: Acme Cloud denies breach claim (2025-07-01)",
                  sourceUrl: "https://news.example/deny",
                },
              ],
            }
          : m,
      ),
    });
    expect(assessReviewPending(signalFallback, NOW_MS).reasons).toEqual([
      "1 reported security incident, not reviewed yet",
    ]);

    const supplierOnly = makeResult({
      incidentWatch: {
        level: "none",
        asOf: "2026-12-16",
        stale: false,
        incidents: [
          {
            id: "supplier-1",
            domain: "acme.test",
            service: "Upstream Vendor",
            sources: ["https://vendor.example/1"],
            occurredOn: null,
            publishedOn: "2026-01-01",
            reviewedOn: "2026-12-16",
            firstSeen: "2026-01-01",
            basis: "supplier",
            role: "supplier",
            finding: "reported",
            status: "unknown",
            impact: null,
            headline: "Vendor breach",
          },
        ],
      },
    });
    expect(assessReviewPending(supplierOnly, NOW_MS).pending).toBe(false);
  });

  it("clears pending status when covered by INCIDENT_REVIEWS or catalog, and re-flags if a newer filing arrives", () => {
    const unitedEvents = reconcileIncidents({
      domain: "unitedhealthgroup.com",
      now: NOW_MS,
      official: {
        sec: [
          {
            form: "8-K",
            filedAt: "2024-02-22",
            sourceUrl:
              "https://www.sec.gov/Archives/edgar/data/731766/000073176624000045/unh-20240221.htm",
          },
        ],
      },
      reviews: INCIDENT_REVIEWS,
    });
    const unhCovered = makeResult({
      company: { name: "UnitedHealth Group", domain: "unitedhealthgroup.com", logo: null },
      incidentWatch: { level: "review", asOf: "2026-12-16", stale: false, incidents: unitedEvents },
    });
    expect(assessReviewPending(unhCovered, NOW_MS).pending).toBe(false);

    const unhNewerFiling = reconcileIncidents({
      domain: "unitedhealthgroup.com",
      now: NOW_MS,
      official: {
        sec: [
          {
            form: "8-K",
            filedAt: "2026-12-17",
            sourceUrl:
              "https://www.sec.gov/Archives/edgar/data/731766/000073176626000999/unh-20261217.htm",
          },
        ],
      },
      reviews: INCIDENT_REVIEWS,
    });
    const futureWatch = {
      level: "review" as const,
      asOf: "2026-12-18",
      stale: false,
      incidents: [
        ...unitedEvents,
        ...unhNewerFiling.filter((e) => e.basis !== "review"),
        {
          id: "https://www.sec.gov/Archives/edgar/data/731766/000073176626000999/unh-20261217.htm",
          domain: "unitedhealthgroup.com",
          service: "unitedhealthgroup.com",
          sources: [
            "https://www.sec.gov/Archives/edgar/data/731766/000073176626000999/unh-20261217.htm",
          ],
          occurredOn: null,
          publishedOn: "2026-12-17",
          reviewedOn: "2026-12-18",
          firstSeen: "2026-12-17",
          basis: "filing" as const,
          role: "unclear" as const,
          finding: "reported" as const,
          status: "unknown" as const,
          impact: null,
        },
      ],
    };
    expect(
      assessReviewPending(
        makeResult({
          company: { name: "UnitedHealth Group", domain: "unitedhealthgroup.com", logo: null },
          incidentWatch: futureWatch,
        }),
        Date.parse("2026-12-18T12:00:00Z"),
      ).pending,
    ).toBe(true);
  });

  it("lets a review settle only the reports it lists, including ones it throws out", () => {
    const article = (n: number) => `https://news.example/acme-breach-${n}`;
    const incidents = [1, 2].map((n) => ({
      id: article(n),
      domain: "acme.test",
      service: "acme.test",
      headline: `Acme Cloud data breach ${n}`,
      sources: [article(n)],
      occurredOn: null,
      publishedOn: `2026-0${n}-10`,
      reviewedOn: `2026-0${n}-11`,
      firstSeen: `2026-0${n}-11`,
      basis: "report" as const,
      role: "unclear" as const,
      finding: "reported" as const,
      status: "unknown" as const,
      impact: null,
    }));
    const review = (n: number, finding: "reported" | "rejected") => ({
      id: `acme-${n}`,
      domain: "acme.test",
      service: "Acme Cloud",
      sources: [article(n)],
      occurredOn: null,
      publishedOn: `2026-0${n}-10`,
      reviewedOn: "2026-12-15",
      role: "direct" as const,
      finding,
      status: "unknown" as const,
      impact: null,
    });
    const waiting = (reviews: ReturnType<typeof review>[]) => {
      const events = reconcileIncidents({
        domain: "acme.test",
        now: NOW_MS,
        previous: incidents,
        reviews,
      });
      const result = makeResult({ incidentWatch: watchFor(events, NOW_MS) });
      // The same articles also sit in the saved security evidence, which no review can edit.
      result.metrics[0]!.signals = incidents.map((e) => ({
        text: `News: ${e.headline} (${e.publishedOn})`,
        sourceUrl: e.sources[0]!,
      }));
      return assessReviewPending(result, NOW_MS).details.flatMap((d) => d.sources);
    };
    expect(waiting([])).toHaveLength(2);
    // Reading the newer report says nothing about the older one.
    expect(waiting([review(2, "reported")])).toEqual([article(1)]);
    expect(waiting([review(2, "rejected")])).toEqual([article(1)]);
    expect(waiting([review(1, "rejected"), review(2, "reported")])).toEqual([]);
    expect(waiting([review(1, "rejected"), review(2, "rejected")])).toEqual([]);
  });

  it("keeps the December 2026 reviews safe to publish and out of the score", () => {
    expect(new Set(REVIEWS_2026_12.map((r) => r.id)).size).toBe(REVIEWS_2026_12.length);
    for (const review of REVIEWS_2026_12) {
      expect(review.scoreHold, review.id).toBe(true);
      // "Active" raises a public alert, so it needs its own decision.
      expect(review.status, review.id).not.toBe("active");
      expect(review.sources.length, review.id).toBeGreaterThan(0);
      for (const url of review.sources) expect(url, review.id).toMatch(/^https:\/\//);
      if (review.finding === "confirmed") expect(review.occurredOn, review.id).toBeTruthy();
    }
  });

  it("flags 3+ CISA KEV CVEs past due or undated with no dated fix", () => {
    const ivantiLike = makeResult({
      company: { name: "Ivanti", domain: "ivanti.com", logo: null },
      metrics: makeResult().metrics.map((m) =>
        m.key === "vulnerabilities"
          ? {
              ...m,
              score: 60,
              signals: [
                {
                  text: "CISA KEV: 26 CVEs past due date, 0 with a dated fix",
                  sourceUrl: "https://www.cisa.gov/known-exploited-vulnerabilities-catalog",
                },
                {
                  text: "CVE-2024-21887: no dated fix record found",
                  sourceUrl: "https://nvd.nist.gov/vuln/detail/CVE-2024-21887",
                },
              ],
            }
          : m,
      ),
    });
    const res = assessReviewPending(ivantiLike, NOW_MS);
    expect(res.pending).toBe(true);
    expect(res.reasons).toEqual(["26 CISA KEVs past due, no dated fix found"]);
    expect(res.details[0]?.sources).toEqual([
      "https://www.cisa.gov/known-exploited-vulnerabilities-catalog",
      "https://nvd.nist.gov/vuln/detail/CVE-2024-21887",
    ]);

    const twoKevs = makeResult({
      metrics: makeResult().metrics.map((m) =>
        m.key === "vulnerabilities"
          ? {
              ...m,
              signals: [
                {
                  text: "CISA KEV: 2 CVEs past due date, 0 with a dated fix",
                  sourceUrl: "https://www.cisa.gov/known-exploited-vulnerabilities-catalog",
                },
              ],
            }
          : m,
      ),
    });
    expect(assessReviewPending(twoKevs, NOW_MS).pending).toBe(false);

    const structuredGitlab = makeResult({
      company: { name: "GitLab", domain: "gitlab.com", logo: null },
      metrics: makeResult().metrics.map((m) =>
        m.key === "vulnerabilities"
          ? {
              ...m,
              score: 60,
              kevSummary: {
                total: 5,
                recent: 0,
                overdue: 5,
                overdueDated: 1,
                overdueUndated: 4,
                dated: 1,
                undated: 4,
                remediatedBeforeDue: 1,
                vendor: "GitLab",
              },
              signals: [],
            }
          : m,
      ),
    });
    expect(assessReviewPending(structuredGitlab, NOW_MS).reasons).toEqual([
      "5 CISA KEVs past CISA due date; 1 has a dated vendor fix, 4 do not",
    ]);

    const textFallbackGitlab = makeResult({
      company: { name: "GitLab", domain: "gitlab.com", logo: null },
      metrics: makeResult().metrics.map((m) =>
        m.key === "vulnerabilities"
          ? {
              ...m,
              score: 60,
              signals: [
                {
                  text: "CISA KEV: 5 CVEs past CISA due date; 1 has a dated vendor fix, 4 do not",
                  sourceUrl: "https://www.cisa.gov/known-exploited-vulnerabilities-catalog",
                },
              ],
            }
          : m,
      ),
    });
    expect(assessReviewPending(textFallbackGitlab, NOW_MS).reasons).toEqual([
      "5 CISA KEVs past CISA due date; 1 has a dated vendor fix, 4 do not",
    ]);

    const mostlyFixed = makeResult({
      metrics: makeResult().metrics.map((m) =>
        m.key === "vulnerabilities"
          ? {
              ...m,
              kevSummary: {
                total: 5,
                recent: 0,
                overdue: 5,
                overdueDated: 3,
                overdueUndated: 2,
                dated: 3,
                undated: 2,
                remediatedBeforeDue: 2,
              },
              signals: [],
            }
          : m,
      ),
    });
    expect(assessReviewPending(mostlyFixed, NOW_MS).pending).toBe(false);
  });

  it("never shows 'Fresh' across SVG cards, badges, share text, SEO, trust policy, MCP, and leaderboard while keeping score & threshold unchanged", async () => {
    const pendingFresh = makeResult({
      rankPool: {
        asOf: new Date().toISOString(),
        size: 101,
        methodVersion: CURRENT_METHOD_VERSION,
      },
      score: 12,
      incidentWatch: {
        level: "review",
        asOf: "2026-12-16",
        stale: false,
        incidents: [
          {
            id: "https://www.sec.gov/Archives/edgar/data/1/1-8k.htm",
            domain: "acme.test",
            service: "acme.test",
            sources: ["https://www.sec.gov/Archives/edgar/data/1/1-8k.htm"],
            occurredOn: null,
            publishedOn: "2026-01-15",
            reviewedOn: "2026-12-16",
            firstSeen: "2026-01-15",
            basis: "filing",
            role: "unclear",
            finding: "reported",
            status: "unknown",
            impact: null,
          },
        ],
      },
    });

    const cardSvg = buildScoreCardSvg(pendingFresh);
    expect(cardSvg).toContain(REVIEW_PENDING_BADGE);
    expect(cardSvg).not.toMatch(/>Fresh<|Frontier/);

    const badgeSvg = buildScoreBadgeSvg(pendingFresh);
    expect(badgeSvg).toContain(`12% cooked · ${REVIEW_PENDING_BADGE}`);
    expect(badgeSvg).not.toMatch(/Fresh|Frontier/);

    const sharePost = buildSharePostText(pendingFresh);
    expect(sharePost).toContain("12% cooked");
    expect(sharePost).toContain(REVIEW_PENDING_BADGE);
    expect(sharePost).not.toMatch(/Fresh|Frontier/);

    const markdown = buildMarkdownSummary(pendingFresh);
    expect(markdown).toContain(`**12% cooked** (${REVIEW_PENDING_BADGE})`);
    expect(markdown).not.toMatch(/Fresh|Frontier/);

    const seoHead = buildCompanyPageHead("acme.test", pendingFresh);
    expect(seoHead.title).toContain(REVIEW_PENDING_BADGE);
    expect(seoHead.title).not.toMatch(/Fresh|Frontier/);

    const policy = evaluateTrustPolicy(pendingFresh, null, parseTrustPolicyParams({}));
    expect(policy.score).toBe(12);
    expect(policy.pass).toBe(true);
    expect(policy.verdict).toBe(REVIEW_PENDING_BADGE);
    expect(policy.reviewPending).toBe(true);
    expect(policy.reviewPendingReasons).toEqual(["1 SEC 8-K Item 1.05 filing, not reviewed yet"]);

    const deps: McpServerDependencies = {
      analyzeCompanies: async () => {
        throw new Error("Unexpected analysis call");
      },
      getCompanyHistory: async () => {
        throw new Error("Unexpected history call");
      },
      readCachedLookup: async () => ({ ok: true, result: pendingFresh }),
      readSubprocessors: async () => {
        throw new Error("none");
      },
      readVendorBlastRadius: async () => null,
      readVulnerabilityFeed: async () => ({
        items: [],
        stats: { hacksLast7d: 0, hacksLast90d: 0, cvesLast90d: 0 },
        industries: [],
        lastUpdatedAt: null,
      }),
      runStackAudit: async () => ({ ok: false, code: "none", message: "none" }),
      runLiveHygieneAudit: async () => ({ ok: false, code: "invalid_domain", message: "none" }),
    };
    const rpcRes = await handleMcpJsonRpc(
      {
        jsonrpc: "2.0",
        id: 1,
        method: "tools/call",
        params: { name: "lookup_company_score", arguments: { domain: "acme.test" } },
      },
      deps,
    );
    const mcpPayload = JSON.parse(
      (rpcRes?.result as { content: Array<{ text: string }> }).content[0]?.text ?? "{}",
    );
    expect(mcpPayload.reviewPending).toBe(true);
    expect(mcpPayload.reviewPendingReasons).toEqual([
      "1 SEC 8-K Item 1.05 filing, not reviewed yet",
    ]);
    expect(mcpPayload.result.score).toBe(12);

    const row = toLeaderboardRow(
      {
        domain: "acme.test",
        name: "Acme Cloud",
        logo: null,
        score: 12,
        incomplete: false,
        scored_at: "2026-12-16T12:00:00Z",
        result: pendingFresh,
      },
      pendingFresh,
      NOW_MS,
    );
    expect(row.reviewPending).toBe(true);
    render(
      <UnifiedLeaderboard
        board={{
          leastCooked: [],
          mostCooked: [row],
          recent: [row],
          industryAverages: [],
          industries: [ALL_INDUSTRIES],
        }}
        industry={ALL_INDUSTRIES}
        pending={false}
        filtered={false}
        onIndustryChange={vi.fn()}
        onSelect={vi.fn()}
        loading={false}
      />,
    );
    fireEvent.click(screen.getByRole("tab", { name: "Recently scored" }));
    expect(screen.getByText("12%")).toBeInTheDocument();
    expect(screen.getByText(REVIEW_PENDING_BADGE)).toBeInTheDocument();
    expect(screen.queryByText(/^Fresh$/)).not.toBeInTheDocument();
  });
});

describe("Fix 4: assessThinEvidence", () => {
  it("flags <3 scored metrics with exact copy and keeps 3+ metrics clean", () => {
    const twoMetrics = makeResult({
      metrics: makeResult().metrics.slice(0, 2),
    });
    expect(assessThinEvidence(twoMetrics)).toEqual({
      thin: true,
      scoredMetrics: 2,
      totalMetrics: 8,
      message:
        "Thin evidence: only 2 of 8 metrics had public data. Take this one with a grain of salt.",
    });
    expect(assessEvidence(twoMetrics).thinEvidence).toBe(true);
    expect(buildSharePostText(twoMetrics)).toContain(`${THIN_EVIDENCE_TAG}: 2/8 metrics`);
    expect(buildScoreBadgeSvg(twoMetrics)).toContain(THIN_EVIDENCE_TAG);
    expect(buildMarkdownSummary(twoMetrics)).toContain(
      "Thin evidence: only 2 of 8 metrics had public data. Take this one with a grain of salt.",
    );

    const threeMetrics = makeResult({
      metrics: makeResult().metrics.slice(0, 3),
    });
    expect(assessThinEvidence(threeMetrics)).toEqual({
      thin: false,
      scoredMetrics: 3,
      totalMetrics: 8,
      message: null,
    });
    expect(assessEvidence(threeMetrics).thinEvidence).toBe(false);
  });
});
