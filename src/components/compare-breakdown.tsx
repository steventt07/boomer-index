import { CompanyLogo } from "@/components/company-logo";
import { LevelArtwork } from "@/components/level-artwork";
import { displayScore, isPercentile, reportWarning } from "@/lib/score-display";
import { assessReviewPending, assessThinEvidence, THIN_EVIDENCE_TAG } from "@/lib/review-pending";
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

/** Both the dedicated page and the report dialog can put two cards in a narrow space. */
export function CompareCompanySummary({
  company,
  linked = false,
}: {
  company: BoomerResult;
  linked?: boolean;
}) {
  const level = !company.incomplete && company.score !== null ? cookedLevel(company.score) : null;
  const warning = reportWarning(company, assessReviewPending(company).pending);
  const thin = assessThinEvidence(company).thin;
  return (
    <div
      className={`paper-clipping @container h-full min-w-0 rounded-sm p-3 sm:p-4 ${linked ? "transition hover:border-ember" : ""}`}
    >
      <div className="flex h-full flex-col justify-between gap-2.5 @xs:flex-row @xs:items-center">
        <div className="flex min-w-0 items-center gap-2.5 @xs:gap-3">
          <CompanyLogo
            src={company.company.logo}
            domain={company.company.domain}
            name={company.company.name}
            size="md"
          />
          <div className="min-w-0 [overflow-wrap:anywhere]">
            <h2 className="font-display text-base leading-tight font-bold tracking-[-0.015em] @xs:text-lg">
              {sanitizeText(company.company.name, 120)}
            </h2>
            <p className="mt-0.5 font-mono text-xs text-muted-foreground">
              {sanitizeText(company.company.domain, 253)}
              {linked && company.industry ? ` · ${sanitizeText(company.industry, 100)}` : ""}
            </p>
          </div>
        </div>
        {level && company.score !== null ? (
          <div className="flex items-center gap-2 @xs:max-w-[45%] @xs:shrink-0">
            {!warning && (
              <LevelArtwork level={level} size="xs" eager className="hidden @sm:inline-flex" />
            )}
            <div className="flex w-full flex-wrap items-center justify-between gap-x-2 gap-y-1 @xs:block @xs:w-auto @xs:text-right">
              <span
                className="block font-mono text-2xl leading-none font-bold tabular-nums @xs:text-3xl"
                style={{ color: heat(company.score) }}
              >
                {displayScore(company, true)}
                <span className="sr-only">{isPercentile(company) ? " cooked" : " raw points"}</span>
              </span>
              <span className="block text-xs text-muted-foreground @xs:mt-1">
                {warning ? (
                  <span className="font-medium text-warning-foreground">{warning}</span>
                ) : (
                  <>
                    <span aria-hidden="true">{level.emoji} </span>
                    {level.name}
                  </>
                )}
              </span>
              {thin && (
                <span className="block font-mono text-[10px] text-muted-foreground">
                  {THIN_EVIDENCE_TAG}
                </span>
              )}
            </div>
          </div>
        ) : (
          <span className="self-start rounded-full bg-muted px-2.5 py-1 text-xs font-semibold text-muted-foreground @xs:self-auto">
            Incomplete
          </span>
        )}
      </div>
    </div>
  );
}

function CompanyLabel({ company }: { company: BoomerResult["company"] }) {
  return (
    <span className="flex min-w-0 items-center gap-1.5 text-muted-foreground">
      <CompanyLogo src={company.logo} domain={company.domain} name={company.name} size="xs" />
      <span className="min-w-0 [overflow-wrap:anywhere]">{sanitizeText(company.name, 120)}</span>
    </span>
  );
}

function CompareMetricScoreColumn({
  company,
  metric,
}: {
  company: BoomerResult["company"];
  metric: Metric | undefined;
}) {
  const score = metric && !metric.noData ? metric.score : null;
  return (
    <div className="space-y-1">
      <div className="flex flex-wrap items-center justify-between gap-1 text-xs">
        <CompanyLabel company={company} />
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
              <CompareMetricScoreColumn company={primary.company} metric={left} />
              <CompareMetricScoreColumn company={secondary.company} metric={right} />
            </div>
          </div>
        );
      })}
    </div>
  );
}

export function CompareSubpillarsGrid({
  primaryCompany,
  secondaryCompany,
  primaryBreakdown,
  secondaryBreakdown,
}: {
  primaryCompany: BoomerResult["company"];
  secondaryCompany: BoomerResult["company"];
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
              <div className="flex items-center justify-between gap-2">
                <CompanyLabel company={primaryCompany} />
                <span className="font-mono font-semibold tabular-nums">
                  {Number(item.points.toFixed(1))}/{item.maxPoints}
                </span>
              </div>
              <div className="flex items-center justify-between gap-2">
                <CompanyLabel company={secondaryCompany} />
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
