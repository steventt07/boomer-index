import { metricEvidence, unscoredLabel } from "@/lib/metric-evidence";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import {
  Check,
  Copy,
  ExternalLink,
  Globe,
  Loader2,
  Network,
  Search,
  ShieldCheck,
} from "lucide-react";
import { lazy, Suspense, useEffect, useRef, useState } from "react";
import { HeatCompany } from "@/components/heat/company";
import { SiteFooter, SiteHeader } from "@/components/heat/parts";
import { getCompanyDependencies } from "@/lib/company-page.functions";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import type { CompanyPageData } from "@/lib/company-page.functions";
import { buildCompanyPageHead, serializeJsonLd } from "@/lib/company-seo";
import { heat } from "@/lib/levels";
import { checkDomainPublicSignals } from "@/lib/public-signals.functions";
import { sanitizeJsonValue, sanitizeMultilineText, sanitizeText } from "@/lib/safe-text";

const ResultView = lazy(() =>
  import("@/components/result-view").then((m) => ({ default: m.ResultView })),
);
type CompanyBlastRadius = NonNullable<Awaited<ReturnType<typeof getCompanyDependencies>>>;
function Dependencies({ domain }: { domain: string }) {
  const query = useQuery({
    queryKey: ["company-dependencies", domain],
    queryFn: () => getCompanyDependencies({ data: { domain } }),
  });
  if (query.isError)
    return (
      <button type="button" className="bi-textbutton" onClick={() => void query.refetch()}>
        Retry dependency report
      </button>
    );
  return query.data && query.data.totalAffected > 0 ? (
    <CompanyBlastRadiusSection blastRadius={query.data} />
  ) : null;
}
type SignalsAudit = Extract<
  Awaited<ReturnType<typeof checkDomainPublicSignals>>,
  { ok: true }
>["audit"];

function hygieneBadgeVariant(status: string) {
  if (status === "pass") return "success-light" as const;
  if (status === "warn") return "warning-light" as const;
  if (status === "fail") return "destructive-light" as const;
  return "secondary" as const;
}

function CompanyBlastRadiusSection({ blastRadius }: { blastRadius: CompanyBlastRadius }) {
  return (
    <section aria-labelledby="hub-blast-radius-title" className="paper-sheet rounded-sm p-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <p className="inline-flex items-center gap-1.5 font-mono text-[10px] font-semibold uppercase tracking-[0.12em] text-ember">
            <Network className="size-3.5" aria-hidden="true" /> Supply-Chain Hub Exposure
          </p>
          <h2
            id="hub-blast-radius-title"
            className="mt-1 font-display text-xl font-bold tracking-[-0.015em]"
          >
            {blastRadius.totalAffected} downstream companies rely on{" "}
            {sanitizeText(blastRadius.root.name, 120)}
          </h2>
        </div>
        <span className="rounded-xs border border-border bg-background/70 px-2.5 py-1 font-mono text-xs text-muted-foreground">
          Hop 1: <strong className="text-foreground">{blastRadius.directCount}</strong> · Hop 2+:{" "}
          <strong className="text-foreground">{blastRadius.transitiveCount}</strong>
        </span>
      </div>
      <div className="mt-4 grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
        {blastRadius.hops
          .flatMap((h) => h.companies.map((c) => ({ ...c, hop: h.hop })))
          .slice(0, 12)
          .map((dep) => {
            const score = typeof dep.score === "number" ? dep.score : null;
            return (
              <Link
                key={dep.domain}
                to="/c/$domain"
                params={{ domain: dep.domain }}
                className="paper-clipping flex items-center justify-between gap-2 rounded-xs px-3 py-2 text-xs transition hover:border-ember"
              >
                <div className="min-w-0">
                  <p className="truncate font-semibold text-foreground">
                    {sanitizeText(dep.name, 120)}
                  </p>
                  <p className="truncate font-mono text-[10px] text-muted-foreground">
                    Hop {dep.hop} · {sanitizeText(dep.domain, 253)}
                  </p>
                </div>
                <span
                  className="shrink-0 font-mono text-xs font-bold tabular-nums"
                  style={{ color: score !== null ? heat(score) : undefined }}
                >
                  {score ?? "—"}
                </span>
              </Link>
            );
          })}
      </div>
    </section>
  );
}

