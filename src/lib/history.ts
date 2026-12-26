import type { BoomerResult, MetricKey } from "./scoring";

export const BASELINE_METHOD_VERSION = "v9-ecosystem-signals";
export const PREVIOUS_METHOD_VERSION = "v10.10-rank-rate-of-change";
export const CURRENT_METHOD_VERSION = "v11-ai-native";
export const CURRENT_METHOD_SHORT = CURRENT_METHOD_VERSION.split("-")[0] ?? CURRENT_METHOD_VERSION;
// Keep the private comparison pinned to its original pair across releases.
export const SHADOW_METHOD_VERSION = "v10-incident-response";
export const TRIAL_INPUT_REVISION = "a4423cd-v1";
export const SHADOW_METHOD_ANNOTATION: Annotation = {
  key: SHADOW_METHOD_VERSION,
  effectiveAt: "2026-12-15T00:00:00Z",
  title: "Incident evidence and recovery (private trial)",
  description: "Paired comparison against the v9 five-year incident rule.",
  impacts: [],
};
// Reuse only a stored result that actually carries the requested methodology.
export function canReuseMethod(saved: string | null | undefined, target: string) {
  return saved === target;
}

export const CURRENT_METHOD_ANNOTATION: Annotation = {
  key: CURRENT_METHOD_VERSION,
  effectiveAt: "2026-12-26T00:00:00Z",
  title: "v11 · AI-native work and operations",
  description:
    "Two thirds comes from operations and one third from documented AI work. Model and product credit compete, with a limited addition for internal deployment. Unknowns stay neutral, security is required and founding year has no weight. Percentiles compare complete v11 reports only. The initial scores reuse saved operational evidence.",
  impacts: [],
};
export function snapshotMethod(
  prev: { score: number | null; methodVersion: string } | null,
  currentScore: number | null,
  recordedMethod?: string,
): { methodVersion: string; restated: boolean } {
  if (recordedMethod) {
    return {
      methodVersion: recordedMethod,
      restated: !!prev && prev.methodVersion !== recordedMethod,
    };
  }
  return prev && prev.score === currentScore
    ? { methodVersion: prev.methodVersion, restated: false }
    : {
        methodVersion: CURRENT_METHOD_VERSION,
        restated: !!prev && prev.methodVersion !== CURRENT_METHOD_VERSION,
      };
}

type HistorySource = "scored" | "snapshot" | "seed";
export type HistoryRow = {
  domain: string;
  snapshotDate: string;
  score: number | null;
  incomplete: boolean;
  aiNative?: number | null;
  toolTiers: number | null;
  security: number | null;
  rateOfChange: number | null;
  hygiene: number | null;
  agentic: number | null;
  deployment: number | null;
  vulnerabilities: number | null;
  reliability: number | null;
  weights: Record<MetricKey, number>;
  source: HistorySource;
  methodVersion: string;
  restated: boolean;
};
export type HistoryPoint = {
  date: string;
  score: number | null;
  methodVersion: string;
  restated: boolean;
};
export type CurrentScoreSnapshot = {
  score: number | null;
  incomplete?: boolean | null;
  methodVersion?: string | null;
  researchedAt?: string | null;
};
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
    aiNative: null,
    toolTiers: null,
    security: null,
    rateOfChange: null,
    hygiene: null,
    agentic: null,
    deployment: null,
    vulnerabilities: null,
    reliability: null,
  };
  const weights: Record<MetricKey, number> = {
    aiNative: 0,
    toolTiers: 0,
    security: 0,
    rateOfChange: 0,
    hygiene: 0,
    agentic: 0,
    deployment: 0,
    vulnerabilities: 0,
    reliability: 0,
  };
  for (const metric of result.metrics) {
    scores[metric.key] = metric.noData ? null : metric.score;
    weights[metric.key] = metric.usedWeight;
  }
  const rawScore =
    typeof result.rawScore === "number" && Number.isFinite(result.rawScore)
      ? result.rawScore
      : result.score;
  return {
    domain: result.company.domain,
    snapshotDate: new Date(dateIso).toISOString().slice(0, 10),
    score: result.incomplete ? null : rawScore,
    incomplete: result.incomplete,
    ...scores,
    weights,
    source,
    methodVersion: opts.methodVersion ?? result.methodVersion ?? CURRENT_METHOD_VERSION,
    restated: opts.restated ?? false,
  };
}

