import { buildCohortDistribution } from "@/lib/cohort-distribution";
import { heat } from "@/lib/levels";

export function CohortDistributionMiniBar({ scores }: { scores: ReadonlyArray<number | null> }) {
  const { totalScored, buckets } = buildCohortDistribution(scores);
  if (totalScored === 0) return null;

  return (
    <div
      aria-hidden="true"
      className="mt-2 flex h-1.5 w-full gap-0.5 overflow-hidden rounded-full bg-muted"
    >
      {buckets.map((bucket) => {
        if (bucket.count === 0) return null;
        const widthPct = (bucket.count / totalScored) * 100;
        const mid = (bucket.level.min + bucket.level.max) / 2;
        return (
          <span
            key={bucket.level.name}
            style={{
              width: `${widthPct}%`,
              backgroundColor: heat(mid),
            }}
          />
        );
      })}
    </div>
  );
}

export function CohortDistributionHistogram({
  scores,
  activeBand,
  onSelectBand,
}: {
  scores: ReadonlyArray<number | null>;
  activeBand: number | null;
  onSelectBand: (bandIndex: number | null) => void;
}) {
  const { totalScored, buckets } = buildCohortDistribution(scores);
  if (totalScored === 0) return null;
  const maxCount = Math.max(1, ...buckets.map((b) => b.count));

  return (
    <div className="mt-4 rounded-xl border border-border bg-card p-3 sm:p-4">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <p className="text-xs font-semibold text-foreground">
          Score distribution{" "}
          <span className="font-normal text-muted-foreground">({totalScored} scored)</span>
        </p>
        {activeBand !== null && (
          <button
            type="button"
            onClick={() => onSelectBand(null)}
            className="-mr-2 inline-flex min-h-9 items-center px-2 text-xs font-medium text-ember underline-offset-2 hover:underline"
          >
            Clear band filter
          </button>
        )}
      </div>

      <div
        className="mt-3 grid grid-cols-5 gap-1 sm:gap-2"
        role="group"
        aria-label="Filter by level"
      >
        {buckets.map((bucket) => {
          const active = activeBand === bucket.index;
          const disabled = bucket.count === 0;
          const mid = (bucket.level.min + bucket.level.max) / 2;
          const barHeight =
            bucket.count > 0 ? Math.max(14, Math.round((bucket.count / maxCount) * 44)) : 4;
          return (
            <button
              key={bucket.level.name}
              type="button"
              disabled={disabled}
              aria-pressed={active}
              aria-label={`${bucket.level.name} (${bucket.level.min}–${bucket.level.max}% cooked): ${bucket.count} companies (${bucket.pct}%)`}
              onClick={() => onSelectBand(active ? null : bucket.index)}
              className={`flex flex-col items-center rounded-lg border px-1 py-2 text-center transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ember disabled:cursor-default disabled:opacity-45 sm:p-2 ${
                active
                  ? "border-foreground bg-muted shadow-xs"
                  : "border-border bg-background/60 hover:border-foreground/30 hover:bg-muted/40"
              }`}
            >
              <div className="flex h-11 w-full items-end justify-center">
                <span
                  aria-hidden="true"
                  className="w-full max-w-8 rounded-t-sm transition-[height]"
                  style={{
                    height: `${barHeight}px`,
                    backgroundColor: bucket.count > 0 ? heat(mid) : "var(--color-muted)",
                    opacity: activeBand !== null && !active ? 0.35 : 1,
                  }}
                />
              </div>
              <span className="mt-1.5 font-mono text-xs font-semibold tabular-nums text-foreground">
                {bucket.count}
              </span>
              <span className="truncate text-[10px] font-medium text-muted-foreground">
                <span aria-hidden="true">{bucket.level.emoji} </span>
                <span className="hidden sm:inline">{bucket.level.short}</span>
                <span className="sm:hidden">
                  {bucket.level.min}–{bucket.level.max}%
                </span>
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );
}
