import { CompanyLogo } from "@/components/company-logo";
import { FEEDBACK_NOTICE } from "@/lib/visitor-data";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import {
  Check,
  Download,
  ExternalLink,
  Loader2,
  Printer,
  ShieldAlert,
  Sparkles,
} from "lucide-react";
import { useMemo, useState, type FormEvent } from "react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  buildPreviewDossier,
  renderDeepDossierMarkdown,
  simulateSelectedFixes,
  WORK_CREDIT_COSTS,
} from "@/lib/deep-scan";
import { sendFeedback } from "@/lib/feedback.functions";
import { cookedLevel, heat } from "@/lib/levels";
import { assessThinEvidence, THIN_EVIDENCE_TAG } from "@/lib/review-pending";
import type { BoomerResult } from "@/lib/scoring";
import { sanitizeText } from "@/lib/safe-text";
import { getSubprocessors } from "@/lib/subprocessors.functions";
import { hostLabel } from "@/lib/url-host";

type ModalTab = "playbook" | "ledger" | "subprocessors" | "ultra";
type PreviewReport = ReturnType<typeof buildPreviewDossier>;

function downloadMarkdown(filename: string, content: string) {
  const blob = new Blob([content], { type: "text/markdown;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function requestButtonLabel(open: boolean, monetizationEnabled: boolean): string {
  if (open) return monetizationEnabled ? "Hide Request Form" : "Hide Form";
  return monetizationEnabled ? "Request Ultra access" : "Join Early Access";
}

function DossierScoreHeader({
  result,
  simulation,
  safeSlug,
  markdownContent,
}: {
  result: BoomerResult;
  simulation: { projectedScore: number | null; delta: number };
  safeSlug: string;
  markdownContent: string;
}) {
  const hasScore = result.score !== null && !result.incomplete;

  const thinEvidence = assessThinEvidence(result);
  return (
    <div className="grid grid-cols-2 gap-3 rounded-xl border border-border bg-background/70 p-3.5 sm:grid-cols-3">
      <div>
        <p className="font-mono text-[10px] uppercase tracking-wider text-muted-foreground">
          Current raw score
        </p>
        {hasScore && result.score !== null ? (
          <>
            <p
              className="mt-0.5 font-display text-3xl font-bold tabular-nums"
              style={{ color: heat(result.score) }}
            >
              {Number((result.rawScore ?? result.score).toFixed(2))}/100
              <span className="ml-1.5 text-xs font-normal text-muted-foreground">raw points</span>
            </p>
            {thinEvidence.thin && (
              <p className="mt-0.5 font-mono text-[10px] text-muted-foreground">
                {THIN_EVIDENCE_TAG}
              </p>
            )}
          </>
        ) : (
          <p className="mt-1 text-sm font-medium text-muted-foreground">Incomplete</p>
        )}
      </div>
      <div>
        <p className="font-mono text-[10px] uppercase tracking-wider text-muted-foreground">
          Simulated raw score
        </p>
        {simulation.projectedScore !== null ? (
          <p
            className="mt-0.5 font-display text-3xl font-bold tabular-nums"
            style={{ color: heat(simulation.projectedScore) }}
          >
            {Number(simulation.projectedScore.toFixed(2))}/100
            {simulation.delta > 0 && (
              <span className="ml-1.5 rounded-full bg-fresh/15 px-2 py-0.5 font-mono text-xs font-semibold text-fresh">
                −{Number(simulation.delta.toFixed(2))} raw points
              </span>
            )}
          </p>
        ) : (
          <p className="mt-1 text-sm font-medium text-muted-foreground">—</p>
        )}
      </div>
      <div className="col-span-2 flex flex-wrap items-center gap-2 sm:col-span-1 sm:justify-end">
        <button
          type="button"
          onClick={() => downloadMarkdown(`boomer-deep-research-${safeSlug}.md`, markdownContent)}
          className="inline-flex min-h-10 flex-1 items-center justify-center gap-1.5 rounded-lg border border-border bg-card px-3 py-1.5 text-xs font-semibold text-foreground transition hover:bg-muted sm:flex-initial"
        >
          <Download className="size-3.5" aria-hidden="true" />
          Download Markdown
        </button>
        <button
          type="button"
          onClick={() => window.print()}
          className="inline-flex min-h-10 flex-1 items-center justify-center gap-1.5 rounded-lg border border-border bg-card px-3 py-1.5 text-xs font-semibold text-foreground transition hover:bg-muted sm:flex-initial"
        >
          <Printer className="size-3.5" aria-hidden="true" />
          Print / PDF
        </button>
      </div>
    </div>
  );
}

function PlaybookTabPanel({
  playbook,
  excludedFixIds,
  onToggleFix,
}: {
  playbook: PreviewReport["playbook"];
  excludedFixIds: Set<string>;
  onToggleFix: (id: string) => void;
}) {
  return (
    <>
      {playbook.breachFloorActive && (
        <p className="rounded-lg border border-cooked/35 bg-cooked/10 p-3 text-xs text-cooked">
          <ShieldAlert className="mr-1 inline size-3.5" aria-hidden="true" />
          Confirmed first-party breach floor (81–100) stays active for 5 years; fixes below improve
          ranking inside the band and clean up non-incident exposure.
        </p>
      )}
      {playbook.actions.length === 0 ? (
        <p className="rounded-lg border border-border bg-background p-4 text-sm text-muted-foreground">
          No deterministic control gaps detected across currently scored metrics.
        </p>
      ) : (
        <ul className="space-y-2">
          {playbook.actions.map((action) => {
            const checked = !excludedFixIds.has(action.id);
            return (
              <li key={action.id}>
                <button
                  type="button"
                  role="checkbox"
                  aria-checked={checked}
                  onClick={() => onToggleFix(action.id)}
                  className={`flex min-h-11 w-full items-start gap-3 rounded-xl border p-3 text-left transition ${
                    checked
                      ? "border-ember/40 bg-background"
                      : "border-border bg-muted/40 opacity-70"
                  }`}
                >
                  <span
                    className={`mt-0.5 inline-flex size-5 shrink-0 items-center justify-center rounded border ${
                      checked
                        ? "border-ember bg-ember text-accent-foreground"
                        : "border-border bg-background"
                    }`}
                  >
                    {checked && <Check className="size-3.5" aria-hidden="true" />}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-sm font-semibold text-foreground">
                        {sanitizeText(action.title, 160)}
                      </span>
                      <span className="rounded-full bg-fresh/15 px-2 py-0.5 font-mono text-[11px] font-semibold text-fresh tabular-nums">
                        −{Number(action.overallPointsSaved.toFixed(2))} overall (−
                        {action.metricPointsSaved} {sanitizeText(action.category, 100)})
                      </span>
                    </span>
                    <span className="mt-1 block text-xs text-muted-foreground">
                      {sanitizeText(action.detail, 400)}
                    </span>
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </>
  );
}

function ClaimLedgerTabPanel({
  claimLedger,
}: {
  claimLedger: PreviewReport["dossier"]["claimLedger"];
}) {
  if (claimLedger.length === 0) {
    return (
      <ul className="space-y-2">
        <li className="rounded-lg border border-border bg-background p-4 text-sm text-muted-foreground">
          Run an Ultra Deep Scan to populate a full multi-source claim ledger.
        </li>
      </ul>
    );
  }
  return (
    <ul className="space-y-2">
      {claimLedger.map((entry) => (
        <li
          key={`${entry.status}:${entry.category}:${entry.claim}:${entry.sources[0] ?? ""}`}
          className="rounded-xl border border-border bg-background p-3 text-xs"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="font-mono text-[10px] font-semibold uppercase tracking-wider text-ember">
              {sanitizeText(entry.status, 80)} · {sanitizeText(entry.category, 100)}
            </span>
            <span className="text-muted-foreground">{sanitizeText(entry.impact, 160)}</span>
          </div>
          <p className="mt-1 text-sm text-foreground">{sanitizeText(entry.claim, 500)}</p>
          <div className="mt-1.5 flex flex-wrap gap-2">
            {entry.sources.map((url) => (
              <a
                key={url}
                href={url}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 font-mono text-[11px] text-ember underline-offset-2 hover:underline"
              >
                {hostLabel(url)} <ExternalLink className="size-3" aria-hidden="true" />
              </a>
            ))}
          </div>
        </li>
      ))}
    </ul>
  );
}

function SubprocessorsTabPanel({
  analysis,
}: {
  analysis: PreviewReport["dossier"]["subprocessorAnalysis"];
}) {
  return (
    <div className="space-y-3 rounded-xl border border-border bg-background p-4 text-sm">
      <p className="font-medium text-foreground">{sanitizeText(analysis.summary, 400)}</p>
      {analysis.criticalVendors.length > 0 && (
        <div>
          <p className="font-mono text-[11px] uppercase tracking-wider text-cooked">
            Breached Sub-processors Contributing Points
          </p>
          <ul className="mt-1.5 list-disc space-y-1 pl-5 text-xs text-muted-foreground">
            {analysis.criticalVendors.map((v) => (
              <li key={v}>{sanitizeText(v, 200)}</li>
            ))}
          </ul>
        </div>
      )}
      <div>
        <p className="font-mono text-[11px] uppercase tracking-wider text-muted-foreground">
          Recommended Supply-Chain Actions
        </p>
        <ul className="mt-1.5 list-disc space-y-1 pl-5 text-xs text-muted-foreground">
          {analysis.recommendedActions.map((a) => (
            <li key={a}>{sanitizeText(a, 300)}</li>
          ))}
        </ul>
      </div>
    </div>
  );
}

function UltraComparisonTabPanel({ monetizationEnabled }: { monetizationEnabled: boolean }) {
  return (
    <div className="space-y-2.5 rounded-xl border border-border bg-background p-4 text-xs text-muted-foreground">
      <p className="text-sm font-semibold text-foreground">
        {monetizationEnabled
          ? `Ultra Deep Research preview · proposed price of ${WORK_CREDIT_COSTS.deepScan} Work Credits`
          : "Free Fast Score vs. Ultra Deep Research"}
      </p>
      <ul className="list-disc space-y-1.5 pl-5">
        <li>
          <b className="text-foreground">context.dev ultra mode:</b> multi-hop primary research
          across trust centers, compliance attestations, security disclosures, and release logs (vs.
          60s fast pass).
        </li>
        <li>
          <b className="text-foreground">Live sub-processor blast radius:</b> discovers and parses
          the vendor list immediately, cross-checking every vendor against HIBP, SEC 8-K, and CISA
          KEV.
        </li>
        <li>
          <b className="text-foreground">AI Executive Claim Ledger:</b> synthesizes every citation
          against industry peers with grounded links and downloadable Markdown / PDF.
        </li>
        {monetizationEnabled && (
          <li>
            <b className="text-foreground">0-credit continuous monitoring:</b> on monthly plans,
            scheduled weekly/every-2-day/daily tracking &amp; breach alerts never spend your Work
            Credits.
          </li>
        )}
      </ul>
    </div>
  );
}

function DeepScanRequestFooter({
  companyName,
  companyDomain,
  monetizationEnabled,
  requestOpen,
  requestEmail,
  requestSubmitting,
  requestResult,
  onToggleOpen,
  onEmailChange,
  onSubmit,
}: {
  companyName: string;
  companyDomain: string;
  monetizationEnabled: boolean;
  requestOpen: boolean;
  requestEmail: string;
  requestSubmitting: boolean;
  requestResult: { ok: boolean; message?: string } | null;
  onToggleOpen: () => void;
  onEmailChange: (next: string) => void;
  onSubmit: (e: FormEvent) => void;
}) {
  const safeCompanyName = sanitizeText(companyName, 120);
  const safeCompanyDomain = sanitizeText(companyDomain, 253);
  return (
    <div className="rounded-xl border border-ember/30 bg-ember/5 p-3.5">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <div className="text-xs">
          <p className="font-semibold text-foreground">
            {monetizationEnabled
              ? `Reserve Ultra Deep Research for ${safeCompanyName}`
              : `Want a full Ultra Deep Research dossier for ${safeCompanyName}?`}
          </p>
          <p className="text-muted-foreground">
            {monetizationEnabled
              ? "Request early access. No scan runs and no payment is taken."
              : "On-demand Ultra Deep Scans are in private preview. Leave your email for early access."}
          </p>
        </div>
        <button
          type="button"
          onClick={onToggleOpen}
          className="inline-flex min-h-11 shrink-0 items-center justify-center gap-1.5 rounded-lg bg-primary px-4 py-2 text-xs font-semibold text-primary-foreground transition hover:bg-ember"
        >
          <Sparkles className="size-3.5" aria-hidden="true" />
          {requestButtonLabel(requestOpen, monetizationEnabled)}
        </button>
      </div>
      {requestOpen && (
        <>
          <p id="research-privacy" className="mt-3 text-xs text-muted-foreground">
            We save your email and company domain to notify you about early access.{" "}
            {FEEDBACK_NOTICE}
          </p>
          <form
            aria-describedby="research-privacy"
            onSubmit={onSubmit}
            className="mt-3 flex flex-col gap-2 sm:flex-row"
          >
            <input
              type="email"
              required
              value={requestEmail}
              onChange={(e) => onEmailChange(e.target.value)}
              placeholder="you@company.com (for early access)"
              aria-label="Work email for Deep Research early access"
              className="min-h-11 flex-1 rounded-lg border border-input bg-background px-3 py-2 text-base sm:text-sm"
            />
            <button
              type="submit"
              disabled={requestSubmitting}
              className="inline-flex min-h-11 items-center justify-center gap-2 rounded-lg bg-ember px-4 py-2 text-xs font-semibold text-accent-foreground transition hover:opacity-90 disabled:opacity-50"
            >
              {requestSubmitting && <Loader2 className="size-3.5 animate-spin" />}
              Submit Request
            </button>
          </form>
        </>
      )}
      {requestResult?.ok && (
        <p role="status" className="mt-2 text-xs font-medium text-fresh">
          Deep Research request logged for {safeCompanyDomain}. We&apos;ll notify your email!
        </p>
      )}
      {requestResult && !requestResult.ok && (
        <p role="alert" className="mt-2 text-xs text-cooked">
          {sanitizeText(requestResult.message, 300)}
        </p>
      )}
    </div>
  );
}

export function DeepScanModal({
  result,
  open,
  onOpenChange,
  monetizationEnabled = false,
}: {
  result: BoomerResult | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  monetizationEnabled?: boolean;
}) {
  const [tab, setTab] = useState<ModalTab>("playbook");
  const [excludedFixIds, setExcludedFixIds] = useState<Set<string>>(() => new Set());
  const [requestEmail, setRequestEmail] = useState("");
  const [requestOpen, setRequestOpen] = useState(false);

  const readSubprocessors = useServerFn(getSubprocessors);
  const submitRequest = useServerFn(sendFeedback);

  const domain = result?.company.domain ?? "";
  const { data: subprocessors } = useQuery({
    queryKey: ["subprocessors", domain],
    queryFn: () => readSubprocessors({ data: { domain } }),
    enabled: Boolean(open && domain),
    staleTime: 60_000,
    retry: false,
  });

  const report = useMemo(
    () => (result ? buildPreviewDossier(result, subprocessors ?? null) : null),
    [result, subprocessors],
  );

  const selectedIds = useMemo(() => {
    if (!report) return [];
    return report.playbook.actions
      .filter((action) => !excludedFixIds.has(action.id))
      .map((action) => action.id);
  }, [report, excludedFixIds]);

  const simulation = useMemo(() => {
    if (!result || !report) return { projectedScore: null, delta: 0 };
    return simulateSelectedFixes(result, selectedIds, report.playbook.actions);
  }, [result, report, selectedIds]);

  const [requestSubmitting, setRequestSubmitting] = useState(false);
  const [requestResult, setRequestResult] = useState<{ ok: boolean; message?: string } | null>(
    null,
  );

  const submitEarlyAccessRequest = async (e: FormEvent) => {
    e.preventDefault();
    if (!result || requestSubmitting) return;
    setRequestSubmitting(true);
    setRequestResult(null);
    try {
      const target = `${result.company.name} (${result.company.domain})`;
      const res = await submitRequest({
        data: {
          message: `[Deep Research Request] Ultra Deep Scan (${WORK_CREDIT_COSTS.deepScan} credits) requested for ${target}.`,
          email: requestEmail,
        },
      });
      setRequestResult(res);
      if (res.ok) setRequestEmail("");
    } catch {
      setRequestResult({ ok: false, message: "Couldn't submit request right now." });
    } finally {
      setRequestSubmitting(false);
    }
  };

  if (!result || !report) return null;

  const toggleFix = (id: string) => {
    setExcludedFixIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const markdownContent = renderDeepDossierMarkdown(report);
  const safeSlug = result.company.domain.replace(/[^a-z0-9.-]+/gi, "-");
  const tabs: ReadonlyArray<{ id: ModalTab; label: string }> = [
    { id: "playbook", label: `Fix Playbook (${report.playbook.actions.length})` },
    { id: "ledger", label: `Claim Ledger (${report.dossier.claimLedger.length})` },
    { id: "subprocessors", label: "Sub-processor Blast Radius" },
    { id: "ultra", label: "Planned Ultra features" },
  ];

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-3xl bg-card text-foreground">
        <DialogHeader>
          <div className="flex flex-wrap items-center gap-2">
            <span className="inline-flex items-center gap-1 rounded-full bg-ember/15 px-2.5 py-0.5 font-mono text-[11px] font-semibold text-ember">
              <Sparkles className="size-3" aria-hidden="true" />
              Deep Research Dossier Preview
            </span>
            <span className="rounded-full border border-border bg-muted px-2.5 py-0.5 font-mono text-[11px] text-muted-foreground">
              {monetizationEnabled
                ? `Proposed price · ${WORK_CREDIT_COSTS.deepScan} Work Credits (proposed $39 per scan)`
                : "Ultra Deep Scans · Early Access"}
            </span>
          </div>
          <DialogTitle className="flex items-center gap-2.5 font-display text-2xl font-bold">
            <CompanyLogo
              src={result.company.logo}
              domain={result.company.domain}
              name={result.company.name}
            />
            <span className="min-w-0 wrap-anywhere">
              {sanitizeText(result.company.name, 120)} ({sanitizeText(result.company.domain, 253)})
            </span>
          </DialogTitle>
          <DialogDescription>{sanitizeText(report.dossier.verdict, 400)}</DialogDescription>
        </DialogHeader>

        <DossierScoreHeader
          result={result}
          simulation={simulation}
          safeSlug={safeSlug}
          markdownContent={markdownContent}
        />

        <div
          role="tablist"
          aria-label="Deep Research dossier sections"
          className="no-scrollbar flex snap-x gap-1.5 overflow-x-auto border-b border-border pb-2"
        >
          {tabs.map((item) => (
            <button
              key={item.id}
              role="tab"
              type="button"
              aria-selected={tab === item.id}
              onClick={() => setTab(item.id)}
              className={`min-h-10 shrink-0 snap-start rounded-lg px-3 py-1.5 text-xs font-semibold transition ${
                tab === item.id
                  ? "bg-primary text-primary-foreground"
                  : "border border-border bg-background text-muted-foreground hover:text-foreground"
              }`}
            >
              {item.label}
            </button>
          ))}
        </div>

        <div className="max-h-[42dvh] space-y-2.5 overflow-y-auto pr-1">
          {tab === "playbook" && (
            <PlaybookTabPanel
              playbook={report.playbook}
              excludedFixIds={excludedFixIds}
              onToggleFix={toggleFix}
            />
          )}
          {tab === "ledger" && <ClaimLedgerTabPanel claimLedger={report.dossier.claimLedger} />}
          {tab === "subprocessors" && (
            <SubprocessorsTabPanel analysis={report.dossier.subprocessorAnalysis} />
          )}
          {tab === "ultra" && <UltraComparisonTabPanel monetizationEnabled={monetizationEnabled} />}
        </div>

        <DeepScanRequestFooter
          companyName={result.company.name}
          companyDomain={result.company.domain}
          monetizationEnabled={monetizationEnabled}
          requestOpen={requestOpen}
          requestEmail={requestEmail}
          requestSubmitting={requestSubmitting}
          requestResult={requestResult}
          onToggleOpen={() => setRequestOpen((v) => !v)}
          onEmailChange={setRequestEmail}
          onSubmit={(e) => void submitEarlyAccessRequest(e)}
        />
      </DialogContent>
    </Dialog>
  );
}
