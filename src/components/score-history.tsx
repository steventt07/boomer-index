import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { getCompanyHistory } from "@/lib/history.functions";
import { computeChanges, methodShift } from "@/lib/history";
import { CHART_HEIGHT, CHART_WIDTH, changeBadge, historyChart, historyStartedDate } from "@/lib/history-chart";
import { displayDate } from "@/lib/display-date";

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
  const numbered = chart.markers.length > 3;
  const markerHeight = numbered ? chart.markers.length * 18 : chart.markers.length ? 40 : 0;
  const windows = [{ label: "1D", change: changes.d1 }, { label: "1W", change: changes.w1 }, { label: "1M", change: changes.m1 }, { label: "All", change: changes.all }];

  return (
    <section aria-label="Company score history" className="mt-6 min-w-0 border-y border-border py-5">
      <h3 className="mb-3 text-sm font-semibold">Score history</h3>
      <dl className="grid grid-cols-4 gap-2">
        {windows.map(({ label, change }) => {
          const badge = changeBadge(change?.delta ?? null);
          return (
            <div key={label} title={badge.title} className="flex min-w-0 flex-wrap items-baseline gap-x-2 gap-y-1 rounded-md bg-muted/50 px-2.5 py-2 font-mono text-xs tabular-nums sm:text-sm">
              <dt className="text-muted-foreground">{label}</dt>
              <dd className={`whitespace-nowrap font-semibold ${badge.colorClass}`}>{badge.text}</dd>
            </div>
          );
        })}
      </dl>
      {shift && (
        <p className="mt-3 text-xs leading-relaxed text-muted-foreground">
          Part of this change comes from a methodology update ({shift.title}, {displayDate(shift.effectiveAt)}), not new signals.
        </p>
      )}

      <div className="mt-4 flex gap-2">
        <div aria-hidden="true" className="flex h-[120px] w-7 shrink-0 flex-col justify-between pb-2 pt-2 text-right font-mono text-[10px] text-muted-foreground" style={{ marginTop: markerHeight }}>
          <span>100</span><span>50</span><span>0</span>
        </div>
        <div className="min-w-0 flex-1">
          {chart.markers.length > 0 && (
            <div aria-hidden="true" className="relative text-[10px] leading-3 text-muted-foreground" style={{ height: markerHeight }}>
              {chart.markers.map((marker, index) => (
                <span key={marker.annotation.key} title={`${marker.annotation.title} · ${displayDate(marker.date)}`}
                  className={`absolute max-w-24 truncate ${marker.x < CHART_WIDTH * 0.15 ? "" : marker.x > CHART_WIDTH * 0.85 ? "-translate-x-full" : "-translate-x-1/2"} ${numbered ? "flex size-4 items-center justify-center rounded-full border border-border bg-muted font-mono" : ""}`}
                  style={{ left: `${marker.x / CHART_WIDTH * 100}%`, top: `${numbered ? index * 18 : index * 12}px` }}>
                  {numbered ? marker.number : marker.annotation.title}
                </span>
              ))}
            </div>
          )}
          <svg role="img" aria-label={chart.ariaLabel} className="block h-[120px] w-full overflow-visible">
            {chart.grid.map((line) => <line key={line.score} x1={0} x2="100%" y1={line.y} y2={line.y} className="stroke-border" strokeWidth={1} />)}
            {chart.markers.map((marker) => <line key={marker.annotation.key} x1={`${marker.x / CHART_WIDTH * 100}%`} x2={`${marker.x / CHART_WIDTH * 100}%`} y1={0} y2={CHART_HEIGHT} className="stroke-muted-foreground" strokeWidth={1} strokeDasharray="3 4"><title>{marker.annotation.title} · {displayDate(marker.date)}</title></line>)}
            {chart.path && <svg width="100%" height={CHART_HEIGHT} viewBox={`0 0 ${CHART_WIDTH} ${CHART_HEIGHT}`} preserveAspectRatio="none"><path d={chart.path} fill="none" stroke="currentColor" strokeWidth={2} strokeLinejoin="round" vectorEffect="non-scaling-stroke" className={chart.colorClass} /></svg>}
            {chart.dots.map((dot) => <circle key={dot.date} cx={`${dot.x / CHART_WIDTH * 100}%`} cy={dot.y} r={3.5} fill="currentColor" className={chart.colorClass}><title>{displayDate(dot.date)}: {dot.score}</title></circle>)}
          </svg>
          <div aria-hidden="true" className="mt-1 flex justify-between gap-3 font-mono text-[10px] text-muted-foreground">
            <time dateTime={chart.first.date}>{displayDate(chart.first.date)}</time>
            {chart.latest.date !== chart.first.date && <time dateTime={chart.latest.date}>{displayDate(chart.latest.date)}</time>}
          </div>
        </div>
      </div>
      {numbered && (
        <ol aria-label="Methodology updates in this chart" className="mt-3 space-y-1 text-xs text-muted-foreground">
          {chart.markers.map((marker) => <li key={marker.annotation.key}>{marker.number}. {marker.annotation.title} · {displayDate(marker.date)}</li>)}
        </ol>
      )}
      <p className="mt-3 text-xs leading-relaxed text-muted-foreground">Higher score = more cooked. <span className="text-cooked">Red = got more cooked</span>, <span className="text-fresh">green = got fresher.</span></p>
      {started && <p className="mt-2 text-xs leading-relaxed text-muted-foreground">History started {displayDate(started)}. Charts fill in as the daily snapshots accumulate.</p>}
    </section>
  );
}