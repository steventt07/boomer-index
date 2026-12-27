import { isPercentile, displayScore, reportWarning } from "@/lib/score-display";
import {
  Check,
  ExternalLink,
  Flame,
  GitCompareArrows,
  Info,
  Link2,
  MoreHorizontal,
  RefreshCw,
  Share2,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  X,
} from "lucide-react";
import {
  aiReviewedOn,
  coverageNote,
  metricEvidence,
  metricExplanation,
  unscoredLabel,
} from "@/lib/metric-evidence";
import { useEffect, useMemo, useRef, useState } from "react";
import { IncidentWatch } from "@/components/incident-watch";
import { NeutralReviewSources } from "@/components/neutral-review-sources";
import { CompanyLogo } from "@/components/company-logo";
import { LevelArtwork } from "@/components/level-artwork";
import { ScoreHistory } from "@/components/score-history";
import { ShareModal } from "@/components/share-modal";
import { StickyReportBar } from "@/components/sticky-report-bar";
import { SubprocessorsCard } from "@/components/subprocessors-card";
import { Alert, AlertAction, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Frame, FramePanel } from "@/components/ui/frame";
import { canonicalSourceUrl, dedupeSourceUrls } from "@/lib/canonical-url";
import { companyCohortBadges } from "@/lib/company-badges";
import { companyPagePath } from "@/lib/company-seo";
import { computeFixPlaybook } from "@/lib/deep-scan";
import { displayDate } from "@/lib/display-date";
import {
  CURRENT_METHOD_ANNOTATION,
  CURRENT_METHOD_SHORT,
  CURRENT_METHOD_VERSION,
} from "@/lib/history";
import { UNCATEGORIZED_LABEL } from "@/lib/industry";
import { COOKED_EXPLAINER, cookedLevel, heat, type CookedLevel } from "@/lib/levels";
import { assessEvidence } from "@/lib/public-metrics";
import {
  assessReviewPending,
  assessThinEvidence,
  REVIEW_PENDING_BADGE,
  REVIEW_PENDING_LINE,
  THIN_EVIDENCE_TAG,
  type ReviewPendingAssessment,
  type ThinEvidenceAssessment,
} from "@/lib/review-pending";
import { type BoomerResult, type Metric, type MetricKey } from "@/lib/scoring";
import { sanitizeText } from "@/lib/safe-text";
import {
  formatSignalDisplayText,
  resolveSignalLinkLabel,
  signalSourceTag,
} from "@/lib/signal-tags";

const INITIAL_SIGNALS = 5;

const SHORT_METRIC_LABELS: Record<MetricKey, string> = {
  aiNative: "AI-native work",
  toolTiers: "Tool tiers",
  security: "Security",
  rateOfChange: "Rate of change",
  hygiene: "Hygiene",
  agentic: "Agentic",
  deployment: "Deploy",
  vulnerabilities: "Vulns",
  reliability: "Reliability",
};

const fmtW = (w: number) => `${Number.isInteger(w) ? w : w.toFixed(1)}%`;

function evidenceBadgeVariant(confidence: string) {
  if (confidence === "high") return "success-light" as const;
  if (confidence === "moderate") return "warning-light" as const;
  return "secondary" as const;
}

function crossCheckTools(domain: string) {
  const encodedDomain = encodeURIComponent(domain);
  const encodedUrl = encodeURIComponent(`https://${domain}`);
  return [
    { label: "Is Agentic", href: `https://is-agentic.com/scan/${encodedDomain}` },
    { label: "Manufact", href: "https://manufact.com/mcp-catalog" },
    { label: "PageSpeed", href: `https://pagespeed.web.dev/analysis?url=${encodedUrl}` },
    { label: "Zero Wire CVEs", href: "https://radar.cloudflare.com/zero-wire/cves#insights" },
    { label: "cve.now", href: "https://cve.now" },
    { label: "Post-Quantum", href: "https://radar.cloudflare.com/post-quantum" },
    { label: "Jam", href: "https://spreadjam.com" },
    { label: "Factory", href: "https://factory.ai" },
    { label: "React Doctor", href: "https://react.doctor" },
  ];
}

function LevelLabel({ level }: { level: CookedLevel }) {
  return (
    <>
      <span aria-hidden="true" className="mr-1">
        {level.emoji}
      </span>
      {level.name}
    </>
  );
}

