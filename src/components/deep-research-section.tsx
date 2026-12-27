import { CompanyLogo } from "@/components/company-logo";
import { FEEDBACK_NOTICE } from "@/lib/visitor-data";
import { useServerFn } from "@tanstack/react-start";
import { Check, Loader2, ShieldCheck, Sparkles, Zap } from "lucide-react";
import { useState, type FormEvent } from "react";
import { Badge } from "@/components/ui/badge";
import { Frame, FramePanel } from "@/components/ui/frame";
import {
  CADENCE_LABELS,
  CREDIT_TOPUP_PACKS,
  MONITORING_PRESETS,
  quoteMonitoringPlan,
  WORK_CREDIT_COSTS,
  type ScanCadence,
} from "@/lib/deep-scan";
import { sendFeedback } from "@/lib/feedback.functions";

type MonitoringQuote = ReturnType<typeof quoteMonitoringPlan>;

function previewButtonText(
  activeCompanyName: string | undefined,
  previewTarget: string | undefined,
): string {
  if (activeCompanyName) return `Preview ${activeCompanyName} Dossier`;
  if (previewTarget) return `Preview Sample Dossier (${previewTarget})`;
  return "Preview Dossier";
}

function MonitoringPlanBuilder({
  companyCount,
  cadence,
  selectedPackId,
  quote,
  onSelectPreset,
  onCompanyCountChange,
  onCadenceChange,
  onStartMonitor,
}: {
  companyCount: number;
  cadence: ScanCadence;
  selectedPackId: string | null;
  quote: MonitoringQuote;
  onSelectPreset: (nextCount: number, nextCadence: ScanCadence) => void;
  onCompanyCountChange: (nextCount: number) => void;
  onCadenceChange: (nextCadence: ScanCadence) => void;
  onStartMonitor: () => void;
}) {
  return (
    <div className="paper-plan-sage rounded-sm p-5 sm:p-6">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="font-display text-xl font-bold tracking-[-0.015em]">
          Custom Monitoring + Monthly Credits
        </h3>
        <span className="font-mono text-xs text-muted-foreground">
          Pick preset or dial exact size
        </span>
      </div>

      <div className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-3">
        {MONITORING_PRESETS.map((preset) => {
          const active =
            !selectedPackId && companyCount === preset.companyCount && cadence === preset.cadence;
          return (
            <button
              key={preset.id}
              type="button"
              onClick={() => onSelectPreset(preset.companyCount, preset.cadence)}
              aria-pressed={active}
              className={`min-h-11 rounded-sm p-2.5 text-left transition ${
                active
                  ? "paper-btn border-ember bg-ember/10 ring-1 ring-ember/40"
                  : "paper-clipping hover:border-foreground/45"
              }`}
            >
              <div className="flex items-center justify-between gap-1">
                <span className="text-xs font-semibold text-foreground">{preset.title}</span>
                {preset.badge && (
                  <Badge variant="warning" size="xs" className="font-mono">
                    Popular
                  </Badge>
                )}
              </div>
              <p className="mt-0.5 font-mono text-sm font-bold text-foreground tabular-nums">
                ${preset.monthlyPriceUsd}
                <span className="text-[11px] font-normal text-muted-foreground">/mo</span>
              </p>
              <p className="text-[11px] text-muted-foreground">
                {preset.companyCount} cos · {preset.monthlyCredits} credits
              </p>
            </button>
          );
        })}
      </div>

      <div className="mt-5 space-y-4">
        <div>
          <div className="flex items-baseline justify-between gap-2 text-xs">
            <label htmlFor="monitored-companies-slider" className="font-semibold text-foreground">
              Monitored companies &amp; sub-processors
            </label>
            <span className="font-mono text-sm font-bold text-ember tabular-nums">
              {quote.companyCount} companies
            </span>
          </div>
          <input
            id="monitored-companies-slider"
            type="range"
            min={5}
            max={100}
            step={5}
            value={quote.companyCount}
            onChange={(e) => onCompanyCountChange(Number(e.target.value))}
            className="mt-2 h-2 w-full cursor-pointer accent-ember"
          />
          <div className="mt-1 flex justify-between font-mono text-[10px] text-muted-foreground">
            <span>5</span>
            <span>25</span>
            <span>50</span>
            <span>75</span>
            <span>100</span>
          </div>
        </div>

        <div>
          <p className="text-xs font-semibold text-foreground">
            Scheduled scan cadence (0 credits)
          </p>
          <div
            role="group"
            aria-label="Monitoring scan cadence"
            className="paper-well mt-2 grid grid-cols-3 gap-1 rounded-sm p-1"
          >
            {(["weekly", "every_other_day", "daily"] as const).map((key) => {
              const active = cadence === key;
              return (
                <button
                  key={key}
                  type="button"
                  aria-pressed={active}
                  onClick={() => onCadenceChange(key)}
                  className={`min-h-9 rounded-xs px-2 py-1 text-xs font-semibold transition ${
                    active
                      ? "paper-btn text-foreground"
                      : "text-muted-foreground hover:text-foreground"
                  }`}
                >
                  <span className="hidden sm:inline">{CADENCE_LABELS[key].label}</span>
                  <span className="sm:hidden">{CADENCE_LABELS[key].short}</span>
                </button>
              );
            })}
          </div>
        </div>

        <div
          data-testid="live-plan-quote"
          className="paper-clipping flex flex-col gap-3 rounded-sm p-4 sm:flex-row sm:items-center sm:justify-between"
        >
          <div>
            <p className="font-mono text-[11px] uppercase tracking-wider text-muted-foreground">
              Estimated monthly price
            </p>
            <p className="mt-0.5 font-display text-4xl font-black tracking-tight text-foreground tabular-nums">
              ${quote.monthlyPriceUsd}
              <span className="ml-1 font-sans text-sm font-normal text-muted-foreground">
                / month
              </span>
            </p>
            <p className="mt-0.5 text-xs text-muted-foreground">
              Includes <b className="text-foreground">{quote.monthlyCredits} Work Credits/mo</b> (
              {quote.scansIncluded} Ultra Deep Scan{quote.scansIncluded === 1 ? "" : "s"}) +
              unlimited breach alerts
            </p>
          </div>
          <button
            type="button"
            onClick={onStartMonitor}
            className="paper-btn-ink inline-flex min-h-11 w-full shrink-0 items-center justify-center gap-2 rounded-sm px-4 py-2 text-xs font-semibold transition sm:w-auto"
          >
            <Zap className="size-3.5" aria-hidden="true" />
            Reserve monitoring for {quote.companyCount} companies
          </button>
        </div>
      </div>
    </div>
  );
}