// Keep every existing numeric weight at its original key. The existing JSONB
// field holds newer metrics and precise v11 raw scores alongside the integer history column.
export function historyWeights(row: HistoryRow) {
  return {
    ...row.weights,
    ...(row.methodVersion === CURRENT_METHOD_VERSION ? { _rawScore: row.score } : {}),
    _scores: {
      aiNative: row.aiNative ?? null,
      toolTiers: row.toolTiers,
      rateOfChange: row.rateOfChange,
      hygiene: row.hygiene,
    },
  };
}

export function readHistoryComponents(row: {
  weights: unknown;
  security: number | null;
  agentic: number | null;
  deployment: number | null;
  vulnerabilities: number | null;
  reliability: number | null;
}) {
  const data = (row.weights ?? {}) as Record<string, unknown>;
  const extra = (data["_scores"] ?? {}) as Record<string, unknown>;
  const finite = (n: unknown) => (typeof n === "number" && Number.isFinite(n) ? n : null);
  const scores: Record<MetricKey, number | null> = {
    aiNative: finite(extra["aiNative"]),
    toolTiers: finite(extra["toolTiers"]),
    hygiene: finite(extra["hygiene"]),
    rateOfChange: finite(extra["rateOfChange"]),
    security: row.security,
    agentic: row.agentic,
    deployment: row.deployment,
    vulnerabilities: row.vulnerabilities,
    reliability: row.reliability,
  };
  const weights = Object.fromEntries(
    Object.keys(scores).map((k) => [k, finite(data[k])]),
  ) as Record<MetricKey, number | null>;
  return { scores, weights };
}

export function deriveRestatedPoints(points: readonly HistoryPoint[]): HistoryPoint[] {
  const sorted = [...points]
    .map((point) => ({ ...point }))
    .sort((a, b) => a.date.localeCompare(b.date));
  let prevMethod: string | null = null;
  return sorted.map((point) => {
    const version = point.methodVersion ?? "";
    const shifted = prevMethod !== null && Boolean(version) && version !== prevMethod;
    if (version) prevMethod = version;
    return shifted && !point.restated ? { ...point, restated: true } : point;
  });
}

function utcDateFromIso(iso: string | null | undefined): string | null {
  if (!iso) return null;
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return null;
  return new Date(ms).toISOString().slice(0, 10);
}

/** Reconciles stored history points with the latest live lookup score without mutating inputs. */
export function reconcileLatestPoint(
  points: readonly HistoryPoint[],
  current: CurrentScoreSnapshot | null | undefined,
): HistoryPoint[] {
  if (
    !current ||
    current.incomplete ||
    typeof current.score !== "number" ||
    !Number.isFinite(current.score)
  ) {
    return points.map((point) => ({ ...point }));
  }
  const currentDate = utcDateFromIso(current.researchedAt);
  if (!currentDate) {
    return points.map((point) => ({ ...point }));
  }
  const sorted = points.map((point) => ({ ...point })).sort((a, b) => a.date.localeCompare(b.date));
  const latest = sorted.at(-1);
  if (latest && latest.date > currentDate) {
    return points.map((point) => ({ ...point }));
  }
  const currentMethod = current.methodVersion?.trim() || null;
  if (
    latest &&
    latest.date === currentDate &&
    latest.score === current.score &&
    (currentMethod === null || latest.methodVersion === currentMethod)
  ) {
    return deriveRestatedPoints(sorted);
  }
  const before =
    latest && latest.date === currentDate
      ? sorted.filter((point) => point.date < currentDate)
      : sorted;
  let prevMethod: string | null = null;
  for (let index = before.length - 1; index >= 0; index -= 1) {
    const version = before[index]?.methodVersion?.trim();
    if (version) {
      prevMethod = version;
      break;
    }
  }
  const resolvedMethod = currentMethod ?? latest?.methodVersion ?? prevMethod ?? "";
  const restated = Boolean(prevMethod && resolvedMethod && resolvedMethod !== prevMethod);
  return deriveRestatedPoints([
    ...before,
    {
      date: currentDate,
      score: current.score,
      methodVersion: resolvedMethod,
      restated,
    },
  ]);
}

