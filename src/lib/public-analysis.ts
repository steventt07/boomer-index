// Read-only projection of the existing ranked reports. Never infer an AI practice
// from an industry, missing evidence or a decision to keep an old review neutral.
import { z } from "zod";
import { companyCohortBadges } from "./company-badges";
import { CURRENT_METHOD_VERSION } from "./history";
import { matchesIndustry } from "./industry-stats";
import type { LeaderboardRow } from "./leaderboard";
import { normalizePublicDomain } from "./manifest.mjs";
import { metricEvidence } from "./metric-evidence";
import { safePublicUrl } from "./plain-url";
import { compareRankedScores } from "./ranking";
import { WEIGHTS, type BoomerResult } from "./scoring";
import { SITE_URL } from "./site";

import {
  ANALYSIS_REVIEWS,
  ANALYSIS_SORTS,
  ANALYSIS_COHORTS,
  ANALYSIS_INDUSTRIES,
  MAX_ANALYSIS_DOMAINS,
  MAX_OFFSET,
} from "./analysis-options";

const domainInput = z
  .string()
  .trim()
  .max(253)
  .refine((s) => !/[/?#:\s]/.test(s) && !!normalizePublicDomain(s))
  .transform((s) => normalizePublicDomain(s)!);

export const historyInput = z.strictObject({
  domain: domainInput,
  before: z.iso.date().optional(),
  limit: z.number().int().min(1).max(365).default(90),
});

export function analysisInput(maxRows: number, defaultLimit: number) {
  return z.strictObject({
    domains: z
      .array(domainInput)
      .min(1)
      .max(MAX_ANALYSIS_DOMAINS)
      .transform((list) => Array.from(new Set(list)).sort())
      .optional(),
    industry: z.enum(ANALYSIS_INDUSTRIES).default("all"),
    cohort: z.enum(ANALYSIS_COHORTS).optional(),
    review: z.enum(ANALYSIS_REVIEWS).default("all"),
    sort: z.enum(ANALYSIS_SORTS).default("rank"),
    offset: z.number().int().min(0).max(MAX_OFFSET).default(0),
    limit: z.number().int().min(1).max(maxRows).default(defaultLimit),
    snapshot: z
      .string()
      .regex(/^[a-f0-9]{64}$/)
      .optional(),
  });
}

export type AnalysisQuery = z.output<ReturnType<typeof analysisInput>>;
export type HistoryQuery = z.output<typeof historyInput>;
export const metricKeys = Object.keys(WEIGHTS) as (keyof typeof WEIGHTS)[];

export function analysisRow(row: LeaderboardRow, report: BoomerResult) {
  const rank = row.rankPool;
  if (
    row.incomplete ||
    row.scoreBasis !== "percentile" ||
    !rank?.rank ||
    !rank.companiesAtRank ||
    row.score === null ||
    row.rawScore == null ||
    row.domain !== report.company.domain
  ) {
    throw new Error("Missing current rank.");
  }
  const byKey = new Map(report.metrics.map((metric) => [metric.key, metric]));
  const metrics = Object.fromEntries(
    metricKeys.map((key) => {
      const m = byKey.get(key);
      return [
        key,
        {
          score: !m || m.noData ? null : m.score,
          weight: m?.usedWeight ?? 0,
          state: m ? metricEvidence(m) : "none",
        },
      ];
    }),
  ) as Record<
    keyof typeof WEIGHTS,
    { score: number | null; weight: number; state: ReturnType<typeof metricEvidence> }
  >;
  const ai = byKey.get("aiNative");
  const credit = ai?.aiNative;
  const neutral = ai?.neutralAiReview;
  const sources =
    neutral?.sources ?? ai?.signals.flatMap((s) => [s.sourceUrl, ...(s.moreSources ?? [])]) ?? [];
  return {
    domain: row.domain,
    name: row.name,
    industry: row.industry ?? null,
    cohorts: companyCohortBadges(row.domain).map((b) => b.cohort),
    rank: rank.rank,
    companiesAtRank: rank.companiesAtRank,
    score: row.score,
    rawScore: row.rawScore,
    review: row.reviewUnknown ? "unknown" : row.reviewPending ? "pending" : "clear",
    thinEvidence: !!row.thinEvidence,
    limitedEvidence: !!row.limitedEvidence,
    researchedAt: report.researchedAt,
    rescoredAt: report.rescoredAt ?? null,
    ai: {
      status: credit ? "qualifying" : neutral ? "neutral" : "unreviewed",
      reviewedOn: credit?.reviewedOn ?? neutral?.reviewedOn ?? null,
      credit: credit?.credit ?? null,
      modelCredit: credit?.modelCredit ?? null,
      productCredit: credit?.productCredit ?? null,
      deploymentChecks: credit?.deploymentChecks ?? null,
      sources: [
        ...new Set(
          sources.filter((s): s is string => typeof s === "string" && safePublicUrl(s) !== null),
        ),
      ],
    },
    metrics,
    reportUrl: SITE_URL + "/c/" + row.domain,
    scoreUrl: SITE_URL + "/api/public/v1/score?domain=" + encodeURIComponent(row.domain),
  };
}
export type AnalysisRow = ReturnType<typeof analysisRow>;
export type AnalysisSnapshot = {
  snapshot: string;
  asOf: string;
  rows: readonly AnalysisRow[];
  totalRanks: number;
};

export function compareAnalysis(a: AnalysisRow, b: AnalysisRow) {
  return compareRankedScores(a, b) || a.domain.localeCompare(b.domain, "en");
}

const mean = (values: number[]) =>
  values.length ? Number((values.reduce((sum, v) => sum + v, 0) / values.length).toFixed(6)) : null;

/** Aggregate before slicing. Null scores and documented zero credit are distinct. */
export function researchSummary(rows: readonly AnalysisRow[]) {
  const credits = rows.flatMap((r) => (r.ai.credit === null ? [] : [r.ai.credit]));
  return {
    count: rows.length,
    meanScore: mean(rows.map((r) => r.score)),
    meanRawScore: mean(rows.map((r) => r.rawScore)),
    qualifying: credits.length,
    neutral: rows.filter((r) => r.ai.status === "neutral").length,
    unreviewed: rows.filter((r) => r.ai.status === "unreviewed").length,
    meanQualifyingCredit: mean(credits),
    pending: rows.filter((r) => r.review === "pending").length,
    unknown: rows.filter((r) => r.review === "unknown").length,
    metrics: Object.fromEntries(
      metricKeys.map((key) => {
        const values = rows.flatMap((r) => {
          const m = r.metrics[key];
          return m.score == null || m.state === "assumed" ? [] : [m.score];
        });
        return [key, { count: values.length, mean: mean(values) }];
      }),
    ),
  };
}

export function selectAnalysis(dataset: AnalysisSnapshot, query: AnalysisQuery) {
  const { domains, industry, cohort, review, sort } = query;
  const requested = domains && new Set(domains);
  const rows = dataset.rows.filter(
    (row) =>
      (!requested || requested.has(row.domain)) &&
      matchesIndustry(row.industry, industry) &&
      (!cohort || row.cohorts.includes(cohort)) &&
      (review === "all" || row.review === review),
  );
  if (sort === "domain") rows.sort((a, b) => a.domain.localeCompare(b.domain, "en"));
  if (sort === "aiCredit")
    rows.sort((a, b) => (b.ai.credit ?? -1) - (a.ai.credit ?? -1) || compareAnalysis(a, b));
  const unmatchedDomains = domains?.filter((d) => !rows.some((r) => r.domain === d)) ?? [];
  return { rows, summary: researchSummary(rows), unmatchedDomains };
}
export function analysisPage(
  dataset: AnalysisSnapshot,
  query: AnalysisQuery,
  selection = selectAnalysis(dataset, query),
) {
  const { offset, limit } = query;
  const companies = selection.rows.slice(offset, offset + limit);
  return {
    ok: true as const,
    paidCreditsUsed: 0,
    methodVersion: CURRENT_METHOD_VERSION,
    snapshot: dataset.snapshot,
    asOf: dataset.asOf,
    scoreBasis: "percentile",
    rankPoolSize: dataset.rows.length,
    totalRanks: dataset.totalRanks,
    lowerIsBetter: ["rank", "score", "rawScore"],
    baseWeights: WEIGHTS,
    filters: {
      domains: query.domains ?? null,
      industry: query.industry,
      cohort: query.cohort ?? null,
      review: query.review,
    },
    sort: query.sort,
    unmatchedDomains: selection.unmatchedDomains,
    summary: selection.summary,
    total: selection.rows.length,
    offset,
    limit,
    count: companies.length,
    nextOffset:
      offset + companies.length < selection.rows.length ? offset + companies.length : null,
    companies,
  };
}
export type AnalysisPage = ReturnType<typeof analysisPage>;

function csvField(value: unknown): string {
  if (value == null) return "";
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  let text = String(value);
  // CSV quoting alone does not stop spreadsheets from treating user text as a formula.
  if (/^[\s\p{Cf}]*[=+\-@＝＋－＠]/u.test(text) || /^[\t\r\n]/.test(text)) text = "'" + text;
  return '"' + text.replaceAll('"', '""') + '"';
}

export function analysisCsv(page: AnalysisPage) {
  const header = [
    "snapshot",
    "methodVersion",
    "rankPoolSize",
    "domain",
    "name",
    "industry",
    "cohorts",
    "rank",
    "companiesAtRank",
    "score",
    "rawScore",
    "review",
    "thinEvidence",
    "limitedEvidence",
    "researchedAt",
    "rescoredAt",
    "aiStatus",
    "aiReviewedOn",
    "aiCredit",
    "modelCredit",
    "productCredit",
    "deploymentChecks",
    "aiSources",
    ...metricKeys.flatMap((key) => [key + "Score", key + "Weight", key + "State"]),
    "reportUrl",
    "scoreUrl",
  ];
  const lines = page.companies.map((r) =>
    [
      page.snapshot,
      page.methodVersion,
      page.rankPoolSize,
      r.domain,
      r.name,
      r.industry,
      r.cohorts.join(" | "),
      r.rank,
      r.companiesAtRank,
      r.score,
      r.rawScore,
      r.review,
      r.thinEvidence,
      r.limitedEvidence,
      r.researchedAt,
      r.rescoredAt,
      r.ai.status,
      r.ai.reviewedOn,
      r.ai.credit,
      r.ai.modelCredit,
      r.ai.productCredit,
      r.ai.deploymentChecks,
      r.ai.sources.join(" | "),
      ...metricKeys.flatMap((key) => [
        r.metrics[key].score,
        r.metrics[key].weight,
        r.metrics[key].state,
      ]),
      r.reportUrl,
      r.scoreUrl,
    ]
      .map(csvField)
      .join(","),
  );
  return [header.join(","), ...lines, ""].join("\r\n");
}
