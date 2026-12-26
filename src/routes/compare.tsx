import { useSiteOrigin } from "@/hooks/use-site-origin";
import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import {
  ArrowLeft,
  ArrowLeftRight,
  Check,
  Code2,
  Download,
  ExternalLink,
  Image as ImageIcon,
  Link2,
  Search,
} from "lucide-react";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { CompanyLogo } from "@/components/company-logo";
import { CompareMetricsGrid, CompareSubpillarsGrid } from "@/components/compare-breakdown";
import { LevelArtwork } from "@/components/level-artwork";
import { ThemeToggle } from "@/components/theme-toggle";
import { compareFailed, compareHeaders, getComparePageData } from "@/lib/compare-page.functions";
import { displayScore, isPercentile, reportWarning } from "@/lib/score-display";
import {
  buildComparePageHead,
  COMPARE_PRESETS,
  compareDeltaHeadline,
  comparePagePath,
} from "@/lib/compare-seo";
import { companyPagePath } from "@/lib/company-seo";
import { COOKED_EXPLAINER, cookedLevel, heat } from "@/lib/levels";
import { assessReviewPending, assessThinEvidence, THIN_EVIDENCE_TAG } from "@/lib/review-pending";
import type { BoomerResult } from "@/lib/scoring";
import { sanitizeText } from "@/lib/safe-text";
import { buildCompareCardSvg } from "@/lib/share-card";
import { normalizePublicDomain } from "@/lib/trust-policy";

function parseSearchDomain(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  return normalizePublicDomain(value) ?? undefined;
}

export const Route = createFileRoute("/compare")({
  staticData: { sitemap: true },
  validateSearch: (search: Record<string, unknown>): { a?: string; b?: string } => {
    const a = parseSearchDomain(search["a"]);
    const b = parseSearchDomain(search["b"]);
    return {
      ...(a ? { a } : {}),
      ...(b ? { b } : {}),
    };
  },
  loaderDeps: ({ search }) => ({ a: search.a, b: search.b }),
  loader: async ({ deps }) => await getComparePageData({ data: { a: deps.a, b: deps.b } }),
  headers: ({ loaderData }) => compareHeaders(loaderData),
  head: ({ loaderData }) => {
    const resultA = loaderData?.lookupA?.ok ? loaderData.lookupA.result : null;
    const resultB = loaderData?.lookupB?.ok ? loaderData.lookupB.result : null;
    const seo = buildComparePageHead(
      loaderData?.domainA ?? null,
      loaderData?.domainB ?? null,
      resultA,
      resultB,
    );
    return {
      meta: seo.meta,
      links: seo.links,
    };
  },
  component: ComparePage,
});

function CompareTopHeader() {
  return (
    <header className="paper-nav-bar sticky top-0 z-40 pt-[env(safe-area-inset-top)] backdrop-blur-md">
      <div className="mx-auto flex max-w-5xl items-center justify-between gap-2 px-3 py-2 sm:px-4">
        <div className="flex items-center gap-3">
          <Link
            to="/"
            className="inline-flex items-center gap-2 rounded-xs py-0.5 font-display text-lg font-extrabold tracking-[-0.02em] text-foreground transition hover:text-ember"
          >
            <img
              src="/favicon.svg"
              alt=""
              width={24}
              height={24}
              className="size-6 shrink-0 rounded-md"
            />
            <span>
              Boomer <span className="text-ember">Index</span>
            </span>
          </Link>
          <Link
            to="/"
            className="hidden items-center gap-1 rounded-xs px-2 py-1 text-xs font-medium text-muted-foreground transition hover:text-foreground sm:inline-flex"
          >
            <ArrowLeft className="size-3.5" aria-hidden="true" />
            All rankings
          </Link>
          <Link
            to="/docs"
            className="hidden items-center gap-1 rounded-xs px-2 py-1 text-xs font-medium text-muted-foreground transition hover:text-foreground sm:inline-flex"
          >
            <Code2 className="size-3.5" aria-hidden="true" />
            API Docs
          </Link>
        </div>
        <ThemeToggle />
      </div>
    </header>
  );
}

