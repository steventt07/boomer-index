import { useId, useState, type ReactNode } from "react";
import { Search } from "lucide-react";
import { CompanyLogo } from "@/components/company-logo";
import { displayDate } from "@/lib/display-date";
import {
  filterAndSortCohort,
  type CohortData,
  type CohortRow,
  type CohortSort,
} from "@/lib/cohorts";
import {
  filterAndSortFortune500,
  type Fortune500Data,
  type Fortune500Row,
  type Fortune500Sort,
} from "@/lib/fortune500";
import { cookedLevel, heat, type CookedLevel } from "@/lib/levels";

type TabId = "ai-labs" | "yc" | "fortune500";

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
    <div className="mt-4 rounded-xl border border-border bg-card p-4">
      <div className="flex flex-wrap items-baseline justify-between gap-3">
        <p className="font-display text-xl font-bold tabular-nums">
          {scored} of {total} scored
        </p>
        <div className="flex items-center gap-3 font-mono text-xs tabular-nums">
          {averageScore !== null && (
            <span className="font-semibold" style={{ color: heat(averageScore) }}>
              avg {averageScore}
            </span>
          )}
          <span className="text-muted-foreground">{pct}%</span>
        </div>
      </div>
      <div className="mt-2 h-2 overflow-hidden rounded-full bg-muted">
        <div
          className="h-full rounded-full"
          style={{ width: `${pct}%`, background: "var(--gradient-heat)" }}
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
  const [expanded, setExpanded] = useState(false);

  const scored = data.rows.filter((row) => row.status === "scored" || row.status === "incomplete");
  const unscoredAll = data.rows.filter(
    (row) => row.status !== "scored" && row.status !== "incomplete",
  );
  const filteredScored = filterAndSortCohort(scored, search, sort);
  const filteredUnscored = filterAndSortCohort(unscoredAll, search, "featured");
  const isFiltering = search.trim().length > 0;
  const visible = expanded || isFiltering ? filteredScored : filteredScored.slice(0, 20);
  const quickLookup = isFiltering ? filteredUnscored.slice(0, 12) : unscoredAll.slice(0, 12);

  const sortOptions: Array<{ value: CohortSort; label: string }> = [
    { value: "freshest", label: "Freshest" },
    { value: "cooked", label: "Most cooked" },
    { value: "featured", label: "Featured" },
  ];
  const filterId = `${data.key}-filter`;

  return (
    <div>
      <p className="mt-2 text-sm text-muted-foreground">{data.description}</p>
      <CoverageCard
        scored={data.coverage.scored}
        total={data.coverage.total}
        averageScore={data.averageScore}
        notes={coverageNotes(data.coverage)}
      />

      <div className="mt-5 flex flex-col gap-2 sm:flex-row sm:items-center">
        <label htmlFor={filterId} className="sr-only">
          Filter {data.title}
        </label>
        <input
          id={filterId}
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder={
            data.key === "yc"
              ? "Filter YC by name, domain, batch (e.g. W20), or #rank…"
              : "Filter AI labs by name, domain, category, or #rank…"
          }
          className="h-11 w-full rounded-lg border border-input bg-card px-3 text-sm outline-hidden focus:ring-2 focus:ring-ember/40 sm:flex-1"
        />
        <div
          className="flex shrink-0 gap-1 rounded-lg border border-border bg-card p-1"
          role="group"
          aria-label={`Sort ${data.title}`}
        >
          {sortOptions.map((option) => (
            <button
              key={option.value}
              type="button"
              aria-pressed={sort === option.value}
              onClick={() => setSort(option.value)}
              className={`min-h-9 rounded-md px-2.5 py-1.5 text-xs font-medium transition ${
                sort === option.value
                  ? "bg-primary text-primary-foreground"
                  : "text-muted-foreground hover:text-foreground"
              }`}
            >
              {option.label}
            </button>
          ))}
        </div>
      </div>

      {scored.length === 0 ? (
        <div className="mt-5 rounded-xl border border-dashed border-border bg-card p-6 text-center text-sm text-muted-foreground">
          None of the {data.title} cohort has been scored here yet. Pick one below to score it right
          away.
        </div>
      ) : visible.length === 0 ? (
        <div className="mt-5 rounded-xl border border-dashed border-border bg-card p-6 text-center text-sm text-muted-foreground">
          <p>
            No scored {data.title} companies match &ldquo;{search.trim()}&rdquo;.
          </p>
          <button
            type="button"
            onClick={() => setSearch("")}
            className="mt-3 inline-flex min-h-10 items-center rounded-lg border border-border bg-background px-3 py-1.5 text-xs font-medium text-foreground transition hover:bg-muted"
          >
            Clear filter
          </button>
        </div>
      ) : (
        <>
          <ul className="mt-5 grid gap-3 sm:grid-cols-2">
            {visible.map((row, idx) => (
              <CohortRowItem
                key={row.domain}
                row={row}
                displayPos={sort === "featured" ? row.rank : idx + 1}
                onSelect={onSelect}
                loading={loading}
              />
            ))}
          </ul>
          {!isFiltering && filteredScored.length > 20 && (
            <div className="mt-4 text-center">
              <button
                type="button"
                onClick={() => setExpanded((prev) => !prev)}
                className="inline-flex min-h-11 items-center rounded-lg border border-border bg-card px-4 py-2 text-sm font-medium text-foreground transition hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ember"
              >
                {expanded ? "Show fewer" : `Show all ${filteredScored.length} scored`}
              </button>
            </div>
          )}
        </>
      )}

      {quickLookup.length > 0 && (
        <div className="mt-6 rounded-xl border border-border bg-card p-4">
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
                  className="inline-flex min-h-10 items-center gap-2 rounded-lg border border-border bg-background px-3 py-1.5 text-xs font-medium text-foreground transition hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ember disabled:cursor-wait disabled:opacity-60"
                >
                  <CompanyLogo src={row.logo} name={row.name} size="sm" />
                  <span>{row.company}</span>
                  <span className="rounded bg-muted px-1.5 py-0.5 font-mono text-[11px] text-muted-foreground">
                    {row.meta}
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

function CohortRowItem({
  row,
  displayPos,
  onSelect,
  loading,
}: {
  row: CohortRow;
  displayPos: number;
  onSelect: (domain: string) => void;
  loading: boolean;
}) {
  const date = row.scoredAt ? displayDate(row.scoredAt) : null;
  const label =
    row.status === "scored" ? `Score ${row.score}, ${cookedLevel(row.score!).name}` : "Incomplete";
  return (
    <li>
      <button
        type="button"
        disabled={loading}
        onClick={() => onSelect(row.domain)}
        aria-label={`${row.company} (${row.meta}), #${displayPos}, ${label}${date ? `, scored ${date}` : ""}. Open saved breakdown.`}
        className="w-full rounded-lg px-2 py-2.5 text-left transition hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ember disabled:cursor-wait disabled:opacity-60"
      >
        <span className="flex items-center gap-3">
          <span className="w-8 shrink-0 font-mono text-xs tabular-nums text-muted-foreground">
            #{displayPos}
          </span>
          <CompanyLogo src={row.logo} name={row.name} size="md" />
          <span className="min-w-0 flex-1">
            <span className="flex flex-wrap items-center gap-1.5">
              <span className="break-words sm:truncate font-semibold leading-tight">
                {row.name}
              </span>
              <span className="rounded bg-muted px-1.5 py-0.5 font-mono text-[11px] text-muted-foreground">
                {row.meta}
              </span>
            </span>
            <span className="block break-all sm:truncate font-mono text-xs text-muted-foreground">
              {row.domain}
            </span>
          </span>
          {row.status === "scored" ? (
            <span
              className="font-mono text-lg font-semibold tabular-nums"
              style={{ color: heat(row.score!) }}
            >
              {row.score}
            </span>
          ) : (
            <span className="rounded-full bg-muted px-2.5 py-1 text-xs font-semibold text-muted-foreground">
              Incomplete
            </span>
          )}
        </span>
        <span className="mt-2 flex items-center justify-between gap-3 text-xs text-muted-foreground">
          <span>
            {row.status === "scored" ? (
              <LevelLabel level={cookedLevel(row.score!)} />
            ) : (
              "Not enough public security data"
            )}
          </span>
          {date && <time dateTime={row.scoredAt!}>{date}</time>}
        </span>
      </button>
    </li>
  );
}

function Fortune500Panel({
  data,
  summaryCard,
  onSelect,
  loading,
}: {
  data: Fortune500Data;
  summaryCard: ReactNode;
  onSelect: (domain: string) => void;
  loading: boolean;
}) {
  const [search, setSearch] = useState("");
  const [sort, setSort] = useState<Fortune500Sort>("rank");
  const [expanded, setExpanded] = useState(false);
  const { coverage } = data;
  const scored = data.rows.filter((row) => row.status === "scored" || row.status === "incomplete");
  const filtered = filterAndSortFortune500(scored, search, sort);
  const isFiltering = search.trim().length > 0;
  const visible = expanded || isFiltering ? filtered : filtered.slice(0, 20);
  const sortOptions: Array<{ value: Fortune500Sort; label: string }> = [
    { value: "rank", label: "Rank" },
    { value: "freshest", label: "Freshest" },
    { value: "cooked", label: "Most cooked" },
  ];

  return (
    <div>
      <p className="mt-2 text-sm text-muted-foreground">
        The 500 biggest US companies by revenue, scored with the same public signals and the same
        rules.
      </p>

      <CoverageCard
        scored={coverage.scored}
        total={coverage.total}
        averageScore={null}
        notes={coverageNotes(coverage)}
      />

      {summaryCard}

      {scored.length === 0 ? (
        <div className="mt-5 rounded-xl border border-dashed border-border bg-card p-6 text-center text-sm text-muted-foreground">
          None of the Fortune 500 has been scored here yet. They get scored a few a day — or look
          one up yourself.
        </div>
      ) : (
        <>
          <div className="mt-5 flex flex-col gap-2 sm:flex-row sm:items-center">
            <label htmlFor="f500-filter" className="sr-only">
              Filter Fortune 500 companies
            </label>
            <input
              id="f500-filter"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Filter Fortune 500 by name, domain, or #rank…"
              className="h-11 w-full rounded-lg border border-input bg-card px-3 text-sm outline-hidden focus:ring-2 focus:ring-ember/40 sm:flex-1"
            />
            <div
              className="flex shrink-0 gap-1 rounded-lg border border-border bg-card p-1"
              role="group"
              aria-label="Sort Fortune 500"
            >
              {sortOptions.map((option) => (
                <button
                  key={option.value}
                  type="button"
                  aria-pressed={sort === option.value}
                  onClick={() => setSort(option.value)}
                  className={`min-h-9 rounded-md px-2.5 py-1.5 text-xs font-medium transition ${
                    sort === option.value
                      ? "bg-primary text-primary-foreground"
                      : "text-muted-foreground hover:text-foreground"
                  }`}
                >
                  {option.label}
                </button>
              ))}
            </div>
          </div>

          {visible.length === 0 ? (
            <div className="mt-5 rounded-xl border border-dashed border-border bg-card p-6 text-center text-sm text-muted-foreground">
              <p>No scored Fortune 500 companies match &ldquo;{search.trim()}&rdquo;.</p>
              <button
                type="button"
                onClick={() => setSearch("")}
                className="mt-3 inline-flex min-h-10 items-center rounded-lg border border-border bg-background px-3 py-1.5 text-xs font-medium text-foreground transition hover:bg-muted"
              >
                Clear filter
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
                    loading={loading}
                  />
                ))}
              </ul>
              {!isFiltering && filtered.length > 20 && (
                <div className="mt-4 text-center">
                  <button
                    type="button"
                    onClick={() => setExpanded((prev) => !prev)}
                    className="inline-flex min-h-11 items-center rounded-lg border border-border bg-card px-4 py-2 text-sm font-medium text-foreground transition hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ember"
                  >
                    {expanded ? "Show fewer" : `Show all ${filtered.length} scored`}
                  </button>
                </div>
              )}
            </>
          )}
        </>
      )}
    </div>
  );
}

