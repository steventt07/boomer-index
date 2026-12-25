import {
  ArrowLeftRight,
  Check,
  ExternalLink,
  Link2,
  Loader2,
  Search,
  Sparkles,
  X,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { CompanyLogo } from "@/components/company-logo";
import { CompareMetricsGrid, CompareSubpillarsGrid } from "@/components/compare-breakdown";
import { LevelArtwork } from "@/components/level-artwork";
import { comparePagePath } from "@/lib/compare-seo";
import { COOKED_EXPLAINER, cookedLevel, cookedPercent, heat } from "@/lib/levels";
import {
  assessReviewPending,
  assessThinEvidence,
  REVIEW_PENDING_BADGE,
  THIN_EVIDENCE_TAG,
} from "@/lib/review-pending";
import type { BoomerResult } from "@/lib/scoring";
import { sanitizeText } from "@/lib/safe-text";
import {
  filterSearchSuggestions,
  pickQuickTryCompanies,
  type SearchCandidate,
} from "@/lib/search-suggestions";

function deltaCopy(a: BoomerResult, b: BoomerResult): string {
  const nameA = sanitizeText(a.company.name, 120);
  const nameB = sanitizeText(b.company.name, 120);
  if (a.incomplete || a.score === null || b.incomplete || b.score === null) {
    return "One or both companies lack enough public security data for a numeric delta.";
  }
  const diff = a.score - b.score;
  if (diff === 0) return `${nameA} and ${nameB} are tied at ${cookedPercent(a.score)}.`;
  return diff < 0
    ? `${nameA} is ${Math.abs(diff)} pts fresher than ${nameB}.`
    : `${nameB} is ${diff} pts fresher than ${nameA}.`;
}

function CompareSuggestionList({
  suggestions,
  onPickCandidate,
}: {
  suggestions: readonly SearchCandidate[];
  onPickCandidate: (candidate: { domain: string; hasLookup: boolean }) => void;
}) {
  return (
    <ul className="mt-4 grid gap-2 sm:grid-cols-2">
      {suggestions.map((item) => {
        const scored = item.hasLookup && !item.incomplete && item.score !== null;
        return (
          <li key={item.domain}>
            <button
              type="button"
              onClick={() => onPickCandidate({ domain: item.domain, hasLookup: item.hasLookup })}
              className="flex w-full items-center gap-3 rounded-xl border border-border bg-background p-3 text-left transition hover:border-foreground/30 hover:bg-muted/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ember"
            >
              <CompanyLogo src={item.logo} name={item.name} size="sm" />
              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm font-semibold text-foreground">
                  {sanitizeText(item.name, 120)}
                </span>
                <span className="block truncate font-mono text-xs text-muted-foreground">
                  {sanitizeText(item.domain, 253)} · {sanitizeText(item.tag, 80)}
                </span>
              </span>
              {scored ? (
                <span
                  className="font-mono text-base font-bold tabular-nums"
                  style={{ color: heat(item.score!) }}
                >
                  {item.score}%
                </span>
              ) : (
                <span className="inline-flex items-center gap-1 rounded-full border border-border px-2 py-0.5 text-[11px] text-muted-foreground">
                  <Sparkles className="size-2.5 text-ember" aria-hidden="true" />
                  Live
                </span>
              )}
            </button>
          </li>
        );
      })}
    </ul>
  );
}

function CompareTargetPicker({
  primary,
  loadingSecondary,
  errorSecondary,
  searchIndex,
  onPickCandidate,
  onSubmitQuery,
  onCloseCompare,
}: {
  primary: BoomerResult;
  loadingSecondary: boolean;
  errorSecondary: string | null;
  searchIndex: readonly SearchCandidate[];
  onPickCandidate: (candidate: { domain: string; hasLookup: boolean }) => void;
  onSubmitQuery: (queryOrDomain: string) => void;
  onCloseCompare: () => void;
}) {
  const [query, setQuery] = useState("");
  const pool = useMemo(
    () => searchIndex.filter((item) => item.domain !== primary.company.domain),
    [searchIndex, primary.company.domain],
  );
  const suggestions = useMemo(
    () => (query.trim() ? filterSearchSuggestions(pool, query, 6) : pickQuickTryCompanies(pool, 6)),
    [pool, query],
  );

  return (
    <section aria-label="Compare companies" className="paper-sheet rounded-sm p-4 sm:p-8">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex items-center gap-3">
          <CompanyLogo src={primary.company.logo} name={primary.company.name} size="lg" />
          <div>
            <h2 className="font-display text-2xl font-bold tracking-[-0.015em]">
              Compare {sanitizeText(primary.company.name, 120)} against…
            </h2>
            <p className="text-xs text-muted-foreground">
              Pick any scored company for an instant side-by-side breakdown, or run a live lookup.
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={onCloseCompare}
          className="paper-btn inline-flex min-h-10 items-center gap-1.5 rounded-sm px-3 py-1.5 text-xs font-medium text-foreground transition"
        >
          <X className="size-3.5" aria-hidden="true" />
          Exit compare
        </button>
      </div>

      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (query.trim().length >= 2 && !loadingSecondary) {
            onSubmitQuery(query.trim());
          }
        }}
        className="mt-5 flex flex-col gap-2 sm:flex-row"
      >
        <label htmlFor="compare-q" className="sr-only">
          Second company name or domain
        </label>
        <div className="relative flex-1">
          <Search
            className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground"
            aria-hidden="true"
          />
          <input
            id="compare-q"
            inputMode="search"
            enterKeyHint="search"
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder='Search second company, e.g. "anthropic.com" or "Stripe"'
            className="h-11 w-full rounded-lg border border-input bg-background pl-9 pr-3 text-base outline-hidden focus:ring-2 focus:ring-ember/40 sm:text-sm"
          />
        </div>
        <button
          type="submit"
          disabled={loadingSecondary || query.trim().length < 2}
          className="inline-flex h-11 items-center justify-center gap-2 rounded-lg bg-primary px-4 text-sm font-semibold text-primary-foreground transition hover:bg-ember disabled:opacity-50"
        >
          {loadingSecondary && <Loader2 className="size-4 animate-spin" aria-hidden="true" />}
          Compare
        </button>
      </form>

      {loadingSecondary && (
        <p className="mt-4 flex items-center gap-2 text-sm text-muted-foreground">
          <Loader2 className="size-4 animate-spin text-ember" aria-hidden="true" />
          Loading comparison target…
        </p>
      )}
      {errorSecondary && (
        <p role="alert" className="mt-4 text-sm text-cooked">
          {sanitizeText(errorSecondary, 300)}
        </p>
      )}
      {suggestions.length > 0 && !loadingSecondary && (
        <CompareSuggestionList suggestions={suggestions} onPickCandidate={onPickCandidate} />
      )}
    </section>
  );
}

