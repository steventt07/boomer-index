import { describe, expect, it } from "vitest";
import { buildRowsCsv, csvCell } from "@/lib/export-data";
import type { BoomerResult } from "@/lib/scoring";
import {
  buildMarkdownSummary,
  buildScoreBadgeSvg,
  buildScoreCardSvg,
  buildStackScoreCardSvg,
  buildUnscoredCardSvg,
  escapeXml,
} from "@/lib/share-card";

const sampleResult: BoomerResult = {
  company: { name: 'Acme & "Sons" <Cloud>', domain: "acme.test", logo: null },
  industry: "Tech/Software",
  score: 26,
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
      score: 18,
      noData: false,
      explanation: "Strong security",
      signals: [{ text: "SEC filing (Form 8-K)", sourceUrl: "https://www.sec.gov/x" }],
    },
    {
      key: "vulnerabilities",
      name: "Vulnerabilities fixed",
      baseWeight: 15,
      usedWeight: 15,
      score: 20,
      noData: false,
      explanation: "Patched quickly",
      signals: [],
    },
    {
      key: "deployment",
      name: "Time to deployment",
      baseWeight: 15,
      usedWeight: 15,
      score: 10,
      noData: false,
      explanation: "Weekly deploys",
      signals: [],
    },
    {
      key: "reliability",
      name: "Reliability",
      baseWeight: 15,
      usedWeight: 15,
      score: 30,
      noData: false,
      explanation: "Status page active",
      signals: [],
    },
    {
      key: "agentic",
      name: "Agentic readiness",
      baseWeight: 10,
      usedWeight: 10,
      score: 65,
      noData: false,
      explanation: "Public API found",
      signals: [],
    },
  ],
};

describe("share card & badge generation", () => {
  it("escapes XML special characters safely in SVG score cards (light and dark)", () => {
    expect(escapeXml(`a & b <c> "d" 'e'`)).toBe("a &amp; b &lt;c&gt; &quot;d&quot; &apos;e&apos;");

    const light = buildScoreCardSvg(sampleResult, { theme: "light" });
    expect(light).toContain("Acme &amp; &quot;Sons&quot; &lt;Cloud&gt;");
    expect(light).toContain(">26<");
    expect(light).toContain("acme.test");
    expect(light).toContain("Security posture");
    expect(light).toContain("v7-subprocessor-hacks");
    expect(light).toContain("Moderate confidence");
    expect(light).toContain("#f8f4ec");

    const dark = buildScoreCardSvg(sampleResult, { theme: "dark" });
    expect(dark).toContain("#171411");
    expect(dark).toContain(">26<");
  });

  it("renders a compact SVG badge and sourced Markdown summary", () => {
    const badge = buildScoreBadgeSvg(sampleResult);
    expect(badge).toContain("<svg");
    expect(badge).toContain("Boomer Index");
    expect(badge).toContain("26/100 · Lightly toasted");

    const md = buildMarkdownSummary(sampleResult, "https://boomerindex.com/");
    expect(md).toContain('**Acme & "Sons" <Cloud>** (`acme.test`): **26/100**');
    expect(md).toContain("- Security posture (45%): 18/100");
    expect(md).toContain("Evidence: **Moderate confidence**");
    expect(md).toContain("https://boomerindex.com/?company=acme.test");
  });

  it("renders a 1200x630 stack audit summary SVG card cleanly", () => {
    const svg = buildStackScoreCardSvg({
      requestedCount: 2,
      scoredCount: 2,
      unscoredCount: 0,
      passCount: 1,
      failCount: 1,
      breachedCount: 1,
      overallPass: false,
      stackScore: 51,
      worstScore: 88,
      worstDomain: "okta.com",
      policy: {
        maxScore: 60,
        blockBreached: true,
        blockCriticalSubprocessor: false,
        allowIncomplete: false,
        failOnUnscored: false,
      },
      vendors: [
        {
          scored: true,
          domain: "stripe.com",
          companyName: "Stripe",
          pass: true,
          score: 14,
          incomplete: false,
          verdict: "Fresh",
          breached: false,
          methodVersion: "v8-hygiene-kev",
          researchedAt: "2026-12-09T18:00:00Z",
          reasons: [],
          subprocessorCount: 4,
          subprocessorPenaltyPoints: 0,
          breachedSubprocessors: [],
          reportUrl: "https://boomerindex.com/?company=stripe.com",
        },
      ],
      sharedSubprocessors: [],
      markdownReport: "",
      generatedAt: "2026-12-09T18:00:00Z",
    });
    expect(svg).toContain("<svg");
    expect(svg).toContain("Vendor Stack Risk Audit");
    expect(svg).toContain("POLICY FAIL");
    expect(svg).toContain("Stripe");

    const unscoredCard = buildUnscoredCardSvg("newco<test>.com", { theme: "dark" });
    expect(unscoredCard).toContain("<svg");
    expect(unscoredCard).toContain("Unscored");
    expect(unscoredCard).not.toContain("<test>");
  });
});

describe("CSV serialization & formula neutralization", () => {
  it("neutralizes dangerous leading formula characters and quotes special cells per RFC-4180", () => {
    expect(csvCell("=SUM(A1)")).toBe("'=SUM(A1)");
    expect(csvCell("+cmd|' /C calc'")).toBe("'+cmd|' /C calc'");
    expect(csvCell("-2+3")).toBe("'-2+3");
    expect(csvCell("@SUM(1,2)")).toBe('"\'@SUM(1,2)"');
    expect(csvCell('Say "hi", ok')).toBe('"Say ""hi"", ok"');
    expect(csvCell(42)).toBe("42");
    expect(csvCell(null)).toBe("");

    const csv = buildRowsCsv(["Rank", "Company", "Formula"], [[1, "Acme, Inc.", "=1+1"]]);
    expect(csv).toBe('Rank,Company,Formula\r\n1,"Acme, Inc.",\'=1+1');
  });
});