function ComparePickerHero({
  domainA,
  domainB,
  onNavigatePair,
}: {
  domainA: string | null;
  domainB: string | null;
  onNavigatePair: (nextA: string, nextB: string) => void;
}) {
  const baseA = domainA ?? COMPARE_PRESETS[0]!.a;
  const baseB = domainB ?? COMPARE_PRESETS[0]!.b;
  const [draftA, setDraftA] = useState<{ base: string; value: string } | null>(null);
  const [draftB, setDraftB] = useState<{ base: string; value: string } | null>(null);
  const inputA = draftA && draftA.base === baseA ? draftA.value : baseA;
  const inputB = draftB && draftB.base === baseB ? draftB.value : baseB;

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    onNavigatePair(inputA, inputB);
  };

  const handleSwap = () => {
    setDraftA({ base: baseA, value: inputB });
    setDraftB({ base: baseB, value: inputA });
    onNavigatePair(inputB, inputA);
  };

  return (
    <section className="paper-frontpage rounded-2xl p-5 sm:p-7">
      <p className="font-mono text-[10px] font-semibold uppercase tracking-[0.12em] text-ember">
        Head-to-Head Risk Comparison
      </p>
      <h1 className="mt-1.5 font-display text-2xl font-bold tracking-tight sm:text-3xl">
        Compare Two Companies Side by Side
      </h1>
      <p className="mt-1 max-w-2xl text-sm text-muted-foreground">
        Compare AI-native work, release trends, verified Security posture, Email &amp; web hygiene,
        CVE fix turnaround, Deployment cadence, Reliability, and Agentic readiness using cached
        database reports (zero paid credits spent).
      </p>

      <div className="mt-4 flex flex-wrap gap-1.5">
        {COMPARE_PRESETS.map((preset) => {
          const active = domainA === preset.a && domainB === preset.b;
          return (
            <button
              key={preset.label}
              type="button"
              onClick={() => {
                setDraftA(null);
                setDraftB(null);
                onNavigatePair(preset.a, preset.b);
              }}
              className={`rounded-xs px-2.5 py-1 text-xs font-medium transition ${
                active
                  ? "paper-btn border-foreground/50 font-semibold text-foreground"
                  : "paper-btn text-muted-foreground hover:text-foreground"
              }`}
            >
              {preset.label}
            </button>
          );
        })}
      </div>

      <form
        onSubmit={handleSubmit}
        className="mt-5 grid gap-2.5 sm:grid-cols-[1fr_auto_1fr_auto] sm:items-end"
      >
        <label className="text-xs font-medium text-foreground">
          Company A domain
          <input
            type="text"
            inputMode="url"
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            value={inputA}
            onChange={(e) => setDraftA({ base: baseA, value: e.target.value })}
            placeholder="openai.com"
            className="paper-well mt-1 h-11 w-full rounded-sm px-3 font-mono text-sm text-foreground focus:border-foreground focus:outline-none"
          />
        </label>

        <button
          type="button"
          onClick={handleSwap}
          aria-label="Swap domains"
          className="paper-btn inline-flex h-11 items-center justify-center rounded-sm px-3 text-xs font-medium text-foreground transition"
        >
          <ArrowLeftRight className="size-4" aria-hidden="true" />
        </button>

        <label className="text-xs font-medium text-foreground">
          Company B domain
          <input
            type="text"
            inputMode="url"
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            value={inputB}
            onChange={(e) => setDraftB({ base: baseB, value: e.target.value })}
            placeholder="anthropic.com"
            className="paper-well mt-1 h-11 w-full rounded-sm px-3 font-mono text-sm text-foreground focus:border-foreground focus:outline-none"
          />
        </label>

        <button
          type="submit"
          className="paper-btn-ink inline-flex h-11 items-center justify-center gap-1.5 rounded-sm px-5 text-sm font-semibold transition"
        >
          <Search className="size-4" aria-hidden="true" />
          Compare
        </button>
      </form>
    </section>
  );
}

