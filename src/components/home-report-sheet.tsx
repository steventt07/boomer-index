import { lazy, useEffect } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { Sheet, SheetContent, SheetDescription, SheetTitle } from "@/components/ui/sheet";
import { LookupProgress } from "@/components/lookup-progress";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { useSequencedLookup, type FreshLookupEntry } from "@/components/report-lookup";
import { boomerScore, getCachedLookup } from "@/lib/boomer.functions";
import type { BoomerResult } from "@/lib/scoring";
import type { SearchCandidate as SearchEntry } from "@/lib/search-suggestions";
import { sanitizeText } from "@/lib/safe-text";

type LookupResponse =
  Awaited<ReturnType<typeof getCachedLookup>> | Awaited<ReturnType<typeof boomerScore>>;

const ResultView = lazy(() =>
  import("@/components/result-view").then((m) => ({ default: m.ResultView })),
);
const CompareView = lazy(() =>
  import("@/components/compare-view").then((m) => ({ default: m.CompareView })),
);
function buildDrawerMeta({
  busy,
  lookupErrorMessage,
  resOk,
  compareOpen,
}: {
  busy: boolean;
  lookupErrorMessage: string | null;
  resOk: boolean;
  compareOpen: boolean;
}) {
  if (busy) {
    return {
      title: "Looking up company",
      description: "Fetching public security signals and computing Boomer Index score.",
    };
  }
  if (lookupErrorMessage) {
    return {
      title: "Report unavailable",
      description: "We could not load a security scorecard for that query.",
    };
  }
  if (resOk && compareOpen) {
    return {
      title: "Compare companies",
      description: "Side-by-side security scorecard comparison.",
    };
  }
  if (resOk) {
    return {
      title: "Company report",
      description: "Boomer Index scorecard and sourced evidence.",
    };
  }
  return {
    title: "Company report",
    description: "Boomer Index company scorecard.",
  };
}

function getCompareErrorMessage(
  isError: boolean,
  compareRes: LookupResponse | undefined,
): string | null {
  if (isError) return "Couldn't load comparison target. Please try again.";
  if (compareRes && !compareRes.ok) return compareRes.message;
  return null;
}

function getLookupResult(res: LookupResponse | undefined): BoomerResult | undefined {
  return res?.ok ? res.result : undefined;
}

function HomeSheetBody({
  drawerTitle,
  drawerDescription,
  busy,
  pendingLive,
  pendingLabel,
  lookupErrorMessage,
  primaryResult,
  secondaryResult,
  compareOpen,
  compareBusy,
  compareError,
  showingReport,
  searchIndex,
  onClear,
  onToggleCompare,
  onPickCandidate,
  onSubmitQuery,
  onSwap,
  onClearSecondary,
  onSelect,
  onAddToStack,
  onRefreshStale,
  onOpenDeepScan,
}: {
  drawerTitle: string;
  drawerDescription: string;
  busy: boolean;
  pendingLive: boolean;
  pendingLabel?: string | undefined;
  lookupErrorMessage: string | null;
  primaryResult: BoomerResult | undefined;
  secondaryResult: BoomerResult | null;
  compareOpen: boolean;
  compareBusy: boolean;
  compareError: string | null;
  showingReport: boolean;
  searchIndex: SearchEntry[];
  onClear: () => void;
  onToggleCompare: () => void;
  onPickCandidate: (candidate: { domain: string; hasLookup: boolean }) => void;
  onSubmitQuery: (q: string) => void;
  onSwap: () => void;
  onClearSecondary: (primaryDomain: string) => void;
  onSelect: (domain: string) => void;
  onAddToStack: (domain: string) => void;
  onRefreshStale: (domain: string) => void;
  onOpenDeepScan: (result: BoomerResult) => void;
}) {
  return (
    <SheetContent
      side="right"
      hideClose={showingReport}
      className="w-full overflow-y-auto overscroll-contain p-4 sm:max-w-2xl sm:p-6 lg:max-w-3xl"
    >
      <SheetTitle className="sr-only">{drawerTitle}</SheetTitle>
      <SheetDescription className="sr-only">{drawerDescription}</SheetDescription>
      {busy && (
        <div className="pt-8">
          <LookupProgress
            mode={pendingLive ? "fresh" : "cached"}
            label={pendingLive ? pendingLabel : undefined}
          />
        </div>
      )}
      {lookupErrorMessage && (
        <div className="pt-8">
          <ErrorBox message={lookupErrorMessage} />
        </div>
      )}
      {primaryResult && !busy && compareOpen && (
        <div className="mb-6 pt-6">
          <CompareView
            primary={primaryResult}
            secondary={secondaryResult}
            loadingSecondary={compareBusy}
            errorSecondary={compareError}
            searchIndex={searchIndex}
            onPickCandidate={onPickCandidate}
            onSubmitQuery={onSubmitQuery}
            onSwap={onSwap}
            onClearSecondary={() => onClearSecondary(primaryResult.company.domain)}
            onCloseCompare={onToggleCompare}
          />
        </div>
      )}
      {showingReport && primaryResult && (
        <ResultView
          key={primaryResult.company.domain}
          r={primaryResult}
          onSelect={onSelect}
          loading={busy}
          onClear={onClear}
          onCompare={onToggleCompare}
          onAddToStack={onAddToStack}
          onRefreshStale={onRefreshStale}
          onOpenDeepScan={onOpenDeepScan}
          comparing={compareOpen}
          inDrawer
        />
      )}
    </SheetContent>
  );
}

