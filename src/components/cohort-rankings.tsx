import { scoreWarning } from "@/lib/score-display";
import type { ReportFlags } from "@/lib/scored-companies";
import { Download, Search, X } from "lucide-react";
import {
  createContext,
  useContext,
  useId,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
} from "react";
import {
  CohortDistributionHistogram,
  CohortDistributionMiniBar,
} from "@/components/cohort-distribution";
import { CompanyLogo } from "@/components/company-logo";
import { Badge } from "@/components/ui/badge";
import { matchesCookedBand } from "@/lib/cohort-distribution";
import { displayDate } from "@/lib/display-date";
import {
  cohortRanks,
  filterAndSortCohort,
  type CohortData,
  type CohortRow,
  type CohortSort,
} from "@/lib/cohorts";
import { buildRowsCsv, downloadTextFile } from "@/lib/export-data";
import {
  FORTUNE_500,
  filterAndSortFortune500,
  fortune500AverageScore,
  type Fortune500Data,
  type Fortune500Row,
  type Fortune500Sort,
} from "@/lib/fortune500";
import { cookedLevel, cookedPercent, heat, type CookedLevel } from "@/lib/levels";
import { sanitizeText } from "@/lib/safe-text";

type TabId = "ai-labs" | "yc" | "fortune500";
type StatusFilter = "scored" | "unscored" | "all";

function LevelLabel({ level }: { level: CookedLevel }) {
  return (
    <span className="inline-flex items-center gap-1 font-medium text-foreground">
      <span aria-hidden="true">{level.emoji}</span> {level.name}
    </span>
  );
}

function CoverageCard({
  scored,
  total,
  averageScore,
  notes,
}: {
  scored: number;
  total: number;
  averageScore: number | null;
  notes: string[];
}) {
  const pct = total > 0 ? Math.round((scored / total) * 100) : 0;
  return (
    <div className="paper-sheet mt-4 rounded-sm p-4">
      <div className="flex flex-wrap items-baseline justify-between gap-3">
        <p className="font-display text-xl font-bold tabular-nums">
          {scored} of {total} scored
        </p>
        <div className="flex items-center gap-3 font-mono text-xs tabular-nums">
          {averageScore !== null && (
            <span className="font-semibold" style={{ color: heat(averageScore) }}>
              avg {averageScore}%
            </span>
          )}
          <span className="text-muted-foreground">{pct}%</span>
        </div>
      </div>
      <div className="paper-meter-track mt-2 h-2.5 overflow-hidden rounded-xs">
        <div
          data-testid="coverage-progress-bar"
          className="h-full rounded-xs bg-primary transition-[width]"
          style={{ width: `${pct}%` }}
        />
      </div>
      {notes.length > 0 && (
        <p className="mt-2 text-xs text-muted-foreground">{notes.join(" · ")}.</p>
      )}
    </div>
  );
}

function coverageNotes(coverage: {
  queued: number;
  incomplete: number;
  failed: number;
  pending: number;
}): string[] {
  return [
    coverage.queued > 0 ? `${coverage.queued} lined up for scoring` : null,
    coverage.incomplete > 0 ? `${coverage.incomplete} without enough public security data` : null,
    coverage.failed > 0 ? `${coverage.failed} we couldn't score` : null,
    coverage.pending > 0 ? `${coverage.pending} still to go` : null,
  ].filter((note): note is string => note !== null);
}

function StatusFilterGroup({
  value,
  onChange,
  label,
}: {
  value: StatusFilter;
  onChange: (next: StatusFilter) => void;
  label: string;
}) {
  const options: Array<{ value: StatusFilter; label: string }> = [
    { value: "scored", label: "Scored" },
    { value: "unscored", label: "Unscored" },
    { value: "all", label: "All" },
  ];
  return (
    <div
      className="paper-well grid w-full grid-cols-3 gap-1 rounded-sm p-1 sm:flex sm:w-auto sm:shrink-0"
      role="group"
      aria-label={label}
    >
      {options.map((option) => (
        <button
          key={option.value}
          type="button"
          aria-pressed={value === option.value}
          onClick={() => onChange(option.value)}
          className={`min-h-10 rounded-xs px-2.5 py-1.5 text-xs font-medium transition sm:min-h-9 ${
            value === option.value
              ? "paper-btn font-semibold text-foreground"
              : "text-muted-foreground hover:text-foreground"
          }`}
        >
          {option.label}
        </button>
      ))}
    </div>
  );
}