function CreditTopupColumn({
  selectedPackId,
  onSelectPack,
}: {
  selectedPackId: string | null;
  onSelectPack: (packId: string) => void;
}) {
  return (
    <div className="paper-plan-ember flex flex-col justify-between gap-4 rounded-sm p-5 sm:p-6">
      <div>
        <h3 className="font-display text-xl font-bold tracking-[-0.015em]">
          On-Demand Work Credit Packs
        </h3>
        <p className="mt-1 text-xs text-muted-foreground">
          Choose a proposed credit pack to join the early access list. No charge or subscription
          starts here.
        </p>
        <div className="mt-3 space-y-2">
          {CREDIT_TOPUP_PACKS.map((pack) => {
            const active = selectedPackId === pack.id;
            return (
              <button
                key={pack.id}
                type="button"
                aria-pressed={active}
                onClick={() => onSelectPack(pack.id)}
                className={`flex min-h-11 w-full items-center justify-between gap-3 rounded-sm p-3 text-left transition ${
                  active
                    ? "paper-btn border-ember bg-ember/10 ring-1 ring-ember/40"
                    : "paper-clipping hover:border-foreground/45"
                }`}
              >
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-sm font-semibold text-foreground">{pack.name}</span>
                    {pack.savingsBadge && (
                      <Badge variant="success-light" size="xs" className="font-mono">
                        {pack.savingsBadge}
                      </Badge>
                    )}
                  </div>
                  <p className="mt-0.5 text-xs text-muted-foreground">{pack.description}</p>
                </div>
                <div className="shrink-0 text-right">
                  <span className="block font-display text-2xl font-extrabold tracking-tight text-foreground tabular-nums">
                    ${pack.priceUsd}
                  </span>
                  <span className="block font-mono text-[10px] text-muted-foreground">
                    {pack.credits} credits
                  </span>
                </div>
              </button>
            );
          })}
        </div>
      </div>

      <div className="paper-clipping rounded-sm p-3.5 text-xs">
        <p className="font-mono text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
          Work Credit Metering
        </p>
        <ul className="mt-2 space-y-1.5">
          <li className="flex items-center justify-between gap-2">
            <span className="text-muted-foreground">
              <ShieldCheck className="mr-1 inline size-3.5 text-fresh" aria-hidden="true" />
              Scheduled tracking &amp; sub-processor hack alerts
            </span>
            <span className="font-mono font-semibold text-fresh">
              {WORK_CREDIT_COSTS.trackingScan} credits
            </span>
          </li>
          <li className="flex items-center justify-between gap-2">
            <span className="text-muted-foreground">Live sub-processor blast radius refresh</span>
            <span className="font-mono font-semibold text-foreground">
              {WORK_CREDIT_COSTS.subprocessorRefresh} credits
            </span>
          </li>
          <li className="flex items-center justify-between gap-2">
            <span className="text-muted-foreground">Competitor head-to-head deep diff</span>
            <span className="font-mono font-semibold text-foreground">
              {WORK_CREDIT_COSTS.competitorDiff} credits
            </span>
          </li>
          <li className="flex items-center justify-between gap-2">
            <span className="font-semibold text-foreground">
              Full Ultra Deep Research Scan + Playbook
            </span>
            <span className="font-mono font-semibold text-ember">
              {WORK_CREDIT_COSTS.deepScan} credits
            </span>
          </li>
        </ul>
      </div>
    </div>
  );
}

