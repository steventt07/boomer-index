import { deriveRestatedPoints, type Annotation, type HistoryPoint } from "./history";

const DAY = 86_400_000;
export const CHART_WIDTH = 600;
export const CHART_HEIGHT = 120;
const PADDING = 8;

export function changeBadge(delta: number | null): {
  text: string;
  colorClass: string;
  title: string;
} {
  if (delta === null)
    return { text: "—", colorClass: "text-muted-foreground", title: "Not enough history yet" };
  if (delta > 0)
    return { text: `▲ +${delta}`, colorClass: "text-cooked", title: `${delta} points more cooked` };
  if (delta < 0)
    return {
      text: `▼ ${delta}`,
      colorClass: "text-fresh",
      title: `${Math.abs(delta)} points fresher`,
    };
  return { text: "0", colorClass: "text-muted-foreground", title: "No score change" };
}

export function historyStartedDate(points: HistoryPoint[]): string | null {
  const sorted = [...points].sort((a, b) => a.date.localeCompare(b.date));
  const first = sorted[0];
  const last = sorted.at(-1);
  return first && last && Date.parse(last.date) - Date.parse(first.date) < 7 * DAY
    ? first.date
    : null;
}

export function historyChart(points: HistoryPoint[], annotations: Annotation[]) {
  const derived = deriveRestatedPoints(points);
  const scored = derived
    .filter((point): point is HistoryPoint & { score: number } => point.score !== null)
    .sort((a, b) => a.date.localeCompare(b.date));
  const first = scored[0];
  const latest = scored.at(-1);
  if (!first || !latest) return null;
  const start = Date.parse(first.date);
  const end = Date.parse(latest.date);
  const x = (date: string) =>
    end === start
      ? CHART_WIDTH / 2
      : PADDING + ((Date.parse(date) - start) / (end - start)) * (CHART_WIDTH - PADDING * 2);
  const y = (score: number) => PADDING + ((100 - score) / 100) * (CHART_HEIGHT - PADDING * 2);
  const rawDots = scored.map((point) => ({ ...point, x: x(point.date), y: y(point.score) }));
  const dots = rawDots.map((dot, index) => {
    const prev = index > 0 ? rawDots[index - 1] : undefined;
    const isBreak = Boolean(
      prev &&
      (dot.restated ||
        Boolean(
          prev.methodVersion && dot.methodVersion && prev.methodVersion !== dot.methodVersion,
        )),
    );
    return isBreak && !dot.restated ? { ...dot, restated: true } : dot;
  });

  type ChartDot = (typeof dots)[number];
  const groups: ChartDot[][] = [];
  for (let index = 0; index < dots.length; index += 1) {
    const dot = dots[index]!;
    if (index === 0 || dot.restated) {
      groups.push([dot]);
    } else {
      groups[groups.length - 1]!.push(dot);
    }
  }
  const segments = groups.map((group) => ({
    dots: group,
    path:
      group.length > 1
        ? group.map((dot, index) => `${index === 0 ? "M" : "L"}${dot.x},${dot.y}`).join(" ")
        : null,
  }));
  const restatedBreaks = dots
    .filter((dot, index) => index > 0 && dot.restated)
    .map((dot) => ({
      date: dot.date,
      x: dot.x,
      methodVersion: dot.methodVersion,
      label: "Method changed",
    }));

  const markers = annotations
    .map((annotation) => ({
      annotation,
      date: new Date(annotation.effectiveAt).toISOString().slice(0, 10),
    }))
    .filter((marker) => marker.date >= first.date && marker.date <= latest.date)
    .sort(
      (a, b) => a.date.localeCompare(b.date) || a.annotation.key.localeCompare(b.annotation.key),
    )
    .map((marker, index) => ({ ...marker, x: x(marker.date), number: index + 1 }));
  const allDelta = scored.length > 1 ? latest.score - first.score : null;
  const badge = changeBadge(allDelta);
  const path =
    segments
      .map((s) => s.path)
      .filter((p): p is string => p !== null)
      .join(" ") || null;
  return {
    first,
    latest,
    dots,
    segments,
    restatedBreaks,
    markers,
    allDelta,
    path,
    colorClass: badge.colorClass,
    grid: [0, 50, 100].map((score) => ({ score, y: y(score) })),
    ariaLabel: `Score history. Latest score ${latest.score} out of 100 on ${latest.date}. ${allDelta === null ? "All change unavailable: only one scored point." : allDelta === 0 ? "All change: 0 points." : `All change: ${allDelta > 0 ? "+" : ""}${allDelta} points, ${allDelta > 0 ? "more cooked" : "fresher"}.`}`,
  };
}
