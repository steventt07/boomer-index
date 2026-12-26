import { describe, it, expect } from "vitest";
import { buildScore, evidenceSummary, type BoomerResult, type Research } from "@/lib/scoring";
import { assessEvidence } from "@/lib/public-metrics";
import { assessThinEvidence } from "@/lib/review-pending";
import { attachTrial } from "@/lib/scoring-trial.server";
import { CURRENT_METHOD_VERSION } from "@/lib/history";

const now = Date.parse("2026-12-23T00:00:00Z");
const domain = "example.test";
const src = "https://example.test";
const sparse: Research = {
  security_program: { trust_page_url: src + "/trust" },
  reliability: { status_page_url: src + "/status" },
};
const rich: Research = {
  ...sparse,
  deployment: { release_cadence: "weekly", source: src + "/changelog" },
  agentic: {
    public_api: true,
    public_api_url: src + "/api",
    openapi_docs: true,
    openapi_url: src + "/openapi",
    sources: [src],
  },
};
function fixture(year?: number, research: Research = sparse) {
  const researchedAt = new Date(now).toISOString();
  const official = year
    ? {
        foundingYear: {
          year,
          matchedDomain: domain,
          sourceUrl: src,
          checkedAt: researchedAt,
          source: "context.dev" as const,
        },
      }
    : {};
  const base: BoomerResult = {
    ...buildScore(research, [], now, official, "Example", domain),
    company: { domain, name: "Example", logo: null },
    methodVersion: CURRENT_METHOD_VERSION,
    industry: null,
    cached: false,
    researchedAt,
  };
  return attachTrial(base, { domain, now, research, official }, null, true);
}
describe("observed coverage and fixed method pair", () => {
  it("reports two observations and six unavailable metrics without retallying the score", () => {
    const row = fixture();
    const before = structuredClone(row);
    const e = assessEvidence(row);
    expect(e.coverage).toMatchObject({ observed: 2, assumed: 0, unavailable: 6 });
    expect(e.coverage.inputs.find((i) => i.key === "rateOfChange")).toMatchObject({
      state: "unavailable",
      weight: 0,
    });
    expect(e.metricStates.rateOfChange).toBe("none");
    expect(e.thinEvidence).toBe(true);
    expect(assessThinEvidence(row).scoredMetrics).toBe(2);
    expect(evidenceSummary(row).scoredMetrics).toBe(2);
    expect(row).toEqual(before);
  });
  it.each([
    {
      kind: "sparse",
      research: sparse,
      arm: 25,
      points: [41.333333, 41.333333, 41.333333],
      metrics: [27, null, null, null, 15, null],
    },
    {
      kind: "rich",
      research: rich,
      arm: 26,
      points: [38, 38, 38],
      metrics: [27, null, null, 20, 15, 40],
    },
  ])(
    "pins the original $kind pair and gives no credit for founding year",
    ({ research, arm, points, metrics }) => {
      const subjects = [undefined, 2021, 2022].map((year) => fixture(year, research));
      expect(subjects.map((s) => s.rawScore)).toEqual(points);
      for (const result of subjects) {
        const latest = result._trial?.latest;
        expect(latest).toMatchObject({
          baseline: arm,
          score: arm,
          oldBlock: false,
          newBlock: false,
          coverage: 20,
          baselineMethod: "v9-ecosystem-signals",
          inputRevision: "a4423cd-v1",
        });
        expect(latest?.metrics.map((m) => m.score)).toEqual(metrics);
        expect(result._trial).toEqual(subjects[0]?._trial);
      }
    },
  );
});