function ResultHeaderActions({
  r,
  comparing,
  copied,
  onOpenDeepScan,
  onOpenShare,
  onCompare,
  onCopyLink,
  onAddToStack,
  onClear,
}: {
  r: BoomerResult;
  comparing: boolean;
  copied: boolean;
  onOpenDeepScan?: ((result: BoomerResult) => void) | undefined;
  onOpenShare: () => void;
  onCompare?: (() => void) | undefined;
  onCopyLink: () => void;
  onAddToStack?: ((domain: string) => void) | undefined;
  onClear?: (() => void) | undefined;
}) {
  const companyName = sanitizeText(r.company.name, 120) || sanitizeText(r.company.domain, 253);
  return (
    <div className="flex flex-wrap items-center gap-1.5 sm:shrink-0">
      {onOpenDeepScan && (
        <button
          type="button"
          onClick={() => onOpenDeepScan(r)}
          aria-label={`Open Deep Research dossier for ${companyName}`}
          className="paper-btn-ink inline-flex min-h-10 items-center justify-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-semibold transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ember"
        >
          <Sparkles className="size-3.5 shrink-0" aria-hidden="true" />
          <span>Deep Research</span>
        </button>
      )}
      <button
        type="button"
        onClick={onOpenShare}
        aria-label={`Share ${companyName} scorecard`}
        className="paper-btn inline-flex min-h-10 items-center justify-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-medium text-foreground transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ember"
      >
        <Share2 className="size-3.5 shrink-0" aria-hidden="true" />
        <span>Share</span>
      </button>
      {onCompare && (
        <button
          type="button"
          onClick={onCompare}
          aria-pressed={comparing}
          aria-label={`Compare ${companyName} with another company`}
          className={`inline-flex min-h-10 items-center justify-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-medium transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ember ${
            comparing ? "paper-btn-ink font-semibold" : "paper-btn text-foreground"
          }`}
        >
          <GitCompareArrows className="size-3.5 shrink-0" aria-hidden="true" />
          <span>{comparing ? "Comparing" : "Compare"}</span>
        </button>
      )}
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <button
            type="button"
            aria-label="More report actions"
            className="paper-btn inline-flex size-10 items-center justify-center rounded-xl text-muted-foreground transition hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ember"
          >
            <MoreHorizontal className="size-4" aria-hidden="true" />
          </button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-52 rounded-xl">
          <DropdownMenuItem onSelect={onCopyLink}>
            {copied ? (
              <Check className="mr-2 size-3.5 text-fresh" aria-hidden="true" />
            ) : (
              <Link2 className="mr-2 size-3.5" aria-hidden="true" />
            )}
            <span>{copied ? "Copied link" : "Copy link"}</span>
          </DropdownMenuItem>
          {onAddToStack && (
            <DropdownMenuItem onSelect={() => onAddToStack(r.company.domain)}>
              <ShieldCheck className="mr-2 size-3.5" aria-hidden="true" />
              <span>Audit stack</span>
            </DropdownMenuItem>
          )}
          <DropdownMenuSeparator />
          <DropdownMenuItem asChild>
            <a href={companyPagePath(r.company.domain)}>
              <ExternalLink className="mr-2 size-3.5" aria-hidden="true" />
              <span>Open full page</span>
            </a>
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      {onClear && (
        <button
          type="button"
          onClick={onClear}
          aria-label="Close company report"
          className="paper-btn absolute top-0 right-0 inline-flex size-10 items-center justify-center rounded-xl text-muted-foreground transition hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ember sm:static"
        >
          <X className="size-4" aria-hidden="true" />
        </button>
      )}
    </div>
  );
}