function CompareCompanyCard({ company }: { company: BoomerResult }) {
  const level = !company.incomplete && company.score !== null ? cookedLevel(company.score) : null;
  const reviewPending = assessReviewPending(company);
  const thinEvidence = assessThinEvidence(company);
  return (
    <div className="paper-clipping flex flex-col justify-between gap-2.5 rounded-sm p-3 sm:flex-row sm:items-center sm:p-4">
      <div className="flex min-w-0 items-center gap-2.5 sm:gap-3">
        <CompanyLogo src={company.company.logo} name={company.company.name} size="lg" />
        <div className="min-w-0">
          <h2 className="truncate font-display text-sm font-bold tracking-[-0.015em] sm:text-lg">
            {sanitizeText(company.company.name, 120)}
          </h2>
          <p className="truncate font-mono text-[11px] text-muted-foreground sm:text-xs">
            {sanitizeText(company.company.domain, 253)}
          </p>
        </div>
      </div>
      {level && company.score !== null ? (
        <div className="flex items-center justify-between gap-2.5 sm:shrink-0">
          {!reviewPending.pending && (
            <LevelArtwork level={level} size="xs" eager className="hidden sm:inline-flex" />
          )}
          <div className="flex w-full items-baseline justify-between gap-2 sm:block sm:w-auto sm:text-right">
            <span
              className="block font-mono text-2xl font-bold tabular-nums leading-none sm:text-3xl"
              style={{ color: heat(company.score) }}
            >
              {company.score}%<span className="sr-only"> cooked</span>
            </span>
            <span className="block truncate text-[11px] text-muted-foreground sm:mt-1 sm:text-xs">
              {reviewPending.pending ? (
                <span className="font-medium text-warning-foreground">{REVIEW_PENDING_BADGE}</span>
              ) : (
                <>
                  <span aria-hidden="true">{level.emoji} </span>
                  <span className="sm:hidden">{level.short}</span>
                  <span className="hidden sm:inline">{level.name}</span>
                </>
              )}
            </span>
            {thinEvidence.thin && (
              <span className="block font-mono text-[10px] text-muted-foreground">
                {THIN_EVIDENCE_TAG}
              </span>
            )}
          </div>
        </div>
      ) : (
        <span className="self-start rounded-full bg-muted px-2.5 py-1 text-xs font-semibold text-muted-foreground sm:self-auto">
          Incomplete
        </span>
      )}
    </div>
  );
}

