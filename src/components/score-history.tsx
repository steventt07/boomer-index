import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { getCompanyHistory } from "@/lib/history.functions";
import { computeChanges, methodShift } from "@/lib/history";
import { historyChart, historyStartedDate } from "@/lib/history-chart";
import { displayDate } from "@/lib/display-date";
import { HistoryChangeBadges, HistoryLineChart } from "@/components/history-chart";

/** Snapshots needed before a trend line says anything useful. */
const MIN_TREND_POINTS = 3;

export function ScoreHistory({ domain }: { domain: string }) {
  const readHistory = useServerFn(getCompanyHistory);
  const { data, isError } = useQuery({
    queryKey: ["history", domain],
    queryFn: () => readHistory({ data: { domain } }),
    staleTime: 60_000,
    retry: false,
  });
  if (isError || !data?.points.length) return null;
  const started = historyStartedDate(data.points);
  if (data.points.length < MIN_TREND_POINTS) {
    // One or two snapshots draw a flat line under a mostly empty chart; a short
    // note sets expectations without taking half the screen.
    const remaining = MIN_TREND_POINTS - data.points.length;
    return (
      <section
        aria-label="Company score history"
        className="mt-6 flex min-w-0 flex-wrap items-center justify-between gap-2 rounded-xl border border-dashed border-border px-4 py-3"
      >
        <h3 className="text-sm font-semibold">Score history</h3>
        <p className="text-xs text-muted-foreground">
          {started ? `Tracking since ${displayDate(started)}. ` : ""}
          Trend appears after {remaining} more daily snapshot{remaining === 1 ? "" : "s"}.
        </p>
      </section>
    );
  }
  const chart = historyChart(data.points, data.annotations);
  if (!chart) return null;
  const changes = computeChanges(data.points);
  const shift = methodShift(data.points, changes.all?.from ?? chart.first.date, data.annotations);

  return (
    <section
      aria-label="Company score history"
      className="mt-6 min-w-0 border-y border-border py-5"
    >
      <h3 className="mb-3 text-sm font-semibold">Score history</h3>
      <HistoryChangeBadges changes={changes} />
      {shift && (
        <p className="mt-3 text-xs leading-relaxed text-muted-foreground">
          Part of this change comes from a methodology update ({shift.title},{" "}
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
