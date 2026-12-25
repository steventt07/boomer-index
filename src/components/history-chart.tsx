import { useId, useRef, useState } from "react";
import { CHART_HEIGHT, CHART_WIDTH, changeBadge, historyChart } from "@/lib/history-chart";
import type { computeChanges } from "@/lib/history";
import { displayDate } from "@/lib/display-date";
import { sanitizeText } from "@/lib/safe-text";

export function HistoryChangeBadges({ changes }: { changes: ReturnType<typeof computeChanges> }) {
  const windows = [
    { label: "1D", change: changes.d1 },
    { label: "1W", change: changes.w1 },
    { label: "1M", change: changes.m1 },
    { label: "All", change: changes.all },
  ];
  return (
    <dl className="grid grid-cols-4 gap-1.5 sm:gap-2">
      {windows.map(({ label, change }) => {
        const badge = changeBadge(change?.delta ?? null);
        return (
          <div
            key={label}
            title={badge.title}
            className="flex min-w-0 flex-col items-start gap-0.5 rounded-md bg-muted/50 px-2 py-2 font-mono text-xs tabular-nums sm:flex-row sm:flex-wrap sm:items-baseline sm:gap-x-2 sm:gap-y-1 sm:px-2.5 sm:text-sm"
          >
            <dt className="text-muted-foreground">{label}</dt>
            <dd className={`whitespace-nowrap font-semibold ${badge.colorClass}`}>{badge.text}</dd>
          </div>
        );
      })}
    </dl>
  );
}

