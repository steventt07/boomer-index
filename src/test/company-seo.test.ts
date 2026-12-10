import { describe, expect, it } from "vitest";
import {
  buildCompanyPageHead,
  companyOgImagePath,
  companyPagePath,
  serializeJsonLd,
} from "@/lib/company-seo";
import { buildComparePageHead } from "@/lib/compare-seo";
import type { BoomerResult } from "@/lib/scoring";
import { Route as DocsRoute } from "@/routes/docs";
import { Route as IndexRoute } from "@/routes/index";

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
    expect(companyPagePath("https://www.Stripe.com/pricing")).toBe("/c/stripe.com");
    expect(companyOgImagePath("stripe.com", scoredResult)).toBe(
      "/api/public/og/stripe.com.png?v=v8-hygiene-kev_2026-12-09T12%3A00%3A00Z",
    );
    expect(companyOgImagePath("unknown.test", null)).toBe("/api/public/og/unknown.test.png");
  });

  it("builds dynamic OG/Twitter PNG card metadata, canonical link, and Schema.org Report JSON-LD", () => {
    const scoredHead = buildCompanyPageHead("stripe.com", scoredResult, "https://boomerindex.com/");
    expect(scoredHead.title).toBe("Stripe on the Boomer Index: 14/100 (Fresh)");
    expect(scoredHead.description).toBe(
      "What public signals show about Stripe's security, hygiene, patching, shipping, reliability and API readiness. Sources linked.",
    );
    expect(scoredHead.canonicalUrl).toBe("https://boomerindex.com/c/stripe.com");
    expect(scoredHead.imageUrl).toBe(
      "https://boomerindex.com/api/public/og/stripe.com.png?v=v8-hygiene-kev_2026-12-09T12%3A00%3A00Z",
    );
    expect(scoredHead.meta.find((m) => m.property === "og:image")?.content).toBe(
      "https://boomerindex.com/api/public/og/stripe.com.png?v=v8-hygiene-kev_2026-12-09T12%3A00%3A00Z",
    );
    expect(scoredHead.meta.find((m) => m.property === "og:image:type")?.content).toBe("image/png");
    expect(scoredHead.meta.find((m) => m.property === "og:image:alt")?.content).toBe(
      "Stripe: Boomer Index 14/100, Fresh. Public-signal score, method v8-hygiene-kev",
    );
    expect(scoredHead.meta.find((m) => m.property === "og:url")?.content).toBe(
      "https://boomerindex.com/c/stripe.com",
    );
    expect(scoredHead.meta.find((m) => m.name === "twitter:card")?.content).toBe(
      "summary_large_image",
    );
    expect(scoredHead.meta.find((m) => m.name === "twitter:image")?.content).toBe(
      "https://boomerindex.com/api/public/og/stripe.com.png?v=v8-hygiene-kev_2026-12-09T12%3A00%3A00Z",
    );
    expect(scoredHead.meta.find((m) => m.property === "og:image:width")?.content).toBe("1200");
    expect(scoredHead.meta.find((m) => m.property === "og:image:height")?.content).toBe("630");
    expect(scoredHead.jsonLd["@type"]).toBe("Report");
    expect(scoredHead.jsonLd.about.url).toBe("https://stripe.com");

    const fallbackOriginHead = buildCompanyPageHead("stripe.com", scoredResult, "");
    expect(fallbackOriginHead.canonicalUrl).toMatch(/^https:\/\/boomerindex\.com\//);
    expect(fallbackOriginHead.imageUrl).toMatch(/^https:\/\/boomerindex\.com\//);

    const compareFallbackHead = buildComparePageHead(
      "stripe.com",
      "paypal.com",
      scoredResult,
      null,
      "/relative",
    );
    expect(compareFallbackHead.canonicalUrl).toMatch(/^https:\/\/boomerindex\.com\/compare/);
    expect(compareFallbackHead.imageUrl).toMatch(
      /^https:\/\/boomerindex\.com\/api\/public\/compare-card/,
    );

    const incompleteHead = buildCompanyPageHead("partial.test", {
      ...scoredResult,
      company: { name: "Partial Co", domain: "partial.test", logo: null },
      score: null,
      incomplete: true,
    });
    expect(incompleteHead.title).toBe("Partial Co on the Boomer Index: Incomplete");
    expect(incompleteHead.imageAlt).toContain("incomplete (security data missing)");

    const uncachedHead = buildCompanyPageHead("unknown.test", null);
    expect(uncachedHead.title).toBe("unknown.test on the Boomer Index");
    expect(serializeJsonLd({ text: "<script>" })).not.toContain("<script>");
  });

  it("serves absolute https://boomerindex.com share image URLs and summary_large_image on / and /docs", async () => {
    const indexHead = await IndexRoute.options.head?.({} as never);
    const indexMeta = (indexHead?.meta ?? []) as Array<Record<string, unknown>>;
    expect(indexMeta.find((m) => m["property"] === "og:url")?.["content"]).toBe(
      "https://boomerindex.com/",
    );
    expect(indexMeta.find((m) => m["property"] === "og:image")?.["content"]).toBe(
      "https://boomerindex.com/og-broadsheet.png",
    );
    expect(indexMeta.find((m) => m["name"] === "twitter:card")?.["content"]).toBe(
      "summary_large_image",
    );
    expect(indexMeta.find((m) => m["name"] === "twitter:image")?.["content"]).toBe(
      "https://boomerindex.com/og-broadsheet.png",
    );

    const docsHead = await DocsRoute.options.head?.({} as never);
    const docsMeta = (docsHead?.meta ?? []) as Array<Record<string, unknown>>;
    expect(docsMeta.find((m) => m["property"] === "og:url")?.["content"]).toBe(
      "https://boomerindex.com/docs",
    );
    expect(docsMeta.find((m) => m["property"] === "og:image")?.["content"]).toBe(
      "https://boomerindex.com/og-broadsheet.png",
    );
    expect(docsMeta.find((m) => m["name"] === "twitter:card")?.["content"]).toBe(
      "summary_large_image",
    );
    expect(docsMeta.find((m) => m["name"] === "twitter:image")?.["content"]).toBe(
      "https://boomerindex.com/og-broadsheet.png",
    );
  });
});
