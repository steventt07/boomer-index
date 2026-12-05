import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { getCompanyHistory } from "@/lib/history.functions";
import { computeChanges, methodShift } from "@/lib/history";
import { historyChart, historyStartedDate } from "@/lib/history-chart";
import { displayDate } from "@/lib/display-date";
import { HistoryChangeBadges, HistoryLineChart } from "@/components/history-chart";

export function ScoreHistory({ domain }: { domain: string }) {
  const readHistory = useServerFn(getCompanyHistory);
  const { data, isError } = useQuery({
    queryKey: ["history", domain],
    queryFn: () => readHistory({ data: { domain } }),
    staleTime: 60_000,
    retry: false,
  });
  if (isError || !data?.points.length) return null;
  const chart = historyChart(data.points, data.annotations);
  if (!chart) return null;
  const changes = computeChanges(data.points);
  const started = historyStartedDate(data.points);
  const shift = methodShift(data.points, changes.all?.from ?? chart.first.date, data.annotations);

  return (
    <section aria-label="Company score history" className="mt-6 min-w-0 border-y border-border py-5">
      <h3 className="mb-3 text-sm font-semibold">Score history</h3>
      <HistoryChangeBadges changes={changes} />
      {shift && (
        <p className="mt-3 text-xs leading-relaxed text-muted-foreground">
          Part of this change comes from a methodology update ({shift.title}, {displayDate(shift.effectiveAt)}), not new signals.
        </p>
      )}

      <HistoryLineChart chart={chart} />
      {started && <p className="mt-2 text-xs leading-relaxed text-muted-foreground">History started {displayDate(started)}. Charts fill in as the daily snapshots accumulate.</p>}
    </section>
  );
}