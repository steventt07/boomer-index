import {
  computeChanges,
  CURRENT_METHOD_ANNOTATION,
  type Annotation,
  type HistoryPoint,
} from "./history";
import { historyChart, historyStartedDate } from "./history-chart";

export type CompositePoint = { date: string; average: number; n: number; restated?: boolean };

export function compositeHistoryModel(series: CompositePoint[], annotations: Annotation[]) {
  const sorted = [...series].sort((a, b) => a.date.localeCompare(b.date));
  const latest = sorted.at(-1);
  if (!latest) return null;
  // Method versions belong to company snapshots, not an average across companies.
  const points: HistoryPoint[] = sorted.map(({ date, average, restated }) => ({
    date,
    score: average,
    methodVersion: "",
    restated: Boolean(restated),
  }));
  const changes = computeChanges(points);
  const rounded = (change: typeof changes.all) =>
    change ? { ...change, delta: Math.round(change.delta * 10) / 10 } : null;
  return {
    latest,
    chart: historyChart(points, annotations),
    started: historyStartedDate(points),
    changes: {
      d1: rounded(changes.d1),
      w1: rounded(changes.w1),
      m1: rounded(changes.m1),
      all: rounded(changes.all),
    },
  };
}

export function moversPresentation<T>(movers: readonly T[]): {
  items: T[];
  emptyMessage: string | null;
} {
  return {
    items: movers.slice(0, 5),
    emptyMessage: movers.length
      ? null
      : "Biggest movers appear once companies have 7 days of history.",
  };
}

export function newestAnnotations(annotations: Annotation[]): Annotation[] {
  return [...annotations].sort(
    (a, b) => Date.parse(b.effectiveAt) - Date.parse(a.effectiveAt) || a.key.localeCompare(b.key),
  );
}

export function impactsLine(impacts: Annotation["impacts"]): string | null {
  if (!impacts.length) return null;
  const shown = impacts
    .slice(0, 6)
    .map(({ domain, before, after }) => `${domain} ${before}→${after}`)
    .join(", ");
  return `Affected scores: ${shown}${impacts.length > 6 ? `, +${impacts.length - 6} more` : ""}`;
}

const MOVERS_WAIT_MS = 31 * 86_400_000;

/** True while the last month still mixes scoring methods. */
export function methodChangedRecently(
  nowMs: number,
  effectiveAt: string = CURRENT_METHOD_ANNOTATION.effectiveAt,
): boolean {
  const since = nowMs - Date.parse(effectiveAt);
  return Number.isFinite(since) && since < MOVERS_WAIT_MS;
}
