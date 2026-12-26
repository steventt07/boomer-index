import { metricEvidence, unscoredLabel } from "@/lib/metric-evidence";
import { cookedLevel, heat } from "@/lib/levels";
import { sanitizeText } from "@/lib/safe-text";
import type { BoomerResult, Metric, MetricBreakdownItem, MetricKey } from "@/lib/scoring";

const METRIC_ORDER: readonly MetricKey[] = [
  "security",
  "rateOfChange",
  "hygiene",
  "vulnerabilities",
  "deployment",
  "reliability",
  "agentic",
  "aiNative",
  "toolTiers",
];

function formatDeltaText(delta: number, leftName: string, rightName: string): string {
  const safeLeft = sanitizeText(leftName, 120);
  const safeRight = sanitizeText(rightName, 120);
  if (delta === 0) return "Tied";
  return delta < 0
    ? `${safeLeft} ${Math.abs(delta)} pts fresher`
    : `${safeRight} ${delta} pts fresher`;
}

function CompareMetricScoreColumn({
  companyName,
  metric,
}: {
  companyName: string;
  metric: Metric | undefined;
}) {
  const score = metric && !metric.noData ? metric.score : null;
  return (
    <div className="space-y-1">
      <div className="flex items-baseline justify-between text-xs">
        <span className="truncate text-muted-foreground">{sanitizeText(companyName, 120)}</span>
        <span className="shrink-0 font-mono font-semibold tabular-nums">
          {score !== null ? `${Number(score.toFixed(1))}%` : unscoredLabel(metric)}
          {metric && metricEvidence(metric) === "provisional" && " · Limited sample"}
        </span>
      </div>
      <div className="h-2 overflow-hidden rounded-full bg-muted">
        {score !== null && (
          <div
            className="h-full rounded-full"
            style={{
              width: `${Math.max(4, score)}%`,
              backgroundColor: heat(score),
            }}
          />
        )}
      </div>
    </div>
  );
}

export function CompareMetricsGrid({
  primary,
  secondary,
}: {
  primary: BoomerResult;
  secondary: BoomerResult;
}) {
  return (
    <div className="space-y-3">
      {METRIC_ORDER.map((key) => {
        const left = primary.metrics.find((m) => m.key === key);
        const right = secondary.metrics.find((m) => m.key === key);
        if (!left && !right) return null;
        const label = left?.name ?? right?.name ?? key;
        const lScore = left && !left.noData ? left.score : null;
        const rScore = right && !right.noData ? right.score : null;
        const delta =
          lScore !== null && rScore !== null ? Number((lScore - rScore).toFixed(1)) : null;
        return (
          <div key={key} className="rounded-xl border border-border bg-background/50 p-3.5">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <span className="font-semibold text-foreground">{sanitizeText(label, 120)}</span>
              {delta !== null && (
                <span className="font-mono text-muted-foreground">
                  {formatDeltaText(delta, primary.company.name, secondary.company.name)}
                </span>
              )}
            </div>
            <div className="mt-2.5 grid gap-3 sm:grid-cols-2">
              <CompareMetricScoreColumn companyName={primary.company.name} metric={left} />
              <CompareMetricScoreColumn companyName={secondary.company.name} metric={right} />
            </div>
          </div>
        );
      })}
    </div>
  );
}

export function CompareSubpillarsGrid({
  primaryName,
  secondaryName,
  primaryBreakdown,
  secondaryBreakdown,
}: {
  primaryName: string;
  secondaryName: string;
  primaryBreakdown: readonly MetricBreakdownItem[];
  secondaryBreakdown: readonly MetricBreakdownItem[];
}) {
  return (
    <div className="grid gap-2.5 sm:grid-cols-2">
      {primaryBreakdown.map((item, idx) => {
        const other = secondaryBreakdown[idx];
        if (!other) return null;
        return (
          <div
            key={item.label}
            className="rounded-xl border border-border bg-background/50 p-3 text-xs"
          >
            <p className="font-semibold text-foreground">
              {sanitizeText(item.label, 120)}{" "}
              <span className="font-mono text-muted-foreground">(max {item.maxPoints})</span>
            </p>
            <div className="mt-2 space-y-1">
              <div className="flex items-baseline justify-between gap-2">
                <span className="truncate text-muted-foreground">
                  {sanitizeText(primaryName, 120)}
                </span>
                <span className="font-mono font-semibold tabular-nums">
                  {Number(item.points.toFixed(1))}/{item.maxPoints}
                </span>
              </div>
              <div className="flex items-baseline justify-between gap-2">
                <span className="truncate text-muted-foreground">
                  {sanitizeText(secondaryName, 120)}
                </span>
                <span className="font-mono font-semibold tabular-nums">
                  {Number(other.points.toFixed(1))}/{other.maxPoints}
                </span>
              </div>
            </div>
          </div>
        );
      })}
    </div>
  );
}

export function CompareVerdictSummary({ company }: { company: BoomerResult }) {
  const level = !company.incomplete && company.score !== null ? cookedLevel(company.score) : null;
  return { level };
}