export function HistoryLineChart({
  chart,
  ariaLabel,
}: {
  chart: NonNullable<ReturnType<typeof historyChart>>;
  ariaLabel?: string;
}) {
  const [activeDate, setActiveDate] = useState<string | null>(null);
  const svgRef = useRef<SVGSVGElement>(null);
  const gradientId = `hist-area-${useId().replace(/:/g, "")}`;
  const activeDot = activeDate ? (chart.dots.find((dot) => dot.date === activeDate) ?? null) : null;
  const pickNearestDot = (clientX: number) => {
    const rect = svgRef.current?.getBoundingClientRect();
    if (!Number.isFinite(clientX) || !rect || rect.width <= 0 || chart.dots.length === 0) {
      return null;
    }
    const relX = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width)) * CHART_WIDTH;
    let best = chart.dots[0]!;
    let bestDist = Math.abs(best.x - relX);
    for (const dot of chart.dots) {
      const dist = Math.abs(dot.x - relX);
      if (dist < bestDist) {
        best = dot;
        bestDist = dist;
      }
    }
    return best;
  };
  const markerDates = new Set(chart.markers.map((marker) => marker.date));
  const extraBreaks = chart.restatedBreaks.filter((brk) => !markerDates.has(brk.date));
  const allMarkers = [
    ...chart.markers.map((marker, idx) => ({
      id: marker.annotation.key,
      date: marker.date,
      x: marker.x,
      label: sanitizeText(marker.annotation.title, 120),
      title: `${sanitizeText(marker.annotation.title, 120)} · ${displayDate(marker.date)}`,
      number: idx + 1,
    })),
    ...extraBreaks.map((brk, idx) => ({
      id: `restated-${brk.date}`,
      date: brk.date,
      x: brk.x,
      label: sanitizeText(brk.label, 120),
      title: `${sanitizeText(brk.label, 120)} · ${displayDate(brk.date)}`,
      number: chart.markers.length + idx + 1,
    })),
  ].sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id));
  const numbered = allMarkers.length > 3;
  const markerHeight = numbered
    ? allMarkers.length * 18
    : allMarkers.length
      ? allMarkers.length * 14 + 4
      : 0;
  const hasLineSegments = chart.segments.some((segment) => segment.path !== null);
  return (
    <>
      <div className="mt-4 flex gap-2">
        <div
          aria-hidden="true"
          className="flex h-[120px] w-7 shrink-0 flex-col justify-between pb-2 pt-2 text-right font-mono text-[10px] text-muted-foreground"
          style={{ marginTop: markerHeight }}
        >
          <span>100</span>
          <span>50</span>
          <span>0</span>
        </div>
        <div className="min-w-0 flex-1">
          {allMarkers.length > 0 && (
            <div
              aria-hidden="true"
              className="relative text-[10px] leading-3 text-muted-foreground"
              style={{ height: markerHeight }}
            >
              {allMarkers.map((marker, index) => (
                <span
                  key={marker.id}
                  title={marker.title}
                  className={`absolute max-w-28 truncate ${marker.x < CHART_WIDTH * 0.15 ? "" : marker.x > CHART_WIDTH * 0.85 ? "-translate-x-full" : "-translate-x-1/2"} ${numbered ? "flex size-4 items-center justify-center rounded-full border border-border bg-muted font-mono" : ""}`}
                  style={{
                    left: `${(marker.x / CHART_WIDTH) * 100}%`,
                    top: `${numbered ? index * 18 : index * 14}px`,
                  }}
                >
                  {numbered ? index + 1 : marker.label}
                </span>
              ))}
            </div>
          )}
          <svg
            ref={svgRef}
            role="img"
            aria-label={ariaLabel ?? chart.ariaLabel}
            onPointerDown={(e) => {
              const dot = pickNearestDot(e.clientX);
              if (dot) setActiveDate(dot.date);
            }}
            onPointerMove={(e) => {
              if (e.pointerType !== "mouse" || e.buttons > 0) {
                const dot = pickNearestDot(e.clientX);
                if (dot) setActiveDate(dot.date);
              }
            }}
            className="block h-[120px] w-full touch-pan-y select-none overflow-visible"
          >
            {chart.grid.map((line) => (
              <line
                key={line.score}
                x1={0}
                x2="100%"
                y1={line.y}
                y2={line.y}
                className="stroke-border"
                strokeWidth={1}
              />
            ))}
            {allMarkers.map((marker) => (
              <line
                key={marker.id}
                x1={`${(marker.x / CHART_WIDTH) * 100}%`}
                x2={`${(marker.x / CHART_WIDTH) * 100}%`}
                y1={0}
                y2={CHART_HEIGHT}
                className="stroke-muted-foreground"
                strokeWidth={1}
                strokeDasharray="3 4"
              >
                <title>{marker.title}</title>
              </line>
            ))}
            {hasLineSegments && (
              <svg
                aria-hidden="true"
                width="100%"
                height={CHART_HEIGHT}
                viewBox={`0 0 ${CHART_WIDTH} ${CHART_HEIGHT}`}
                preserveAspectRatio="none"
              >
                <defs>
                  <linearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor="currentColor" stopOpacity={0.14} />
                    <stop offset="100%" stopColor="currentColor" stopOpacity={0} />
                  </linearGradient>
                </defs>
                {chart.segments.map((segment, segIdx) => {
                  if (!segment.path || segment.dots.length < 2) return null;
                  const firstDot = segment.dots[0]!;
                  const lastDot = segment.dots[segment.dots.length - 1]!;
                  return (
                    <g key={firstDot.date || segIdx}>
                      <path
                        d={`${segment.path} L${lastDot.x},${CHART_HEIGHT} L${firstDot.x},${CHART_HEIGHT} Z`}
                        fill={`url(#${gradientId})`}
                        className={chart.colorClass}
                      />
                      <path
                        d={segment.path}
                        fill="none"
                        stroke="currentColor"
                        strokeWidth={2}
                        strokeLinejoin="round"
                        vectorEffect="non-scaling-stroke"
                        className={chart.colorClass}
                      />
                    </g>
                  );
                })}
              </svg>
            )}
            {activeDot && (
              <line
                x1={`${(activeDot.x / CHART_WIDTH) * 100}%`}
                x2={`${(activeDot.x / CHART_WIDTH) * 100}%`}
                y1={0}
                y2={CHART_HEIGHT}
                className="stroke-foreground/30"
                strokeWidth={1}
                strokeDasharray="2 3"
              />
            )}
            {chart.dots.map((dot) => {
              const isActive = activeDate === dot.date;
              return (
                <g key={dot.date}>
                  {isActive && (
                    <circle
                      cx={`${(dot.x / CHART_WIDTH) * 100}%`}
                      cy={dot.y}
                      r={9}
                      fill="currentColor"
                      fillOpacity={0.15}
                      className={chart.colorClass}
                    />
                  )}
                  <circle
                    cx={`${(dot.x / CHART_WIDTH) * 100}%`}
                    cy={dot.y}
                    r={isActive ? 5 : 3.5}
                    fill="currentColor"
                    onMouseEnter={() => setActiveDate(dot.date)}
                    onMouseLeave={() =>
                      setActiveDate((current) => (current === dot.date ? null : current))
                    }
                    className={`${chart.colorClass} cursor-pointer`}
                  >
                    <title>
                      {displayDate(dot.date)}: {dot.score}
                      {dot.restated ? " · Method changed" : ""}
                    </title>
                  </circle>
                </g>
              );
            })}
          </svg>
          {chart.dots.length > 0 && (
            <input
              type="range"
              aria-label="Inspect score history points"
              min={0}
              max={chart.dots.length - 1}
              value={Math.max(
                0,
                chart.dots.findIndex((dot) => dot.date === (activeDot?.date ?? chart.latest.date)),
              )}
              onChange={(event) => {
                const dot = chart.dots[Number(event.target.value)];
                if (dot) setActiveDate(dot.date);
              }}
              onBlur={() => setActiveDate(null)}
              className="sr-only"
            />
          )}
          <div
            aria-hidden="true"
            className="mt-1 flex justify-between gap-3 font-mono text-[10px] text-muted-foreground"
          >
            <time dateTime={chart.first.date}>{displayDate(chart.first.date)}</time>
            {activeDot && (
              <span className="font-semibold text-foreground tabular-nums">
                {displayDate(activeDot.date)} · {activeDot.score}
                {activeDot.restated ? " · Method changed" : ""}
              </span>
            )}
            {chart.latest.date !== chart.first.date && (
              <time dateTime={chart.latest.date}>{displayDate(chart.latest.date)}</time>
            )}
          </div>
        </div>
      </div>
      {numbered && (
        <ol
          aria-label="Methodology updates in this chart"
          className="mt-3 space-y-1 text-xs text-muted-foreground"
        >
          {allMarkers.map((marker, idx) => (
            <li key={marker.id}>
              {idx + 1}. {marker.label} · {displayDate(marker.date)}
            </li>
          ))}
        </ol>
      )}
      <p className="mt-3 text-xs leading-relaxed text-muted-foreground">
        Higher means more cooked: the tech is falling behind.{" "}
        <span className="text-cooked">Red = got more cooked</span>,{" "}
        <span className="text-fresh">green = got fresher.</span>
      </p>
    </>
  );
}