function PassiveHygieneResultsCard({
  hygieneAudit,
  copiedId,
  onCopyFix,
}: {
  hygieneAudit: SignalsAudit["hygiene"];
  copiedId: string | null;
  onCopyFix: (id: string, text: string) => void;
}) {
  const score = hygieneAudit.metric.score;
  return (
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
            {sanitizeText(hygieneAudit.metric.explanation, 500)}
          </p>
        </div>
        <div className="shrink-0 font-mono text-2xl font-bold tabular-nums">
          {score === null ? (
            <Badge variant="secondary" size="xs">
              {unscoredLabel(hygieneAudit.metric)}
            </Badge>
          ) : (
            <>
              <span style={{ color: heat(score) }}>{score}%</span>
              <span className="ml-0.5 text-xs text-muted-foreground"> cooked</span>
            </>
          )}
        </div>
      </div>

      <div className="grid gap-3 sm:grid-cols-2">
        {hygieneAudit.remediations.map((item) => {
          const fixId = `company-hyg-${item.check}`;
          const isCopied = copiedId === fixId;
          return (
            <div
              key={item.check}
              className="paper-clipping flex flex-col justify-between rounded-xs p-3 text-xs"
            >
              <div>
                <div className="flex items-center justify-between gap-2">
                  <span className="font-mono font-bold text-foreground">
                    {sanitizeText(item.check, 80)}
                  </span>
                  <Badge
                    variant={hygieneBadgeVariant(item.status)}
                    size="xs"
                    radius="full"
                    className="font-mono font-semibold uppercase"
                  >
                    {sanitizeText(item.status, 40)}
                    {item.pointsLost > 0 ? ` · +${item.pointsLost}` : ""}
                  </Badge>
                </div>
                <p className="mt-1 font-semibold text-foreground">
                  {sanitizeText(item.title, 160)}
                </p>
                <p className="mt-0.5 text-muted-foreground">
                  {sanitizeText(item.recommendation, 400)}
                </p>
              </div>

              {item.snippet && (
                <div className="mt-2.5 space-y-1">
                  <div className="flex justify-end">
                    <button
                      type="button"
                      onClick={() => onCopyFix(fixId, item.snippet!)}
                      className="inline-flex items-center gap-1 font-mono text-[11px] font-medium text-ember hover:underline"
                    >
                      {isCopied ? (
                        <Check className="size-3 text-fresh" aria-hidden="true" />
                      ) : (
                        <Copy className="size-3" aria-hidden="true" />
                      )}
                      {isCopied ? "Copied" : "Copy fix"}
                    </button>
                  </div>
                  <pre className="overflow-x-auto rounded border border-border bg-card p-2 font-code text-[10px] text-muted-foreground">
                    {sanitizeMultilineText(item.snippet, 1000)}
                  </pre>
                </div>
              )}
            </div>
          );
        })}
      </div>
    </section>
  );
}

