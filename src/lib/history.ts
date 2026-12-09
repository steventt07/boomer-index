import type { BoomerResult, MetricKey } from "./scoring";

export const CURRENT_METHOD_VERSION = "v4-signals";

export const CURRENT_METHOD_ANNOTATION: Annotation = {
  key: CURRENT_METHOD_VERSION,
  effectiveAt: "2026-12-09T00:00:00Z",
  title: "v4 scoring & expanded public sources",
  description:
    "Rebalances weights (45% Security, 15% Vulnerabilities/Deployment/Reliability, 10% Agentic) with all-metric proportional reweighting, breaks Security into 4 additive sub-pillars (incidents 0–65 with SEC materiality, disclosure 0–13, certs 0–14, trust 0–8) using Disclose.io & FedRAMP, uses EPSS-prioritized CVEs and median fix speed across CVE.org/GitHub/OSV/GHSA/CSAF, deduplicates outages with status feeds, measures per-repo GitHub & changelog feeds, and verifies Agentic/SEC/CNA evidence.",
  impacts: [],
};
export function snapshotMethod(
  prev: { score: number | null; methodVersion: string } | null,
  currentScore: number | null,
): { methodVersion: string; restated: boolean } {
  return prev && prev.score === currentScore
    ? { methodVersion: prev.methodVersion, restated: false }
    : { methodVersion: CURRENT_METHOD_VERSION, restated: prev !== null };
}

type HistorySource = "scored" | "snapshot" | "seed";
export type HistoryRow = {
  domain: string;
  snapshotDate: string;
  score: number | null;
  incomplete: boolean;
  security: number | null;
  agentic: number | null;
  deployment: number | null;
  vulnerabilities: number | null;
  reliability: number | null;
  weights: Record<MetricKey, number>;
  source: HistorySource;
  methodVersion: string;
  restated: boolean;
};
export type HistoryPoint = { date: string; score: number | null; methodVersion: string; restated: boolean };
export type Annotation = {
  key: string;
  effectiveAt: string;
  title: string;
  description: string;
  impacts: Array<{ domain: string; before: number; after: number }>;
};
type ScoredPoint = HistoryPoint & { score: number };
type Change = { delta: number; from: string };
const DAY = 86_400_000;

export function historyRowFromResult(
  result: BoomerResult,
  source: HistorySource,
  dateIso: string,
  opts: { methodVersion?: string; restated?: boolean } = {},
): HistoryRow {
  const scores: Record<MetricKey, number | null> = {
    security: null, agentic: null, deployment: null, vulnerabilities: null, reliability: null,
  };
  const weights: Record<MetricKey, number> = {
    security: 0, agentic: 0, deployment: 0, vulnerabilities: 0, reliability: 0,
  };
  for (const metric of result.metrics) {
    scores[metric.key] = metric.noData ? null : metric.score;
    weights[metric.key] = metric.usedWeight;
  }
  return {
    domain: result.company.domain,
    snapshotDate: new Date(dateIso).toISOString().slice(0, 10),
    score: result.incomplete ? null : result.score,
    incomplete: result.incomplete,
    ...scores,
    weights,
    source,
    methodVersion: opts.methodVersion ?? CURRENT_METHOD_VERSION,
    restated: opts.restated ?? false,
  };
}

function scoredPoints(points: HistoryPoint[]): ScoredPoint[] {
  return points.filter((point): point is ScoredPoint => point.score !== null)
    .sort((a, b) => a.date.localeCompare(b.date));
}

function baselineFor(points: ScoredPoint[], latest: ScoredPoint, days: number): ScoredPoint | undefined {
  const target = Date.parse(latest.date) - days * DAY;
  for (let index = points.length - 1; index >= 0; index -= 1) {
    const point = points[index];
    if (point && Date.parse(point.date) <= target) return point;
  }
  return undefined;
}

function changeFrom(latest: ScoredPoint, baseline: ScoredPoint | undefined): Change | null {
  return baseline ? { delta: latest.score - baseline.score, from: baseline.date } : null;
}

export function computeChanges(points: HistoryPoint[]): { d1: Change | null; w1: Change | null; m1: Change | null; all: Change | null } {
  const scored = scoredPoints(points);
  const latest = scored.at(-1);
  if (!latest) return { d1: null, w1: null, m1: null, all: null };
  return {
    d1: changeFrom(latest, baselineFor(scored, latest, 1)),
    w1: changeFrom(latest, baselineFor(scored, latest, 7)),
    m1: changeFrom(latest, baselineFor(scored, latest, 30)),
    all: scored.length > 1 ? changeFrom(latest, scored[0]) : null,
  };
}

export function methodShift(points: HistoryPoint[], from: string, annotations: Annotation[]): Annotation | null {
  const scored = scoredPoints(points);
  const latest = scored.at(-1);
  const baseline = scored.find((point) => point.date === from);
  if (!latest || !baseline || (!latest.restated && baseline.methodVersion === latest.methodVersion)) return null;
  return annotations.find((annotation) => annotation.key === latest.methodVersion) ?? null;
}

export function compositeSeries(rows: Array<{ date: string; score: number | null }>): Array<{ date: string; average: number; n: number }> {
  const totals = new Map<string, { sum: number; n: number }>();
  for (const row of rows) {
    if (row.score === null) continue;
    const total = totals.get(row.date) ?? { sum: 0, n: 0 };
    total.sum += row.score;
    total.n += 1;
    totals.set(row.date, total);
  }
  return [...totals].sort(([a], [b]) => a.localeCompare(b))
    .map(([date, { sum, n }]) => ({ date, average: Math.round(sum / n * 10) / 10, n }));
}

export function biggestMovers(byDomain: Record<string, HistoryPoint[]>, days = 7, limit = 5): Array<{ domain: string; delta: number; from: string; to: string; methodChange: boolean }> {
  const movers = [];
  for (const [domain, points] of Object.entries(byDomain)) {
    const scored = scoredPoints(points);
    const latest = scored.at(-1);
    if (!latest) continue;
    const baseline = baselineFor(scored, latest, days);
    if (!baseline || latest.score === baseline.score) continue;
    movers.push({
      domain, delta: latest.score - baseline.score, from: baseline.date, to: latest.date,
      methodChange: baseline.methodVersion !== latest.methodVersion || latest.restated,
    });
  }
  return movers.sort((a, b) => Math.abs(b.delta) - Math.abs(a.delta) || a.domain.localeCompare(b.domain))
    .slice(0, Math.max(0, limit));
}