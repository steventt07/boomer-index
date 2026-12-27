import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { getCompanyHistory } from "@/lib/history.functions";
import {
  computeChanges,
  methodShift,
  reconcileLatestPoint,
  scoreHistoryQueryKey,
} from "@/lib/history";
import { historyChart, historyStartedDate } from "@/lib/history-chart";
import { displayDate } from "@/lib/display-date";
import { sanitizeText } from "@/lib/safe-text";
import { HistoryChangeBadges, HistoryLineChart } from "@/components/history-chart";

/** Snapshots needed before a trend line says anything useful. */
const MIN_TREND_POINTS = 3;

export function ScoreHistory({
  domain,
  score,
  methodVersion,
  researchedAt,
}: {
  domain: string;
  score?: number | null;
  methodVersion?: string | null;
  researchedAt?: string | null;
}) {
  const readHistory = useServerFn(getCompanyHistory);
  const current = {
    score: score ?? null,
    methodVersion: methodVersion ?? null,
    researchedAt: researchedAt ?? null,
  };
  const { data, isError } = useQuery({
    queryKey: scoreHistoryQueryKey(domain, current),
    queryFn: () => readHistory({ data: { domain } }),
    staleTime: 60_000,
    retry: false,
  });
  if (isError || !data) return null;
  const points = reconcileLatestPoint(data.points, current);
  if (!points.length) return null;
  const started = historyStartedDate(points);
  if (points.length < MIN_TREND_POINTS) {
    // One or two snapshots draw a flat line under a mostly empty chart; a short
    // note sets expectations without taking half the screen.
    const remaining = MIN_TREND_POINTS - points.length;
    return (
      <section
        aria-label="Company score history"
        className="mt-6 flex min-w-0 flex-wrap items-center justify-between gap-2 rounded-xl border border-dashed border-border px-4 py-3"
      >
        <h3 className="text-sm font-semibold">Score history</h3>
        <p className="text-xs text-muted-foreground">
          {started
            ? `Tracking raw weighted score since ${displayDate(started)}. `
            : "Raw weighted score (before percentile ranking). "}
          Trend appears after {remaining} more daily snapshot{remaining === 1 ? "" : "s"}.
        </p>
      </section>
    );
  }
  const chart = historyChart(points, data.annotations);
  if (!chart) return null;
  const changes = computeChanges(points);
  const shift = methodShift(points, changes.all?.from ?? chart.first.date, data.annotations);

  return (
    <section
      aria-label="Company score history"
      className="mt-6 min-w-0 border-y border-border py-5"
    >
      <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2">
        <h3 className="text-sm font-semibold">Score history</h3>
        <p className="text-xs text-muted-foreground">
          Raw weighted score over time (before percentile ranking)
        </p>
      </div>
      <HistoryChangeBadges changes={changes} />
      {shift && (
        <p className="mt-3 text-xs leading-relaxed text-muted-foreground">
          Part of this change comes from a methodology update ({sanitizeText(shift.title, 160)},{" "}
          {displayDate(shift.effectiveAt)}), not new signals.
        </p>
      )}

      <HistoryLineChart chart={chart} />
      {started && (
        <p className="mt-2 text-xs leading-relaxed text-muted-foreground">
          History started {displayDate(started)}. Charts fill in as the daily snapshots accumulate.
        </p>
      )}
    </section>
  );
}