function ReservationCheckoutPanel({
  selectedPackId,
  quote,
  email,
  targetDomain,
  activeDomain,
  reservePending,
  reserveResult,
  onEmailChange,
  onTargetDomainChange,
  onDismiss,
  onSubmit,
}: {
  selectedPackId: string | null;
  quote: MonitoringQuote;
  email: string;
  targetDomain: string;
  activeDomain?: string | undefined;
  reservePending: boolean;
  reserveResult: { ok: boolean; message?: string } | null;
  onEmailChange: (next: string) => void;
  onTargetDomainChange: (next: string) => void;
  onDismiss: () => void;
  onSubmit: (e: FormEvent) => void;
}) {
  const selectedPackName = selectedPackId
    ? CREDIT_TOPUP_PACKS.find((p) => p.id === selectedPackId)?.name
    : undefined;
  return (
    <div className="paper-well mt-5 rounded-sm p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <p className="text-sm font-semibold text-foreground">
            {selectedPackName
              ? `Selected: ${selectedPackName}`
              : `Selected: ${quote.label} — $${quote.monthlyPriceUsd}/mo (${quote.monthlyCredits} Work Credits)`}
          </p>
          <p className="text-xs text-muted-foreground">
            Join early access to reserve this monitoring plan and Work Credit bundle.
          </p>
        </div>
        <button
          type="button"
          onClick={onDismiss}
          className="text-xs font-medium text-muted-foreground hover:text-foreground"
        >
          Dismiss
        </button>
      </div>
      <p id="reservation-privacy" className="mt-3 text-xs text-muted-foreground">
        We save your email, plan and target domain to notify you about access. No payment is taken.{" "}
        {FEEDBACK_NOTICE}
      </p>
      <form
        aria-describedby="reservation-privacy"
        onSubmit={onSubmit}
        className="mt-3 grid gap-2 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto]"
      >
        <input
          type="email"
          required
          value={email}
          onChange={(e) => onEmailChange(e.target.value)}
          placeholder="Work email (e.g. sec@company.com)"
          aria-label="Work email for Deep Research activation"
          className="paper-well min-h-11 rounded-sm px-3 py-2 text-base sm:text-sm"
        />
        <input
          type="text"
          value={targetDomain}
          onChange={(e) => onTargetDomainChange(e.target.value)}
          placeholder={
            activeDomain ? `Target domain (${activeDomain})` : "Target domain (e.g. okta.com)"
          }
          aria-label="Target company domain"
          className="paper-well min-h-11 rounded-sm px-3 py-2 text-base sm:text-sm"
        />
        <button
          type="submit"
          disabled={reservePending}
          className="paper-btn-ink inline-flex min-h-11 items-center justify-center gap-2 rounded-sm px-4 py-2 text-xs font-semibold transition disabled:opacity-50"
        >
          {reservePending && <Loader2 className="size-3.5 animate-spin" />}
          Reserve &amp; Notify Me
        </button>
      </form>
      {reserveResult?.ok && (
        <p role="status" className="mt-2 flex items-center gap-1.5 text-xs font-medium text-fresh">
          <Check className="size-3.5" aria-hidden="true" />
          Saved! Your monitoring plan &amp; credit reservation has been logged.
        </p>
      )}
      {reserveResult && !reserveResult.ok && (
        <p role="alert" className="mt-2 text-xs text-cooked">
          {reserveResult.message}
        </p>
      )}
    </div>
  );
}