export default function HomeReportSheet({
  res,
  busy,
  pendingLive,
  pendingLabel,
  lookupErrorMessage,
  searchCompany,
  searchCompare,
  compareOpen,
  deepScanOpen,
  loadedCompareRef,
  loadedDomainRef,
  sharedFreshRef,
  searchIndex,
  onClear,
  onSetCompareOpen,
  onSyncSearchParams,
  onRefreshBoard,
  onSelect,
  onAddToStack,
  onRefreshStale,
  onOpenDeepScan,
  onSwapPrimary,
}: {
  res: LookupResponse | undefined;
  busy: boolean;
  pendingLive: boolean;
  pendingLabel?: string | undefined;
  lookupErrorMessage: string | null;
  searchCompany?: string | undefined;
  searchCompare?: string | undefined;
  compareOpen: boolean;
  deepScanOpen: boolean;
  loadedCompareRef: React.RefObject<string | null>;
  loadedDomainRef: React.RefObject<string | null>;
  sharedFreshRef: React.RefObject<Record<string, FreshLookupEntry<BoomerResult>>>;
  searchIndex: SearchEntry[];
  onClear: () => void;
  onSetCompareOpen: (open: boolean) => void;
  onSyncSearchParams: (company?: string, compare?: string) => void;
  onRefreshBoard: () => void;
  onSelect: (domain: string) => void;
  onAddToStack: (domain: string) => void;
  onRefreshStale: (domain: string) => void;
  onOpenDeepScan: (result: BoomerResult) => void;
  onSwapPrimary: (secondResult: BoomerResult, firstDomain: string) => void;
}) {
  const queryClient = useQueryClient();
  const lookup = useServerFn(boomerScore);
  const cachedLookup = useServerFn(getCachedLookup);

  const compare = useSequencedLookup<BoomerResult>({
    runCached: (domain) => cachedLookup({ data: { domain } }),
    runLive: (q) => lookup({ data: { query: q } }),
    sharedFreshRef,
    onCommit: (data, kind) => {
      if (!data.ok) return;
      loadedCompareRef.current = data.result.company.domain;
      queryClient.setQueryData(["company-lookup", data.result.company.domain], data.result);
      if (kind === "live") onRefreshBoard();
      onSyncSearchParams(loadedDomainRef.current ?? searchCompany, data.result.company.domain);
    },
  });

  const triggerCompareCached = compare.startCached;
  const hasCompareDomain = compare.hasDomainLoadedOrPending;
  useEffect(() => {
    if (!searchCompare || searchCompare === loadedCompareRef.current) return;
    if (hasCompareDomain(searchCompare)) {
      loadedCompareRef.current = searchCompare;
      return;
    }
    loadedCompareRef.current = searchCompare;
    onSetCompareOpen(true);
    triggerCompareCached(searchCompare);
  }, [searchCompare, loadedCompareRef, onSetCompareOpen, hasCompareDomain, triggerCompareCached]);

  const primaryResult = getLookupResult(res);
  const compareRes = compare.response;
  const secondaryResult = compare.result ?? null;
  const compareBusy = compare.busy;
  const compareError = getCompareErrorMessage(compare.isError, compareRes);
  const showingReport = Boolean(primaryResult && !busy && !(compareOpen && secondaryResult));
  const drawerOpen = Boolean((busy || lookupErrorMessage || primaryResult) && !deepScanOpen);
  const drawerMeta = buildDrawerMeta({
    busy,
    lookupErrorMessage,
    resOk: Boolean(primaryResult),
    compareOpen,
  });

  const handleClear = () => {
    compare.clear();
    onClear();
  };

  const handleToggleCompare = () => {
    const next = !compareOpen;
    onSetCompareOpen(next);
    if (!next) {
      loadedCompareRef.current = null;
      compare.clear();
      onSyncSearchParams(loadedDomainRef.current ?? searchCompany);
    }
  };

  const handleSwap = () => {
    if (!primaryResult || !secondaryResult) return;
    const first = primaryResult.company.domain;
    loadedCompareRef.current = first;
    compare.applyLocal(primaryResult, { notifyCommit: false });
    onSwapPrimary(secondaryResult, first);
  };

  return (
    <Sheet
      open={drawerOpen}
      onOpenChange={(open) => {
        if (!open) handleClear();
      }}
    >
      <HomeSheetBody
        drawerTitle={drawerMeta.title}
        drawerDescription={drawerMeta.description}
        busy={busy}
        pendingLive={pendingLive}
        pendingLabel={pendingLabel}
        lookupErrorMessage={lookupErrorMessage}
        primaryResult={primaryResult}
        secondaryResult={secondaryResult}
        compareOpen={compareOpen}
        compareBusy={compareBusy}
        compareError={compareError}
        showingReport={showingReport}
        searchIndex={searchIndex}
        onClear={handleClear}
        onToggleCompare={handleToggleCompare}
        onPickCandidate={({ domain, hasLookup }) => {
          loadedCompareRef.current = domain;
          if (hasLookup) compare.startCached(domain);
          else compare.startLive(domain);
        }}
        onSubmitQuery={(q) => {
          compare.startLive(q);
        }}
        onSwap={handleSwap}
        onClearSecondary={(primaryDomain) => {
          loadedCompareRef.current = null;
          compare.clear();
          onSyncSearchParams(primaryDomain);
        }}
        onSelect={onSelect}
        onAddToStack={(domain) => {
          compare.clear();
          onAddToStack(domain);
        }}
        onRefreshStale={onRefreshStale}
        onOpenDeepScan={onOpenDeepScan}
      />
    </Sheet>
  );
}

function ErrorBox({ message }: { message: string }) {
  return (
    <Alert
      variant="destructive"
      className="paper-sheet mx-auto max-w-xl grid-cols-1 justify-items-center border-2 border-cooked/60 p-5 text-center text-foreground"
    >
      <AlertDescription className="col-start-1 text-center text-foreground">
        {sanitizeText(message, 400)}
      </AlertDescription>
    </Alert>
  );
}