function CohortFilterToolbar<TSort extends string>({
  filterId,
  filterLabel,
  placeholder,
  search,
  onSearchChange,
  statusFilter,
  onStatusChange,
  statusAriaLabel,
  sort,
  sortOptions,
  sortAriaLabel,
  onSortChange,
  showExport,
  exportAriaLabel,
  onExportCsv,
}: {
  filterId: string;
  filterLabel: string;
  placeholder: string;
  search: string;
  onSearchChange: (next: string) => void;
  statusFilter: StatusFilter;
  onStatusChange: (next: StatusFilter) => void;
  statusAriaLabel: string;
  sort: TSort;
  sortOptions: ReadonlyArray<{ value: TSort; label: string }>;
  sortAriaLabel: string;
  onSortChange: (next: TSort) => void;
  showExport: boolean;
  exportAriaLabel: string;
  onExportCsv: () => void;
}) {
  return (
    <div className="mt-5 flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center">
      <div className="relative w-full sm:min-w-[200px] sm:flex-1">
        <label htmlFor={filterId} className="sr-only">
          {filterLabel}
        </label>
        <input
          id={filterId}
          type="search"
          inputMode="search"
          enterKeyHint="search"
          value={search}
          onChange={(e) => onSearchChange(e.target.value)}
          placeholder={placeholder}
          className="paper-well h-11 w-full rounded-sm pl-3 pr-10 text-base outline-hidden focus:border-foreground focus:ring-2 focus:ring-ember/30 sm:text-sm"
        />
        {search.length > 0 && (
          <button
            type="button"
            onClick={() => onSearchChange("")}
            aria-label="Clear filter"
            className="absolute right-1 top-1/2 inline-flex size-9 -translate-y-1/2 items-center justify-center rounded-xs text-muted-foreground hover:bg-muted hover:text-foreground"
          >
            <X className="size-3.5" aria-hidden="true" />
          </button>
        )}
      </div>
      <div className="flex w-full flex-col gap-2 sm:w-auto sm:flex-row sm:flex-wrap sm:items-center">
        <StatusFilterGroup value={statusFilter} onChange={onStatusChange} label={statusAriaLabel} />
        <div
          className="paper-well grid w-full grid-cols-3 gap-1 rounded-sm p-1 sm:flex sm:w-auto sm:shrink-0"
          role="group"
          aria-label={sortAriaLabel}
        >
          {sortOptions.map((option) => (
            <button
              key={option.value}
              type="button"
              aria-pressed={sort === option.value}
              onClick={() => onSortChange(option.value)}
              className={`min-h-10 rounded-xs px-2.5 py-1.5 text-xs font-medium transition sm:min-h-9 ${
                sort === option.value
                  ? "paper-btn font-semibold text-foreground"
                  : "text-muted-foreground hover:text-foreground"
              }`}
            >
              {option.label}
            </button>
          ))}
        </div>
        {showExport && (
          <button
            type="button"
            onClick={onExportCsv}
            aria-label={exportAriaLabel}
            className="paper-btn inline-flex min-h-11 w-full items-center justify-center gap-1.5 rounded-sm px-3 py-1.5 text-xs font-medium text-foreground transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ember sm:w-auto"
          >
            <Download className="size-3.5" aria-hidden="true" />
            Export CSV
          </button>
        )}
      </div>
    </div>
  );
}

const Flags = createContext<ReportFlags | null>(null);
function useRowWarning(row: CohortRow | Fortune500Row) {
  const flags = useContext(Flags);
  if (row.unranked) return "Saved report · unranked";
  if (row.status !== "scored") return null;
  return scoreWarning({
    reviewPending: flags?.pending.includes(row.domain),
    limitedEvidence: row.limitedEvidence,
    reviewUnknown: !flags || flags.unknown?.includes(row.domain),
  });
}

function rowStatusLabel(status: string, score: number | null): string {
  if (status === "scored" && score !== null)
    return `${cookedPercent(score)}, level ${cookedLevel(score).name}`;
  if (status === "incomplete") return "Incomplete";
  if (status === "queued") return "Queued for scoring";
  return "Pending live lookup";
}

function rowStatusDetail(status: string, score: number | null) {
  if (status === "scored" && score !== null) return <LevelLabel level={cookedLevel(score)} />;
  if (status === "incomplete") return "Not enough public security data";
  if (status === "queued") return "Queued for auto-scoring";
  if (status === "failed") return "Needs retry";
  return "Click to run live lookup";
}