/** Builds the React Query key for company score history so rescores refetch immediately. */
export function scoreHistoryQueryKey(
  domain: string,
  current?: Pick<CurrentScoreSnapshot, "score" | "methodVersion" | "researchedAt">,
) {
  return [
    "history",
    domain,
    current?.researchedAt ?? null,
    current?.score ?? null,
    current?.methodVersion ?? null,
  ] as const;
}

export function deriveRestatedRows<
  T extends { domain: string; snapshot_date: string; method_version: string; restated: boolean },
>(rows: readonly T[]): T[] {
  const indexed = rows.map((row, index) => ({ row, index }));
  indexed.sort(
    (a, b) =>
      a.row.domain.localeCompare(b.row.domain) ||
      a.row.snapshot_date.localeCompare(b.row.snapshot_date) ||
      a.index - b.index,
  );
  const prevMethodByDomain = new Map<string, string>();
  const out = [...rows];
  for (const { row, index } of indexed) {
    const prevMethod = prevMethodByDomain.get(row.domain);
    const version = row.method_version ?? "";
    const shifted = prevMethod !== undefined && Boolean(version) && version !== prevMethod;
    if (version) prevMethodByDomain.set(row.domain, version);
    if (shifted && !row.restated) {
      out[index] = { ...row, restated: true };
    }
  }
  return out;
}

function scoredPoints(points: HistoryPoint[]): ScoredPoint[] {
  return points
    .filter((point): point is ScoredPoint => point.score !== null)
    .sort((a, b) => a.date.localeCompare(b.date));
}

function baselineFor(
  points: ScoredPoint[],
  latest: ScoredPoint,
  days: number,
): ScoredPoint | undefined {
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

export function computeChanges(points: HistoryPoint[]): {
  d1: Change | null;
  w1: Change | null;
  m1: Change | null;
  all: Change | null;
} {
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

export function methodShift(
  points: HistoryPoint[],
  from: string,
  annotations: Annotation[],
): Annotation | null {
  const scored = scoredPoints(points);
  const latest = scored.at(-1);
  const baseline = scored.find((point) => point.date === from);
  if (!latest || !baseline || (!latest.restated && baseline.methodVersion === latest.methodVersion))
    return null;
  return annotations.find((annotation) => annotation.key === latest.methodVersion) ?? null;
}

export function compositeSeries(
  rows: Array<{ date: string; score: number | null; restated?: boolean }>,
): Array<{ date: string; average: number; n: number; restated?: boolean }> {
  const totals = new Map<string, { sum: number; n: number; restated: boolean }>();
  for (const row of rows) {
    if (row.score === null) continue;
    const total = totals.get(row.date) ?? { sum: 0, n: 0, restated: false };
    total.sum += row.score;
    total.n += 1;
    total.restated ||= Boolean(row.restated);
    totals.set(row.date, total);
  }
  return finishCompositeSeries(totals);
}

export function finishCompositeSeries(
  totals: Map<string, { sum: number; n: number; restated: boolean }>,
) {
  return [...totals]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([date, { sum, n, restated }]) => ({
      date,
      average: Math.round((sum / n) * 10) / 10,
      n,
      ...(restated ? { restated: true } : {}),
    }));
}

export function biggestMovers(
  byDomain: Record<string, HistoryPoint[]>,
  days = 7,
  limit = 5,
): Array<{ domain: string; delta: number; from: string; to: string; methodChange: boolean }> {
  const movers = [];
  for (const [domain, points] of Object.entries(byDomain)) {
    const scored = scoredPoints(points);
    const latest = scored.at(-1);
    if (!latest) continue;
    const baseline = baselineFor(scored, latest, days);
    if (!baseline || latest.score === baseline.score) continue;
    movers.push({
      domain,
      delta: latest.score - baseline.score,
      from: baseline.date,
      to: latest.date,
      methodChange: baseline.methodVersion !== latest.methodVersion || latest.restated,
    });
  }
  return movers
    .sort((a, b) => Math.abs(b.delta) - Math.abs(a.delta) || a.domain.localeCompare(b.domain))
    .slice(0, Math.max(0, limit));
}