function ComparePageCompanyLinkCard({ company }: { company: BoomerResult }) {
  const level = !company.incomplete && company.score !== null ? cookedLevel(company.score) : null;
  const warning = reportWarning(company, assessReviewPending(company).pending);
  const thinEvidence = assessThinEvidence(company);
  return (
    <Link
      to={companyPagePath(company.company.domain)}
      className="paper-clipping flex min-w-0 items-center justify-between gap-3 rounded-sm p-4 transition hover:border-ember"
    >
      <div className="flex min-w-0 items-center gap-3">
        <CompanyLogo src={company.company.logo} name={company.company.name} size="lg" />
        <div className="min-w-0">
          <h2 className="truncate font-display text-lg font-bold tracking-[-0.015em]">
            {sanitizeText(company.company.name, 120)}
          </h2>
          <p className="truncate font-mono text-xs text-muted-foreground">
            {sanitizeText(company.company.domain, 253)}
            {company.industry ? ` · ${sanitizeText(company.industry, 100)}` : ""}
          </p>
        </div>
      </div>
      {level && company.score !== null ? (
        <div className="flex shrink-0 items-center gap-2.5">
          {!warning && (
            <LevelArtwork level={level} size="xs" eager className="hidden sm:inline-flex" />
          )}
          <div className="text-right">
            <span
              className="block font-mono text-3xl font-bold leading-none tabular-nums"
              style={{ color: heat(company.score) }}
            >
              {displayScore(company, true)}
              <span className="sr-only">{isPercentile(company) ? " cooked" : " raw points"}</span>
            </span>
            <span className="mt-1 block text-xs text-muted-foreground">
              {warning ? (
                <span className="font-medium text-warning-foreground">{warning}</span>
              ) : (
                `${level.emoji} ${level.name}`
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
        <span className="rounded-full bg-muted px-2.5 py-1 text-xs font-semibold text-muted-foreground">
          Incomplete
        </span>
      )}
    </Link>
  );
}

function CompareVerifiedSection({
  resultA,
  resultB,
  shareUrl,
  cardUrl,
}: {
  resultA: BoomerResult;
  resultB: BoomerResult;
  shareUrl: string;
  cardUrl: string;
}) {
  const [copiedId, setCopiedId] = useState<"link" | "card" | null>(null);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (timerRef.current) clearTimeout(timerRef.current);
    };
  }, []);

  const copyText = async (id: "link" | "card", text: string) => {
    try {
      await navigator.clipboard?.writeText(text);
      setCopiedId(id);
      if (timerRef.current) clearTimeout(timerRef.current);
      timerRef.current = setTimeout(() => setCopiedId(null), 2000);
    } catch {
      /* clipboard unavailable */
    }
  };

  const downloadCompareSvg = async () => {
    const art = await import("@/lib/level-art-data").then(
      (mod) => mod.LEVEL_ART.light,
      () => undefined,
    );
    const svg = buildCompareCardSvg(resultA, resultB, { art });
    const blob = new Blob([svg], { type: "image/svg+xml;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = `${resultA.company.domain}-vs-${resultB.company.domain}.svg`;
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const secBreakdownA = resultA.metrics.find((m) => m.key === "security")?.breakdown ?? [];
  const secBreakdownB = resultB.metrics.find((m) => m.key === "security")?.breakdown ?? [];
  const bothHaveSecBreakdown = secBreakdownA.length > 0 && secBreakdownB.length > 0;

  return (
    <section className="paper-sheet space-y-6 rounded-sm p-5 sm:p-7">
      <div className="flex flex-col gap-3 border-b border-border pb-4 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between">
        <div>
          <p className="font-mono text-[10px] font-semibold uppercase tracking-[0.12em] text-ember">
            Saved reports
          </p>
          <p className="mt-0.5 text-base font-semibold text-foreground">
            {sanitizeText(compareDeltaHeadline(resultA, resultB), 300)}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => void copyText("link", shareUrl)}
            className="paper-btn inline-flex min-h-9 items-center gap-1.5 rounded-sm px-3 py-1.5 text-xs font-semibold text-foreground transition"
          >
            {copiedId === "link" ? (
              <Check className="size-3.5 text-fresh" aria-hidden="true" />
            ) : (
              <Link2 className="size-3.5" aria-hidden="true" />
            )}
            {copiedId === "link" ? "Copied VS Link" : "Copy VS Link"}
          </button>
          <button
            type="button"
            onClick={() => void copyText("card", cardUrl)}
            className="paper-btn inline-flex min-h-9 items-center gap-1.5 rounded-sm px-3 py-1.5 text-xs font-semibold text-foreground transition"
          >
            {copiedId === "card" ? (
              <Check className="size-3.5 text-fresh" aria-hidden="true" />
            ) : (
              <ImageIcon className="size-3.5" aria-hidden="true" />
            )}
            {copiedId === "card" ? "Copied Card URL" : "Copy VS Card URL"}
          </button>
          <button
            type="button"
            onClick={() => void downloadCompareSvg()}
            className="paper-btn inline-flex min-h-9 items-center gap-1.5 rounded-sm px-3 py-1.5 text-xs font-semibold text-foreground transition"
          >
            <Download className="size-3.5" aria-hidden="true" />
            Download VS SVG
          </button>
        </div>
      </div>

      <div className="grid gap-3 sm:grid-cols-2">
        <ComparePageCompanyLinkCard company={resultA} />
        <ComparePageCompanyLinkCard company={resultB} />
      </div>

      <div className="space-y-3">
        <h2 className="font-display text-lg font-bold tracking-[-0.015em]">
          8-metric breakdown (lower = fresher)
        </h2>
        <p className="text-sm text-muted-foreground">{COOKED_EXPLAINER}</p>
        <CompareMetricsGrid primary={resultA} secondary={resultB} />
      </div>

      {bothHaveSecBreakdown && (
        <div className="space-y-2.5">
          <h2 className="font-display text-lg font-bold tracking-[-0.015em]">
            Security sub-pillars (0–100 penalty breakdown)
          </h2>
          <CompareSubpillarsGrid
            primaryName={resultA.company.name}
            secondaryName={resultB.company.name}
            primaryBreakdown={secBreakdownA}
            secondaryBreakdown={secBreakdownB}
          />
        </div>
      )}
    </section>
  );
}

function CompareUnscoredFallback({
  domainA,
  domainB,
  resultA,
  resultB,
}: {
  domainA: string | null;
  domainB: string | null;
  resultA: BoomerResult | null;
  resultB: BoomerResult | null;
}) {
  return (
    <section className="grid gap-4 sm:grid-cols-2">
      {[
        { domain: domainA, result: resultA },
        { domain: domainB, result: resultB },
      ].map(
        ({ domain, result }) =>
          domain && (
            <div key={domain} className="paper-sheet rounded-sm p-5 text-left">
              <p className="font-mono text-xs text-muted-foreground">{domain}</p>
              {result ? (
                <div className="mt-2 space-y-2">
                  <p className="font-display text-xl font-bold tracking-[-0.015em]">
                    {sanitizeText(result.company.name, 120)}:{" "}
                    {result.score !== null && !result.incomplete
                      ? [
                          displayScore(result),
                          reportWarning(result, assessReviewPending(result).pending),
                        ]
                          .filter(Boolean)
                          .join(" · ")
                      : "Incomplete"}
                  </p>
                  <Link
                    to={companyPagePath(domain)}
                    className="inline-flex items-center gap-1 text-xs font-semibold text-ember hover:underline"
                  >
                    View full report <ExternalLink className="size-3" aria-hidden="true" />
                  </Link>
                </div>
              ) : (
                <div className="mt-2 space-y-3">
                  <p className="text-sm font-medium text-foreground">Not scored yet</p>
                  <p className="text-xs text-muted-foreground">
                    This compare page is strictly database-only and never spends paid research
                    credits automatically.
                  </p>
                  <Link
                    to="/"
                    search={{ company: domain }}
                    className="inline-flex min-h-9 items-center gap-1.5 rounded-lg bg-primary px-3.5 py-1.5 text-xs font-semibold text-primary-foreground transition hover:bg-ember"
                  >
                    <Search className="size-3.5" aria-hidden="true" />
                    Research {domain} live
                  </Link>
                </div>
              )}
            </div>
          ),
      )}
    </section>
  );
}

function ComparePage() {
  const data = Route.useLoaderData();
  const navigate = useNavigate();

  const resultA = data.lookupA?.ok ? data.lookupA.result : null;
  const resultB = data.lookupB?.ok ? data.lookupB.result : null;
  const hasBothDomains = Boolean(data.domainA && data.domainB);
  const bothCached = Boolean(resultA && resultB);

  const origin = useSiteOrigin();
  const activeA = data.domainA ?? COMPARE_PRESETS[0]!.a;
  const activeB = data.domainB ?? COMPARE_PRESETS[0]!.b;
  const shareUrl = `${origin}${comparePagePath(activeA, activeB)}`;
  const cardUrl = buildComparePageHead(activeA, activeB, resultA, resultB, origin).imageUrl ?? "";

  const navigatePair = (nextA: string, nextB: string) => {
    const cleanA = normalizePublicDomain(nextA);
    const cleanB = normalizePublicDomain(nextB);
    void navigate({
      to: "/compare",
      search: {
        ...(cleanA ? { a: cleanA } : {}),
        ...(cleanB ? { b: cleanB } : {}),
      },
    });
  };

  return (
    <div className="min-h-screen bg-background text-foreground">
      <CompareTopHeader />

      <main className="mx-auto max-w-5xl space-y-6 px-4 py-8 sm:px-6 sm:py-10">
        <ComparePickerHero
          domainA={data.domainA}
          domainB={data.domainB}
          onNavigatePair={navigatePair}
        />

        {compareFailed(data) ? (
          <section role="alert" className="paper-sheet space-y-3 rounded-sm p-6 text-center">
            <h2 className="font-semibold">Comparison temporarily unavailable</h2>
            <p>We couldn't load both saved reports. Try again shortly.</p>
            <a
              href={comparePagePath(data.domainA ?? "", data.domainB ?? "")}
              className="inline-block font-semibold underline"
            >
              Retry comparison
            </a>
          </section>
        ) : !hasBothDomains ? (
          <section className="paper-sheet rounded-sm p-6 text-center">
            <p className="text-sm text-muted-foreground">
              Pick a rivalry preset above or enter two public company domains to view their cached
              side-by-side Boomer Index breakdown and shareable VS card.
            </p>
          </section>
        ) : bothCached && resultA && resultB ? (
          <CompareVerifiedSection
            resultA={resultA}
            resultB={resultB}
            shareUrl={shareUrl}
            cardUrl={cardUrl}
          />
        ) : (
          <CompareUnscoredFallback
            domainA={data.domainA}
            domainB={data.domainB}
            resultA={resultA}
            resultB={resultB}
          />
        )}
      </main>
    </div>
  );
}
