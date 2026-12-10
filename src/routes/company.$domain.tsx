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
  ShieldCheck,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { ResultView } from "@/components/result-view";
import { ThemeToggle } from "@/components/theme-toggle";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { getCompanyPageData } from "@/lib/company-page.functions";
import { buildCompanyPageHead, serializeJsonLd } from "@/lib/company-seo";
import { heat } from "@/lib/levels";
import { checkDomainPublicSignals } from "@/lib/public-signals.functions";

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
  const runSignalsFn = useServerFn(checkDomainPublicSignals);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (timerRef.current) clearTimeout(timerRef.current);
    };
  }, []);

  const signalsMutation = useMutation({
    mutationFn: () => runSignalsFn({ data: { domain: data.domain } }),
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
  const signalsAudit = signalsMutation.data?.ok ? signalsMutation.data.audit : null;
  const hygieneAudit = signalsAudit?.hygiene ?? null;
  const signalsError =
    signalsMutation.data && !signalsMutation.data.ok
      ? signalsMutation.data.message
      : signalsMutation.isError
        ? "Could not complete live public signals check right now."
        : null;

  return (
    <div className="min-h-screen bg-background text-foreground">
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: serializeJsonLd(seo.jsonLd) }}
      />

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
          </div>

          <div className="flex items-center gap-2">
            <Link
              to="/compare"
              search={{ a: data.domain }}
              className="paper-btn hidden items-center gap-1 rounded-sm px-2.5 py-1 font-mono text-[11px] text-foreground transition sm:inline-flex"
            >
              <ArrowLeftRight className="size-3" aria-hidden="true" />
              Compare
            </Link>
            <a
              href={`/api/public/v1/score?domain=${encodeURIComponent(data.domain)}`}
              target="_blank"
              rel="noopener noreferrer"
              className="paper-btn hidden items-center gap-1 rounded-sm px-2.5 py-1 font-mono text-[11px] text-foreground transition sm:inline-flex"
            >
              <Code2 className="size-3" aria-hidden="true" />
              JSON
            </a>
            <a
              href={`/api/public/badge?domain=${encodeURIComponent(data.domain)}`}
              target="_blank"
              rel="noopener noreferrer"
              className="paper-btn hidden items-center gap-1 rounded-sm px-2.5 py-1 font-mono text-[11px] text-foreground transition sm:inline-flex"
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
            />

            {data.blastRadius && data.blastRadius.totalAffected > 0 && (
              <section
                aria-labelledby="hub-blast-radius-title"
                className="paper-sheet rounded-sm p-5"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <p className="inline-flex items-center gap-1.5 font-mono text-[10px] font-semibold uppercase tracking-[0.12em] text-ember">
                      <Network className="size-3.5" aria-hidden="true" /> Supply-Chain Hub Exposure
                    </p>
                    <h2
                      id="hub-blast-radius-title"
                      className="mt-1 font-display text-xl font-bold tracking-[-0.015em]"
                    >
                      {data.blastRadius.totalAffected} downstream companies rely on{" "}
                      {data.blastRadius.root.name}
                    </h2>
                  </div>
                  <span className="rounded-xs border border-border bg-background/70 px-2.5 py-1 font-mono text-xs text-muted-foreground">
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
                        className="paper-clipping flex items-center justify-between gap-2 rounded-xs px-3 py-2 text-xs transition hover:border-ember"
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
            <div className="paper-frontpage rounded-2xl p-6 text-center sm:p-8">
              <p className="font-mono text-[10px] font-semibold uppercase tracking-[0.14em] text-ember">
                Unscored Domain
              </p>
              <h1 className="mt-2 font-display text-2xl font-bold tracking-[-0.02em] sm:text-3xl">
                {data.domain}
              </h1>
              <p className="mt-2 text-sm text-muted-foreground">
                {data.lookup.message} Visiting this report page never triggers paid research
                automatically.
              </p>
              <div className="mt-6 flex flex-wrap justify-center gap-3">
                <button
                  type="button"
                  disabled={signalsMutation.isPending}
                  onClick={() => signalsMutation.mutate()}
                  className="paper-btn inline-flex min-h-11 items-center gap-2 rounded-sm border-ember/55 px-5 py-2 text-sm font-semibold text-foreground transition hover:border-ember disabled:opacity-50"
                >
                  {signalsMutation.isPending ? (
                    <Loader2 className="size-4 animate-spin text-ember" aria-hidden="true" />
                  ) : (
                    <Globe className="size-4 text-ember" aria-hidden="true" />
                  )}
                  Run free live public signals check
                </button>
                <Link
                  to="/"
                  search={{ company: data.domain }}
                  className="paper-btn-ink inline-flex min-h-11 items-center gap-2 rounded-sm px-5 py-2.5 text-sm font-semibold transition"
                >
                  <Search className="size-4" aria-hidden="true" />
                  Research {data.domain} live
                </Link>
                <Link
                  to="/"
                  className="paper-btn inline-flex min-h-11 items-center gap-1.5 rounded-sm px-4 py-2.5 text-sm font-medium text-foreground transition"
                >
                  Back to leaderboard
                  <ExternalLink className="size-3.5" aria-hidden="true" />
                </Link>
              </div>
              <p className="mt-2.5 font-mono text-[11px] text-muted-foreground">
                0 paid credits · live DoH DNS, security.txt, Is Agentic, Manufact, MCP Registry
                &amp; OpenAPI
              </p>

              {signalsError && (
                <Alert variant="destructive" className="mt-4 text-left">
                  <AlertDescription className="text-xs text-cooked">
                    {signalsError}
                  </AlertDescription>
                </Alert>
              )}
            </div>

            {hygieneAudit && signalsAudit && (
              <>
                <section
                  aria-label="Free passive hygiene results"
                  className="paper-sheet space-y-4 rounded-sm p-5 text-left sm:p-6"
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
                          className="paper-clipping flex flex-col justify-between rounded-xs p-3 text-xs"
                        >
                          <div>
                            <div className="flex items-center justify-between gap-2">
                              <span className="font-mono font-bold text-foreground">
                                {item.check}
                              </span>
                              <Badge
                                variant={
                                  item.status === "pass"
                                    ? "success-light"
                                    : item.status === "warn"
                                      ? "warning-light"
                                      : item.status === "fail"
                                        ? "destructive-light"
                                        : "secondary"
                                }
                                size="xs"
                                radius="full"
                                className="font-mono font-semibold uppercase"
                              >
                                {item.status}
                                {item.pointsLost > 0 ? ` · +${item.pointsLost}` : ""}
                              </Badge>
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

                <section
                  aria-label="Live agentic and ecosystem registries"
                  className="paper-sheet space-y-3 rounded-sm p-5 text-left sm:p-6"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border pb-3">
                    <div>
                      <p className="inline-flex items-center gap-1.5 font-mono text-xs font-semibold uppercase tracking-wider text-ember">
                        <ShieldCheck className="size-3.5" aria-hidden="true" /> Live Agentic &amp;
                        Ecosystem Registries ({signalsAudit.paidCreditsUsed} Paid Credits)
                      </p>
                      <p className="mt-0.5 text-xs text-muted-foreground">
                        {signalsAudit.agentic.metric.score !== null
                          ? signalsAudit.agentic.metric.explanation
                          : "No public registry entries found — Agentic readiness stays neutral (No data)."}
                      </p>
                    </div>
                    <div className="shrink-0 font-mono text-xl font-bold tabular-nums">
                      {signalsAudit.agentic.metric.score !== null ? (
                        <>
                          <span style={{ color: heat(signalsAudit.agentic.metric.score) }}>
                            {signalsAudit.agentic.metric.score}
                          </span>
                          <span className="ml-0.5 text-xs text-muted-foreground">/100</span>
                        </>
                      ) : (
                        <Badge variant="secondary" size="xs" className="font-mono">
                          Neutral
                        </Badge>
                      )}
                    </div>
                  </div>

                  {signalsAudit.agentic.metric.signals.length > 0 && (
                    <ul className="space-y-1.5 text-xs">
                      {signalsAudit.agentic.metric.signals.map((sig) => (
                        <li
                          key={`${sig.text}-${sig.sourceUrl}`}
                          className="paper-clipping flex flex-wrap items-center justify-between gap-2 rounded-xs px-3 py-2"
                        >
                          <span className="text-foreground">{sig.text}</span>
                          <a
                            href={sig.sourceUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1 font-mono text-[11px] font-medium text-ember hover:underline"
                          >
                            {sig.evidenceLabel ?? "Verify"}{" "}
                            <ExternalLink className="size-3" aria-hidden="true" />
                          </a>
                        </li>
                      ))}
                    </ul>
                  )}

                  <div className="flex flex-wrap items-center justify-between gap-2 pt-1 font-mono text-[11px] text-muted-foreground">
                    <span>
                      Checked {signalsAudit.liveSourcesChecked.length} live sources:{" "}
                      {signalsAudit.liveSourcesChecked.join(" · ")}
                    </span>
                    <span>{signalsAudit.liveSignalCount} live signals observed</span>
                  </div>
                </section>
              </>
            )}
          </div>
        )}
      </main>
    </div>
  );
}
