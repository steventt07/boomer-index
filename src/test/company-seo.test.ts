import { describe, expect, it } from "vitest";
import { buildCompanyPageHead, companyPagePath, serializeJsonLd } from "@/lib/company-seo";
import type { BoomerResult } from "@/lib/scoring";

const scoredResult: BoomerResult = {
  company: { name: "Stripe", domain: "stripe.com", logo: null },
  industry: "Finance",
  score: 14,
  incomplete: false,
  methodVersion: "v8-hygiene-kev",
  researchedAt: "2026-12-09T12:00:00Z",
  cached: true,
  missingMetrics: [],
  metrics: [],
};

describe("canonical company SEO helpers", () => {
  it("normalizes canonical company paths cleanly", () => {
    expect(companyPagePath("https://www.Stripe.com/pricing")).toBe("/company/stripe.com");
  });

  it("builds dynamic OG/Twitter card metadata, canonical link, and Schema.org Report JSON-LD", () => {
    const scoredHead = buildCompanyPageHead("stripe.com", scoredResult, "https://boomerindex.com/");
    expect(scoredHead.title).toContain("Stripe (stripe.com): 14/100 (Fresh)");
    expect(scoredHead.canonicalUrl).toBe("https://boomerindex.com/company/stripe.com");
    expect(scoredHead.imageUrl).toBe("https://boomerindex.com/api/public/card?domain=stripe.com");
    expect(scoredHead.meta.find((m) => m.property === "og:image")?.content).toBe(
      "https://boomerindex.com/api/public/card?domain=stripe.com",
    );
    expect(scoredHead.jsonLd["@type"]).toBe("Report");
    expect(scoredHead.jsonLd.about.url).toBe("https://stripe.com");

    const incompleteHead = buildCompanyPageHead("partial.test", {
      ...scoredResult,
      company: { name: "Partial Co", domain: "partial.test", logo: null },
      score: null,
      incomplete: true,
    });
    expect(incompleteHead.title).toBe("Partial Co (partial.test): Incomplete — Boomer Index");

    const uncachedHead = buildCompanyPageHead("unknown.test", null);
    expect(uncachedHead.title).toBe("unknown.test — Boomer Index Risk Report");
    expect(serializeJsonLd({ text: "<script>" })).not.toContain("<script>");
  });
});