function Fortune500RowItem({
  row,
  onSelect,
  loading,
}: {
  row: Fortune500Row;
  onSelect: (domain: string) => void;
  loading: boolean;
}) {
  const date = row.scoredAt ? displayDate(row.scoredAt) : null;
  const label =
    row.status === "scored" ? `Score ${row.score}, ${cookedLevel(row.score!).name}` : "Incomplete";
  return (
    <li>
      <button
        type="button"
        disabled={loading}
        onClick={() => onSelect(row.domain)}
        aria-label={`${row.company}, Fortune 500 rank ${row.rank}, ${label}${date ? `, scored ${date}` : ""}. Open saved breakdown.`}
        className="w-full rounded-lg px-2 py-2.5 text-left transition hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ember disabled:cursor-wait disabled:opacity-60"
      >
        <span className="flex items-center gap-3">
          <span className="w-9 shrink-0 font-mono text-xs tabular-nums text-muted-foreground">
            #{row.rank}
          </span>
          <CompanyLogo src={row.logo} name={row.name} size="md" />
          <span className="min-w-0 flex-1">
            <span className="block break-words sm:truncate font-semibold leading-tight">
              {row.name}
            </span>
            <span className="block break-all sm:truncate font-mono text-xs text-muted-foreground">
              {row.domain}
            </span>
          </span>
          {row.status === "scored" ? (
            <span
              className="font-mono text-lg font-semibold tabular-nums"
              style={{ color: heat(row.score!) }}
            >
              {row.score}
            </span>
          ) : (
            <span className="rounded-full bg-muted px-2.5 py-1 text-xs font-semibold text-muted-foreground">
              Incomplete
            </span>
          )}
        </span>
        <span className="mt-2 flex items-center justify-between gap-3 text-xs text-muted-foreground">
          <span>
            {row.status === "scored" ? (
              <LevelLabel level={cookedLevel(row.score!)} />
            ) : (
              "Not enough public security data"
            )}
          </span>
          {date && <time dateTime={row.scoredAt!}>{date}</time>}
        </span>
      </button>
    </li>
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
}: {
  aiLabs: CohortData;
  yc: CohortData;
  fortune500: Fortune500Data;
  fortune500Summary: ReactNode;
  onSelect: (domain: string) => void;
  onLookup: (domain: string) => void;
  loading: boolean;
}) {
  const [tab, setTab] = useState<TabId>("ai-labs");
  const baseId = useId();
  const tabs: Array<{ id: TabId; label: string; scored: number; total: number }> = [
    {
      id: "ai-labs",
      label: "AI Labs",
      scored: aiLabs.coverage.scored,
      total: aiLabs.coverage.total,
    },
    { id: "yc", label: "YC Companies", scored: yc.coverage.scored, total: yc.coverage.total },
    {
      id: "fortune500",
      label: "Fortune 500",
      scored: fortune500.coverage.scored,
      total: fortune500.coverage.total,
    },
  ];

  return (
    <section className="mt-14" aria-labelledby={`${baseId}-title`}>
      <div className="flex flex-wrap items-end justify-between gap-3">
        <h2 id={`${baseId}-title`} className="font-display text-3xl font-bold">
          Company Rankings
        </h2>
        <div
          role="tablist"
          aria-label="Company cohorts"
          className="flex flex-wrap gap-1 rounded-xl border border-border bg-card p-1"
        >
          {tabs.map((item) => {
            const active = tab === item.id;
            return (
              <button
                key={item.id}
                id={`${baseId}-tab-${item.id}`}
                role="tab"
                type="button"
                aria-selected={active}
                aria-controls={`${baseId}-panel-${item.id}`}
                onClick={() => setTab(item.id)}
                className={`inline-flex min-h-10 items-center gap-2 rounded-lg px-3 py-1.5 text-sm font-medium transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ember ${
                  active
                    ? "bg-primary text-primary-foreground"
                    : "text-muted-foreground hover:text-foreground"
                }`}
              >
                <span>{item.label}</span>
                <span
                  className={`font-mono text-xs tabular-nums ${
                    active ? "text-primary-foreground/80" : "text-muted-foreground"
                  }`}
                >
                  {item.scored}/{item.total}
                </span>
              </button>
            );
          })}
        </div>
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
            loading={loading}
          />
        )}
      </div>
    </section>
  );
}
