import { useMutation } from "@tanstack/react-query";
import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import {
  ArrowLeft,
  ArrowLeftRight,
  Check,
  Code2,
  Copy,
  ExternalLink,
  Globe,
  Loader2,
  Network,
  Search,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { ResultView } from "@/components/result-view";
import { ThemeToggle } from "@/components/theme-toggle";
import { getCompanyPageData } from "@/lib/company-page.functions";
import { buildCompanyPageHead, serializeJsonLd } from "@/lib/company-seo";
import { checkDomainHygiene } from "@/lib/hygiene.functions";
import { heat } from "@/lib/levels";

export const Route = createFileRoute("/company/$domain")({
  staticData: { sitemap: true },
  loader: async ({ params }) => await getCompanyPageData({ data: { domain: params.domain } }),
  head: ({ loaderData, params }) => {
    const domain = loaderData?.domain ?? params.domain;
    const result = loaderData?.lookup.ok ? loaderData.lookup.result : null;
    const seo = buildCompanyPageHead(domain, result);
    return {
      meta: seo.meta,
      links: seo.links,
    };
  },
  component: CompanyReportPage,
});

function CompanyReportPage() {
  const data = Route.useLoaderData();
  const navigate = useNavigate();
  const runHygieneFn = useServerFn(checkDomainHygiene);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (timerRef.current) clearTimeout(timerRef.current);
    };
  }, []);

  const hygieneMutation = useMutation({
    mutationFn: () => runHygieneFn({ data: { domain: data.domain } }),
  });

  const copyFix = async (id: string, text: string) => {
    try {
      await navigator.clipboard?.writeText(text);
      setCopiedId(id);
      if (timerRef.current) clearTimeout(timerRef.current);
      timerRef.current = setTimeout(() => setCopiedId(null), 2000);
    } catch {
      /* clipboard unavailable */
    }
  };

  const result = data.lookup.ok ? data.lookup.result : null;
  const seo = buildCompanyPageHead(data.domain, result);
  const hygieneAudit = hygieneMutation.data?.ok ? hygieneMutation.data.audit : null;
  const hygieneError =
    hygieneMutation.data && !hygieneMutation.data.ok
      ? hygieneMutation.data.message
      : hygieneMutation.isError
        ? "Could not complete live hygiene check right now."
        : null;

  return (
    <div className="min-h-screen bg-background text-foreground">
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: serializeJsonLd(seo.jsonLd) }}
      />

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
          </div>

          <div className="flex items-center gap-2">
            <Link
              to="/compare"
              search={{ a: data.domain }}
              className="hidden items-center gap-1 rounded-full border border-border bg-card/90 px-2.5 py-1 font-mono text-[11px] text-muted-foreground hover:border-foreground/30 hover:text-foreground sm:inline-flex"
            >
              <ArrowLeftRight className="size-3" aria-hidden="true" />
              Compare
            </Link>
            <a
              href={`/api/public/v1/score?domain=${encodeURIComponent(data.domain)}`}
              target="_blank"
              rel="noopener noreferrer"
              className="hidden items-center gap-1 rounded-full border border-border bg-card/90 px-2.5 py-1 font-mono text-[11px] text-muted-foreground hover:border-foreground/30 hover:text-foreground sm:inline-flex"
            >
              <Code2 className="size-3" aria-hidden="true" />
              JSON
            </a>
            <a
              href={`/api/public/badge?domain=${encodeURIComponent(data.domain)}`}
              target="_blank"
              rel="noopener noreferrer"
              className="hidden items-center gap-1 rounded-full border border-border bg-card/90 px-2.5 py-1 font-mono text-[11px] text-muted-foreground hover:border-foreground/30 hover:text-foreground sm:inline-flex"
            >
              Badge
            </a>
            <ThemeToggle />
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-5xl px-4 py-8 sm:px-6 sm:py-10">
        {data.lookup.ok ? (
          <div className="space-y-8">
            <ResultView
              r={data.lookup.result}
              loading={false}
              onSelect={(domain) => void navigate({ to: "/company/$domain", params: { domain } })}
              onCompare={() =>
                void navigate({
                  to: "/compare",
                  search: { a: data.domain },
                })
              }
              onAddToStack={(domain) =>
                void navigate({
                  to: "/",
                  search: { stack: domain },
                  hash: "developers",
                })
              }
              onRefreshStale={(domain) =>
                void navigate({
                  to: "/",
                  search: { company: domain },
                })
              }
              onClear={() => void navigate({ to: "/" })}
            />

            {data.blastRadius && data.blastRadius.totalAffected > 0 && (
              <section
                aria-labelledby="hub-blast-radius-title"
                className="jog-card rounded-2xl p-5"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <p className="inline-flex items-center gap-1.5 font-mono text-xs font-semibold uppercase tracking-wider text-ember">
                      <Network className="size-3.5" aria-hidden="true" /> Supply-Chain Hub Exposure
                    </p>
                    <h2
                      id="hub-blast-radius-title"
                      className="mt-1 font-display text-xl font-medium tracking-[-0.015em]"
                    >
                      {data.blastRadius.totalAffected} downstream companies rely on{" "}
                      {data.blastRadius.root.name}
                    </h2>
                  </div>
                  <span className="rounded-lg border border-border bg-background px-2.5 py-1 font-mono text-xs text-muted-foreground">
                    Hop 1:{" "}
                    <strong className="text-foreground">{data.blastRadius.directCount}</strong> ·
                    Hop 2+:{" "}
                    <strong className="text-foreground">{data.blastRadius.transitiveCount}</strong>
                  </span>
                </div>
                <div className="mt-4 grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
                  {data.blastRadius.hops
                    .flatMap((h) => h.companies.map((c) => ({ ...c, hop: h.hop })))
                    .slice(0, 12)
                    .map((dep) => (
                      <Link
                        key={dep.domain}
                        to="/company/$domain"
                        params={{ domain: dep.domain }}
                        className="flex items-center justify-between gap-2 rounded-lg border border-border bg-background/70 px-3 py-2 text-xs transition hover:border-ember"
                      >
                        <div className="min-w-0">
                          <p className="truncate font-semibold text-foreground">{dep.name}</p>
                          <p className="truncate font-mono text-[10px] text-muted-foreground">
                            Hop {dep.hop} · {dep.domain}
                          </p>
                        </div>
                        <span
                          className="shrink-0 font-mono text-xs font-bold tabular-nums"
                          style={{
                            color: typeof dep.score === "number" ? heat(dep.score) : undefined,
                          }}
                        >
                          {typeof dep.score === "number" ? dep.score : "—"}
                        </span>
                      </Link>
                    ))}
                </div>
              </section>
            )}
          </div>
        ) : (
          <div className="mx-auto max-w-2xl space-y-5">
            <div className="jog-card rounded-3xl p-6 text-center sm:p-8">
              <p className="font-mono text-xs font-semibold uppercase tracking-widest text-ember">
                Unscored Domain
              </p>
              <h1 className="mt-2 font-display text-2xl font-medium tracking-[-0.02em] sm:text-3xl">
                {data.domain}
              </h1>
              <p className="mt-2 text-sm text-muted-foreground">
                {data.lookup.message} Visiting this report page never triggers paid research
                automatically.
              </p>
              <div className="mt-6 flex flex-wrap justify-center gap-3">
                <button
                  type="button"
                  disabled={hygieneMutation.isPending}
                  onClick={() => hygieneMutation.mutate()}
                  className="inline-flex min-h-11 items-center gap-2 rounded-full border border-ember/45 bg-ember/10 px-5 py-2 text-sm font-medium text-foreground transition hover:border-ember hover:bg-ember/15 disabled:opacity-50"
                >
                  {hygieneMutation.isPending ? (
                    <Loader2 className="size-4 animate-spin text-ember" aria-hidden="true" />
                  ) : (
                    <Globe className="size-4 text-ember" aria-hidden="true" />
                  )}
                  Run free live DNS &amp; security.txt check
                </button>
                <Link
                  to="/"
                  search={{ company: data.domain }}
                  className="inline-flex min-h-11 items-center gap-2 rounded-lg bg-primary px-5 py-2.5 text-sm font-semibold text-primary-foreground transition hover:bg-ember"
                >
                  <Search className="size-4" aria-hidden="true" />
                  Research {data.domain} live
                </Link>
                <Link
                  to="/"
                  className="inline-flex min-h-11 items-center gap-1.5 rounded-lg border border-border bg-background px-4 py-2.5 text-sm font-medium text-foreground transition hover:bg-muted"
                >
                  Back to leaderboard
                  <ExternalLink className="size-3.5" aria-hidden="true" />
                </Link>
              </div>

              {hygieneError && (
                <p role="alert" className="mt-4 text-xs text-cooked">
                  {hygieneError}
                </p>
              )}
            </div>

            {hygieneAudit && (
              <section
                aria-label="Free passive hygiene results"
                className="space-y-4 rounded-2xl border border-border bg-card p-5 text-left sm:p-6"
              >
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border pb-3">
                  <div>
                    <p className="font-mono text-xs font-semibold uppercase tracking-wider text-ember">
                      Free Passive Hygiene Check (Zero Paid Credits)
                    </p>
                    <p className="mt-0.5 text-xs text-muted-foreground">
                      {hygieneAudit.metric.explanation}
                    </p>
                  </div>
                  <div className="shrink-0 font-mono text-2xl font-bold tabular-nums">
                    <span
                      style={{
                        color:
                          hygieneAudit.metric.score !== null
                            ? heat(hygieneAudit.metric.score)
                            : undefined,
                      }}
                    >
                      {hygieneAudit.metric.score !== null ? hygieneAudit.metric.score : "—"}
                    </span>
                    <span className="ml-0.5 text-xs text-muted-foreground">/100</span>
                  </div>
                </div>

                <div className="grid gap-3 sm:grid-cols-2">
                  {hygieneAudit.remediations.map((item) => {
                    const fixId = `company-hyg-${item.check}`;
                    return (
                      <div
                        key={item.check}
                        className="flex flex-col justify-between rounded-xl border border-border bg-background/60 p-3 text-xs"
                      >
                        <div>
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-mono font-bold text-foreground">
                              {item.check}
                            </span>
                            <span
                              className={`rounded-full px-2 py-0.5 font-mono text-[10px] font-semibold uppercase ${
                                item.status === "pass"
                                  ? "bg-fresh/15 text-fresh"
                                  : item.status === "warn"
                                    ? "bg-amber-500/15 text-amber-600 dark:text-amber-400"
                                    : item.status === "fail"
                                      ? "bg-cooked/15 text-cooked"
                                      : "bg-muted text-muted-foreground"
                              }`}
                            >
                              {item.status}
                              {item.pointsLost > 0 ? ` · +${item.pointsLost}` : ""}
                            </span>
                          </div>
                          <p className="mt-1 font-semibold text-foreground">{item.title}</p>
                          <p className="mt-0.5 text-muted-foreground">{item.recommendation}</p>
                        </div>

                        {item.snippet && (
                          <div className="mt-2.5 space-y-1">
                            <div className="flex justify-end">
                              <button
                                type="button"
                                onClick={() => void copyFix(fixId, item.snippet!)}
                                className="inline-flex items-center gap-1 font-mono text-[11px] font-medium text-ember hover:underline"
                              >
                                {copiedId === fixId ? (
                                  <Check className="size-3 text-fresh" aria-hidden="true" />
                                ) : (
                                  <Copy className="size-3" aria-hidden="true" />
                                )}
                                {copiedId === fixId ? "Copied" : "Copy fix"}
                              </button>
                            </div>
                            <pre className="overflow-x-auto rounded border border-border bg-card p-2 font-mono text-[10px] text-muted-foreground">
                              {item.snippet}
                            </pre>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              </section>
            )}
          </div>
        )}
      </main>
    </div>
  );
}