function RowScorePill({ status, score }: { status: string; score: number | null }) {
  if (status === "scored" && score !== null) {
    return (
      <span className="font-mono text-lg font-semibold tabular-nums" style={{ color: heat(score) }}>
        {score}%
      </span>
    );
  }
  if (status === "incomplete") {
    return (
      <Badge variant="secondary" size="sm" radius="full" className="text-muted-foreground">
        Incomplete
      </Badge>
    );
  }
  return (
    <Badge
      variant="outline"
      size="xs"
      radius="full"
      className="bg-background font-medium text-muted-foreground"
    >
      <Search className="size-2.5" aria-hidden="true" />
      Lookup
    </Badge>
  );
}

function CohortRowItem({
  row,
  displayPos,
  onSelect,
  onLookup,
  loading,
}: {
  row: CohortRow;
  displayPos: number | null;
  onSelect: (domain: string) => void;
  onLookup: (domain: string) => void;
  loading: boolean;
}) {
  const date = row.scoredAt ? displayDate(row.scoredAt) : null;
  const hasSaved = row.status === "scored" || row.status === "incomplete";
  const warning = useRowWarning(row);
  const label = warning
    ? (row.score !== null ? cookedPercent(row.score) + ", " : "") + warning
    : rowStatusLabel(row.status, row.score);
  const safeCompany = sanitizeText(row.company, 120);
  const safeName = sanitizeText(row.name, 120);
  const safeMeta = sanitizeText(row.meta, 80);
  const safeDomain = sanitizeText(row.domain, 253);
  return (
    <li>
      <button
        type="button"
        disabled={loading}
        onClick={() => (hasSaved ? onSelect(row.domain) : onLookup(row.domain))}
        aria-label={`${safeCompany} (${safeMeta}), ${displayPos === null ? "" : `#${displayPos}, `}${label}${date ? `, scored ${date}` : ""}. ${hasSaved ? "Open saved breakdown." : "Run live lookup."}`}
        className="paper-clipping h-full w-full rounded-sm p-3.5 text-left transition hover:border-foreground/45 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ember disabled:cursor-wait disabled:opacity-60"
      >
        <span className="flex items-center gap-3">
          <span className="w-8 shrink-0 font-mono text-xs tabular-nums text-muted-foreground">
            {displayPos === null ? "—" : `#${displayPos}`}
          </span>
          <CompanyLogo src={row.logo} domain={row.domain} name={safeName} size="md" />
          <span className="min-w-0 flex-1">
            <span className="flex flex-wrap items-center gap-1.5">
              <span className="break-words font-semibold leading-tight sm:truncate">
                {safeName}
              </span>
              <Badge variant="secondary" size="xs" className="font-mono text-muted-foreground">
                {safeMeta}
              </Badge>
            </span>
            <span className="block break-all font-mono text-xs text-muted-foreground sm:truncate">
              {safeDomain}
            </span>
          </span>
          <RowScorePill status={row.status} score={row.score} />
        </span>
        <span className="mt-2.5 flex items-center justify-between gap-3 text-xs text-muted-foreground">
          <span>{warning ?? rowStatusDetail(row.status, row.score)}</span>
          {date && <time dateTime={row.scoredAt!}>{date}</time>}
        </span>
      </button>
    </li>
  );
}

function Fortune500RowItem({
  row,
  onSelect,
  onLookup,
  loading,
}: {
  row: Fortune500Row;
  onSelect: (domain: string) => void;
  onLookup: (domain: string) => void;
  loading: boolean;
}) {
  const date = row.scoredAt ? displayDate(row.scoredAt) : null;
  const hasSaved = row.status === "scored" || row.status === "incomplete";
  const warning = useRowWarning(row);
  const label = warning
    ? (row.score !== null ? cookedPercent(row.score) + ", " : "") + warning
    : rowStatusLabel(row.status, row.score);
  const safeCompany = sanitizeText(row.company, 120);
  const safeName = sanitizeText(row.name, 120);
  const safeDomain = sanitizeText(row.domain, 253);
  return (
    <li>
      <button
        type="button"
        disabled={loading}
        onClick={() => (hasSaved ? onSelect(row.domain) : onLookup(row.domain))}
        aria-label={`${safeCompany}, Fortune 500 rank ${row.rank}, ${label}${date ? `, scored ${date}` : ""}. ${hasSaved ? "Open saved breakdown." : "Run live lookup."}`}
        className="paper-clipping h-full w-full rounded-sm p-3.5 text-left transition hover:border-foreground/45 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ember disabled:cursor-wait disabled:opacity-60"
      >
        <span className="flex items-center gap-3">
          <span className="w-9 shrink-0 font-mono text-xs tabular-nums text-muted-foreground">
            #{row.rank}
          </span>
          <CompanyLogo src={row.logo} domain={row.domain} name={safeName} size="md" />
          <span className="min-w-0 flex-1">
            <span className="block break-words font-semibold leading-tight sm:truncate">
              {safeName}
            </span>
            <span className="block break-all font-mono text-xs text-muted-foreground sm:truncate">
              {safeDomain}
            </span>
          </span>
          <RowScorePill status={row.status} score={row.score} />
        </span>
        <span className="mt-2.5 flex items-center justify-between gap-3 text-xs text-muted-foreground">
          <span>{warning ?? rowStatusDetail(row.status, row.score)}</span>
          {date && <time dateTime={row.scoredAt!}>{date}</time>}
        </span>
      </button>
    </li>
  );
}

function computeCohortState(
  rows: readonly CohortRow[],
  statusFilter: StatusFilter,
  activeBand: number | null,
  search: string,
  sort: CohortSort,
  expanded: boolean,
) {
  const scoredAll = rows.filter((row) => row.status === "scored" || row.status === "incomplete");
  const unscoredAll = rows.filter((row) => row.status !== "scored" && row.status !== "incomplete");
  const basePool =
    statusFilter === "scored" ? scoredAll : statusFilter === "unscored" ? unscoredAll : [...rows];
  const bandFiltered =
    activeBand !== null
      ? basePool.filter((row) => matchesCookedBand(row.score, activeBand))
      : basePool;
  const ranks = cohortRanks(rows, sort);
  const filteredMain = filterAndSortCohort(bandFiltered, search, sort, ranks);
  const filteredUnscored = filterAndSortCohort(unscoredAll, search, "featured", ranks);
  const isFiltering = search.trim().length > 0 || activeBand !== null;
  const visible = expanded || isFiltering ? filteredMain : filteredMain.slice(0, 20);
  const quickLookup =
    statusFilter === "scored" && activeBand === null
      ? (isFiltering ? filteredUnscored : unscoredAll).slice(0, 12)
      : [];
  return { basePool, filteredMain, isFiltering, visible, quickLookup, ranks };
}

function CohortPanel({
  data,
  onSelect,
  onLookup,
  loading,
}: {
  data: CohortData;
  onSelect: (domain: string) => void;
  onLookup: (domain: string) => void;
  loading: boolean;
}) {
  const [search, setSearch] = useState("");
  const [sort, setSort] = useState<CohortSort>("freshest");
  const [statusFilter, setStatusFilter] = useState<StatusFilter>("scored");
  const [activeBand, setActiveBand] = useState<number | null>(null);
  const [expanded, setExpanded] = useState(false);

  const scoredScores = useMemo(
    () =>
      data.rows
        .filter((row) => row.status === "scored" && typeof row.score === "number")
        .map((row) => row.score),
    [data.rows],
  );
  const { basePool, filteredMain, isFiltering, visible, quickLookup, ranks } = computeCohortState(
    data.rows,
    statusFilter,
    activeBand,
    search,
    sort,
    expanded,
  );

  const sortOptions: Array<{ value: CohortSort; label: string }> = [
    { value: "freshest", label: "Freshest" },
    { value: "cooked", label: "Most cooked" },
    { value: "featured", label: "Featured" },
  ];

  const exportCsv = () => {
    const csv = buildRowsCsv(
      ["Rank", "Company", "Domain", "Cohort/Batch", "Status", "Score", "Researched Date (UTC)"],
      filteredMain.map((row) => [
        ranks.get(row.domain),
        row.name,
        row.domain,
        row.meta,
        row.status,
        row.score,
        row.scoredAt ? displayDate(row.scoredAt) : "",
      ]),
    );
    downloadTextFile(`boomer-index-${data.key}.csv`, csv);
  };

  return (
    <div>
      <p className="mt-3 text-sm text-muted-foreground">{data.description}</p>
      <CoverageCard
        scored={data.coverage.scored}
        total={data.coverage.total}
        averageScore={data.averageScore}
        notes={coverageNotes(data.coverage)}
      />
      <CohortDistributionHistogram
        scores={scoredScores}
        activeBand={activeBand}
        onSelectBand={(next) => {
          setActiveBand(next);
          if (next !== null && statusFilter === "unscored") setStatusFilter("scored");
        }}
      />

      <CohortFilterToolbar
        filterId={`${data.key}-filter`}
        filterLabel={`Filter ${data.title}`}
        placeholder={
          data.key === "yc"
            ? "Filter YC by name, domain, batch (e.g. W20), or #rank…"
            : "Filter AI labs by name, domain, category, or #rank…"
        }
        search={search}
        onSearchChange={setSearch}
        statusFilter={statusFilter}
        onStatusChange={(next) => {
          setStatusFilter(next);
          if (next === "unscored") setActiveBand(null);
          setExpanded(false);
        }}
        statusAriaLabel={`Filter ${data.title} status`}
        sort={sort}
        sortOptions={sortOptions}
        sortAriaLabel={`Sort ${data.title}`}
        onSortChange={setSort}
        showExport={filteredMain.length > 0}
        exportAriaLabel={`Export ${data.title} CSV`}
        onExportCsv={exportCsv}
      />

      {basePool.length === 0 ? (
        <div className="paper-sheet mt-5 rounded-sm border-dashed p-6 text-center text-sm text-muted-foreground">
          {statusFilter === "scored"
            ? `None of the ${data.title} cohort has been scored here yet. Pick one below to score it right away.`
            : `Every ${data.title} company is already scored.`}
        </div>
      ) : visible.length === 0 ? (
        <div className="paper-sheet mt-5 rounded-sm border-dashed p-6 text-center text-sm text-muted-foreground">
          <p>No {data.title} companies match your active filters.</p>
          <button
            type="button"
            onClick={() => {
              setSearch("");
              setActiveBand(null);
            }}
            className="paper-btn mt-3 inline-flex min-h-10 items-center rounded-sm px-3 py-1.5 text-xs font-medium text-foreground transition"
          >
            Clear filters
          </button>
        </div>
      ) : (
        <>
          <ul className="mt-5 grid gap-3 sm:grid-cols-2">
            {visible.map((row) => (
              <CohortRowItem
                key={row.domain}
                row={row}
                displayPos={ranks.get(row.domain) ?? null}
                onSelect={onSelect}
                onLookup={onLookup}
                loading={loading}
              />
            ))}
          </ul>
          {!isFiltering && filteredMain.length > 20 && (
            <div className="mt-4 text-center">
              <button
                type="button"
                onClick={() => setExpanded((prev) => !prev)}
                className="paper-btn inline-flex min-h-11 w-full items-center justify-center rounded-sm px-4 py-2 text-sm font-medium text-foreground transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ember sm:w-auto"
              >
                {expanded ? "Show fewer" : `Show all ${filteredMain.length} companies`}
              </button>
            </div>
          )}
        </>
      )}

      {quickLookup.length > 0 && (
        <div className="paper-sheet mt-6 rounded-sm p-4">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <h3 className="text-sm font-semibold">Not scored yet</h3>
            <p className="text-xs text-muted-foreground">
              Click any company to run a live lookup now.
            </p>
          </div>
          <ul className="mt-3 flex flex-wrap gap-2">
            {quickLookup.map((row) => (
              <li key={row.domain}>
                <button
                  type="button"
                  disabled={loading}
                  onClick={() => onLookup(row.domain)}
                  className="paper-btn inline-flex min-h-10 items-center gap-2 rounded-xs px-3 py-1.5 text-xs font-medium text-foreground transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ember disabled:cursor-wait disabled:opacity-60"
                >
                  <CompanyLogo src={row.logo} domain={row.domain} name={row.name} size="sm" />
                  <span>{sanitizeText(row.company, 120)}</span>
                  <span className="rounded bg-muted px-1.5 py-0.5 font-mono text-[11px] text-muted-foreground">
                    {sanitizeText(row.meta, 80)}
                  </span>
                  <Search className="size-3 text-muted-foreground" aria-hidden="true" />
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}

function computeFortune500State(
  fullRows: readonly Fortune500Row[],
  statusFilter: StatusFilter,
  activeBand: number | null,
  search: string,
  sort: Fortune500Sort,
  expanded: boolean,
) {
  const scoredAll = fullRows.filter(
    (row) => row.status === "scored" || row.status === "incomplete",
  );
  const unscoredAll = fullRows.filter(
    (row) => row.status !== "scored" && row.status !== "incomplete",
  );
  const basePool =
    statusFilter === "scored"
      ? scoredAll
      : statusFilter === "unscored"
        ? unscoredAll
        : [...fullRows];
  const bandFiltered =
    activeBand !== null
      ? basePool.filter((row) => matchesCookedBand(row.score, activeBand))
      : basePool;
  const filtered = filterAndSortFortune500(bandFiltered, search, sort);
  const filteredUnscored = filterAndSortFortune500(unscoredAll, search, "rank");
  const isFiltering = search.trim().length > 0 || activeBand !== null;
  const visible = expanded || isFiltering ? filtered : filtered.slice(0, 20);
  const quickLookup =
    statusFilter === "scored" && activeBand === null && search.trim().length > 0
      ? filteredUnscored.slice(0, 8)
      : [];
  return { basePool, filtered, isFiltering, visible, quickLookup };
}

function Fortune500Panel({
  data,
  summaryCard,
  onSelect,
  onLookup,
  loading,
}: {
  data: Fortune500Data;
  summaryCard: ReactNode;
  onSelect: (domain: string) => void;
  onLookup: (domain: string) => void;
  loading: boolean;
}) {
  const [search, setSearch] = useState("");
  const [sort, setSort] = useState<Fortune500Sort>("rank");
  const [statusFilter, setStatusFilter] = useState<StatusFilter>("scored");
  const [activeBand, setActiveBand] = useState<number | null>(null);
  const [expanded, setExpanded] = useState(false);
  const { coverage } = data;
  const averageScore = useMemo(() => fortune500AverageScore(data.rows), [data.rows]);
  const scoredScores = useMemo(
    () =>
      data.rows
        .filter((row) => row.status === "scored" && typeof row.score === "number")
        .map((row) => row.score),
    [data.rows],
  );

  const fullRows = useMemo<Fortune500Row[]>(() => {
    const known = new Map(data.rows.map((row) => [row.domain, row]));
    return FORTUNE_500.filter((c) => c.rank <= data.maxRank).map(
      (c) =>
        known.get(c.domain) ?? {
          rank: c.rank,
          company: c.company,
          domain: c.domain,
          status: "pending",
          name: c.company,
          logo: null,
          score: null,
          scoredAt: null,
        },
    );
  }, [data.rows, data.maxRank]);

  const { basePool, filtered, isFiltering, visible, quickLookup } = computeFortune500State(
    fullRows,
    statusFilter,
    activeBand,
    search,
    sort,
    expanded,
  );

  const sortOptions: Array<{ value: Fortune500Sort; label: string }> = [
    { value: "rank", label: "Rank" },
    { value: "freshest", label: "Freshest" },
    { value: "cooked", label: "Most cooked" },
  ];

  const exportCsv = () => {
    const csv = buildRowsCsv(
      ["Rank", "Company", "Domain", "Status", "Score", "Researched Date (UTC)"],
      filtered.map((row) => [
        row.rank,
        row.name,
        row.domain,
        row.status,
        row.score,
        row.scoredAt ? displayDate(row.scoredAt) : "",
      ]),
    );
    downloadTextFile("boomer-index-fortune500.csv", csv);
  };

  return (
    <div>
      <p className="mt-3 text-sm text-muted-foreground">
        The 500 biggest US companies by revenue, scored with the same public signals and the same
        rules.
      </p>

      <CoverageCard
        scored={coverage.scored}
        total={coverage.total}
        averageScore={averageScore}
        notes={coverageNotes(coverage)}
      />

      <CohortDistributionHistogram
        scores={scoredScores}
        activeBand={activeBand}
        onSelectBand={(next) => {
          setActiveBand(next);
          if (next !== null && statusFilter === "unscored") setStatusFilter("scored");
        }}
      />

      {summaryCard}

      <CohortFilterToolbar
        filterId="f500-filter"
        filterLabel="Filter Fortune 500 companies"
        placeholder="Filter Fortune 500 by name, domain, or #rank…"
        search={search}
        onSearchChange={setSearch}
        statusFilter={statusFilter}
        onStatusChange={(next) => {
          setStatusFilter(next);
          if (next === "unscored") setActiveBand(null);
          setExpanded(false);
        }}
        statusAriaLabel="Filter Fortune 500 status"
        sort={sort}
        sortOptions={sortOptions}
        sortAriaLabel="Sort Fortune 500"
        onSortChange={setSort}
        showExport={filtered.length > 0}
        exportAriaLabel="Export Fortune 500 CSV"
        onExportCsv={exportCsv}
      />

      {basePool.length === 0 ? (
        <div className="paper-sheet mt-5 rounded-sm border-dashed p-6 text-center text-sm text-muted-foreground">
          None of the Fortune 500 has been scored here yet. They get scored a few a day — or look
          one up yourself.
        </div>
      ) : visible.length === 0 ? (
        <div className="paper-sheet mt-5 rounded-sm border-dashed p-6 text-center text-sm text-muted-foreground">
          <p>No Fortune 500 companies match your active filters.</p>
          <button
            type="button"
            onClick={() => {
              setSearch("");
              setActiveBand(null);
            }}
            className="paper-btn mt-3 inline-flex min-h-10 items-center rounded-sm px-3 py-1.5 text-xs font-medium text-foreground transition"
          >
            Clear filters
          </button>
        </div>
      ) : (
        <>
          <ul className="mt-5 grid gap-3 sm:grid-cols-2">
            {visible.map((row) => (
              <Fortune500RowItem
                key={row.domain}
                row={row}
                onSelect={onSelect}
                onLookup={onLookup}
                loading={loading}
              />
            ))}
          </ul>
          {!isFiltering && filtered.length > 20 && (
            <div className="mt-4 text-center">
              <button
                type="button"
                onClick={() => setExpanded((prev) => !prev)}
                className="paper-btn inline-flex min-h-11 w-full items-center justify-center rounded-sm px-4 py-2 text-sm font-medium text-foreground transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ember sm:w-auto"
              >
                {expanded ? "Show fewer" : `Show all ${filtered.length} companies`}
              </button>
            </div>
          )}
        </>
      )}

      {quickLookup.length > 0 && (
        <div className="paper-sheet mt-6 rounded-sm p-4">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <h3 className="text-sm font-semibold">
              Not scored yet matching &ldquo;{search.trim()}&rdquo;
            </h3>
            <p className="text-xs text-muted-foreground">Click to score immediately.</p>
          </div>
          <ul className="mt-3 flex flex-wrap gap-2">
            {quickLookup.map((row) => (
              <li key={row.domain}>
                <button
                  type="button"
                  disabled={loading}
                  onClick={() => onLookup(row.domain)}
                  className="paper-btn inline-flex min-h-10 items-center gap-2 rounded-xs px-3 py-1.5 text-xs font-medium text-foreground transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ember disabled:cursor-wait disabled:opacity-60"
                >
                  <span>#{row.rank}</span>
                  <CompanyLogo src={row.logo} domain={row.domain} name={row.company} size="xs" />
                  <span>{sanitizeText(row.company, 120)}</span>
                  <Search className="size-3 text-muted-foreground" aria-hidden="true" />
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}

export function CohortRankings({
  aiLabs,
  yc,
  fortune500,
  fortune500Summary,
  onSelect,
  onLookup,
  loading,
  embedded = false,
  flags = null,
}: {
  flags?: ReportFlags | null;
  aiLabs: CohortData;
  yc: CohortData;
  fortune500: Fortune500Data;
  fortune500Summary: ReactNode;
  onSelect: (domain: string) => void;
  onLookup: (domain: string) => void;
  loading: boolean;
  embedded?: boolean;
}) {
  const [tab, setTab] = useState<TabId>("ai-labs");
  const baseId = useId();
  const tabRefs = useRef<Partial<Record<TabId, HTMLButtonElement | null>>>({});
  const f500Average = useMemo(() => fortune500AverageScore(fortune500.rows), [fortune500.rows]);

  const aiScores = useMemo(
    () =>
      aiLabs.rows
        .filter((row) => row.status === "scored" && typeof row.score === "number")
        .map((row) => row.score),
    [aiLabs.rows],
  );
  const ycScores = useMemo(
    () =>
      yc.rows
        .filter((row) => row.status === "scored" && typeof row.score === "number")
        .map((row) => row.score),
    [yc.rows],
  );
  const f500Scores = useMemo(
    () =>
      fortune500.rows
        .filter((row) => row.status === "scored" && typeof row.score === "number")
        .map((row) => row.score),
    [fortune500.rows],
  );

  const tabs: Array<{
    id: TabId;
    label: string;
    scored: number;
    total: number;
    average: number | null;
    scores: ReadonlyArray<number | null>;
  }> = [
    {
      id: "ai-labs",
      label: "AI Labs",
      scored: aiLabs.coverage.scored,
      total: aiLabs.coverage.total,
      average: aiLabs.averageScore,
      scores: aiScores,
    },
    {
      id: "yc",
      label: "YC Companies",
      scored: yc.coverage.scored,
      total: yc.coverage.total,
      average: yc.averageScore,
      scores: ycScores,
    },
    {
      id: "fortune500",
      label: "Fortune 500",
      scored: fortune500.coverage.scored,
      total: fortune500.coverage.total,
      average: f500Average,
      scores: f500Scores,
    },
  ];

  const handleTabKeyDown = (event: KeyboardEvent<HTMLButtonElement>, idx: number) => {
    let nextIdx: number | null = null;
    if (event.key === "ArrowRight") nextIdx = (idx + 1) % tabs.length;
    else if (event.key === "ArrowLeft") nextIdx = (idx - 1 + tabs.length) % tabs.length;
    else if (event.key === "Home") nextIdx = 0;
    else if (event.key === "End") nextIdx = tabs.length - 1;
    if (nextIdx === null) return;
    event.preventDefault();
    const nextTab = tabs[nextIdx]!;
    setTab(nextTab.id);
    tabRefs.current[nextTab.id]?.focus();
  };

  return (
    <Flags.Provider value={flags}>
      <section
        id="rankings"
        className={
          embedded
            ? "mt-6 scroll-mt-24"
            : "mt-14 scroll-mt-28 border-t border-foreground/20 pt-8 md:scroll-mt-24"
        }
        aria-labelledby={`${baseId}-title`}
      >
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h2 id={`${baseId}-title`} className="font-display text-2xl font-bold sm:text-3xl">
            Company Rankings
          </h2>
          <p className="text-xs text-muted-foreground">
            Compare cohort averages across AI labs, YC alumni, and Fortune 500
          </p>
        </div>

        <div
          role="tablist"
          aria-label="Company cohorts"
          className="mt-4 grid grid-cols-3 gap-2 sm:gap-3"
        >
          {tabs.map((item, idx) => {
            const active = tab === item.id;
            const pct = item.total > 0 ? Math.round((item.scored / item.total) * 100) : 0;
            return (
              <button
                key={item.id}
                ref={(el) => {
                  tabRefs.current[item.id] = el;
                }}
                id={`${baseId}-tab-${item.id}`}
                role="tab"
                type="button"
                tabIndex={active ? 0 : -1}
                aria-selected={active}
                aria-controls={`${baseId}-panel-${item.id}`}
                onClick={() => setTab(item.id)}
                onKeyDown={(event) => handleTabKeyDown(event, idx)}
                className={`paper-clipping flex flex-col justify-between rounded-sm p-2.5 text-left transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ember sm:p-3.5 ${
                  active ? "border-t-2 border-t-foreground shadow-sm" : "hover:border-foreground/35"
                }`}
              >
                <div className="flex flex-col items-start gap-1 sm:flex-row sm:items-baseline sm:justify-between sm:gap-2">
                  <span className="font-display text-xs leading-tight font-bold text-foreground sm:text-base">
                    {item.label}
                  </span>
                  {item.average !== null ? (
                    <Badge
                      variant="outline"
                      size="xs"
                      className="bg-background font-mono font-semibold tabular-nums sm:text-xs"
                      style={{ color: heat(item.average) }}
                    >
                      {item.average}% mean
                    </Badge>
                  ) : (
                    <Badge
                      variant="secondary"
                      size="xs"
                      className="font-mono text-muted-foreground sm:text-[11px]"
                    >
                      Pending
                    </Badge>
                  )}
                </div>
                <div className="mt-2 flex flex-col gap-1 sm:mt-3 sm:flex-row sm:items-center sm:gap-2">
                  <div className="h-1.5 w-full overflow-hidden rounded-xs bg-muted sm:flex-1">
                    <div
                      className="h-full rounded-xs bg-primary transition-[width]"
                      style={{ width: `${pct}%` }}
                    />
                  </div>
                  <span className="font-mono text-[10px] tabular-nums text-muted-foreground sm:text-xs">
                    {item.scored}/{item.total}
                  </span>
                </div>
                <CohortDistributionMiniBar scores={item.scores} />
              </button>
            );
          })}
        </div>

        <div id={`${baseId}-panel-${tab}`} role="tabpanel" aria-labelledby={`${baseId}-tab-${tab}`}>
          {tab === "ai-labs" && (
            <CohortPanel data={aiLabs} onSelect={onSelect} onLookup={onLookup} loading={loading} />
          )}
          {tab === "yc" && (
            <CohortPanel data={yc} onSelect={onSelect} onLookup={onLookup} loading={loading} />
          )}
          {tab === "fortune500" && (
            <Fortune500Panel
              data={fortune500}
              summaryCard={fortune500Summary}
              onSelect={onSelect}
              onLookup={onLookup}
              loading={loading}
            />
          )}
        </div>
      </section>
    </Flags.Provider>
  );
}