function ResultHeroScore({
  r,
  level,
  reviewPending,
  thinEvidence,
  loading,
  onRefreshStale,
}: {
  r: BoomerResult;
  level: CookedLevel | null;
  reviewPending: ReviewPendingAssessment;
  thinEvidence: ThinEvidenceAssessment;
  loading: boolean;
  onRefreshStale?: ((domain: string) => void) | undefined;
}) {
  const warning = reportWarning(r, reviewPending.pending);
  return (
    <div className="mt-5 text-center sm:mt-8">
      {!level || r.score === null ? (
        <>
          <p className="mx-auto max-w-md font-display text-2xl font-bold tracking-[-0.015em]">
            Incomplete — not enough public security data to score
          </p>
          {thinEvidence.thin && thinEvidence.message && (
            <aside
              aria-label="Thin evidence"
              className="mx-auto mt-3 max-w-xl rounded-xl border border-warning/35 bg-warning/8 px-4 py-3 text-left text-xs text-foreground"
            >
              <strong className="font-semibold">{THIN_EVIDENCE_TAG}:</strong>{" "}
              {sanitizeText(thinEvidence.message, 400)}
            </aside>
          )}
        </>
      ) : (
        <>
          <div className="mx-auto inline-flex flex-col items-center gap-2 sm:flex-row sm:items-center sm:gap-6">
            {!warning && <LevelArtwork level={level} size="lg" eager />}
            <div className={reviewPending.pending ? "text-center" : "text-center sm:text-left"}>
              <div
                className="font-display text-[4.75rem] leading-none font-black tracking-[-0.03em] tabular-nums sm:text-[7.5rem]"
                style={{ color: heat(r.score) }}
              >
                {displayScore(r, true)}
                <span className="mt-1 block font-display text-2xl font-extrabold tracking-[-0.02em] text-foreground sm:text-3xl">
                  {isPercentile(r) ? "cooked" : "raw points"}
                </span>
              </div>
              {warning ? (
                <div className="mt-2.5 flex flex-wrap items-center justify-center gap-2">
                  <Badge
                    variant="warning-light"
                    size="sm"
                    radius="full"
                    className="paper-stamp gap-1.5 px-3.5 py-1 font-mono text-sm font-bold"
                  >
                    <ShieldAlert className="size-3.5" aria-hidden="true" />
                    {warning}
                  </Badge>
                </div>
              ) : (
                <div
                  className="paper-stamp mt-2.5 inline-block rounded-full px-4 py-1.5 font-mono text-sm font-bold"
                  style={{
                    color: heat(r.score),
                    backgroundColor: "color-mix(in oklch, currentColor 8%, var(--card))",
                  }}
                >
                  Level: <LevelLabel level={level} />
                </div>
              )}
            </div>
          </div>
          <p className="mt-2.5 font-sans text-sm text-muted-foreground">
            {reviewPending.pending
              ? REVIEW_PENDING_LINE
              : warning
                ? "Check the available evidence below before drawing conclusions."
                : level.blurb}
          </p>
          <p className="mt-1 text-sm font-medium text-foreground">
            {isPercentile(r)
              ? COOKED_EXPLAINER
              : "Raw points are separate from the percentile ranking."}
          </p>
          {!r.incomplete && r.rankPool && typeof r.rawScore === "number" && (
            <p className="mt-1.5 font-mono text-xs text-muted-foreground tabular-nums">
              {r.rankPool.size >= 2
                ? `Ranked against ${r.rankPool.size} companies scored with ${CURRENT_METHOD_SHORT}. Raw weighted score: ${r.rawScore}.`
                : `Raw weighted score: ${r.rawScore} (percentile ranking applies once 2+ companies are scored with ${CURRENT_METHOD_SHORT}).`}
            </p>
          )}
          {thinEvidence.thin && (
            <div className="mt-2 flex flex-wrap items-center justify-center gap-2">
              <Badge variant="warning-outline" size="xs" radius="full" className="font-mono">
                {THIN_EVIDENCE_TAG}
              </Badge>
            </div>
          )}
          {reviewPending.pending && reviewPending.details.length > 0 && (
            <aside
              aria-label={REVIEW_PENDING_BADGE}
              className="paper-clipping mx-auto mt-3 max-w-xl rounded-xl p-4 text-left text-xs"
            >
              <strong className="font-semibold text-foreground">{REVIEW_PENDING_BADGE}</strong>
              <ul className="mt-1.5 space-y-1.5 text-muted-foreground">
                {reviewPending.details.map((detail) => (
                  <li key={`${detail.kind}:${detail.text}`} className="space-y-0.5">
                    <span className="font-medium text-foreground">
                      {sanitizeText(detail.text, 400)}
                    </span>
                    {detail.sources.length > 0 &&
                      (() => {
                        const uniqueSources = dedupeSourceUrls(detail.sources);
                        return (
                          <span className="ml-2 inline-flex flex-wrap gap-x-2">
                            {uniqueSources.map((url, idx) => (
                              <a
                                key={url}
                                href={url}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="inline-flex items-center gap-0.5 font-mono text-[11px] underline underline-offset-2 hover:text-foreground"
                              >
                                {uniqueSources.length === 1 ? "Source" : `Source ${idx + 1}`}
                                <ExternalLink className="size-2.5" aria-hidden="true" />
                              </a>
                            ))}
                          </span>
                        );
                      })()}
                  </li>
                ))}
              </ul>
            </aside>
          )}
          {thinEvidence.thin && thinEvidence.message && (
            <aside
              aria-label={THIN_EVIDENCE_TAG}
              className="mx-auto mt-3 max-w-xl rounded-xl border border-warning/35 bg-warning/8 px-4 py-3 text-left text-xs text-foreground"
            >
              {sanitizeText(thinEvidence.message, 400)}
            </aside>
          )}
          {r.autoCookedReason && (
            <Alert
              variant="destructive"
              role="note"
              className="mx-auto mt-3 max-w-lg border-y-2 border-cooked/60 bg-cooked/8 text-left"
            >
              <Flame className="size-4 text-cooked" aria-hidden="true" />
              <AlertDescription className="text-xs font-medium text-cooked">
                🔥 {sanitizeText(r.autoCookedReason, 400)}
              </AlertDescription>
            </Alert>
          )}
        </>
      )}

      {r.pendingBreachAlert && (
        <Alert
          variant="destructive"
          role="status"
          className="mx-auto mt-4 max-w-xl border-y-2 border-cooked/60 bg-cooked/8 text-left text-foreground"
        >
          <ShieldAlert className="size-4 text-cooked" aria-hidden="true" />
          <AlertDescription className="text-xs text-foreground">
            <strong className="text-cooked">New incident report</strong> (
            <time dateTime={r.pendingBreachAlert.date}>
              {displayDate(r.pendingBreachAlert.date)}
            </time>{" "}
            · {sanitizeText(r.pendingBreachAlert.sourceLabel, 100)}):{" "}
            {sanitizeText(r.pendingBreachAlert.headline, 400)}
          </AlertDescription>
          <AlertAction>
            <a
              href={r.pendingBreachAlert.sourceUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex min-h-9 items-center gap-1 px-2 font-mono text-xs font-semibold text-cooked underline-offset-2 hover:underline"
            >
              Source <ExternalLink className="size-3" aria-hidden="true" />
            </a>
            {onRefreshStale && (
              <button
                type="button"
                disabled={loading}
                onClick={() => onRefreshStale(r.company.domain)}
                className="paper-btn inline-flex min-h-9 items-center justify-center gap-1 rounded-xs px-2.5 py-1 text-xs font-semibold text-cooked transition hover:border-cooked disabled:opacity-50"
              >
                <RefreshCw className="size-3" aria-hidden="true" />
                Rescore now
              </button>
            )}
          </AlertAction>
        </Alert>
      )}

      <div className="mx-auto mt-5 max-w-md">
        <div
          className="paper-meter-track relative h-3 rounded-full"
          style={{ background: "var(--gradient-heat)" }}
        >
          {r.score !== null && (
            <span
              aria-hidden="true"
              className="absolute top-1/2 size-4 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-card bg-foreground shadow-md"
              style={{ left: `${r.score}%` }}
            />
          )}
        </div>
        <div
          aria-hidden="true"
          className="mt-1.5 flex justify-between font-mono text-[10px] text-muted-foreground"
        >
          <span>0% Fresh</span>
          <span>100% Fully cooked</span>
        </div>
        <p className="sr-only">0% is fresh. 100% is fully cooked.</p>
      </div>
    </div>
  );
}

function ResultOverviewPillars({ metrics }: { metrics: Metric[] }) {
  return (
    <div className="mt-6 grid grid-cols-2 gap-2 sm:grid-cols-4">
      {metrics.map((m) => (
        <a
          key={m.key}
          href={`#metric-${m.key}`}
          className="paper-clipping group relative flex flex-col justify-between overflow-hidden rounded-xl p-3 text-left transition hover:border-foreground/45 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ember sm:p-2.5"
        >
          <div className="flex items-baseline justify-between gap-1">
            <span className="text-xs font-medium text-foreground">
              {SHORT_METRIC_LABELS[m.key]}
            </span>
            <span className="shrink-0 whitespace-nowrap font-mono text-[10px] text-muted-foreground tabular-nums">
              {m.neutralAiReview ? `${fmtW(m.baseWeight)} base` : `${fmtW(m.usedWeight)} weight`}
            </span>
          </div>
          <div className="mt-1.5 flex items-baseline justify-between">
            {m.noData || m.score === null ? (
              <span className="text-xs font-medium text-muted-foreground">{unscoredLabel(m)}</span>
            ) : (
              <span
                className="font-mono text-lg font-bold tabular-nums"
                style={{ color: heat(m.score) }}
              >
                {Number(m.score.toFixed(1))}%
                {metricEvidence(m) === "provisional" && (
                  <span className="ml-1 text-[10px] font-normal text-muted-foreground">
                    Limited sample
                  </span>
                )}
              </span>
            )}
          </div>
          <div className="mt-2 h-1 w-full overflow-hidden rounded-full bg-muted">
            {!m.noData && m.score !== null && (
              <div
                className="h-full rounded-full transition-[width]"
                style={{
                  width: `${Math.max(4, Math.min(100, m.score))}%`,
                  backgroundColor: heat(m.score),
                }}
              />
            )}
          </div>
        </a>
      ))}
    </div>
  );
}

function ResultEvidenceMeta({
  r,
  evidence,
  methodShort,
  isCurrentMethod,
  loading,
  onRefreshStale,
}: {
  r: BoomerResult;
  evidence: ReturnType<typeof assessEvidence>;
  methodShort: string;
  isCurrentMethod: boolean;
  loading: boolean;
  onRefreshStale?: ((domain: string) => void) | undefined;
}) {
  return (
    <>
      <div className="mt-6 flex flex-wrap items-center justify-center gap-x-2 gap-y-1 text-center text-xs text-muted-foreground">
        <span>
          Last researched <time dateTime={r.researchedAt}>{displayDate(r.researchedAt)}</time>
        </span>
        <a
          href={companyPagePath(r.company.domain)}
          className="inline-flex items-center gap-1 rounded border border-border bg-background px-1.5 py-0.5 font-mono text-[11px] text-muted-foreground transition hover:border-ember hover:text-foreground"
        >
          Permalink <ExternalLink className="size-2.5" aria-hidden="true" />
        </a>
        {r.cached && (
          <Badge variant="secondary" size="xs" className="font-mono">
            cached
          </Badge>
        )}
        {isCurrentMethod ? (
          <Badge
            variant="success-outline"
            size="xs"
            title={`Scored under the current ${CURRENT_METHOD_VERSION} methodology`}
            className="font-mono"
          >
            {methodShort}
          </Badge>
        ) : (
          <>
            <Badge
              variant="warning-outline"
              size="xs"
              title={`Scored before ${CURRENT_METHOD_VERSION}; queued automatically for refresh`}
              className="font-mono"
            >
              pre-{methodShort} · queued for refresh
            </Badge>
            {onRefreshStale && (
              <button
                type="button"
                disabled={loading}
                onClick={() => onRefreshStale(r.company.domain)}
                className="inline-flex items-center gap-1 rounded-md border border-border bg-background px-2 py-0.5 font-medium text-foreground transition hover:border-ember hover:text-ember disabled:opacity-50"
              >
                <RefreshCw className="size-3" aria-hidden="true" />
                Refresh to {methodShort}
              </button>
            )}
          </>
        )}
      </div>
      <div className="mt-2.5 flex flex-col items-center gap-1 text-center">
        <div className="flex flex-wrap items-center justify-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
          <Badge
            variant={evidenceBadgeVariant(evidence.confidence)}
            size="xs"
            title={sanitizeText(evidence.reason, 300)}
            className="font-mono"
          >
            {evidence.confidence === "limited" ? (
              <Info className="size-3" aria-hidden="true" />
            ) : (
              <ShieldCheck className="size-3" aria-hidden="true" />
            )}
            {r.incidentWatch
              ? evidence.confidence.charAt(0).toUpperCase() +
                evidence.confidence.slice(1) +
                " evidence coverage"
              : evidence.label}
          </Badge>
          <span>
            {evidence.scoredMetrics} of {evidence.totalMetrics} metrics · {evidence.signalCount}{" "}
            cited {evidence.signalCount === 1 ? "signal" : "signals"}
            {evidence.officialSignalCount > 0 && ` · ${evidence.officialSharePct}% primary`}
          </span>
        </div>
        <p className="text-[11px] text-muted-foreground">
          {evidence.officialSources.length > 0
            ? `Verified via ${evidence.officialSources.map((src) => sanitizeText(src, 80)).join(" · ")} · 100% public signals · zero infrastructure probing`
            : "100% public signals · zero infrastructure probing"}
        </p>
      </div>
    </>
  );
}

function DeepResearchBanner({
  r,
  playbook,
  onOpenDeepScan,
}: {
  r: BoomerResult;
  playbook: ReturnType<typeof computeFixPlaybook>;
  onOpenDeepScan: (result: BoomerResult) => void;
}) {
  return (
    <aside className="mt-6">
      <Frame>
        <FramePanel className="paper-sheet border-ember/40 p-4 sm:p-5">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <Badge variant="warning-outline" size="sm" className="font-mono">
                  <Sparkles className="size-3" aria-hidden="true" /> Deep Research Preview
                </Badge>
                <span className="font-mono text-xs text-muted-foreground">
                  {playbook.actions.length} Fix{playbook.actions.length === 1 ? "" : "es"} found
                </span>
              </div>
              <p className="mt-1.5 font-display text-lg font-bold tracking-[-0.015em] text-foreground">
                {playbook.totalPotentialDrop > 0 && playbook.projectedScore !== null
                  ? `Simulates a drop of ${playbook.totalPotentialDrop} raw points to ${playbook.projectedScore}/100`
                  : `Score remediation roadmap for ${sanitizeText(r.company.name, 120)}`}
              </p>
              <p className="mt-0.5 text-xs text-muted-foreground">
                Top moves:{" "}
                {playbook.actions
                  .slice(0, 2)
                  .map((a) => sanitizeText(a.title, 160))
                  .join(" · ")}
              </p>
            </div>
            <button
              type="button"
              onClick={() => onOpenDeepScan(r)}
              className="paper-btn-ink inline-flex min-h-11 w-full shrink-0 items-center justify-center gap-2 rounded-xl px-4 py-2 text-xs font-semibold transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ember sm:w-auto"
            >
              <Sparkles className="size-3.5" aria-hidden="true" />
              Open Dossier &amp; Playbook
            </button>
          </div>
        </FramePanel>
      </Frame>
    </aside>
  );
}

function ExternalCrossCheckStrip({ domain }: { domain: string }) {
  return (
    <section
      aria-label="Cross-check with external tools"
      className="paper-clipping mt-6 rounded-xl p-4 sm:p-5"
    >
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h3 className="font-display text-sm font-bold text-foreground">
          Cross-check with external tools
        </h3>
        <span className="font-mono text-[11px] text-muted-foreground">{domain}</span>
      </div>
      <div className="mt-3 flex flex-wrap gap-1.5">
        {crossCheckTools(domain).map((tool) => (
          <a
            key={tool.label}
            href={tool.href}
            target="_blank"
            rel="noopener noreferrer"
            className="paper-btn inline-flex min-h-8 items-center gap-1 rounded-full px-2.5 py-1 font-mono text-[11px] font-medium text-foreground transition hover:border-ember"
          >
            <span>{tool.label}</span>
            <ExternalLink className="size-3 text-muted-foreground" aria-hidden="true" />
          </a>
        ))}
      </div>
    </section>
  );
}

export function ResultView({
  r,
  onSelect,
  loading,
  onClear,
  onCompare,
  onAddToStack,
  onRefreshStale,
  onOpenDeepScan,
  comparing = false,
  inDrawer = false,
}: {
  r: BoomerResult;
  onSelect: (domain: string) => void;
  loading: boolean;
  /** Omit on standalone pages, where there is nothing to close. */
  onClear?: (() => void) | undefined;
  onCompare?: (() => void) | undefined;
  onAddToStack?: ((domain: string) => void) | undefined;
  onRefreshStale?: ((domain: string) => void) | undefined;
  onOpenDeepScan?: ((result: BoomerResult) => void) | undefined;
  comparing?: boolean;
  inDrawer?: boolean;
}) {
  const [copied, setCopied] = useState(false);
  const [shareOpen, setShareOpen] = useState(false);
  const [heroOutOfView, setHeroOutOfView] = useState(false);
  const heroRef = useRef<HTMLDivElement>(null);
  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
    };
  }, []);

  useEffect(() => {
    if (inDrawer) {
      setHeroOutOfView(false);
      return;
    }
    if (typeof IntersectionObserver === "undefined" || !heroRef.current) return;
    const target = heroRef.current;
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (!entry) return;
        setHeroOutOfView(!entry.isIntersecting && entry.boundingClientRect.top < 120);
      },
      { threshold: 0 },
    );
    observer.observe(target);
    return () => observer.disconnect();
  }, [inDrawer, r.company.domain]);

  const copyLink = async () => {
    const url = `${window.location.origin}${companyPagePath(r.company.domain)}`;
    try {
      await navigator.clipboard?.writeText(url);
      setCopied(true);
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
      copyTimerRef.current = setTimeout(() => setCopied(false), 2000);
    } catch {
      /* clipboard unavailable */
    }
  };

  const coverage = coverageNote(r.metrics);
  const evidence = assessEvidence(r);
  const reviewPending = assessReviewPending(r);
  const thinEvidence = assessThinEvidence(r);
  const level = !r.incomplete && r.score !== null ? cookedLevel(r.score) : null;
  const historyScore = r.incomplete
    ? null
    : typeof r.rawScore === "number" && Number.isFinite(r.rawScore)
      ? r.rawScore
      : r.score;
  const isCurrentMethod = r.methodVersion === CURRENT_METHOD_VERSION;
  const methodShort = CURRENT_METHOD_SHORT;
  const cohortBadges = companyCohortBadges(r.company.domain);
  const heroTone = level && r.score !== null ? heat(r.score) : null;
  const playbook = useMemo(() => computeFixPlaybook(r), [r]);

  const safeDomain = sanitizeText(r.company.domain, 253);
  const safeName = sanitizeText(r.company.name, 120) || safeDomain;
  const safeIndustry = r.industry ? sanitizeText(r.industry, 100) : "";

  return (
    <div className="animate-in fade-in-0 slide-in-from-bottom-2 duration-200 motion-reduce:animate-none">
      {!inDrawer && (
        <StickyReportBar
          result={r}
          visible={heroOutOfView}
          onShare={() => setShareOpen(true)}
          onCompare={onCompare}
          onClear={onClear}
        />
      )}
      <ShareModal result={r} open={shareOpen} onOpenChange={setShareOpen} />

      <div
        ref={heroRef}
        className={
          inDrawer
            ? "paper-sheet relative overflow-hidden rounded-2xl p-4 pt-5 sm:p-6"
            : "paper-frontpage relative overflow-hidden rounded-2xl p-4 pt-6 sm:p-8 sm:pt-9"
        }
      >
        {heroTone && (
          <div
            aria-hidden="true"
            className="absolute inset-x-0 top-0 h-0.5 border-b border-border/60"
            style={{ backgroundColor: heroTone }}
          />
        )}
        <div className="relative flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
          <div className="grid min-w-0 flex-1 grid-cols-[auto_minmax(0,1fr)] items-center gap-3 pr-12 sm:gap-4 sm:pr-0">
            <CompanyLogo
              src={r.company.logo}
              domain={r.company.domain}
              name={safeName}
              size="xl"
              eager
            />
            <div className="min-w-0">
              <h2 className="break-words font-display text-2xl font-extrabold tracking-[-0.025em] sm:truncate sm:text-4xl">
                {safeName}
              </h2>
              <p className="break-all font-mono text-sm text-muted-foreground sm:truncate">
                {safeDomain}
              </p>
              <div className="mt-2 flex flex-wrap items-center gap-1.5">
                <Badge
                  variant="outline"
                  size="sm"
                  className="max-w-full bg-background/70 font-medium text-muted-foreground"
                >
                  {safeIndustry ? `Industry: ${safeIndustry}` : UNCATEGORIZED_LABEL}
                </Badge>
                {cohortBadges.map((badge) => (
                  <Badge
                    key={badge.label}
                    variant="warning-outline"
                    size="xs"
                    className="font-mono"
                  >
                    {badge.label}
                  </Badge>
                ))}
              </div>
            </div>
          </div>

          <ResultHeaderActions
            r={r}
            comparing={comparing}
            copied={copied}
            onOpenDeepScan={onOpenDeepScan}
            onOpenShare={() => setShareOpen(true)}
            onCompare={onCompare}
            onCopyLink={() => void copyLink()}
            onAddToStack={onAddToStack}
            onClear={onClear}
          />
        </div>

        {r.incidentWatch && <IncidentWatch watch={r.incidentWatch} />}
        {r.annualControl && (
          <aside
            aria-label="Limited evidence"
            className="paper-clipping mt-4 rounded-xl p-4 text-sm"
          >
            <strong>Limited evidence</strong>
            <p className="mt-1 leading-relaxed">
              The issuer reported {sanitizeText(r.annualControl.control, 240)} in its{" "}
              <a
                className="font-medium underline underline-offset-4"
                href={r.annualControl.url}
                target="_blank"
                rel="noopener noreferrer"
              >
                Form 10-K filed {displayDate(r.annualControl.filedOn)}
              </a>
              . This establishes a basis to score security. The filing earns no credit for a
              disclosure program, certification or trust center.
            </p>
          </aside>
        )}
        <ResultHeroScore
          r={r}
          level={level}
          reviewPending={reviewPending}
          thinEvidence={thinEvidence}
          loading={loading}
          onRefreshStale={onRefreshStale}
        />
        {isCurrentMethod && (
          <p className="mx-auto mt-4 max-w-lg text-center text-xs leading-relaxed text-muted-foreground">
            <a
              href={`/docs#${CURRENT_METHOD_SHORT}`}
              className="font-semibold text-foreground underline underline-offset-4"
            >
              {CURRENT_METHOD_ANNOTATION.title}
            </a>{" "}
            · {CURRENT_METHOD_ANNOTATION.description}
          </p>
        )}
        <ResultOverviewPillars metrics={r.metrics} />
        <ResultEvidenceMeta
          r={r}
          evidence={evidence}
          methodShort={methodShort}
          isCurrentMethod={isCurrentMethod}
          loading={loading}
          onRefreshStale={onRefreshStale}
        />
      </div>

      <ScoreHistory
        key={`history-${r.company.domain}-${r.researchedAt}-${historyScore ?? "na"}-${r.methodVersion ?? ""}`}
        domain={r.company.domain}
        score={historyScore === null ? null : Math.round(historyScore)}
        methodVersion={r.methodVersion ?? null}
        researchedAt={r.rescoredAt ?? r.researchedAt}
      />

      {coverage && (
        <Alert variant="default" role="note" className="mt-4">
          <Info className="size-4" aria-hidden="true" />
          <AlertDescription className="text-sm text-muted-foreground">{coverage}</AlertDescription>
        </Alert>
      )}

      <div className="mt-6 grid gap-4 sm:grid-cols-2">
        {r.metrics.map((m) => (
          <MetricCard
            key={m.key}
            m={m}
            checkedAt={m.key === "aiNative" ? aiReviewedOn(m) : r.researchedAt}
            companyDomain={r.company.domain}
            wide={
              m.key === "security" ||
              m.key === "hygiene" ||
              m.key === "rateOfChange" ||
              m.key === "aiNative" ||
              m.key === "toolTiers"
            }
          />
        ))}
      </div>
      {onOpenDeepScan && playbook.actions.length > 0 && (
        <DeepResearchBanner r={r} playbook={playbook} onOpenDeepScan={onOpenDeepScan} />
      )}
      <SubprocessorsCard
        key={r.company.domain}
        domain={r.company.domain}
        onSelect={onSelect}
        loading={loading}
      />
      <ExternalCrossCheckStrip domain={r.company.domain} />
    </div>
  );
}

