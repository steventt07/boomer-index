import { createFileRoute } from "@tanstack/react-router";
import { queryOptions, useMutation, useQuery, useQueryClient, useSuspenseQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { useCallback, useEffect, useRef, useState, useTransition, type FormEvent } from "react";
import { Check, ChevronDown, ExternalLink, Flame, LayoutGrid, Link2, List, Loader2, Search, Sparkles, X } from "lucide-react";
import { boomerScore, getCachedLookup, getCohorts, getFortune500, getLeaderboard, getSecuritySummary, getVulnerabilityFeed, maintainFeeds, refreshSecuritySummary } from "@/lib/boomer.functions";
import { COOKED_LEVELS, cookedLevel, heat, type CookedLevel } from "@/lib/levels";
import type { PublicFeedRow } from "@/lib/feeds";
import type { LeaderboardData, LeaderboardRow } from "@/lib/leaderboard";
import { evidenceSummary, type BoomerResult, type Metric } from "@/lib/scoring";
import { UNCATEGORIZED_LABEL } from "@/lib/industry";
import { sendFeedback } from "@/lib/feedback.functions";
import { ALL_INDUSTRIES, availableIndustries, type IndustryFilter } from "@/lib/industry-stats";
import { IndustryAverages, IndustryFilterControl } from "@/components/industry-controls";
import { displayDate } from "@/lib/display-date";
import { ScoreHistory } from "@/components/score-history";
import { BiggestMovers, CompositeHistory, MethodologyChangelog } from "@/components/leaderboard-history";
import { CompanyLogo } from "@/components/company-logo";
import { CohortRankings } from "@/components/cohort-rankings";
import { SubprocessorsCard } from "@/components/subprocessors-card";
import { hostLabel } from "@/lib/url-host";

const DOMAIN_PARAM = /^(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/;

const leaderboardQueryOptions = (industry: IndustryFilter = ALL_INDUSTRIES) =>
  queryOptions({
    queryKey: ["leaderboard", industry],
    queryFn: () => getLeaderboard({ data: { industry } }),
    staleTime: 60_000,
  });

const vulnerabilityFeedQueryOptions = (industry: IndustryFilter = ALL_INDUSTRIES) =>
  queryOptions({
    queryKey: ["vulnerability-feed", industry],
    queryFn: () => getVulnerabilityFeed({ data: { industry } }),
    staleTime: 60_000,
  });

const fortune500QueryOptions = () =>
  queryOptions({
    queryKey: ["fortune500"],
    queryFn: () => getFortune500(),
    staleTime: 60_000,
  });

const cohortsQueryOptions = () =>
  queryOptions({
    queryKey: ["cohorts"],
    queryFn: () => getCohorts(),
    staleTime: 60_000,
  });

export const Route = createFileRoute("/")({
  staticData: { sitemap: true },
  validateSearch: (search: Record<string, unknown>): { company?: string } => {
    const raw = typeof search["company"] === "string" ? search["company"].trim().toLowerCase() : "";
    const cleaned = raw.replace(/^[a-z]+:\/\//, "").replace(/^www\./, "").split(/[/?#]/)[0] ?? "";
    return DOMAIN_PARAM.test(cleaned) ? { company: cleaned } : {};
  },
  loader: async ({ context }) => {
    await Promise.all([
      context.queryClient.ensureQueryData(leaderboardQueryOptions()),
      context.queryClient.ensureQueryData(vulnerabilityFeedQueryOptions()),
      context.queryClient.ensureQueryData(fortune500QueryOptions()),
      context.queryClient.ensureQueryData(cohortsQueryOptions()),
    ]);
  },
  head: () => ({
    meta: [
      { title: "Boomer Index — how cooked is their stack?" },
      { name: "description", content: "Type a company, get a sourced 0–100 score of how cooked its software stack is. Public signals only." },
      { property: "og:title", content: "Boomer Index" },
      { property: "og:description", content: "How cooked is their stack? Public signals, real sources." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
  }),
  component: Index,
});

const fmtW = (w: number) => `${Number.isInteger(w) ? w : w.toFixed(1)}%`;

function Index() {
  const { company: searchCompany } = Route.useSearch();
  const navigate = Route.useNavigate();
  const [query, setQuery] = useState("");
  const [boardIndustry, setBoardIndustry] = useState<IndustryFilter>(ALL_INDUSTRIES);
  const [feedIndustry, setFeedIndustry] = useState<IndustryFilter>(ALL_INDUSTRIES);
  const [boardSelection, setBoardSelection] = useState<IndustryFilter>(ALL_INDUSTRIES);
  const [feedSelection, setFeedSelection] = useState<IndustryFilter>(ALL_INDUSTRIES);
  const [boardPending, transitionBoard] = useTransition();
  const [feedPending, transitionFeed] = useTransition();
  const queryClient = useQueryClient();
  const resultRef = useRef<HTMLElement>(null);
  const loadedDomainRef = useRef<string | null>(null);
  const { data: board } = useSuspenseQuery(leaderboardQueryOptions(boardIndustry));
  const { data: feed } = useSuspenseQuery(vulnerabilityFeedQueryOptions(feedIndustry));
  const { data: fortune500 } = useSuspenseQuery(fortune500QueryOptions());
  const { data: cohorts } = useSuspenseQuery(cohortsQueryOptions());
  const lookup = useServerFn(boomerScore);
  const cachedLookup = useServerFn(getCachedLookup);
  const maintain = useServerFn(maintainFeeds);
  const refreshBoard = useCallback(() => {
    void queryClient.invalidateQueries({ queryKey: ["leaderboard"] });
    void queryClient.invalidateQueries({ queryKey: ["vulnerability-feed"] });
    void queryClient.invalidateQueries({ queryKey: ["fortune500"] });
    void queryClient.invalidateQueries({ queryKey: ["cohorts"] });
    void queryClient.invalidateQueries({ queryKey: ["history-composite"] });
    void queryClient.invalidateQueries({ queryKey: ["history-movers"] });
  }, [queryClient]);

  useEffect(() => {
    let active = true;
    maintain()
      .then((result) => {
        if (active && result.ok && (result.ingested || result.drained > 0)) refreshBoard();
      })
      .catch((error: unknown) => console.error("Feed refresh failed", error));
    return () => {
      active = false;
    };
  }, [maintain, refreshBoard]);
  const m = useMutation({
    mutationFn: (q: string) => lookup({ data: { query: q } }),
    onSuccess: (data) => {
      if (!data.ok) return;
      loadedDomainRef.current = data.result.company.domain;
      void refreshBoard();
      void navigate({
        to: "/",
        search: { company: data.result.company.domain },
        replace: true,
        resetScroll: false,
      });
    },
  });
  const cached = useMutation({
    mutationFn: (domain: string) => cachedLookup({ data: { domain } }),
    onSuccess: (data) => {
      if (!data.ok) return;
      loadedDomainRef.current = data.result.company.domain;
      void navigate({
        to: "/",
        search: { company: data.result.company.domain },
        replace: true,
        resetScroll: false,
      });
      requestAnimationFrame(() => resultRef.current?.scrollIntoView({ behavior: "smooth", block: "start" }));
    },
  });

  const triggerCached = cached.mutate;
  const resetLookup = m.reset;
  useEffect(() => {
    if (!searchCompany || searchCompany === loadedDomainRef.current) return;
    loadedDomainRef.current = searchCompany;
    resetLookup();
    triggerCached(searchCompany);
  }, [searchCompany, resetLookup, triggerCached]);

  const busy = m.isPending || cached.isPending;

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (query.trim().length >= 2 && !busy) {
      cached.reset();
      m.mutate(query.trim());
    }
  };

  const openCached = (domain: string) => {
    if (busy) return;
    loadedDomainRef.current = domain;
    m.reset();
    cached.mutate(domain);
  };

  const lookupCompany = (domain: string) => {
    if (busy) return;
    setQuery(domain);
    cached.reset();
    m.mutate(domain);
    requestAnimationFrame(() => resultRef.current?.scrollIntoView({ behavior: "smooth", block: "start" }));
  };

  const clearResult = () => {
    loadedDomainRef.current = null;
    m.reset();
    cached.reset();
    void navigate({ to: "/", search: {}, replace: true, resetScroll: false });
  };

  const res = cached.data ?? m.data;
  return (
    <div className="min-h-screen flex flex-col">
      <main className="flex-1 mx-auto w-full max-w-4xl px-4 pt-10 pb-16 sm:px-5 sm:pt-16 sm:pb-20">
        <header className="text-center">
          <img src="/favicon.svg" alt="" width={56} height={56} className="mx-auto mb-4 h-12 w-12 sm:h-14 sm:w-14" />
          <p className="font-mono text-xs uppercase tracking-[0.25em] text-muted-foreground">
            In an era of mass breaches
          </p>
          <h1 className="mt-4 font-display text-5xl sm:text-7xl font-bold tracking-tight text-foreground">
            Boomer <span className="text-ember">Index</span>
          </h1>
          <p className="mt-4 text-base sm:text-lg text-muted-foreground">How cooked is their stack? Public signals, real sources.</p>
          <div className="mx-auto mt-8 max-w-xl">
            <CookedScale />
          </div>
        </header>

        <form onSubmit={submit} className="mx-auto mt-8 flex max-w-xl flex-col gap-2 sm:mt-10 sm:flex-row">
          <label htmlFor="q" className="sr-only">Company name or domain</label>
          <div className="relative flex-1">
            <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
            <input
              id="q"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder='e.g. "okta.com" or "Okta"'
              className="h-12 w-full rounded-lg border-2 border-foreground bg-card pl-9 pr-3 text-base outline-hidden focus:ring-3 focus:ring-ember/40"
            />
          </div>
          <button
            type="submit"
            disabled={busy || query.trim().length < 2}
            className="inline-flex h-12 items-center justify-center gap-2 rounded-lg bg-primary px-5 font-semibold text-primary-foreground transition hover:bg-ember disabled:opacity-50"
          >
            {m.isPending ? <Loader2 className="size-4 animate-spin" /> : <Flame className="size-4" />}
            Check
          </button>
        </form>

        <section ref={resultRef} className="mt-12 scroll-mt-6" aria-live="polite">
          {busy && (
            <div className="mx-auto max-w-xl rounded-xl border border-border bg-card p-6 text-center">
              <Loader2 className="mx-auto size-6 animate-spin text-ember" />
              <p className="mt-3 font-medium">{cached.isPending ? "Opening the saved breakdown…" : "Reading the public record…"}</p>
              <p className="mt-1 text-sm text-muted-foreground">
                {cached.isPending ? "No fresh research needed." : "Research takes about 20–40 seconds. Grab a coffee."}
              </p>
            </div>
          )}
          {!busy && (m.isError || cached.isError) && <ErrorBox message="Something went wrong reaching the server. Please try again." />}
          {res && !res.ok && !busy && <ErrorBox message={res.message} />}
          {res && res.ok && !busy && (
            <ResultView key={res.result.company.domain} r={res.result} onSelect={openCached} loading={busy} onClear={clearResult} />
          )}
        </section>

        <CompositeHistory />
        <BiggestMovers onSelect={openCached} loading={busy} />
        <div className="mt-8 flex justify-end">
          <IndustryFilterControl label="Leaderboard industry" value={boardSelection} options={board.industries} pending={boardPending} onChange={(value) => {
            setBoardSelection(value);
            transitionBoard(() => setBoardIndustry(value));
          }} />
        </div>
        <FreshestShowcase rows={board.leastCooked} onSelect={openCached} loading={busy || boardPending} filtered={boardIndustry !== ALL_INDUSTRIES} />
        <Leaderboard board={board} onSelect={openCached} loading={busy || boardPending} filtered={boardIndustry !== ALL_INDUSTRIES} />
        <CohortRankings
          aiLabs={cohorts.aiLabs}
          yc={cohorts.yc}
          fortune500={fortune500}
          fortune500Summary={<SecuritySummaryCard />}
          onSelect={openCached}
          onLookup={lookupCompany}
          loading={busy}
        />
        <VulnerabilityFeed items={feed.items} onSelect={openCached} loading={busy || feedPending} industry={feedSelection} filterPending={feedPending} industries={availableIndustries([...board.industries, ...feed.industries])} onIndustryChange={(value) => {
          setFeedSelection(value);
          transitionFeed(() => setFeedIndustry(value));
        }} />
        <MethodologyChangelog />
        <HowWeScore />
        <FeedbackForm />
      </main>
      <footer className="border-t border-border py-6 text-center text-sm text-muted-foreground px-5">
        Public signals only. Not a security audit. We never scan or probe anyone's infrastructure.
      </footer>
    </div>
  );
}

function ErrorBox({ message }: { message: string }) {
  return (
    <div role="alert" className="mx-auto max-w-xl rounded-xl border-2 border-cooked/40 bg-card p-5 text-center text-foreground">
      {message}
    </div>
  );
}

function ResultView({
  r,
  onSelect,
  loading,
  onClear,
}: {
  r: BoomerResult;
  onSelect: (domain: string) => void;
  loading: boolean;
  onClear: () => void;
}) {
  const [copied, setCopied] = useState(false);
  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => {
    return () => {
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
    };
  }, []);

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
  return (
    <div>
      <div className="rounded-2xl border-2 border-foreground bg-card p-4 sm:p-8">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="grid min-w-0 flex-1 grid-cols-[auto_minmax(0,1fr)] items-center gap-3 sm:gap-4">
            <CompanyLogo src={r.company.logo} name={r.company.name} size="xl" eager />
            <div className="min-w-0">
              <h2 className="break-words sm:truncate font-display text-2xl sm:text-3xl font-bold">{r.company.name}</h2>
              <p className="break-all sm:truncate font-mono text-sm text-muted-foreground">{r.company.domain}</p>
              <span className="mt-2 inline-block max-w-full rounded-full border border-border bg-muted px-2.5 py-1 text-xs font-medium text-muted-foreground">
                {r.industry ? `Industry: ${r.industry}` : UNCATEGORIZED_LABEL}
              </span>
            </div>
          </div>
          <div className="flex shrink-0 items-center gap-1.5">
            <button
              type="button"
              onClick={() => void copyLink()}
              aria-label={`Copy link to ${r.company.name} report`}
              className="inline-flex min-h-10 items-center gap-1.5 rounded-lg border border-border bg-background px-3 py-1.5 text-xs font-medium text-foreground transition hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ember"
            >
              {copied ? <Check className="size-3.5 text-fresh" aria-hidden="true" /> : <Link2 className="size-3.5" aria-hidden="true" />}
              {copied ? "Copied" : "Copy link"}
            </button>
            <button
              type="button"
              onClick={onClear}
              aria-label="Close company report"
              className="inline-flex size-10 items-center justify-center rounded-lg border border-border bg-background text-muted-foreground transition hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ember"
            >
              <X className="size-4" aria-hidden="true" />
            </button>
          </div>
        </div>

        <div className="mt-8 text-center">
          {r.incomplete || r.score === null ? (
            <p className="mx-auto max-w-md font-display text-2xl font-bold">
              Incomplete — not enough public security data to score
            </p>
          ) : (
            <>
              <div className="font-display text-[6rem] sm:text-[8rem] leading-none font-bold tabular-nums" style={{ color: heat(r.score) }}>
                {r.score}
              </div>
              <div
                className="mx-auto mt-3 inline-block rounded-full px-4 py-1 font-semibold text-primary-foreground"
                style={{ backgroundColor: heat(r.score) }}
              >
                <LevelLabel level={cookedLevel(r.score)} />
              </div>
            </>
          )}
          <div className="mx-auto mt-5 max-w-sm">
            <div className="relative h-2 rounded-full" style={{ background: "var(--gradient-heat)" }}>
              {r.score !== null && (
                <span
                  className="absolute top-1/2 size-4 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-card bg-foreground"
                  style={{ left: `${r.score}%` }}
                />
              )}
            </div>
            <p className="mt-2 font-mono text-xs text-muted-foreground">0 = fresh · 100 = fully cooked</p>
          </div>
          <div className="mx-auto mt-6 max-w-lg">
            <CookedScale score={r.score} />
          </div>
        </div>

        <p className="mt-6 text-center text-xs text-muted-foreground">
          Last researched {displayDate(r.researchedAt)}
          {r.cached && <span className="ml-2 rounded bg-muted px-1.5 py-0.5 font-mono">cached</span>}
        </p>
        <p className="mt-1.5 text-center text-xs text-muted-foreground">
          {evidence.scoredMetrics} of {evidence.totalMetrics} metrics · {evidence.signalCount} sourced{" "}
          {evidence.signalCount === 1 ? "signal" : "signals"}
          {evidence.officialSources.length > 0 && ` · includes ${evidence.officialSources.join(", ")}`}
        </p>
      </div>

      <ScoreHistory key={r.company.domain} domain={r.company.domain} />

      {missingOthers.length > 0 && (
        <p className="mt-4 rounded-lg bg-muted p-4 text-sm text-muted-foreground">
          {allOthersMissing
            ? `No public data for ${missingOthers.map((m) => m.name).join(", ")} — the score is the security score alone.`
            : `No public data for ${missingOthers.map((m) => m.name).join(", ")} — their weights were redistributed proportionally across all available metrics.`}
        </p>
      )}

      <div className="mt-6 grid gap-4 sm:grid-cols-2">
        {r.metrics.map((m) => (
          <MetricCard key={m.key} m={m} wide={m.key === "security"} />
        ))}
      </div>
      <SubprocessorsCard key={r.company.domain} domain={r.company.domain} onSelect={onSelect} loading={loading} />
    </div>
  );
}

function MetricCard({ m, wide }: { m: Metric; wide: boolean }) {
  return (
    <article className={`rounded-xl border border-border bg-card p-5 ${wide ? "sm:col-span-2" : ""}`}>
      <div className="grid grid-cols-[minmax(0,1fr)_auto] items-start gap-3">
        <div className="min-w-0">
          <h3 className="font-display text-xl font-bold">{m.name}</h3>
          <p className="font-mono text-xs text-muted-foreground">
            weight {fmtW(m.usedWeight)}
            {m.usedWeight !== m.baseWeight && ` (base ${m.baseWeight}%)`}
          </p>
        </div>
        {m.noData || m.score === null ? (
          <span className="rounded-full bg-muted px-3 py-1 text-xs font-semibold text-muted-foreground">No data</span>
        ) : (
          <span className="font-mono text-2xl font-semibold tabular-nums" style={{ color: heat(m.score) }}>
            {m.score}
          </span>
        )}
      </div>
      <p className="mt-2 text-sm text-muted-foreground">{m.explanation}</p>
      {m.breakdown && m.breakdown.length > 0 && (
        <div className="mt-3 grid gap-2.5 sm:grid-cols-2 rounded-lg border border-border/70 bg-background/60 p-3">
          {m.breakdown.map((item) => {
            const pct = item.maxPoints > 0 ? Math.round((item.points / item.maxPoints) * 100) : 0;
            const tone = heat(pct);
            return (
              <div key={item.label} className="space-y-1">
                <div className="flex items-baseline justify-between gap-2 text-xs">
                  <span className="font-medium text-foreground">{item.label}</span>
                  <span className="font-mono font-semibold tabular-nums" style={{ color: tone }}>
                    {item.points}/{item.maxPoints} pts
                  </span>
                </div>
                <div className="h-1.5 overflow-hidden rounded-full bg-muted">
                  <div className="h-full rounded-full" style={{ width: `${pct}%`, backgroundColor: tone }} />
                </div>
                <p className="text-xs text-muted-foreground">{item.summary}</p>
              </div>
            );
          })}
        </div>
      )}
      {m.signals.length > 0 && (
        <ul className="mt-3 space-y-2 border-t border-border pt-3">
          {m.signals.map((s, i) => (
            <li key={i} className="text-sm">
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
          ))}
        </ul>
      )}
    </article>
  );
}

function FreshestShowcase({ rows, onSelect, loading, filtered }: { rows: LeaderboardRow[]; onSelect: (domain: string) => void; loading: boolean; filtered: boolean }) {
  const [view, setView] = useState<"grid" | "list">("grid");
  const fmt = displayDate;
  const toggle = (v: "grid" | "list", label: string, Icon: typeof List) => (
    <button
      type="button"
      onClick={() => setView(v)}
      aria-pressed={view === v}
      aria-label={label}
      className={`inline-flex size-9 items-center justify-center rounded-md transition ${view === v ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:text-foreground"}`}
    >
      <Icon className="size-4" />
    </button>
  );
  return (
    <section className="mt-4" aria-labelledby="freshest-title" aria-busy={loading}>
      <div className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-3">
        <h2 id="freshest-title" className="font-display text-3xl font-bold">Freshest 10</h2>
        {rows.length > 0 && (
          <div className="flex shrink-0 gap-1 rounded-lg border border-border bg-card p-1">
            {toggle("grid", "Grid view", LayoutGrid)}
            {toggle("list", "List view", List)}
          </div>
        )}
      </div>
      <p className="mt-2 text-sm text-muted-foreground">The lowest cooked scores so far, from lookups run here. Lower is fresher.</p>
      {rows.length === 0 ? (
        <div className="mt-5 rounded-xl border border-dashed border-border bg-card p-6 text-center text-sm text-muted-foreground">
          {filtered ? "No complete scores in this industry yet." : "No complete scores yet. Look a company up and it might land here."}
        </div>
      ) : view === "list" ? (
        <ol className="mt-5 divide-y divide-border overflow-hidden rounded-xl border border-border bg-card">
          {rows.slice(0, 10).map((row, i) => {
            const level = cookedLevel(row.score!);
            return (
              <li key={row.domain}>
                <button
                  type="button"
                  disabled={loading}
                  onClick={() => onSelect(row.domain)}
                  aria-label={`Number ${i + 1}: ${row.name}, score ${row.score}, ${level.name}. Open saved breakdown.`}
                  className="grid w-full grid-cols-[auto_auto_minmax(0,1fr)_auto] items-center gap-3 p-3 text-left transition hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ember disabled:cursor-wait disabled:opacity-60"
                >
                  <span className="w-6 font-mono text-xs font-bold text-muted-foreground">#{i + 1}</span>
                  <CompanyLogo src={row.logo} name={row.name} size="md" />
                  <span className="min-w-0">
                    <span className="block break-words sm:truncate font-semibold leading-tight">{row.name}</span>
                    <span className="block break-all sm:truncate font-mono text-xs text-muted-foreground">{row.domain}</span>
                    <span className="block text-xs text-muted-foreground">{row.industry ?? UNCATEGORIZED_LABEL}</span>
                    <time dateTime={row.scoredAt} className="block font-mono text-[10px] text-muted-foreground">{fmt(row.scoredAt)}</time>
                  </span>
                  <span className="shrink-0 text-right">
                    <span className="block font-mono text-lg font-semibold tabular-nums" style={{ color: heat(row.score!) }}>{row.score}</span>
                    <span className="block text-xs text-muted-foreground"><LevelLabel level={level} /></span>
                  </span>
                </button>
              </li>
            );
          })}
        </ol>
      ) : (
        <ol className="mt-5 grid gap-3 sm:grid-cols-2">
          {rows.slice(0, 10).map((row, i) => {
            const level = cookedLevel(row.score!);
            return (
              <li key={row.domain}>
                <button
                  type="button"
                  disabled={loading}
                  onClick={() => onSelect(row.domain)}
                  aria-label={`Number ${i + 1}: ${row.name}, score ${row.score}, ${level.name}. Open saved breakdown.`}
                  className="relative grid h-full w-full grid-cols-[auto_minmax(0,1fr)] items-center gap-3 rounded-xl border border-border bg-card p-4 text-left transition hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary disabled:cursor-wait disabled:opacity-60"
                >
                  <CompanyLogo src={row.logo} name={row.name} size="lg" shape="circle" />
                  <span className="min-w-0">
                    <span className="block truncate font-semibold leading-tight">{row.name}</span>
                    <span className="block text-xs text-muted-foreground">{row.industry ?? UNCATEGORIZED_LABEL}</span>
                    <span className="mt-1 flex items-baseline gap-2 font-mono text-sm">
                      <span className="font-semibold tabular-nums" style={{ color: heat(row.score!) }}>{row.score}</span>
                      <span className="truncate text-xs text-muted-foreground"><LevelLabel level={level} /></span>
                    </span>
                    <span className="mt-0.5 block font-mono text-[10px] uppercase text-muted-foreground">#{i + 1} · {fmt(row.scoredAt)}</span>
                  </span>
                </button>
              </li>
            );
          })}
        </ol>
      )}
    </section>
  );
}

function Leaderboard({ board, onSelect, loading, filtered }: { board: LeaderboardData; onSelect: (domain: string) => void; loading: boolean; filtered: boolean }) {
  const empty = board.recent.length === 0;
  return (
    <section className="mt-14" aria-labelledby="board-title" aria-busy={loading}>
      <h2 id="board-title" className="font-display text-3xl font-bold">The board</h2>
      <p className="mt-2 text-sm text-muted-foreground">Based on public signals from lookups people ran here.</p>
      {empty ? (
        <div className="mt-5 rounded-xl border border-dashed border-border bg-card p-6 text-center text-sm text-muted-foreground">
          {filtered ? "No complete scores in this industry yet. Choose another industry or All industries." : "Nobody's been scored yet. Look a company up and it'll land here."}
        </div>
      ) : (
        <div className="mt-5 grid gap-4 lg:grid-cols-3">
          <BoardList title="Least cooked" rows={board.leastCooked} onSelect={onSelect} loading={loading} />
          <BoardList title="Most cooked" rows={board.mostCooked} onSelect={onSelect} loading={loading} />
          <BoardList title="Recently scored" rows={board.recent} onSelect={onSelect} loading={loading} />
        </div>
      )}
      <IndustryAverages groups={board.industryAverages} />
    </section>
  );
}

function BoardList({ title, rows, onSelect, loading }: { title: string; rows: LeaderboardRow[]; onSelect: (domain: string) => void; loading: boolean }) {
  return (
    <section className="rounded-xl border border-border bg-card p-4" aria-label={title}>
      <h3 className="font-display text-lg font-semibold">{title}</h3>
      <div className="mt-3 flex justify-between font-mono text-[11px] uppercase tracking-wider text-muted-foreground"><span>Company</span><span>Score</span></div>
      {rows.length === 0 ? (
        <p className="mt-4 text-sm text-muted-foreground">No complete scores yet. Look a company up and it'll land here.</p>
      ) : (
        <ol className="mt-1 -mx-2">
          {rows.map((row) => (
            <li key={row.domain}>
              <BoardRow row={row} onSelect={onSelect} disabled={loading} />
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}

function BoardRow({ row, onSelect, disabled }: { row: LeaderboardRow; onSelect: (domain: string) => void; disabled: boolean }) {
  const date = displayDate(row.scoredAt);
  const scoreLabel = row.incomplete ? "Incomplete" : `Score ${row.score}, ${cookedLevel(row.score!).name}`;
  return (
    <button
      type="button"
      disabled={disabled}
      onClick={() => onSelect(row.domain)}
      aria-label={`${row.name}, ${scoreLabel}, scored ${date}. Open saved breakdown.`}
      className="w-full rounded-lg px-2 py-2.5 text-left transition hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ember disabled:cursor-wait disabled:opacity-60"
    >
      <span className="flex items-center gap-3">
        <CompanyLogo src={row.logo} name={row.name} size="md" />
        <span className="min-w-0 flex-1">
          <span className="block break-words sm:truncate font-semibold leading-tight">{row.name}</span>
          <span className="block break-all sm:truncate font-mono text-xs text-muted-foreground">{row.domain}</span>
          <span className="block text-xs text-muted-foreground">{row.industry ?? UNCATEGORIZED_LABEL}</span>
        </span>
        {row.incomplete ? (
          <span className="rounded-full bg-muted px-2.5 py-1 text-xs font-semibold text-muted-foreground">Incomplete</span>
        ) : (
          <span className="shrink-0 text-right font-mono">
            <span className="block text-base font-semibold tabular-nums" style={{ color: heat(row.score!) }}>{row.score}</span>
            <span className="block text-[11px] text-muted-foreground"><LevelLabel level={cookedLevel(row.score!)} /></span>
          </span>
        )}
      </span>
      <time dateTime={row.scoredAt} className="mt-1 block pl-12 font-mono text-[10px] text-muted-foreground">{date}</time>
    </button>
  );
}

function VulnerabilityFeed({ items, onSelect, loading, industry, industries, onIndustryChange, filterPending }: { items: PublicFeedRow[]; onSelect: (domain: string) => void; loading: boolean; industry: IndustryFilter; industries: string[]; onIndustryChange: (value: IndustryFilter) => void; filterPending: boolean }) {
  return (
    <section className="mt-14" aria-labelledby="feed-title">
      <h2 id="feed-title" className="font-display text-3xl font-bold">Recently breached / vulnerable</h2>
      <p className="mt-2 text-sm text-muted-foreground">
        From CISA’s Known Exploited Vulnerabilities catalog and public news. Based on lookups and public feeds, not a complete list.
      </p>
      <div className="mt-4 flex justify-end">
        <IndustryFilterControl label="Feed industry" value={industry} options={industries} onChange={onIndustryChange} pending={filterPending} />
      </div>
      {items.length === 0 ? (
        <div className="mt-5 rounded-xl border border-dashed border-border bg-card p-6 text-center text-sm text-muted-foreground">
          {industry === ALL_INDUSTRIES ? "Nothing mappable in the latest public feeds yet." : "No recent feed items in this industry. Choose another industry or All industries."}
        </div>
      ) : (
        <div className="mt-5 grid grid-cols-1 gap-3 md:grid-cols-2">
          {items.map((item) => (
            <FeedItem key={`${item.domain ?? item.companyName}:${item.cveId ?? item.sourceUrl}`} item={item} onSelect={onSelect} loading={loading} />
          ))}
        </div>
      )}
    </section>
  );
}

function FeedItem({ item, onSelect, loading }: { item: PublicFeedRow; onSelect: (domain: string) => void; loading: boolean }) {
  const date = displayDate(item.date);
  const content = (
    <>
      <span className="flex items-center gap-3">
        <CompanyLogo src={item.logo} name={item.companyName} size="md" />
        <span className="min-w-0 flex-1">
          <span className="block break-words sm:truncate font-semibold leading-tight">{item.companyName}</span>
          <span className="mt-0.5 block font-mono text-xs text-muted-foreground">{item.cveId ?? "Public news"}</span>
          <span className="block text-xs text-muted-foreground">{item.industry ?? UNCATEGORIZED_LABEL}</span>
        </span>
        {item.score === null ? (
          <span className="shrink-0 rounded-full bg-muted px-2.5 py-1 text-xs font-semibold text-muted-foreground">Not scored yet</span>
        ) : (
          <span className="shrink-0 text-right">
            <span className="block font-mono text-lg font-semibold tabular-nums" style={{ color: heat(item.score) }}>{item.score}</span>
            <span className="block text-xs text-muted-foreground"><LevelLabel level={cookedLevel(item.score)} /></span>
          </span>
        )}
      </span>
      <span className="mt-3 block break-words text-sm font-medium leading-snug">{item.headline}</span>
      <span className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
        <time dateTime={item.date}>{date}</time>
        {item.moreCount > 0 && <span>{item.moreCount} more in the last 90 days</span>}
      </span>
    </>
  );

  return (
    <article className="min-w-0 rounded-xl border border-border bg-card p-4">
      {item.score === null ? (
        <div>{content}</div>
      ) : (
        <button
          type="button"
          disabled={loading}
          onClick={() => onSelect(item.domain!)}
          aria-label={`${item.companyName}, score ${item.score}. Open saved breakdown.`}
          className="block w-full text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ember disabled:cursor-wait disabled:opacity-60"
        >
          {content}
        </button>
      )}
      <a
        href={item.sourceUrl}
        target="_blank"
        rel="noopener noreferrer"
        className="mt-3 inline-flex items-center gap-1 font-mono text-xs text-ember underline-offset-2 hover:underline"
      >
        {item.cveId ? "NVD" : hostLabel(item.sourceUrl)} <ExternalLink className="size-3" />
      </a>
    </article>
  );
}

function LevelLabel({ level }: { level: CookedLevel }) {
  return (
    <>
      <span aria-hidden="true" className="mr-1">{level.emoji}</span>
      {level.name}
    </>
  );
}

function CookedScale({ score }: { score?: number | null }) {
  const active = typeof score === "number" ? cookedLevel(score) : null;
  return (
    <div>
      <ol className="grid grid-cols-5 gap-1.5" aria-label="Cooked levels">
        {COOKED_LEVELS.map((l) => {
          const isActive = active?.name === l.name;
          return (
            <li key={l.name} className="min-w-0">
              <span aria-hidden="true" className="mb-1 block text-center text-sm leading-none">{l.emoji}</span>
              <div
                className={isActive ? "h-3 rounded-full" : "h-2 rounded-full"}
                style={{
                  backgroundColor: heat((l.min + l.max) / 2),
                  opacity: active && !isActive ? 0.3 : 1,
                  outline: isActive ? "2px solid var(--color-foreground)" : "none",
                  outlineOffset: "2px",
                }}
              />
              <p
                className={`mt-1.5 break-words leading-tight text-[10px] sm:text-[11px] font-semibold ${isActive ? "text-foreground" : "text-muted-foreground"}`}
                title={l.name}
              >
                {l.name}
              </p>
              <p className="truncate font-mono text-[10px] text-muted-foreground">
                {l.min}–{l.max}
              </p>
            </li>
          );
        })}
      </ol>
      {active && <p className="mt-3 text-center text-sm text-muted-foreground">{active.blurb}</p>}
    </div>
  );
}

function SecuritySummaryCard() {
  const qc = useQueryClient();
  const fetchSummary = useServerFn(getSecuritySummary);
  const refresh = useServerFn(refreshSecuritySummary);
  const { data, isPending, isError } = useQuery({ queryKey: ["security-summary"], queryFn: () => fetchSummary() });
  const m = useMutation({
    mutationFn: () => refresh(),
    onSuccess: (res) => {
      if (res.ok) qc.setQueryData(["security-summary"], res.state);
    },
  });
  const summary = data?.summary ?? null;
  const date = summary ? displayDate(summary.generatedAt) : null;

  return (
    <section className="mt-4 rounded-xl border-2 border-foreground bg-card p-5" aria-labelledby="f500-summary-title" aria-busy={m.isPending}>
      <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-start">
        <div className="min-w-0">
          <h3 id="f500-summary-title" className="flex items-center gap-2 font-display text-xl font-bold">
            <Sparkles className="size-4 shrink-0 text-ember" aria-hidden="true" /> What the security signals say
          </h3>
          <p className="mt-1 text-xs text-muted-foreground">
            AI summary of the sourced security signals across scored Fortune 500 companies. Every point links its sources.
          </p>
        </div>
        {data && data.companyCount > 0 && (data.stale || !summary) && (
          <button
            type="button"
            onClick={() => m.mutate()}
            disabled={m.isPending}
            className="inline-flex shrink-0 items-center justify-center gap-2 rounded-lg bg-primary px-3 py-2.5 sm:py-2 text-sm font-semibold text-primary-foreground transition hover:bg-ember disabled:opacity-50"
          >
            {m.isPending ? <Loader2 className="size-4 animate-spin" /> : <Sparkles className="size-4" />}
            {summary ? "Update summary" : "Summarize"}
          </button>
        )}
      </div>

      {isPending && <p className="mt-4 text-sm text-muted-foreground">Loading…</p>}
      {isError && <p className="mt-4 text-sm text-muted-foreground">The summary isn't available right now.</p>}
      {m.isPending && <p className="mt-4 text-sm text-muted-foreground">Reading every sourced signal… this takes up to a minute.</p>}
      {m.data && !m.data.ok && <p className="mt-4 text-sm text-destructive">{m.data.message}</p>}
      {m.isError && <p className="mt-4 text-sm text-destructive">Something went wrong reaching the server. Please try again.</p>}
      {data && data.companyCount === 0 && (
        <p className="mt-4 text-sm text-muted-foreground">No scored Fortune 500 company has sourced security signals yet. Check back as scores land.</p>
      )}
      {data && data.companyCount > 0 && !summary && !m.isPending && (
        <p className="mt-4 text-sm text-muted-foreground">No summary yet for the {data.companyCount} scored companies.</p>
      )}

      {summary && (
        <div className="mt-4">
          <p className="font-medium">{summary.headline}</p>
          <ul className="mt-3 space-y-3">
            {summary.themes.map((theme) => (
              <li key={theme.title} className="rounded-lg border border-border bg-background p-3">
                <p className="font-semibold">{theme.title}</p>
                <p className="mt-1 text-sm text-muted-foreground">{theme.summary}</p>
                <ul className="mt-2 flex flex-wrap gap-x-3 gap-y-1">
                  {theme.sources.map((url) => (
                    <li key={url}>
                      <a href={url} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 font-mono text-xs text-ember underline-offset-2 hover:underline">
                        {hostLabel(url)} <ExternalLink className="size-3" aria-hidden="true" />
                      </a>
                    </li>
                  ))}
                </ul>
              </li>
            ))}
          </ul>
          <p className="mt-3 text-xs text-muted-foreground">
            Covers {summary.companyCount} companies and {summary.signalCount} sourced signals · written {date}
            {data?.stale ? " · newer scores have landed since" : ""}. AI-written; check the sources.
          </p>
        </div>
      )}
    </section>
  );
}

function HowWeScore() {
  return (
    <details className="group mt-14 rounded-xl border border-border bg-card p-5">
      <summary className="flex cursor-pointer list-none items-center justify-between font-display text-xl font-bold">
        How we score
        <ChevronDown className="size-5 transition group-open:rotate-180" />
      </summary>
      <div className="mt-4 space-y-3 text-sm text-muted-foreground">
        <p>Higher = more cooked. Every signal must link to a public source, or we drop it.</p>
        <p>The scale: {COOKED_LEVELS.map((l) => `${l.emoji} ${l.name} ${l.min}–${l.max}`).join(" · ")}.</p>
        <ul className="list-disc space-y-1 pl-5">
          <li><b className="text-foreground">Security posture — 45%.</b> Broken into four additive sub-pillars (0–100): incident history (0–65 pts: +22 within 12m, +15 for 12–36m, +8 for 36–60m, max across web/news/SEC, plus +5 for SEC 8-K Item 1.05), disclosure &amp; bounty (0–13 pts: 0 verified paid bounty/full safe harbor on Disclose.io, 4 basic VDP/bounty, 13 otherwise), certifications &amp; audits (0–14 pts: −5 SOC 2, −4 ISO 27001, −8 FedRAMP Authorized, max 14 pts credit), and trust transparency (0–8 pts: 0 with a public trust/security center).</li>
          <li><b className="text-foreground">Vulnerabilities fixed — 15%.</b> Combines the unpatched CVE share from the last 3 years with a graduated median fix-speed curve (up to 7 days 0, 30 days 10, 60 days 25, 90 days 40, longer 60). Candidates are prioritized via CISA KEV and FIRST EPSS exploitation probability, with dated fix evidence from CVE.org timelines, GitHub commits/PRs/releases, OSV.dev fix links, GitHub Security Advisories, vendor CSAF feeds, or MITRE CNA-verified NVD records (at least 3 official dated fixes needed). CISA KEV membership, due dates, and EPSS percentages stay context-only.</li>
          <li><b className="text-foreground">Time to deployment — 15%.</b> Release cadence: daily 10, weekly 20, biweekly 30, monthly 40, quarterly 65, annual 85. Measured first per active public GitHub repo, declared changelog Atom/RSS feed, or public changelog page (excluding boilerplate dates; median gap in the last 180 days, at least 3 releases needed) — up to 3 days 10, 10 days 20, 21 days 30, 45 days 40, 120 days 65, longer 85.</li>
          <li><b className="text-foreground">Reliability — 15%.</b> Starts at 30. +15 per deduplicated notable outage in 2 years (combining research, availability reports, and declared public status-page feeds, max +60), −15 for a public status page.</li>
          <li><b className="text-foreground">Agentic readiness — 10%.</b> 100, minus 35 for a public API, 25 for OpenAPI docs (including APIs.guru &amp; verified GitHub org repos), 40 for an official MCP server (including the MCP Registry &amp; verified GitHub org repos). Claims require public source URLs.</li>
        </ul>
        <p>For Vulnerabilities fixed, “No data” means no dated fix record was found in the sources checked; official-only scoring needs at least 3.</p>
        <p>Weights are fixed (45% / 15% / 15% / 15% / 10%). If any non-security metric has no public data, the weights of all remaining available metrics (including security) are scaled up proportionally to sum to 100%. No security data means no score at all.</p>
        <p>Results are cached for 7 days. Scores saved before a rule change keep the old rules until they're re-researched.</p>
      </div>
    </details>
  );
}

function FeedbackForm() {
  const send = useServerFn(sendFeedback);
  const [message, setMessage] = useState("");
  const [email, setEmail] = useState("");
  const m = useMutation({ mutationFn: send, onSuccess: (r) => { if (r.ok) { setMessage(""); setEmail(""); } } });
  const submit = (e: FormEvent) => { e.preventDefault(); m.mutate({ data: { message, email } }); };
  return (
    <section aria-labelledby="feedback-title" className="mx-auto mt-12 max-w-xl rounded-2xl border border-border bg-card p-5">
      <h2 id="feedback-title" className="font-display text-2xl font-bold">Got feedback?</h2>
      <p className="mt-1 text-sm text-muted-foreground">Ideas, bugs, wrong data — tell us and we'll cook up a fix.</p>
      <form onSubmit={submit} className="mt-4 space-y-3">
        <label className="block text-sm font-medium">Your feedback
          <textarea required minLength={5} maxLength={2000} rows={4} value={message} onChange={(e) => setMessage(e.target.value)}
            className="mt-1 w-full rounded-lg border border-input bg-background p-3 text-sm" />
        </label>
        <label className="block text-sm font-medium">Email (optional)
          <input type="email" maxLength={200} value={email} onChange={(e) => setEmail(e.target.value)}
            className="mt-1 w-full rounded-lg border border-input bg-background p-3 text-sm" />
        </label>
        <button type="submit" disabled={m.isPending} className="inline-flex items-center gap-2 rounded-lg bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground disabled:opacity-60">
          {m.isPending && <Loader2 className="h-4 w-4 animate-spin" />}Send feedback
        </button>
        {m.data?.ok && <p role="status" className="text-sm">Thanks — got it! 🙌</p>}
        {m.data && !m.data.ok && <p role="alert" className="text-sm text-cooked">{m.data.message}</p>}
        {m.isError && <p role="alert" className="text-sm text-cooked">Couldn't send that. Please try again.</p>}
      </form>
    </section>
  );
}