export function CompareView({
  primary,
  secondary,
  loadingSecondary,
  errorSecondary,
  searchIndex,
  onPickCandidate,
  onSubmitQuery,
  onSwap,
  onClearSecondary,
  onCloseCompare,
}: {
  primary: BoomerResult;
  secondary: BoomerResult | null;
  loadingSecondary: boolean;
  errorSecondary: string | null;
  searchIndex: readonly SearchCandidate[];
  onPickCandidate: (candidate: { domain: string; hasLookup: boolean }) => void;
  onSubmitQuery: (queryOrDomain: string) => void;
  onSwap: () => void;
  onClearSecondary: () => void;
  onCloseCompare: () => void;
}) {
  const [copied, setCopied] = useState(false);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (timerRef.current) clearTimeout(timerRef.current);
    };
  }, []);

  if (!secondary) {
    return (
      <CompareTargetPicker
        primary={primary}
        loadingSecondary={loadingSecondary}
        errorSecondary={errorSecondary}
        searchIndex={searchIndex}
        onPickCandidate={onPickCandidate}
        onSubmitQuery={onSubmitQuery}
        onCloseCompare={onCloseCompare}
      />
    );
  }

  const copyCompareLink = async () => {
    const url = `${window.location.origin}${comparePagePath(primary.company.domain, secondary.company.domain)}`;
    try {
      await navigator.clipboard?.writeText(url);
      setCopied(true);
      if (timerRef.current) clearTimeout(timerRef.current);
      timerRef.current = setTimeout(() => setCopied(false), 2000);
    } catch {
      /* clipboard unavailable */
    }
  };

  const primarySecBreakdown = primary.metrics.find((m) => m.key === "security")?.breakdown ?? [];
  const secondarySecBreakdown =
    secondary.metrics.find((m) => m.key === "security")?.breakdown ?? [];
  const bothHaveBreakdown = primarySecBreakdown.length > 0 && secondarySecBreakdown.length > 0;

  return (
    <section aria-label="Side-by-side comparison" className="paper-sheet rounded-sm p-4 sm:p-8">
      <div className="flex flex-col gap-3 border-b border-border pb-4 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between">
        <div>
          <p className="font-mono text-[10px] font-semibold uppercase tracking-[0.12em] text-ember">
            Side-by-side comparison
          </p>
          <p className="mt-0.5 text-sm font-medium text-foreground">
            {deltaCopy(primary, secondary)}
          </p>
        </div>
        <div className="grid w-full grid-cols-2 gap-1.5 sm:flex sm:w-auto sm:flex-wrap sm:items-center">
          <button
            type="button"
            onClick={onClearSecondary}
            className="paper-btn inline-flex min-h-10 items-center justify-center rounded-sm px-2.5 py-1 text-xs font-medium text-foreground transition"
          >
            Change second
          </button>
          <button
            type="button"
            onClick={onSwap}
            className="paper-btn inline-flex min-h-10 items-center justify-center gap-1 rounded-sm px-2.5 py-1 text-xs font-medium text-foreground transition"
          >
            <ArrowLeftRight className="size-3.5" aria-hidden="true" />
            Swap
          </button>
          <button
            type="button"
            onClick={() => void copyCompareLink()}
            className="paper-btn inline-flex min-h-10 items-center justify-center gap-1 rounded-sm px-2.5 py-1 text-xs font-medium text-foreground transition"
          >
            {copied ? (
              <Check className="size-3.5 text-fresh" aria-hidden="true" />
            ) : (
              <Link2 className="size-3.5" aria-hidden="true" />
            )}
            {copied ? "Copied" : "Copy link"}
          </button>
          <a
            href={comparePagePath(primary.company.domain, secondary.company.domain)}
            className="paper-btn inline-flex min-h-10 items-center justify-center gap-1 rounded-sm px-2.5 py-1 text-xs font-medium text-foreground transition hover:border-ember"
          >
            <ExternalLink className="size-3.5" aria-hidden="true" />
            VS page
          </a>
          <button
            type="button"
            onClick={onCloseCompare}
            className="paper-btn inline-flex min-h-10 items-center justify-center gap-1 rounded-sm px-2.5 py-1 text-xs font-medium text-muted-foreground transition hover:text-foreground"
          >
            <X className="size-3.5" aria-hidden="true" />
            Exit
          </button>
        </div>
      </div>

      <div className="mt-5 grid grid-cols-2 gap-2.5 sm:gap-4">
        <CompareCompanyCard company={primary} />
        <CompareCompanyCard company={secondary} />
      </div>

      <div className="mt-6 space-y-3">
        <h3 className="font-display text-base font-bold tracking-[-0.01em]">
          8-metric breakdown (lower = fresher)
        </h3>
        <p className="text-xs text-muted-foreground">{COOKED_EXPLAINER}</p>
        <CompareMetricsGrid primary={primary} secondary={secondary} />
      </div>

      {bothHaveBreakdown && (
        <div className="mt-6 space-y-2.5">
          <h3 className="font-display text-base font-bold tracking-[-0.01em]">
            Security sub-pillars (points contributed to 0–100 penalty)
          </h3>
          <CompareSubpillarsGrid
            primaryName={primary.company.name}
            secondaryName={secondary.company.name}
            primaryBreakdown={primarySecBreakdown}
            secondaryBreakdown={secondarySecBreakdown}
          />
        </div>
      )}
    </section>
  );
}