function MetricBreakdownPanel({ m }: { m: Metric }) {
  if (!m.breakdown || m.breakdown.length === 0) return null;
  return (
    <div className="paper-well mt-3 grid gap-2.5 rounded-xs p-3 sm:grid-cols-2">
      {m.breakdown.map((item) => {
        const isStatusOnlyUnknown =
          item.status === "unknown" && (item.maxPoints <= 0 || item.points === 0);
        const isStatusOnlyNotFound = item.status === "not_found" && item.maxPoints === 0;
        const pct =
          isStatusOnlyUnknown || isStatusOnlyNotFound || item.maxPoints <= 0
            ? 0
            : Math.round((item.points / item.maxPoints) * 100);
        const tone = isStatusOnlyUnknown || isStatusOnlyNotFound ? undefined : heat(pct);
        const isSubHack = item.label === "Sub-processor hacks";
        const safeHref =
          item.status === "found" && item.sourceUrl && /^https?:\/\//i.test(item.sourceUrl.trim())
            ? item.sourceUrl.trim()
            : null;
        return (
          <div
            key={item.label}
            className={`space-y-1 ${
              isSubHack ? "rounded-xs border border-cooked/30 bg-cooked/6 p-2.5 sm:col-span-2" : ""
            }`}
          >
            <div className="flex items-baseline justify-between gap-2 text-xs">
              <span className="font-medium text-foreground">
                {safeHref ? (
                  <a
                    href={safeHref}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 underline-offset-2 hover:text-ember hover:underline"
                  >
                    {sanitizeText(item.label, 120)}
                    <ExternalLink className="size-2.5 opacity-70" aria-hidden="true" />
                  </a>
                ) : (
                  sanitizeText(item.label, 120)
                )}
              </span>
              {isStatusOnlyUnknown ? (
                <span className="font-mono font-medium text-muted-foreground">Not checked</span>
              ) : isStatusOnlyNotFound ? (
                <span className="font-mono font-medium text-muted-foreground">
                  Checked, none found
                </span>
              ) : (
                <span className="font-mono font-semibold tabular-nums" style={{ color: tone }}>
                  {Number(item.points.toFixed(1))}/{item.maxPoints} pts
                </span>
              )}
            </div>
            <div className="paper-meter-track h-2 overflow-hidden rounded-xs">
              <div
                className="h-full rounded-xs"
                style={{ width: `${pct}%`, ...(tone ? { backgroundColor: tone } : {}) }}
              />
            </div>
            <p className="text-xs text-muted-foreground">{sanitizeText(item.summary, 400)}</p>
          </div>
        );
      })}
      {m.key === "agentic" &&
        (() => {
          const unchecked = m.breakdown
            .filter(
              (item) => item.status === "unknown" && item.label !== "Is Agentic" && item.points > 0,
            )
            .map((item) => item.label);
          if (unchecked.length === 0) return null;
          return (
            <p className="col-span-full border-t border-border/60 pt-2 text-xs text-muted-foreground">
              We couldn’t verify {unchecked.join(", ")}. The points above show how this method
              treats those gaps.
            </p>
          );
        })()}
      {m.breachFloor && typeof m.rawScore === "number" && (
        <p className="col-span-full border-t border-border/60 pt-2 text-xs text-muted-foreground">
          Sub-pillar subtotal:{" "}
          <span className="font-mono font-semibold text-foreground">{m.rawScore}/100</span> →{" "}
          <span className="font-mono font-semibold text-cooked">{m.score}/100</span> (automatic
          Fully cooked floor applied under the v9 incident rule).
        </p>
      )}
    </div>
  );
}

