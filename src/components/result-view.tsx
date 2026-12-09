import {
  Check,
  ExternalLink,
  GitCompareArrows,
  Link2,
  RefreshCw,
  Share2,
  Sparkles,
  X,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { CompanyLogo } from "@/components/company-logo";
import { ScoreHistory } from "@/components/score-history";
import { ShareModal } from "@/components/share-modal";
import { StickyReportBar } from "@/components/sticky-report-bar";
import { SubprocessorsCard } from "@/components/subprocessors-card";
import { companyCohortBadges } from "@/lib/company-badges";
import { companyPagePath } from "@/lib/company-seo";
import { computeFixPlaybook } from "@/lib/deep-scan";
import { displayDate } from "@/lib/display-date";
import { CURRENT_METHOD_VERSION } from "@/lib/history";
import { UNCATEGORIZED_LABEL } from "@/lib/industry";
import { cookedLevel, heat, type CookedLevel } from "@/lib/levels";
import { evidenceSummary, type BoomerResult, type Metric, type MetricKey } from "@/lib/scoring";
import { signalSourceTag } from "@/lib/signal-tags";
import { hostLabel } from "@/lib/url-host";

const INITIAL_SIGNALS = 5;

const SHORT_METRIC_LABELS: Record<MetricKey, string> = {
  security: "Security",
  hygiene: "Hygiene",
  agentic: "Agentic",
  deployment: "Deploy",
  vulnerabilities: "Vulns",
  reliability: "Reliability",
};

const fmtW = (w: number) => `${Number.isInteger(w) ? w : w.toFixed(1)}%`;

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
}: {
  r: BoomerResult;
  onSelect: (domain: string) => void;
  loading: boolean;
  onClear: () => void;
  onCompare?: (() => void) | undefined;
  onAddToStack?: ((domain: string) => void) | undefined;
  onRefreshStale?: ((domain: string) => void) | undefined;
  onOpenDeepScan?: ((result: BoomerResult) => void) | undefined;
  comparing?: boolean;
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
  }, [r.company.domain]);

  const copyLink = async () => {
    const url = `${window.location.origin}/?company=${encodeURIComponent(r.company.domain)}`;
    try {
      await navigator.clipboard?.writeText(url);
      setCopied(true);
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
      copyTimerRef.current = setTimeout(() => setCopied(false), 2000);
    } catch {
      /* clipboard unavailable */
    }
  };

  const missingOthers = r.metrics.filter((m) => m.key !== "security" && m.noData);
  const allOthersMissing = missingOthers.length === 4;
  const evidence = evidenceSummary(r);
  const level = !r.incomplete && r.score !== null ? cookedLevel(r.score) : null;
  const isCurrentMethod = r.methodVersion === CURRENT_METHOD_VERSION;
  const methodShort = CURRENT_METHOD_VERSION.split("-")[0] ?? CURRENT_METHOD_VERSION;
  const cohortBadges = companyCohortBadges(r.company.domain);
  const heroTone = level && r.score !== null ? heat(r.score) : null;
  const playbook = useMemo(() => computeFixPlaybook(r), [r]);
  const actionCount = 2 + (onCompare ? 1 : 0) + (onOpenDeepScan ? 1 : 0) + (onAddToStack ? 1 : 0);

  return (
    <div className="animate-in fade-in-0 slide-in-from-bottom-2 duration-200 motion-reduce:animate-none">
      <StickyReportBar
        result={r}
        visible={heroOutOfView}
        onShare={() => setShareOpen(true)}
        onCompare={onCompare}
        onClear={onClear}
      />
      <ShareModal result={r} open={shareOpen} onOpenChange={setShareOpen} />

      <div
        ref={heroRef}
        className="jog-card relative overflow-hidden rounded-3xl p-4 pt-5 sm:p-8 sm:pt-9"
      >
        {heroTone && (
          <>
            <div
              aria-hidden="true"
              className="absolute inset-x-0 top-0 h-1.5"
              style={{ backgroundColor: heroTone }}
            />
            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-x-0 top-1.5 h-56 opacity-10"
              style={{
                background: `radial-gradient(ellipse 60% 70% at 50% 20%, ${heroTone}, transparent 75%)`,
              }}
            />
          </>
        )}
        <div className="relative flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
          <div className="grid min-w-0 flex-1 grid-cols-[auto_minmax(0,1fr)] items-center gap-3 pr-12 sm:gap-4 sm:pr-0">
            <CompanyLogo src={r.company.logo} name={r.company.name} size="xl" eager />
            <div className="min-w-0">
              <h2 className="break-words font-display text-2xl font-medium tracking-[-0.02em] sm:truncate sm:text-4xl">
                {r.company.name}
              </h2>
              <p className="break-all font-mono text-sm text-muted-foreground sm:truncate">
                {r.company.domain}
              </p>
              <div className="mt-2 flex flex-wrap items-center gap-1.5">
                <span className="inline-block max-w-full rounded-full border border-border bg-muted px-2.5 py-0.5 text-xs font-medium text-muted-foreground">
                  {r.industry ? `Industry: ${r.industry}` : UNCATEGORIZED_LABEL}
                </span>
                {cohortBadges.map((badge) => (
                  <span
                    key={badge.label}
                    className="inline-block rounded-full border border-ember/30 bg-ember/10 px-2.5 py-0.5 font-mono text-[11px] font-medium text-ember"
                  >
                    {badge.label}
                  </span>
                ))}
              </div>
            </div>
          </div>

          <div
            className={`grid w-full gap-1.5 sm:flex sm:w-auto sm:shrink-0 sm:items-center ${
              actionCount === 3 ? "grid-cols-3" : "grid-cols-2"
            }`}
          >
            {onOpenDeepScan && (
              <button
                type="button"
                onClick={() => onOpenDeepScan(r)}
                aria-label={`Open Deep Research dossier for ${r.company.name}`}
                className="inline-flex min-h-10 items-center justify-center gap-1.5 rounded-lg border border-ember/40 bg-ember/10 px-2.5 py-1.5 text-xs font-semibold text-ember transition hover:bg-ember hover:text-accent-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ember sm:px-3"
              >
                <Sparkles className="size-3.5 shrink-0" aria-hidden="true" />
                <span>Deep Research</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => setShareOpen(true)}
              aria-label={`Share ${r.company.name} scorecard`}
              className="inline-flex min-h-10 items-center justify-center gap-1.5 rounded-lg border border-border bg-background px-2.5 py-1.5 text-xs font-medium text-foreground transition hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ember sm:px-3"
            >
              <Share2 className="size-3.5 shrink-0" aria-hidden="true" />
              <span>Share</span>
            </button>
            {onCompare && (
              <button
                type="button"
                onClick={onCompare}
                aria-pressed={comparing}
                aria-label={`Compare ${r.company.name} with another company`}
                className={`inline-flex min-h-10 items-center justify-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ember sm:px-3 ${
                  comparing
                    ? "border-ember bg-ember text-accent-foreground"
                    : "border-border bg-background text-foreground hover:bg-muted"
                }`}
              >
                <GitCompareArrows className="size-3.5 shrink-0" aria-hidden="true" />
                <span>{comparing ? "Comparing" : "Compare"}</span>
              </button>
            )}
            {onAddToStack && (
              <button
                type="button"
                onClick={() => onAddToStack(r.company.domain)}
                aria-label={`Add ${r.company.name} to vendor stack audit`}
                className="inline-flex min-h-10 items-center justify-center gap-1.5 rounded-lg border border-border bg-background px-2.5 py-1.5 text-xs font-medium text-foreground transition hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ember sm:px-3"
              >
                <span>Audit stack</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => void copyLink()}
              aria-label={`Copy link to ${r.company.name} report`}
              className="inline-flex min-h-10 items-center justify-center gap-1.5 rounded-lg border border-border bg-background px-2.5 py-1.5 text-xs font-medium text-foreground transition hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ember sm:px-3"
            >
              {copied ? (
                <Check className="size-3.5 shrink-0 text-fresh" aria-hidden="true" />
              ) : (
                <Link2 className="size-3.5 shrink-0" aria-hidden="true" />
              )}
              <span>{copied ? "Copied" : "Copy link"}</span>
            </button>
            <button
              type="button"
              onClick={onClear}
              aria-label="Close company report"
              className="absolute top-0 right-0 inline-flex size-10 items-center justify-center rounded-lg border border-border bg-background text-muted-foreground transition hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ember sm:static"
            >
              <X className="size-4" aria-hidden="true" />
            </button>
          </div>
        </div>

        <div className="mt-5 text-center sm:mt-8">
          {!level || r.score === null ? (
            <p className="mx-auto max-w-md font-display text-2xl font-medium tracking-[-0.015em]">
              Incomplete — not enough public security data to score
            </p>
          ) : (
            <>
              <div
                className="font-display text-[4.75rem] leading-none font-medium tracking-[-0.03em] tabular-nums sm:text-[7.5rem]"
                style={{ color: heat(r.score) }}
              >
                {r.score}
              </div>
              <div
                className="mx-auto mt-3 inline-block rounded-full px-4 py-1 font-semibold text-primary-foreground"
                style={{ backgroundColor: heat(r.score) }}
              >
                <LevelLabel level={level} />
              </div>
              <p className="mt-2.5 text-sm text-muted-foreground">{level.blurb}</p>
              {r.autoCookedReason && (
                <p
                  role="note"
                  className="mx-auto mt-3 max-w-lg rounded-xl border border-cooked/35 bg-cooked/10 px-3.5 py-2 text-xs font-medium text-cooked"
                >
                  🔥 {r.autoCookedReason}
                </p>
              )}
            </>
          )}

          {r.pendingBreachAlert && (
            <div
              role="status"
              className="mx-auto mt-4 flex max-w-xl flex-wrap items-center justify-center gap-x-3 gap-y-2 rounded-xl border border-cooked/40 bg-cooked/10 px-4 py-2.5 text-xs text-foreground"
            >
              <span>
                <strong className="text-cooked">New hack detected</strong> (
                <time dateTime={r.pendingBreachAlert.date}>
                  {displayDate(r.pendingBreachAlert.date)}
                </time>{" "}
                · {r.pendingBreachAlert.sourceLabel}): {r.pendingBreachAlert.headline}
              </span>
              <a
                href={r.pendingBreachAlert.sourceUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex min-h-9 items-center gap-1 px-2 font-mono font-semibold text-cooked underline-offset-2 hover:underline"
              >
                Source <ExternalLink className="size-3" aria-hidden="true" />
              </a>
              {onRefreshStale && (
                <button
                  type="button"
                  disabled={loading}
                  onClick={() => onRefreshStale(r.company.domain)}
                  className="inline-flex min-h-9 w-full items-center justify-center gap-1 rounded-md border border-cooked/40 bg-background px-2.5 py-1 font-semibold text-cooked transition hover:bg-cooked hover:text-primary-foreground disabled:opacity-50 sm:w-auto"
                >
                  <RefreshCw className="size-3" aria-hidden="true" />
                  Rescore now
                </button>
              )}
            </div>
          )}

          <div className="mx-auto mt-5 max-w-md">
            <div
              className="relative h-2.5 rounded-full"
              style={{ background: "var(--gradient-heat)" }}
            >
              {r.score !== null && (
                <span
                  aria-hidden="true"
                  className="absolute top-1/2 size-4.5 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-card bg-foreground shadow-xs"
                  style={{ left: `${r.score}%` }}
                />
              )}
            </div>
            <div
              aria-hidden="true"
              className="mt-1.5 flex justify-between font-mono text-[10px] text-muted-foreground"
            >
              <span>0 · Fresh</span>
              <span>20</span>
              <span>40</span>
              <span>60</span>
              <span>80</span>
              <span>100 · Cooked</span>
            </div>
            <p className="sr-only">0 = fresh · 100 = fully cooked</p>
          </div>
        </div>

        <div className="mt-6 grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6">
          {r.metrics.map((m) => (
            <a
              key={m.key}
              href={`#metric-${m.key}`}
              className="group relative flex flex-col justify-between overflow-hidden rounded-xl border border-border bg-background/70 p-3 text-left transition hover:border-foreground/30 hover:bg-muted/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ember sm:p-2.5"
            >
              <div className="flex items-baseline justify-between gap-1">
                <span className="text-xs font-medium text-foreground">
                  {SHORT_METRIC_LABELS[m.key]}
                </span>
                <span className="font-mono text-[10px] text-muted-foreground tabular-nums">
                  {fmtW(m.usedWeight)}
                </span>
              </div>
              <div className="mt-1.5 flex items-baseline justify-between">
                {m.noData || m.score === null ? (
                  <span className="font-mono text-xs text-muted-foreground">No data</span>
                ) : (
                  <span
                    className="font-mono text-lg font-bold tabular-nums"
                    style={{ color: heat(m.score) }}
                  >
                    {m.score}
                  </span>
                )}
              </div>
              <div className="mt-2 h-1 w-full overflow-hidden rounded-full bg-muted">
                {!m.noData && m.score !== null && (
                  <div
                    className="h-full rounded-full"
                    style={{
                      width: `${Math.max(4, m.score)}%`,
                      backgroundColor: heat(m.score),
                    }}
                  />
                )}
              </div>
            </a>
          ))}
        </div>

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
          {r.cached && <span className="rounded bg-muted px-1.5 py-0.5 font-mono">cached</span>}
          {isCurrentMethod ? (
            <span
              title={`Scored under the current ${CURRENT_METHOD_VERSION} methodology`}
              className="rounded border border-fresh/30 bg-fresh/10 px-1.5 py-0.5 font-mono text-[11px] font-medium text-fresh"
            >
              {methodShort}
            </span>
          ) : (
            <>
              <span
                title={`Scored before ${CURRENT_METHOD_VERSION}; queued automatically for refresh`}
                className="rounded border border-ember/30 bg-ember/10 px-1.5 py-0.5 font-mono text-[11px] font-medium text-ember"
              >
                pre-{methodShort} · queued for refresh
              </span>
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
        <p className="mt-1.5 text-center text-xs text-muted-foreground">
          {evidence.scoredMetrics} of {evidence.totalMetrics} metrics · {evidence.signalCount}{" "}
          sourced {evidence.signalCount === 1 ? "signal" : "signals"}
          {evidence.officialSources.length > 0 &&
            ` · includes ${evidence.officialSources.join(", ")}`}
        </p>
      </div>

      <ScoreHistory key={r.company.domain} domain={r.company.domain} />

      {missingOthers.length > 0 && (
        <p className="mt-4 rounded-xl border border-border bg-muted/60 p-4 text-sm text-muted-foreground">
          {allOthersMissing
            ? `No public data for ${missingOthers.map((m) => m.name).join(", ")} — the score is the security score alone.`
            : `No public data for ${missingOthers.map((m) => m.name).join(", ")} — their weights were redistributed across all available metrics (capped at 2x per non-security metric, overflow routed to Security posture).`}
        </p>
      )}

      <div className="mt-6 grid gap-4 sm:grid-cols-2">
        {r.metrics.map((m) => (
          <MetricCard key={m.key} m={m} wide={m.key === "security" || m.key === "hygiene"} />
        ))}
      </div>
      {onOpenDeepScan && playbook.actions.length > 0 && (
        <aside className="mt-6 rounded-xl border border-ember/35 bg-card p-4 sm:p-5">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <span className="inline-flex items-center gap-1 rounded-full bg-ember/15 px-2.5 py-0.5 font-mono text-[11px] font-semibold text-ember">
                  <Sparkles className="size-3" aria-hidden="true" /> Deep Research Preview
                </span>
                <span className="font-mono text-xs text-muted-foreground">
                  {playbook.actions.length} Fix{playbook.actions.length === 1 ? "" : "es"} found
                </span>
              </div>
              <p className="mt-1.5 font-display text-lg font-medium tracking-[-0.015em] text-foreground">
                {playbook.totalPotentialDrop > 0 && playbook.projectedScore !== null
                  ? `Simulates −${playbook.totalPotentialDrop} pts (down to ${playbook.projectedScore}/100)`
                  : `Score remediation roadmap for ${r.company.name}`}
              </p>
              <p className="mt-0.5 text-xs text-muted-foreground">
                Top moves:{" "}
                {playbook.actions
                  .slice(0, 2)
                  .map((a) => a.title)
                  .join(" · ")}
              </p>
            </div>
            <button
              type="button"
              onClick={() => onOpenDeepScan(r)}
              className="inline-flex min-h-11 w-full shrink-0 items-center justify-center gap-2 rounded-lg bg-primary px-4 py-2 text-xs font-semibold text-primary-foreground transition hover:bg-ember focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ember sm:w-auto"
            >
              <Sparkles className="size-3.5" aria-hidden="true" />
              Open Dossier &amp; Playbook
            </button>
          </div>
        </aside>
      )}
      <SubprocessorsCard
        key={r.company.domain}
        domain={r.company.domain}
        onSelect={onSelect}
        loading={loading}
      />
    </div>
  );
}

export function MetricCard({ m, wide }: { m: Metric; wide: boolean }) {
  const [showAll, setShowAll] = useState(false);
  const [officialOnly, setOfficialOnly] = useState(false);

  const officialSignals = m.signals.filter((s) => signalSourceTag(s)?.official === true);
  const canFilterOfficial =
    officialSignals.length > 0 && officialSignals.length < m.signals.length && m.signals.length > 2;
  const activeSignals = officialOnly && canFilterOfficial ? officialSignals : m.signals;
  const visibleSignals = showAll ? activeSignals : activeSignals.slice(0, INITIAL_SIGNALS);
  const hiddenCount = Math.max(0, activeSignals.length - INITIAL_SIGNALS);

  return (
    <article
      id={`metric-${m.key}`}
      className={`scroll-mt-28 rounded-xl border border-border bg-card p-4 sm:p-5 md:scroll-mt-24 ${wide ? "sm:col-span-2" : ""}`}
    >
      <div className="grid grid-cols-[minmax(0,1fr)_auto] items-start gap-3">
        <div className="min-w-0">
          <h3 className="font-display text-xl font-medium tracking-[-0.015em]">{m.name}</h3>
          <p className="font-mono text-xs text-muted-foreground">
            weight {fmtW(m.usedWeight)}
            {m.usedWeight !== m.baseWeight && ` (base ${m.baseWeight}%)`}
          </p>
        </div>
        {m.noData || m.score === null ? (
          <span className="rounded-full bg-muted px-3 py-1 text-xs font-semibold text-muted-foreground">
            No data
          </span>
        ) : (
          <span
            className="font-mono text-2xl font-semibold tabular-nums"
            style={{ color: heat(m.score) }}
          >
            {m.score}
          </span>
        )}
      </div>
      <p className="mt-2 text-sm text-muted-foreground">{m.explanation}</p>
      {m.breakdown && m.breakdown.length > 0 && (
        <div className="mt-3 grid gap-2.5 rounded-lg border border-border/70 bg-background/60 p-3 sm:grid-cols-2">
          {m.breakdown.map((item) => {
            const pct = item.maxPoints > 0 ? Math.round((item.points / item.maxPoints) * 100) : 0;
            const tone = heat(pct);
            const isSubHack = item.label === "Sub-processor hacks";
            return (
              <div
                key={item.label}
                className={`space-y-1 ${
                  isSubHack
                    ? "rounded-lg border border-cooked/25 bg-cooked/5 p-2.5 sm:col-span-2"
                    : ""
                }`}
              >
                <div className="flex items-baseline justify-between gap-2 text-xs">
                  <span className="font-medium text-foreground">{item.label}</span>
                  <span className="font-mono font-semibold tabular-nums" style={{ color: tone }}>
                    {item.points}/{item.maxPoints} pts
                  </span>
                </div>
                <div className="h-1.5 overflow-hidden rounded-full bg-muted">
                  <div
                    className="h-full rounded-full"
                    style={{ width: `${pct}%`, backgroundColor: tone }}
                  />
                </div>
                <p className="text-xs text-muted-foreground">{item.summary}</p>
              </div>
            );
          })}
          {m.breachFloor && typeof m.rawScore === "number" && (
            <p className="col-span-full border-t border-border/60 pt-2 text-xs text-muted-foreground">
              Sub-pillar subtotal:{" "}
              <span className="font-mono font-semibold text-foreground">{m.rawScore}/100</span> →{" "}
              <span className="font-mono font-semibold text-cooked">{m.score}/100</span> (automatic
              Fully cooked floor applied for confirmed breach/hack).
            </p>
          )}
        </div>
      )}
      {m.signals.length > 0 && (
        <div className="mt-3 border-t border-border pt-3">
          {canFilterOfficial && (
            <div className="mb-2.5 flex items-center justify-between gap-2">
              <span className="font-mono text-[11px] uppercase tracking-wider text-muted-foreground">
                Evidence
              </span>
              <div
                role="group"
                aria-label={`Filter ${m.name} evidence`}
                className="inline-flex rounded-lg border border-border bg-background p-0.5 text-[11px]"
              >
                <button
                  type="button"
                  aria-pressed={!officialOnly}
                  onClick={() => {
                    setOfficialOnly(false);
                    setShowAll(false);
                  }}
                  className={`min-h-8 rounded-md px-2.5 py-1 font-medium transition ${
                    !officialOnly
                      ? "bg-muted text-foreground"
                      : "text-muted-foreground hover:text-foreground"
                  }`}
                >
                  All ({m.signals.length})
                </button>
                <button
                  type="button"
                  aria-pressed={officialOnly}
                  onClick={() => {
                    setOfficialOnly(true);
                    setShowAll(false);
                  }}
                  className={`min-h-8 rounded-md px-2.5 py-1 font-medium transition ${
                    officialOnly
                      ? "bg-muted text-foreground"
                      : "text-muted-foreground hover:text-foreground"
                  }`}
                >
                  Official ({officialSignals.length})
                </button>
              </div>
            </div>
          )}
          <ul className="space-y-2">
            {visibleSignals.map((s, i) => {
              const tag = signalSourceTag(s);
              return (
                <li key={i} className="break-words text-sm leading-relaxed">
                  {tag && (
                    <span className="mr-1.5 inline-block rounded border border-border bg-muted px-1.5 py-0.5 align-baseline font-mono text-[10px] font-semibold text-foreground">
                      {tag.label}
                    </span>
                  )}
                  <span>{s.text}</span>{" "}
                  <a
                    href={s.sourceUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 font-mono text-xs text-ember underline-offset-2 hover:underline"
                  >
                    {hostLabel(s.sourceUrl)} <ExternalLink className="size-3" />
                  </a>{" "}
                  {s.moreSources?.map((url) => (
                    <a
                      key={url}
                      href={url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="mr-1 inline-flex items-center gap-1 font-mono text-xs text-ember underline-offset-2 hover:underline"
                    >
                      {hostLabel(url)} <ExternalLink className="size-3" />
                    </a>
                  ))}
                  {s.evidenceUrl && (
                    <a
                      href={s.evidenceUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 font-mono text-xs text-ember underline-offset-2 hover:underline"
                    >
                      {s.evidenceLabel ?? "Fix evidence"} <ExternalLink className="size-3" />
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
      )}
    </article>
  );
}