export function DeepResearchSection({
  activeCompanyName,
  activeDomain,
  sampleDomain,
  onPreviewDossier,
  previewLoading = false,
}: {
  activeCompanyName?: string | undefined;
  activeDomain?: string | undefined;
  sampleDomain?: string | undefined;
  onPreviewDossier: (domain?: string) => void;
  previewLoading?: boolean;
}) {
  const [companyCount, setCompanyCount] = useState(25);
  const [cadence, setCadence] = useState<ScanCadence>("every_other_day");
  const [selectedPackId, setSelectedPackId] = useState<string | null>(null);
  const [email, setEmail] = useState("");
  const [targetDomain, setTargetDomain] = useState("");
  const [reservationRequested, setReservationRequested] = useState(false);

  const submitReservation = useServerFn(sendFeedback);
  const quote = quoteMonitoringPlan({ companyCount, cadence });

  const [reservePending, setReservePending] = useState(false);
  const [reserveResult, setReserveResult] = useState<{ ok: boolean; message?: string } | null>(
    null,
  );

  const submitReservationRequest = async (e: FormEvent) => {
    e.preventDefault();
    if (reservePending) return;
    setReservePending(true);
    setReserveResult(null);
    try {
      const selectionSummary = selectedPackId
        ? `Credit pack: ${selectedPackId}`
        : `Plan: ${quote.label} ($${quote.monthlyPriceUsd}/mo, ${quote.monthlyCredits} credits)`;
      const domainNote = (
        targetDomain.trim() ||
        activeDomain ||
        sampleDomain ||
        "unspecified"
      ).trim();
      const res = await submitReservation({
        data: {
          message: `[Deep Research Plan] ${selectionSummary} · Target: ${domainNote}`,
          email,
        },
      });
      setReserveResult(res);
      if (res.ok) {
        setEmail("");
        setTargetDomain("");
      }
    } catch {
      setReserveResult({ ok: false, message: "Could not submit reservation right now." });
    } finally {
      setReservePending(false);
    }
  };

  const previewTarget = activeDomain ?? sampleDomain;

  return (
    <section
      id="deep-research"
      aria-labelledby="deep-research-title"
      className="mt-12 scroll-mt-28 md:scroll-mt-24"
    >
      <Frame>
        <FramePanel className="paper-sheet p-5 sm:p-8">
          <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
            <div className="min-w-0">
              <p className="font-mono text-[11px] font-medium uppercase tracking-[0.08em] text-ember">
                Pricing preview · reservations only
              </p>
              <h2
                id="deep-research-title"
                className="mt-1.5 font-display text-2xl font-bold tracking-[-0.02em] sm:text-3xl"
              >
                Deep Research &amp; Continuous Monitoring
              </h2>
              <p className="mt-1.5 max-w-2xl text-sm text-muted-foreground">
                Explore a free preview based on a saved report. These plans and prices are proposed.
                Reserving a plan saves your request without starting monitoring, running paid
                research or billing you.
              </p>
            </div>

            <button
              type="button"
              disabled={previewLoading || !previewTarget}
              onClick={() => onPreviewDossier(previewTarget)}
              className="paper-btn inline-flex min-h-11 w-full shrink-0 items-center justify-center gap-2 rounded-sm px-4 py-2 text-xs font-semibold text-foreground transition hover:border-ember disabled:opacity-50 sm:w-auto"
            >
              {previewLoading ? (
                <Loader2 className="size-3.5 animate-spin" aria-hidden="true" />
              ) : previewTarget ? (
                <CompanyLogo
                  domain={previewTarget}
                  name={activeCompanyName ?? previewTarget}
                  size="xs"
                />
              ) : (
                <Sparkles className="size-3.5 text-ember" aria-hidden="true" />
              )}
              {previewButtonText(activeCompanyName, previewTarget)}
            </button>
          </div>

          <div className="mt-6 grid gap-5 lg:grid-cols-[minmax(0,1.25fr)_minmax(0,1fr)]">
            <MonitoringPlanBuilder
              companyCount={companyCount}
              cadence={cadence}
              selectedPackId={selectedPackId}
              quote={quote}
              onSelectPreset={(nextCount, nextCadence) => {
                setSelectedPackId(null);
                setCompanyCount(nextCount);
                setCadence(nextCadence);
              }}
              onCompanyCountChange={(nextCount) => {
                setSelectedPackId(null);
                setCompanyCount(nextCount);
              }}
              onCadenceChange={(nextCadence) => {
                setSelectedPackId(null);
                setCadence(nextCadence);
              }}
              onStartMonitor={() => {
                setSelectedPackId(null);
                setReservationRequested(true);
              }}
            />

            <CreditTopupColumn
              selectedPackId={selectedPackId}
              onSelectPack={(packId) => {
                setSelectedPackId(packId);
                setReservationRequested(true);
              }}
            />
          </div>

          {reservationRequested && (
            <ReservationCheckoutPanel
              selectedPackId={selectedPackId}
              quote={quote}
              email={email}
              targetDomain={targetDomain}
              activeDomain={activeDomain}
              reservePending={reservePending}
              reserveResult={reserveResult}
              onEmailChange={setEmail}
              onTargetDomainChange={setTargetDomain}
              onDismiss={() => setReservationRequested(false)}
              onSubmit={(e) => void submitReservationRequest(e)}
            />
          )}
        </FramePanel>
      </Frame>
    </section>
  );
}