function MetricSignalsPanel({
  m,
  companyDomain,
}: {
  m: Metric;
  companyDomain?: string | undefined;
}) {
  const [showAll, setShowAll] = useState(false);
  const [officialOnly, setOfficialOnly] = useState(false);
  const dedupedSignals = useMemo(() => {
    const out: Metric["signals"] = [];
    const seen = new Set<string>();
    for (const s of m.signals) {
      const key = `${s.text}|${canonicalSourceUrl(s.sourceUrl)}`;
      if (seen.has(key)) continue;
      seen.add(key);
      const exclude = [s.sourceUrl, ...(s.evidenceUrl ? [s.evidenceUrl] : [])];
      const moreSources = dedupeSourceUrls(s.moreSources ?? [], exclude);
      out.push({
        text: s.text,
        sourceUrl: s.sourceUrl,
        ...(s.sourceLabel !== undefined ? { sourceLabel: s.sourceLabel } : {}),
        ...(s.evidenceUrl !== undefined ? { evidenceUrl: s.evidenceUrl } : {}),
        ...(s.evidenceLabel !== undefined ? { evidenceLabel: s.evidenceLabel } : {}),
        ...(moreSources.length ? { moreSources } : {}),
      });
    }
    return out;
  }, [m.signals]);
  if (dedupedSignals.length === 0) return null;

  const officialSignals = dedupedSignals.filter(
    (s) => signalSourceTag(s, companyDomain)?.official === true,
  );
  const canFilterOfficial =
    officialSignals.length > 0 &&
    officialSignals.length < dedupedSignals.length &&
    dedupedSignals.length > 2;
  const activeSignals = officialOnly && canFilterOfficial ? officialSignals : dedupedSignals;
  const visibleSignals = showAll ? activeSignals : activeSignals.slice(0, INITIAL_SIGNALS);
  const hiddenCount = Math.max(0, activeSignals.length - INITIAL_SIGNALS);

  return (
    <div className="mt-3 border-t border-border pt-3">
      {canFilterOfficial && (
        <div className="mb-2.5 flex items-center justify-between gap-2">
          <span className="font-mono text-[11px] uppercase tracking-wider text-muted-foreground">
            Evidence
          </span>
          <div
            role="group"
            aria-label={`Filter ${m.name} evidence`}
            className="paper-well inline-flex rounded-sm p-0.5 text-[11px]"
          >
            <button
              type="button"
              aria-pressed={!officialOnly}
              onClick={() => {
                setOfficialOnly(false);
                setShowAll(false);
              }}
              className={`min-h-8 rounded-xs px-2.5 py-1 font-medium transition ${
                !officialOnly
                  ? "paper-btn text-foreground"
                  : "text-muted-foreground hover:text-foreground"
              }`}
            >
              All ({dedupedSignals.length})
            </button>
            <button
              type="button"
              aria-pressed={officialOnly}
              onClick={() => {
                setOfficialOnly(true);
                setShowAll(false);
              }}
              className={`min-h-8 rounded-xs px-2.5 py-1 font-medium transition ${
                officialOnly
                  ? "paper-btn text-foreground"
                  : "text-muted-foreground hover:text-foreground"
              }`}
            >
              Official ({officialSignals.length})
            </button>
          </div>
        </div>
      )}
      <ul className="space-y-2">
        {visibleSignals.map((s) => {
          const tag = signalSourceTag(s, companyDomain);
          const safeSignalText = sanitizeText(s.text, m.key === "aiNative" ? 1500 : 500);
          const inferredSourceLabel =
            s.sourceLabel ??
            (/\(\s*vendor advisory\s*\)/i.test(s.text) ? "Vendor advisory" : undefined);
          const primaryLinkLabel = sanitizeText(
            resolveSignalLinkLabel(s.sourceUrl, inferredSourceLabel, companyDomain),
            80,
          );
          const safeEvidenceLabel = s.evidenceUrl
            ? sanitizeText(
                resolveSignalLinkLabel(s.evidenceUrl, s.evidenceLabel, companyDomain, {
                  fallback: "Fix evidence",
                }),
                80,
              )
            : null;
          return (
            <li
              key={`${s.sourceUrl}:${s.text}:${s.evidenceUrl ?? ""}`}
              className="break-words text-sm leading-relaxed"
            >
              {tag && (
                <>
                  <span className="mr-1.5 inline-block rounded border border-border bg-muted px-1.5 py-0.5 align-baseline font-mono text-[10px] font-semibold text-foreground">
                    {sanitizeText(tag.label, 80)}
                  </span>{" "}
                </>
              )}
              <span>{formatSignalDisplayText(safeSignalText, tag)}</span>{" "}
              <a
                href={s.sourceUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 font-mono text-xs text-ember underline-offset-2 hover:underline"
              >
                {primaryLinkLabel} <ExternalLink className="size-3" />
              </a>{" "}
              {s.moreSources?.map((url) => (
                <a
                  key={url}
                  href={url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="mr-1 inline-flex items-center gap-1 font-mono text-xs text-ember underline-offset-2 hover:underline"
                >
                  {sanitizeText(resolveSignalLinkLabel(url, undefined, companyDomain), 80)}{" "}
                  <ExternalLink className="size-3" />
                </a>
              ))}
              {s.evidenceUrl && (
                <a
                  href={s.evidenceUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 font-mono text-xs text-ember underline-offset-2 hover:underline"
                >
                  {safeEvidenceLabel || "Fix evidence"} <ExternalLink className="size-3" />
                </a>
              )}
            </li>
          );
        })}
      </ul>
      {hiddenCount > 0 && (
        <button
          type="button"
          onClick={() => setShowAll((prev) => !prev)}
          className="mt-3 inline-flex min-h-10 w-full items-center justify-center rounded-lg border border-border bg-background px-3 py-1.5 text-xs font-medium text-foreground transition hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ember sm:w-auto"
        >
          {showAll ? "Show fewer signals" : `Show ${hiddenCount} more signals`}
        </button>
      )}
    </div>
  );
}

export function MetricCard({
  m,
  wide,
  checkedAt,
  companyDomain,
}: {
  m: Metric;
  wide: boolean;
  checkedAt?: string | undefined;
  companyDomain?: string | undefined;
}) {
  return (
    <article
      id={`metric-${m.key}`}
      className={`paper-clipping scroll-mt-28 rounded-xl p-4 sm:p-5 md:scroll-mt-24 ${wide ? "sm:col-span-2" : ""}`}
    >
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-border/70 pb-2.5">
        <div className="min-w-0 flex-1 basis-36">
          <h3 className="font-display text-xl font-bold tracking-[-0.015em]">
            {sanitizeText(m.name, 100)}
          </h3>
          <p className="font-mono text-xs text-muted-foreground">
            {m.neutralAiReview ? (
              `${fmtW(m.baseWeight)} of the score held neutral at 50`
            ) : (
              <>
                weight {fmtW(m.usedWeight)}
                {m.usedWeight !== m.baseWeight && ` (base ${fmtW(m.baseWeight)})`}
              </>
            )}
            {checkedAt && (
              <span className="block mt-1 text-[11px]">
                Checked {displayDate(checkedAt)} ·{" "}
                {m.neutralAiReview
                  ? "No qualifying evidence"
                  : metricEvidence(m) === "none"
                    ? "No public sources"
                    : m.signals.length +
                      " cited " +
                      (m.signals.length === 1 ? "signal" : "signals")}
              </span>
            )}
          </p>
        </div>
        {m.noData || m.score === null ? (
          <Badge variant="outline" size="sm" className="bg-muted text-muted-foreground">
            {unscoredLabel(m)}
          </Badge>
        ) : (
          <span
            className="font-mono text-2xl font-bold tabular-nums"
            style={{ color: heat(m.score) }}
          >
            {Number(m.score.toFixed(1))}%
          </span>
        )}
      </div>
      <p className="mt-2.5 text-sm text-muted-foreground">
        {metricEvidence(m) === "provisional" && (
          <strong className="text-foreground">Limited sample. </strong>
        )}
        {sanitizeText(metricExplanation(m), 500)}
        {m.neutralAiReview && <NeutralReviewSources metric={m} />}
      </p>
      <MetricBreakdownPanel m={m} />
      <MetricSignalsPanel m={m} companyDomain={companyDomain} />
    </article>
  );
}