function LiveAgenticResultsCard({ signalsAudit }: { signalsAudit: SignalsAudit }) {
  const agenticScore = signalsAudit.agentic.metric.score;
  return (
    <section
      aria-label="Live agentic and ecosystem registries"
      className="paper-sheet space-y-3 rounded-sm p-5 text-left sm:p-6"
    >
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border pb-3">
        <div>
          <p className="inline-flex items-center gap-1.5 font-mono text-xs font-semibold uppercase tracking-wider text-ember">
            <ShieldCheck className="size-3.5" aria-hidden="true" /> Live Agentic &amp; Ecosystem
            Registries ({signalsAudit.paidCreditsUsed} Paid Credits)
          </p>
          <p className="mt-0.5 text-xs text-muted-foreground">
            {metricEvidence(signalsAudit.agentic.metric) !== "none"
              ? sanitizeText(signalsAudit.agentic.metric.explanation, 500)
              : "No public registry entries found — Agentic readiness stays neutral (No data)."}
          </p>
        </div>
        <div className="shrink-0 font-mono text-xl font-bold tabular-nums">
          {agenticScore !== null ? (
            <>
              <span style={{ color: heat(agenticScore) }}>{agenticScore}%</span>
              <span className="ml-0.5 text-xs text-muted-foreground"> cooked</span>
            </>
          ) : (
            <Badge variant="secondary" size="xs" className="font-mono">
              {unscoredLabel(signalsAudit.agentic.metric)}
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
              <span className="text-foreground">{sanitizeText(sig.text, 500)}</span>
              <a
                href={sig.sourceUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 font-mono text-[11px] font-medium text-ember hover:underline"
              >
                {sig.evidenceLabel ? sanitizeText(sig.evidenceLabel, 80) : "Verify"}{" "}
                <ExternalLink className="size-3" aria-hidden="true" />
              </a>
            </li>
          ))}
        </ul>
      )}

      {signalsAudit.agentic.metric.breakdown &&
        signalsAudit.agentic.metric.breakdown.length > 0 && (
          <>
            <div className="grid gap-2 sm:grid-cols-2">
              {signalsAudit.agentic.metric.breakdown.map((item) => (
                <div
                  key={item.label}
                  className="paper-clipping flex items-center justify-between gap-2 rounded-xs px-3 py-2 text-xs"
                >
                  <div className="min-w-0">
                    <p className="font-medium text-foreground">{sanitizeText(item.label, 120)}</p>
                    <p className="truncate text-[11px] text-muted-foreground">
                      {sanitizeText(item.summary, 200)}
                    </p>
                  </div>
                  <span className="shrink-0 font-mono text-[11px] text-muted-foreground">
                    {item.status === "unknown" && (item.maxPoints <= 0 || item.points === 0)
                      ? "Not checked"
                      : item.status === "not_found" && item.maxPoints === 0
                        ? "Checked, none found"
                        : `${item.points}/${item.maxPoints} pts`}
                  </span>
                </div>
              ))}
            </div>
            {(() => {
              const unchecked = signalsAudit.agentic.metric.breakdown
                .filter(
                  (item) =>
                    item.status === "unknown" && item.label !== "Is Agentic" && item.points > 0,
                )
                .map((item) => item.label);
              if (unchecked.length === 0) return null;
              return (
                <p className="text-[11px] text-muted-foreground">
                  Not checked (counts against score): {unchecked.join(", ")}. Unchecked checklist
                  items carry their full penalty.
                </p>
              );
            })()}
          </>
        )}

      <div className="flex flex-wrap items-center justify-between gap-2 pt-1 font-mono text-[11px] text-muted-foreground">
        <span>
          Checked {signalsAudit.liveSourcesChecked.length} live sources:{" "}
          {signalsAudit.liveSourcesChecked.map((s) => sanitizeText(s, 100)).join(" · ")}
        </span>
        <span>{signalsAudit.liveSignalCount} live signals observed</span>
      </div>
    </section>
  );
}

