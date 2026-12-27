import { CURRENT_METHOD_VERSION } from "@/lib/history";
import { describe, expect, it } from "vitest";
import { buildRowsCsv, csvCell } from "@/lib/export-data";
import type { BoomerResult } from "@/lib/scoring";
import {
  buildCompareCardSvg,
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
  methodVersion: CURRENT_METHOD_VERSION,
  rankPool: { size: 100, methodVersion: CURRENT_METHOD_VERSION },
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
  it("embeds the correct raster logo in cards and badges without requesting external images", () => {
    const primary = "data:image/png;base64,AAAA";
    const secondary = "data:image/jpeg;base64,BBBB";
    const logos = new Map([
      ["acme.test", primary],
      ["beta.test", secondary],
    ]);
    const second = {
      ...sampleResult,
      company: { name: "Beta", domain: "beta.test", logo: "https://host.example/logo.svg" },
    };
    const card = buildScoreCardSvg(sampleResult, { logos });
    expect(card).toContain(primary);
    expect(card).not.toContain(secondary);
    const badge = buildScoreBadgeSvg(second, logos);
    expect(badge).toContain(secondary);
    expect(badge).not.toContain(primary);
    const comparison = buildCompareCardSvg(sampleResult, second, { logos });
    expect(comparison.indexOf(primary)).toBeGreaterThan(0);
    expect(comparison.indexOf(secondary)).toBeGreaterThan(comparison.indexOf(primary));
    expect(comparison).not.toContain("host.example");
  });

  it("escapes XML special characters safely in SVG score cards (light and dark)", () => {
    expect(escapeXml(`a & b <c> "d" 'e'`)).toBe("a &amp; b &lt;c&gt; &quot;d&quot; &apos;e&apos;");

    const light = buildScoreCardSvg(sampleResult, { theme: "light" });
    expect(light).toContain("Acme &amp; &quot;Sons&quot; &lt;Cloud&gt;");
    expect(light).toContain(">26%<");
    expect(light).toContain("acme.test");
    expect(light).toContain("Security posture");
    expect(light).toContain(CURRENT_METHOD_VERSION);
    expect(light).toContain("Moderate confidence");
    expect(light).toContain("#f8f4ec");

    const dark = buildScoreCardSvg(sampleResult, { theme: "dark" });
    expect(dark).toContain("#171411");
    expect(dark).toContain(">26%<");
  });

  it("keeps score card left and right footer text compact without overlap on long method versions", () => {
    const stripeLike: BoomerResult = {
      company: { name: "Stripe", domain: "stripe.com", logo: null },
      industry: "Finance",
      score: 9,
      incomplete: false,
      methodVersion: "v4-signals",
      researchedAt: "2026-12-09T12:00:00Z",
      cached: true,
      missingMetrics: [],
      metrics: [
        {
          key: "security",
          name: "Security posture",
          baseWeight: 45,
          usedWeight: 45,
          score: 9,
          noData: false,
          explanation: "Strong security",
          signals: Array.from({ length: 14 }, (_, i) => ({
            text: i === 0 ? "Disclosure policy" : `Signal ${i + 1}`,
            sourceUrl: i === 0 ? "https://stripe.com/security" : `https://example.com/${i}`,
          })),
        },
        {
          key: "agentic",
          name: "Agentic readiness",
          baseWeight: 10,
          usedWeight: 10,
          score: 0,
          noData: false,
          explanation: "OpenAPI and MCP available",
          signals: [],
        },
        {
          key: "deployment",
          name: "Time to deployment",
          baseWeight: 15,
          usedWeight: 15,
          score: 20,
          noData: false,
          explanation: "Frequent updates",
          signals: [],
        },
        {
          key: "vulnerabilities",
          name: "Vulnerabilities fixed",
          baseWeight: 15,
          usedWeight: 15,
          score: 0,
          noData: false,
          explanation: "Clean record",
          signals: [],
        },
        {
          key: "reliability",
          name: "Reliability",
          baseWeight: 15,
          usedWeight: 15,
          score: 15,
          noData: false,
          explanation: "Status page active",
          signals: [],
        },
      ],
    };

    for (const [result, expectedMethod] of [
      [stripeLike, "scored under v4-signals"],
      [
        { ...sampleResult, methodVersion: "v7-subprocessor-hacks" },
        "scored under v7-subprocessor-hacks",
      ],
    ] as const) {
      const svg = buildScoreCardSvg(result);
      expect(svg).toContain(expectedMethod);

      const leftMatch = /<text x="88" y="562"[^>]*>([\s\S]*?)<\/text>/.exec(svg);
      const rightMatch = /<text x="1112" y="562"[^>]*>([\s\S]*?)<\/text>/.exec(svg);
      expect(leftMatch).toBeTruthy();
      expect(rightMatch).toBeTruthy();

      const stripTags = (raw: string) =>
        raw
          .replace(/<[^>]+>/g, "")
          .replace(/\s+/g, " ")
          .trim();
      const leftText = stripTags(leftMatch![1]!);
      const rightText = stripTags(rightMatch![1]!);

      expect(leftText).not.toContain("Disclosure");
      expect(leftText.length).toBeLessThanOrEqual(52);
      expect(rightText.length).toBeLessThanOrEqual(74);
      expect(leftText.length + rightText.length).toBeLessThanOrEqual(122);
    }
  });

  it("renders a compact SVG badge and sourced Markdown summary", () => {
    const badge = buildScoreBadgeSvg(sampleResult);
    expect(badge).toContain("<svg");
    expect(badge).toContain("boomer index");
    expect(badge).toContain("26% cooked · Plugged In");

    const md = buildMarkdownSummary(sampleResult, "https://boomerindex.com/");
    expect(md).toContain('**Acme & "Sons" <Cloud>** (`acme.test`): **26% cooked**');
    expect(md).toContain("- Security posture (45%): 18%");
    expect(md).toContain("Evidence: **Moderate confidence**");
    expect(md).toContain("https://boomerindex.com/c/acme.test");
  });

  it("renders a 1200x630 stack audit summary SVG card cleanly", () => {
    const svg = buildStackScoreCardSvg(
      {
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
            scoreBasis: "legacy",
            rawScore: 14,
            rankPool: null,
            unavailable: false,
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
            reportUrl: "https://boomerindex.com/c/stripe.com",
          },
        ],
        sharedSubprocessors: [],
        markdownReport: "",
        generatedAt: "2026-12-09T18:00:00Z",
      },
      { logos: new Map([["stripe.com", "data:image/png;base64,AAAA"]]) },
    );
    expect(svg).toContain("data:image/png;base64,AAAA");
    expect(svg).toContain("<svg");
    expect(svg).toContain("Vendor Stack Risk Audit");
    expect(svg).toContain("POLICY FAIL");
    expect(svg).toContain("Stripe");

    const unscoredCard = buildUnscoredCardSvg("newco<test>.com", { theme: "dark" });
    expect(unscoredCard).toContain("<svg");
    expect(unscoredCard).toContain("No score yet");
    expect(unscoredCard).not.toContain("<test>");
  });

  it("renders all 7 metrics including Tool tiers above the footer divider in buildScoreCardSvg", () => {
    const sevenMetrics: BoomerResult = {
      ...sampleResult,
      missingMetrics: ["Tool tiers"],
      metrics: [
        ...sampleResult.metrics,
        {
          key: "hygiene",
          name: "Email & web hygiene",
          baseWeight: 8,
          usedWeight: 11.4,
          score: 10,
          noData: false,
          explanation: "DMARC reject",
          signals: [],
        },
        {
          key: "toolTiers",
          name: "Tool tiers",
          baseWeight: 30,
          usedWeight: 0,
          score: null,
          noData: true,
          explanation: "No data.",
          signals: [],
        },
      ],
    };
    const svg = buildScoreCardSvg(sevenMetrics, { theme: "light" });
    expect(svg).toContain("Tool tiers");
    expect(svg).toContain("No data");
    const ys = [...svg.matchAll(/<g transform="translate\(650, (\d+)\)">/g)].map((m) =>
      Number(m[1]),
    );
    expect(ys).toHaveLength(7);
    expect(Math.max(...ys) + 22).toBeLessThan(528);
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

  it("explains the cooked scale, names the level and embeds only safe pictures", () => {
    const art = { toasted: "data:image/png;base64,AAAA" };
    const svg = buildScoreCardSvg(sampleResult, { art });
    expect(svg).toContain("Plugged In · Warming up");
    expect(svg).toContain("Cooked means a company&apos;s tech is falling behind. 0% is best.");
    expect(svg).toContain("0% Fresh");
    expect(svg).toContain("100% Fully cooked");
    expect(svg).toContain('href="data:image/png;base64,AAAA"');
    expect(buildScoreCardSvg(sampleResult)).not.toContain("<image");
    const unsafe = { toasted: 'https://evil.example/x.png" onload="x' };
    expect(buildScoreCardSvg(sampleResult, { art: unsafe })).not.toContain("<image");
    const unscored = buildScoreCardSvg({ ...sampleResult, score: null, incomplete: true }, { art });
    expect(unscored).toContain("No score yet");
    expect(unscored).not.toMatch(/\d+%<\/text>\s*<text[^>]*>cooked</);
  });
});
