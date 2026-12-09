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
import { ThemeToggle } from "@/components/theme-toggle";
import { getComparePageData } from "@/lib/compare-page.functions";
import {
  buildComparePageHead,
  COMPARE_PRESETS,
  compareDeltaHeadline,
  comparePagePath,
} from "@/lib/compare-seo";
import { companyPagePath } from "@/lib/company-seo";
import { cookedLevel, heat } from "@/lib/levels";
import type { MetricKey } from "@/lib/scoring";
import { buildCompareCardSvg } from "@/lib/share-card";
import { normalizePublicDomain } from "@/lib/trust-policy";

const METRIC_ORDER: readonly MetricKey[] = [
  "security",
  "hygiene",
  "vulnerabilities",
  "deployment",
  "reliability",
  "agentic",
];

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

function ComparePage() {
  const data = Route.useLoaderData();
  const navigate = useNavigate();

  const [inputA, setInputA] = useState(data.domainA ?? COMPARE_PRESETS[0]!.a);
  const [inputB, setInputB] = useState(data.domainB ?? COMPARE_PRESETS[0]!.b);
  const [copiedId, setCopiedId] = useState<"link" | "card" | null>(null);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    if (data.domainA) setInputA(data.domainA);
    if (data.domainB) setInputB(data.domainB);
  }, [data.domainA, data.domainB]);

  useEffect(() => {
    return () => {
      if (timerRef.current) clearTimeout(timerRef.current);
    };
  }, []);

  const resultA = data.lookupA?.ok ? data.lookupA.result : null;
  const resultB = data.lookupB?.ok ? data.lookupB.result : null;
  const hasBothDomains = Boolean(data.domainA && data.domainB);
  const bothCached = Boolean(resultA && resultB);

  const origin =
    typeof window !== "undefined"
      ? window.location.origin.replace(/\/+$/, "")
      : "https://boomerindex.com";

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

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    navigatePair(inputA, inputB);
  };

  const handleSwap = () => {
    const nextA = inputB;
    const nextB = inputA;
    setInputA(nextA);
    setInputB(nextB);
    navigatePair(nextA, nextB);
  };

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

  const downloadCompareSvg = () => {
    if (!resultA || !resultB) return;
    const svg = buildCompareCardSvg(resultA, resultB);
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

  const activeA = data.domainA ?? COMPARE_PRESETS[0]!.a;
  const activeB = data.domainB ?? COMPARE_PRESETS[0]!.b;
  const shareUrl = `${origin}${comparePagePath(activeA, activeB)}`;
  const cardUrl = `${origin}/api/public/compare-card?a=${encodeURIComponent(activeA)}&b=${encodeURIComponent(activeB)}`;

  const secBreakdownA = resultA?.metrics.find((m) => m.key === "security")?.breakdown ?? [];
  const secBreakdownB = resultB?.metrics.find((m) => m.key === "security")?.breakdown ?? [];
  const bothHaveSecBreakdown = secBreakdownA.length > 0 && secBreakdownB.length > 0;

  return (
    <div className="min-h-screen bg-background text-foreground">
      <header className="sticky top-0 z-40 px-2.5 pt-[calc(0.55rem+env(safe-area-inset-top))] pb-1 sm:px-4">
        <div className="jog-nav-pill mx-auto flex max-w-5xl items-center justify-between gap-2 rounded-2xl px-3 py-2 backdrop-blur-md sm:px-4">
          <div className="flex items-center gap-3">
            <Link
              to="/"
              className="inline-flex items-center gap-2 rounded-lg py-0.5 font-display text-base font-medium tracking-tight text-foreground transition hover:text-ember"
            >
              <img src="/favicon.svg" alt="" width={20} height={20} className="size-5" />
              <span>
                Boomer <span className="text-ember">Index</span>
              </span>
            </Link>
            <Link
              to="/"
              className="hidden items-center gap-1 rounded-lg px-2 py-1 text-xs font-medium text-muted-foreground transition hover:bg-secondary/60 hover:text-foreground sm:inline-flex"
            >
              <ArrowLeft className="size-3.5" aria-hidden="true" />
              All rankings
            </Link>
            <Link
              to="/docs"
              className="hidden items-center gap-1 rounded-lg px-2 py-1 text-xs font-medium text-muted-foreground transition hover:bg-secondary/60 hover:text-foreground sm:inline-flex"
            >
              <Code2 className="size-3.5" aria-hidden="true" />
              API Docs
            </Link>
          </div>
          <ThemeToggle />
        </div>
      </header>

      <main className="mx-auto max-w-5xl space-y-6 px-4 py-8 sm:px-6 sm:py-10">
        <section className="jog-hero-stage rounded-3xl p-5 sm:p-7">
          <p className="font-mono text-xs font-semibold uppercase tracking-widest text-ember">
            Head-to-Head Risk Comparison
          </p>
          <h1 className="mt-1.5 font-display text-2xl font-medium tracking-[-0.02em] sm:text-3xl">
            Compare Two Companies Side by Side
          </h1>
          <p className="mt-1 max-w-2xl text-sm text-muted-foreground">
            Compare verified Security posture, Email &amp; web hygiene, CVE fix turnaround,
            Deployment cadence, Reliability, and Agentic readiness using cached database reports
            (zero paid credits spent).
          </p>

          <div className="mt-4 flex flex-wrap gap-1.5">
            {COMPARE_PRESETS.map((preset) => {
              const active = data.domainA === preset.a && data.domainB === preset.b;
              return (
                <button
                  key={preset.label}
                  type="button"
                  onClick={() => {
                    setInputA(preset.a);
                    setInputB(preset.b);
                    navigatePair(preset.a, preset.b);
                  }}
                  className={`rounded-lg border px-2.5 py-1 text-xs font-medium transition ${
                    active
                      ? "border-ember bg-ember/10 text-foreground"
                      : "border-border bg-background text-muted-foreground hover:border-foreground/30 hover:text-foreground"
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
                onChange={(e) => setInputA(e.target.value)}
                placeholder="openai.com"
                className="mt-1 h-11 w-full rounded-lg border border-input bg-background px-3 font-mono text-sm text-foreground focus:border-ember focus:outline-none"
              />
            </label>

            <button
              type="button"
              onClick={handleSwap}
              aria-label="Swap domains"
              className="inline-flex h-11 items-center justify-center rounded-lg border border-border bg-background px-3 text-xs font-medium text-foreground transition hover:bg-muted"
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
                onChange={(e) => setInputB(e.target.value)}
                placeholder="anthropic.com"
                className="mt-1 h-11 w-full rounded-lg border border-input bg-background px-3 font-mono text-sm text-foreground focus:border-ember focus:outline-none"
              />
            </label>

            <button
              type="submit"
              className="inline-flex h-11 items-center justify-center gap-1.5 rounded-lg bg-primary px-5 text-sm font-semibold text-primary-foreground transition hover:bg-ember"
            >
              <Search className="size-4" aria-hidden="true" />
              Compare
            </button>
          </form>
        </section>

        {!hasBothDomains ? (
          <section className="rounded-2xl border border-border bg-card p-6 text-center">
            <p className="text-sm text-muted-foreground">
              Pick a rivalry preset above or enter two public company domains to view their cached
              side-by-side Boomer Index breakdown and shareable VS card.
            </p>
          </section>
        ) : bothCached && resultA && resultB ? (
          <section className="jog-card space-y-6 rounded-3xl p-5 sm:p-7">
            <div className="flex flex-col gap-3 border-b border-border pb-4 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between">
              <div>
                <p className="font-mono text-[11px] uppercase tracking-wider text-muted-foreground">
                  Verified cached comparison
                </p>
                <p className="mt-0.5 text-base font-semibold text-foreground">
                  {compareDeltaHeadline(resultA, resultB)}
                </p>
              </div>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => void copyText("link", shareUrl)}
                  className="inline-flex min-h-9 items-center gap-1.5 rounded-lg border border-border bg-background px-3 py-1.5 text-xs font-semibold text-foreground transition hover:bg-muted"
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
                  className="inline-flex min-h-9 items-center gap-1.5 rounded-lg border border-border bg-background px-3 py-1.5 text-xs font-semibold text-foreground transition hover:bg-muted"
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
                  onClick={downloadCompareSvg}
                  className="inline-flex min-h-9 items-center gap-1.5 rounded-lg border border-border bg-background px-3 py-1.5 text-xs font-semibold text-foreground transition hover:bg-muted"
                >
                  <Download className="size-3.5" aria-hidden="true" />
                  Download VS SVG
                </button>
              </div>
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
              {[resultA, resultB].map((company) => {
                const level =
                  !company.incomplete && company.score !== null ? cookedLevel(company.score) : null;
                return (
                  <Link
                    key={company.company.domain}
                    to={companyPagePath(company.company.domain)}
                    className="flex items-center justify-between gap-3 rounded-xl border border-border bg-background/70 p-4 transition hover:border-ember"
                  >
                    <div className="flex min-w-0 items-center gap-3">
                      <CompanyLogo
                        src={company.company.logo}
                        name={company.company.name}
                        size="lg"
                      />
                      <div className="min-w-0">
                        <h2 className="truncate font-display text-lg font-medium tracking-[-0.015em]">
                          {company.company.name}
                        </h2>
                        <p className="truncate font-mono text-xs text-muted-foreground">
                          {company.company.domain}
                          {company.industry ? ` · ${company.industry}` : ""}
                        </p>
                      </div>
                    </div>
                    {level && company.score !== null ? (
                      <div className="shrink-0 text-right">
                        <span
                          className="block font-mono text-3xl font-bold leading-none tabular-nums"
                          style={{ color: heat(company.score) }}
                        >
                          {company.score}
                        </span>
                        <span className="mt-1 block text-xs text-muted-foreground">
                          {level.emoji} {level.name}
                        </span>
                      </div>
                    ) : (
                      <span className="rounded-full bg-muted px-2.5 py-1 text-xs font-semibold text-muted-foreground">
                        Incomplete
                      </span>
                    )}
                  </Link>
                );
              })}
            </div>

            <div className="space-y-3">
              <h2 className="font-display text-lg font-medium tracking-[-0.015em]">
                6-pillar breakdown (lower = fresher)
              </h2>
              {METRIC_ORDER.map((key) => {
                const left = resultA.metrics.find((m) => m.key === key);
                const right = resultB.metrics.find((m) => m.key === key);
                if (!left && !right) return null;
                const label = left?.name ?? right?.name ?? key;
                const lScore = left && !left.noData ? left.score : null;
                const rScore = right && !right.noData ? right.score : null;
                const delta = lScore !== null && rScore !== null ? lScore - rScore : null;
                return (
                  <div key={key} className="rounded-xl border border-border bg-background/50 p-3.5">
                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                      <span className="font-semibold text-foreground">{label}</span>
                      {delta !== null && (
                        <span className="font-mono text-muted-foreground">
                          {delta === 0
                            ? "Tied"
                            : delta < 0
                              ? `${resultA.company.name} ${Math.abs(delta)} pts fresher`
                              : `${resultB.company.name} ${delta} pts fresher`}
                        </span>
                      )}
                    </div>
                    <div className="mt-2.5 grid gap-3 sm:grid-cols-2">
                      {[
                        { company: resultA, score: lScore },
                        { company: resultB, score: rScore },
                      ].map(({ company, score }) => (
                        <div key={company.company.domain} className="space-y-1">
                          <div className="flex items-baseline justify-between text-xs">
                            <span className="truncate text-muted-foreground">
                              {company.company.name}
                            </span>
                            <span
                              className="font-mono font-semibold tabular-nums"
                              style={score !== null ? { color: heat(score) } : undefined}
                            >
                              {score !== null ? score : "No data"}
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
                      ))}
                    </div>
                  </div>
                );
              })}
            </div>

            {bothHaveSecBreakdown && (
              <div className="space-y-2.5">
                <h2 className="font-display text-lg font-medium tracking-[-0.015em]">
                  Security sub-pillars (0–100 penalty breakdown)
                </h2>
                <div className="grid gap-2.5 sm:grid-cols-2">
                  {secBreakdownA.map((item, idx) => {
                    const other = secBreakdownB[idx];
                    if (!other) return null;
                    return (
                      <div
                        key={item.label}
                        className="rounded-xl border border-border bg-background/50 p-3 text-xs"
                      >
                        <p className="font-semibold text-foreground">
                          {item.label}{" "}
                          <span className="font-mono text-muted-foreground">
                            (max {item.maxPoints})
                          </span>
                        </p>
                        <div className="mt-2 space-y-1">
                          <div className="flex items-baseline justify-between gap-2">
                            <span className="truncate text-muted-foreground">
                              {resultA.company.name}
                            </span>
                            <span className="font-mono font-semibold tabular-nums">
                              {item.points}/{item.maxPoints}
                            </span>
                          </div>
                          <div className="flex items-baseline justify-between gap-2">
                            <span className="truncate text-muted-foreground">
                              {resultB.company.name}
                            </span>
                            <span className="font-mono font-semibold tabular-nums">
                              {other.points}/{other.maxPoints}
                            </span>
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}
          </section>
        ) : (
          <section className="grid gap-4 sm:grid-cols-2">
            {[
              { domain: data.domainA, result: resultA },
              { domain: data.domainB, result: resultB },
            ].map(
              ({ domain, result }) =>
                domain && (
                  <div key={domain} className="jog-card rounded-2xl p-5 text-left">
                    <p className="font-mono text-xs text-muted-foreground">{domain}</p>
                    {result ? (
                      <div className="mt-2 space-y-2">
                        <p className="font-display text-xl font-medium tracking-[-0.015em]">
                          {result.company.name}:{" "}
                          {result.score !== null && !result.incomplete
                            ? `${result.score}/100`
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
        )}
      </main>
    </div>
  );
}