function UnscoredDomainView({
  domain,
  code,
  signalsError,
  isPending,
  signalsAudit,
  copiedId,
  onRunSignals,
  onCopyFix,
}: {
  domain: string;
  code: "invalid_domain" | "not_found" | "service_unavailable";
  signalsError: string | null;
  isPending: boolean;
  signalsAudit: SignalsAudit | null;
  copiedId: string | null;
  onRunSignals: () => void;
  onCopyFix: (id: string, text: string) => void;
}) {
  if (code === "invalid_domain")
    return (
      <>
        <h1 className="bi-display bi-notyet">Invalid company domain</h1>
        <Link to="/" className="bi-link">
          Search companies
        </Link>
      </>
    );
  if (code === "service_unavailable")
    return (
      <>
        <h1 className="bi-display bi-notyet">Try again soon</h1>
        <p>The saved report is temporarily unavailable.</p>
        <button className="bi-solid" type="button" onClick={() => window.location.reload()}>
          Retry report
        </button>
      </>
    );
  return (
    <div className="max-w-3xl space-y-8">
      <div>
        <h1 className="bi-display bi-notyet">Not checked yet</h1>
        <p className="mt-5 text-xl font-semibold break-words">{sanitizeText(domain, 253)}</p>
        <p className="mt-2 text-lg">
          We have no saved result for this website. A fresh lookup takes about 30 seconds and only
          starts when you request one.
        </p>
        <div className="mt-6 flex flex-wrap items-center gap-x-8 gap-y-2">
          <Link
            to="/"
            search={{ find: domain }}
            className="bi-solid inline-flex items-center gap-2"
          >
            <Search className="size-4" aria-hidden="true" />
            Open lookup form
          </Link>
          <button
            type="button"
            disabled={isPending}
            onClick={onRunSignals}
            className="bi-textbutton gap-2 disabled:opacity-50"
          >
            {isPending && <Loader2 className="size-4 animate-spin" aria-hidden="true" />}
            Run the free quick check
          </button>
        </div>
        <p className="mt-3">
          The quick check reads public settings only: email rules, a security contact file, and
          lists of tools for AI helpers.
        </p>

        {signalsError && (
          <Alert variant="destructive" className="mt-4 text-left">
            <AlertDescription className="text-xs text-cooked">{signalsError}</AlertDescription>
          </Alert>
        )}
      </div>

      {signalsAudit && (
        <>
          <PassiveHygieneResultsCard
            hygieneAudit={signalsAudit.hygiene}
            copiedId={copiedId}
            onCopyFix={onCopyFix}
          />
          <LiveAgenticResultsCard signalsAudit={signalsAudit} />
        </>
      )}
    </div>
  );
}

function getSignalsErrorMessage(
  data: Awaited<ReturnType<typeof checkDomainPublicSignals>> | undefined,
  isError: boolean,
): string | null {
  if (data && !data.ok) return sanitizeText(data.message, 300);
  if (isError) return "Could not complete live public signals check right now.";
  return null;
}

export function CompanyReportPage({ data }: { data: CompanyPageData }) {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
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
    onSuccess: (res) => {
      if (res.ok) {
        queryClient.setQueryData(["public-signals", data.domain], res.audit);
      }
    },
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
  const signalsError = getSignalsErrorMessage(signalsMutation.data, signalsMutation.isError);

  const jsonLd = (
    <script
      type="application/ld+json"
      dangerouslySetInnerHTML={{ __html: serializeJsonLd(sanitizeJsonValue(seo.jsonLd)) }}
    />
  );

  if (!data.lookup.ok) {
    return (
      <div className="bi">
        <SiteHeader>
          <Link to="/" className="bi-textbutton bi-wide-only">
            All companies
          </Link>
        </SiteHeader>
        <main className="bi-below bi-unscored">
          <UnscoredDomainView
            domain={data.domain}
            code={data.lookup.code}
            signalsError={signalsError}
            isPending={signalsMutation.isPending}
            signalsAudit={signalsAudit}
            copiedId={copiedId}
            onRunSignals={() => signalsMutation.mutate()}
            onCopyFix={(id, text) => void copyFix(id, text)}
          />
        </main>
        <SiteFooter />
      </div>
    );
  }

  return (
    <div className="bi" key={data.domain}>
      {jsonLd}
      <main>
        <HeatCompany result={data.lookup.result} roasts={data.roasts}>
          <Suspense fallback={<p role="status">Loading the full report…</p>}>
            <ResultView
              r={data.lookup.result}
              loading={false}
              onSelect={(domain) => void navigate({ to: "/c/$domain", params: { domain } })}
              onCompare={() => void navigate({ to: "/compare", search: { a: data.domain } })}
              onAddToStack={(domain) =>
                void navigate({ to: "/", search: { stack: domain }, hash: "developers" })
              }
              onRefreshStale={(domain) => void navigate({ to: "/", search: { company: domain } })}
            />
            <Dependencies domain={data.domain} />
          </Suspense>
          <p className="bi-dev">
            For developers:{" "}
            <a href={`/api/public/v1/score?domain=${encodeURIComponent(data.domain)}`}>
              this score as JSON
            </a>{" "}
            and{" "}
            <a href={`/api/public/badge?domain=${encodeURIComponent(data.domain)}`}>as a badge</a>.
          </p>
        </HeatCompany>
      </main>
      <SiteFooter />
    </div>
  );
}
