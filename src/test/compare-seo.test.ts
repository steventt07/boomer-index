import { CURRENT_METHOD_VERSION } from "@/lib/history";
import { describe, expect, it } from "vitest";
import {
  buildComparePageHead,
  COMPARE_PRESETS,
  compareDeltaHeadline,
  comparePagePath,
} from "@/lib/compare-seo";
import type { BoomerResult } from "@/lib/scoring";
import { buildCompareCardSvg, buildUnscoredCompareCardSvg } from "@/lib/share-card";

function makeResult(
  name: string,
  domain: string,
  score: number | null,
  incomplete = false,
): BoomerResult {
  return {
    company: { name, domain, logo: null },
    industry: "AI Labs",
    score,
    incomplete,
    methodVersion: CURRENT_METHOD_VERSION,
    rankPool: { size: 100, methodVersion: CURRENT_METHOD_VERSION },
    researchedAt: "2026-12-09T12:00:00Z",
    cached: true,
    missingMetrics: [],
    metrics: [
      {
        key: "security",
        name: "Security posture",
        baseWeight: 40,
        usedWeight: 40,
        score: score ?? 10,
        noData: false,
        explanation: "Clean.",
        signals: [{ text: "SEC clean", sourceUrl: `https://${domain}/security` }],
      },
      {
        key: "hygiene",
        name: "Email & web hygiene",
        baseWeight: 15,
        usedWeight: 15,
        score: 0,
        noData: false,
        explanation: "Strict DMARC.",
        signals: [],
      },
    ],
  };
}

describe("compare SEO and VS SVG card helpers", () => {
  it("normalizes canonical compare paths and computes delta headlines", () => {
    expect(COMPARE_PRESETS.length).toBeGreaterThanOrEqual(4);
    expect(comparePagePath("https://www.OpenAI.com/docs", "anthropic.com")).toBe(
      "/compare?a=openai.com&b=anthropic.com",
    );

    const a = makeResult("Anthropic", "anthropic.com", 14);
    const b = makeResult("OpenAI", "openai.com", 32);
    expect(compareDeltaHeadline(a, b)).toBe("Anthropic is 18 pts fresher than OpenAI.");
    expect(compareDeltaHeadline(a, makeResult("Clone", "clone.com", 14))).toBe(
      "Anthropic and Clone are tied at 14% cooked.",
    );
    expect(compareDeltaHeadline(a, makeResult("Partial", "partial.com", null, true))).toContain(
      "lack enough public security data",
    );
  });

  it("builds dynamic compare OG head metadata pointing to /api/public/compare-card", () => {
    const a = makeResult("Anthropic", "anthropic.com", 14);
    const b = makeResult("OpenAI", "openai.com", 32);
    const head = buildComparePageHead(
      "anthropic.com",
      "openai.com",
      a,
      b,
      "https://boomerindex.com/",
    );
    expect(head.title).toContain("Anthropic (14% cooked) vs OpenAI (32% cooked)");
    expect(head.canonicalUrl).toBe("https://boomerindex.com/compare?a=anthropic.com&b=openai.com");
    expect(head.imageUrl).toContain(
      "https://boomerindex.com/api/public/compare-card?a=anthropic.com&b=openai.com&d=2",
    );

    const emptyHead = buildComparePageHead(null, null, null, null);
    expect(emptyHead.canonicalUrl).toBe("https://boomerindex.com/compare");
    expect(emptyHead.imageUrl).toBeNull();
    const unknown = buildComparePageHead("anthropic.com", "missing.example", a, null);
    expect(unknown.imageUrl).toBeNull();
    expect(unknown.meta).toContainEqual({ name: "robots", content: "noindex, follow" });
    expect(head.imageUrl).toContain("&v=");
  });

  it("renders valid 1200x630 VS and fallback SVGs with XML escaping", () => {
    const a = makeResult("Acme & Co <1>", "acme.test", 18);
    const b = makeResult("Beta Cloud", "beta.test", 45);
    const svg = buildCompareCardSvg(a, b, { theme: "dark" });
    expect(svg).toContain('width="1200" height="630"');
    expect(svg).toContain("Acme &amp; Co &lt;1&gt;");
    expect(svg).toContain("Beta Cloud");
    expect(svg).toContain("VS");
    expect(svg).toContain("Security posture");
    expect(svg).toContain("Tool tiers");
    expect(svg).toContain("No data");
    const ys = [...svg.matchAll(/<g transform="translate\((?:88|624), (\d+)\)">/g)]
      .map((m) => Number(m[1]))
      .filter((y) => y >= 200);
    expect(ys).toHaveLength(8);
    expect(Math.max(...ys) + 34).toBeLessThan(528);

    const fallback = buildUnscoredCompareCardSvg("acme<1>.test", "beta.test");
    expect(fallback).toContain("No scores yet");
    expect(fallback).not.toContain("<1>");
  });
});

it("never computes a delta between raw points, singleton and current percentiles", () => {
  const ranked = makeResult("First", "first.example", 45);
  for (const other of [
    { ...ranked, methodVersion: "v8" },
    { ...ranked, rankPool: undefined },
    { ...ranked, rankPool: { size: 1, methodVersion: CURRENT_METHOD_VERSION } },
  ]) {
    expect(compareDeltaHeadline(ranked, other as BoomerResult)).toContain(
      "requires two current percentiles",
    );
  }
});

it("distinguishes matching rounded percentiles from a true tie", () => {
  const a = { ...makeResult("First", "first.example", 0), rawScore: 10.666667 };
  const b = { ...makeResult("Second", "second.example", 0), rawScore: 12 };
  expect(compareDeltaHeadline(a, b)).toContain("First ranks ahead on raw points");
  expect(compareDeltaHeadline(b, a)).toContain("First ranks ahead on raw points");
  expect(compareDeltaHeadline({ ...a, rawScore: 12 }, b)).toContain("are tied");
});
