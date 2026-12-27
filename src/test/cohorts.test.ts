import { describe, expect, it } from "vitest";
import {
  AI_LABS,
  YC_COMPANIES,
  buildCohortRows,
  cohortAverageScore,
  cohortCoverage,
  cohortStaleToRequeue,
  cohortToQueue,
  filterAndSortCohort,
} from "@/lib/cohorts";

describe("cohort catalogs", () => {
  it("contains 40 unique normalized AI labs and 57 unique YC companies with sequential ranks", () => {
    expect(AI_LABS).toHaveLength(40);
    expect(YC_COMPANIES).toHaveLength(57);

    for (const list of [AI_LABS, YC_COMPANIES]) {
      const domains = list.map((c) => c.domain);
      expect(new Set(domains).size).toBe(list.length);
      expect(list.every((c, idx) => c.rank === idx + 1)).toBe(true);
      expect(
        domains.every(
          (d) =>
            d === d.toLowerCase() && !d.startsWith("www.") && /^[a-z0-9.-]+\.[a-z]{2,}$/.test(d),
        ),
      ).toBe(true);
    }
    expect(AI_LABS.find((c) => c.company === "Runway")?.domain).toBe("runwayml.com");
  });
});

describe("cohort row building, coverage, average, queue, and filtering", () => {
  const sample = AI_LABS.slice(0, 5);
  const rows = buildCohortRows(
    sample,
    [
      {
        domain: "openai.com",
        name: "OpenAI",
        logo: null,
        score: 48,
        incomplete: false,
        scored_at: "2026-12-05T00:00:00Z",
      },
      {
        domain: "anthropic.com",
        name: "Anthropic",
        logo: null,
        score: 18,
        incomplete: false,
        scored_at: "2026-12-06T00:00:00Z",
      },
      {
        domain: "x.ai",
        name: "xAI",
        logo: null,
        score: null,
        incomplete: true,
        scored_at: "2026-12-04T00:00:00Z",
      },
    ],
    [
      { domain: "deepmind.google", status: "queued" },
      { domain: "mistral.ai", status: "failed" },
    ],
  );

  it("classifies statuses, computes coverage, average score, and pending queue", () => {
    expect(rows.map((r) => [r.domain, r.status])).toEqual([
      ["openai.com", "scored"],
      ["anthropic.com", "scored"],
      ["deepmind.google", "queued"],
      ["x.ai", "incomplete"],
      ["mistral.ai", "failed"],
    ]);
    expect(cohortCoverage(rows)).toEqual({
      total: 5,
      scored: 2,
      incomplete: 1,
      queued: 1,
      failed: 1,
      pending: 0,
    });
    expect(cohortAverageScore(rows)).toBe(33);

    const withPending = buildCohortRows(
      AI_LABS.slice(0, 3),
      [],
      [{ domain: "anthropic.com", status: "running" }],
    );
    expect(cohortToQueue(withPending)).toEqual(["openai.com", "deepmind.google"]);
  });

  it("filters by name, domain, meta (YC batch / category), and #rank and sorts freshest/cooked/featured", () => {
    expect(filterAndSortCohort(rows, "anthropic", "featured").map((r) => r.domain)).toEqual([
      "anthropic.com",
    ]);
    expect(filterAndSortCohort(rows, "open-weight", "featured").map((r) => r.domain)).toEqual([
      "mistral.ai",
    ]);
    expect(filterAndSortCohort(rows, "#2", "featured").map((r) => r.domain)).toEqual([
      "anthropic.com",
    ]);

    expect(filterAndSortCohort(rows, "", "freshest").map((r) => r.domain)).toEqual([
      "anthropic.com",
      "openai.com",
      "deepmind.google",
      "x.ai",
      "mistral.ai",
    ]);
    expect(filterAndSortCohort(rows, "", "cooked").map((r) => r.domain)).toEqual([
      "openai.com",
      "anthropic.com",
      "deepmind.google",
      "x.ai",
      "mistral.ai",
    ]);

    const ycRows = buildCohortRows(YC_COMPANIES, [], []);
    expect(filterAndSortCohort(ycRows, "W20", "featured").map((r) => r.domain)).toEqual([
      "whatnot.com",
      "posthog.com",
      "airbyte.com",
      "replicate.com",
    ]);
  });

  it("selects stale pre-current-methodology lookups in rank order while skipping current/active/failed", () => {
    const subset = AI_LABS.slice(0, 6);
    const stale = cohortStaleToRequeue(
      subset,
      [
        {
          domain: "openai.com",
          name: "OpenAI",
          logo: null,
          score: 45,
          incomplete: false,
          scored_at: "2026-12-01T00:00:00Z",
          method_version: null,
        },
        {
          domain: "anthropic.com",
          name: "Anthropic",
          logo: null,
          score: 15,
          incomplete: false,
          scored_at: "2026-12-02T00:00:00Z",
          method_version: "v3-csaf",
        },
        {
          domain: "deepmind.google",
          name: "DeepMind",
          logo: null,
          score: 20,
          incomplete: false,
          scored_at: "2026-12-08T00:00:00Z",
          method_version: "v7-subprocessor-hacks",
        },
        {
          domain: "x.ai",
          name: "xAI",
          logo: null,
          score: null,
          incomplete: true,
          scored_at: "2026-12-08T00:00:00Z",
          method_version: "v7-subprocessor-hacks",
        },
        {
          domain: "mistral.ai",
          name: "Mistral AI",
          logo: null,
          score: 30,
          incomplete: false,
          scored_at: "2026-12-01T00:00:00Z",
          method_version: "v2-dedupe",
        },
        {
          domain: "deepseek.com",
          name: "DeepSeek",
          logo: null,
          score: 50,
          incomplete: false,
          scored_at: "2026-12-01T00:00:00Z",
          method_version: null,
        },
      ],
      [
        { domain: "openai.com", status: "done" },
        { domain: "mistral.ai", status: "queued" },
        { domain: "deepseek.com", status: "failed" },
      ],
      "v7-subprocessor-hacks",
    );
    expect(stale).toEqual(["openai.com", "anthropic.com"]);
  });
});

it("sorts AI labs by raw points within one displayed percentile", () => {
  const sample = AI_LABS.slice(0, 2);
  const rows = buildCohortRows(
    sample,
    sample.map((c, i) => ({
      domain: c.domain,
      name: c.company,
      logo: null,
      score: 0,
      rawScore: 12 - i,
      scored_at: null,
      incomplete: false,
    })),
    [],
  );
  expect(filterAndSortCohort(rows, "", "freshest").map((r) => r.rawScore)).toEqual([11, 12]);
  expect(filterAndSortCohort(rows, "", "featured").map((r) => r.rawScore)).toEqual([12, 11]);
});
