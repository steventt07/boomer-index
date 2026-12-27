import { displayScore, reportWarning } from "@/lib/score-display";
import { GitCompareArrows, Share2, X } from "lucide-react";
import { LevelArtwork } from "@/components/level-artwork";
import { CompanyLogo } from "@/components/company-logo";
import { cookedLevel, heat } from "@/lib/levels";
import { assessReviewPending, assessThinEvidence, THIN_EVIDENCE_TAG } from "@/lib/review-pending";
import type { BoomerResult, MetricKey } from "@/lib/scoring";
import { sanitizeText } from "@/lib/safe-text";

const MINI_LABELS: Record<MetricKey, string> = {
  aiNative: "AI-native work",
  toolTiers: "Tools",
  security: "Sec",
  rateOfChange: "Change",
  hygiene: "Hyg",
  vulnerabilities: "Vulns",
  deployment: "Deploy",
  reliability: "Rel",
  agentic: "Agentic",
};

export function StickyReportBar({
  result,
  visible,
  onShare,
  onCompare,
  onClear,
}: {
  result: BoomerResult;
  visible: boolean;
  onShare: () => void;
  onCompare?: (() => void) | undefined;
  onClear?: (() => void) | undefined;
}) {
  if (!visible) return null;
  const scored = !result.incomplete && result.score !== null;
  const warning = reportWarning(result, assessReviewPending(result).pending);
  const thinEvidence = assessThinEvidence(result);
  const safeName =
    sanitizeText(result.company.name, 120) || sanitizeText(result.company.domain, 253);

  return (
    <div
      role="region"
      aria-label={`${safeName} report bar`}
      className="fixed inset-x-0 bottom-0 z-30 border-t border-border/80 bg-background/95 pb-[env(safe-area-inset-bottom)] shadow-[0_-6px_24px_-8px_rgb(0_0_0/0.18)] backdrop-blur-xl animate-in fade-in-0 duration-150 motion-reduce:animate-none md:top-14 md:bottom-auto md:border-t-0 md:border-b md:pb-0 md:shadow-none"
    >
      <div className="mx-auto flex max-w-5xl items-center justify-between gap-2 px-3 py-2 sm:gap-3 sm:px-6">
        <div className="flex min-w-0 items-center gap-2 sm:gap-2.5">
          <CompanyLogo
            src={result.company.logo}
            domain={result.company.domain}
            name={safeName}
            size="sm"
          />
          <div className="flex min-w-0 flex-col items-start gap-0.5 sm:flex-row sm:items-center sm:gap-2.5">
            <span className="max-w-full truncate font-display text-sm font-bold text-foreground">
              {safeName}
            </span>
            {scored ? (
              <>
                {!warning && (
                  <LevelArtwork
                    level={cookedLevel(result.score!)}
                    size="2xs"
                    className="hidden sm:inline-flex"
                  />
                )}
                <span
                  className="shrink-0 font-mono text-xs font-bold tabular-nums sm:rounded-full sm:border sm:border-border sm:bg-card sm:px-2 sm:py-0.5"
                  style={{ color: heat(result.score!) }}
                >
                  {displayScore(result)}
                </span>
                {warning && (
                  <span className="max-w-full shrink-0 rounded-full bg-warning/15 px-2 py-0.5 font-mono text-[10px] font-semibold text-warning-foreground">
                    {warning}
                  </span>
                )}
                {thinEvidence.thin && (
                  <span className="hidden shrink-0 rounded-full border border-border px-2 py-0.5 font-mono text-[10px] text-muted-foreground sm:inline-flex">
                    {THIN_EVIDENCE_TAG}
                  </span>
                )}
                {(result.autoCookedReason ||
                  result.pendingBreachAlert ||
                  result.incidentWatch?.level === "urgent") && (
                  <span
                    title={
                      result.pendingBreachAlert
                        ? "New incident report since the previous score"
                        : "See the incident status for current evidence"
                    }
                    className="hidden shrink-0 rounded-full bg-cooked/15 px-2 py-0.5 font-mono text-[10px] font-semibold uppercase tracking-wide text-cooked sm:inline-flex"
                  >
                    {result.incidentWatch?.level === "urgent"
                      ? "Urgent"
                      : result.pendingBreachAlert
                        ? "New report"
                        : "v9 incident"}
                  </span>
                )}
              </>
            ) : (
              <span className="shrink-0 rounded-full bg-muted px-2 py-0.5 text-[11px] font-medium text-muted-foreground">
                Incomplete
              </span>
            )}
          </div>
        </div>

        <nav aria-label="Jump to metric" className="hidden items-center gap-1 lg:flex">
          {result.metrics.map((m) => (
            <a
              key={m.key}
              href={`#metric-${m.key}`}
              className="rounded-md px-2 py-1 font-mono text-[11px] text-muted-foreground transition hover:bg-muted hover:text-foreground"
            >
              {MINI_LABELS[m.key]}
            </a>
          ))}
        </nav>

        <div className="flex shrink-0 items-center gap-1.5">
          <button
            type="button"
            onClick={onShare}
            aria-label={`Share ${safeName} scorecard`}
            className="inline-flex min-h-10 min-w-10 items-center justify-center gap-1 rounded-md border border-border bg-card px-2.5 py-1 text-xs font-medium text-foreground transition hover:bg-muted md:min-h-8 md:min-w-0"
          >
            <Share2 className="size-3.5 md:size-3" aria-hidden="true" />
            <span className="hidden sm:inline">Share</span>
          </button>
          {onCompare && (
            <button
              type="button"
              onClick={onCompare}
              aria-label={`Compare ${safeName}`}
              className="inline-flex min-h-10 min-w-10 items-center justify-center gap-1 rounded-md border border-border bg-card px-2.5 py-1 text-xs font-medium text-foreground transition hover:bg-muted md:min-h-8 md:min-w-0"
            >
              <GitCompareArrows className="size-3.5 md:size-3" aria-hidden="true" />
              <span className="hidden sm:inline">Compare</span>
            </button>
          )}
          {onClear && (
            <button
              type="button"
              onClick={onClear}
              aria-label="Close report"
              className="inline-flex size-10 items-center justify-center rounded-md border border-border bg-card text-muted-foreground transition hover:bg-muted hover:text-foreground md:size-8"
            >
              <X className="size-4 md:size-3.5" aria-hidden="true" />
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
