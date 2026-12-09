import { Download, LayoutGrid, List } from "lucide-react";
import { useState, type KeyboardEvent } from "react";
import { CompanyLogo } from "@/components/company-logo";
import { IndustryAverages, IndustryFilterControl } from "@/components/industry-controls";
import { Badge } from "@/components/ui/badge";
import { displayDate } from "@/lib/display-date";
import { buildRowsCsv, downloadTextFile } from "@/lib/export-data";
import { UNCATEGORIZED_LABEL } from "@/lib/industry";
import type { IndustryFilter } from "@/lib/industry-stats";
import type { LeaderboardData, LeaderboardRow } from "@/lib/leaderboard";
import { cookedLevel, heat } from "@/lib/levels";

type BoardView = "freshest" | "cooked" | "recent" | "industry";

export function UnifiedLeaderboard({
  board,
  industry,
  pending,
  filtered,
  onIndustryChange,
  onSelect,
  loading,
  embedded = false,
}: {
  board: LeaderboardData;
  industry: IndustryFilter;
  pending: boolean;
  filtered: boolean;
  onIndustryChange: (value: IndustryFilter) => void;
  onSelect: (domain: string) => void;
  loading: boolean;
  embedded?: boolean;
}) {
  const [tab, setTab] = useState<BoardView>("freshest");
  const [layout, setLayout] = useState<"grid" | "list">("grid");

  const tabs: Array<{ id: BoardView; label: string }> = [
    { id: "freshest", label: "Freshest" },
    { id: "cooked", label: "Most cooked" },
    { id: "recent", label: "Recently scored" },
    { id: "industry", label: "By industry" },
  ];

  const rows: LeaderboardRow[] =
    tab === "freshest"
      ? board.leastCooked
      : tab === "cooked"
        ? board.mostCooked
        : tab === "recent"
          ? board.recent
          : [];

  const exportCsv = () => {
    if (tab === "industry") {
      const csv = buildRowsCsv(
        ["Industry", "Average Score", "Companies"],
        board.industryAverages.map((g) => [g.industry, g.average.toFixed(1), g.count]),
      );
      downloadTextFile("boomer-index-board-industry.csv", csv);
      return;
    }
    const csv = buildRowsCsv(
      ["Rank", "Company", "Domain", "Industry", "Score", "Incomplete", "Researched Date (UTC)"],
      rows.map((row, idx) => [
        idx + 1,
        row.name,
        row.domain,
        row.industry ?? UNCATEGORIZED_LABEL,
        row.score,
        row.incomplete ? "yes" : "no",
        displayDate(row.scoredAt),
      ]),
    );
    downloadTextFile(`boomer-index-board-${tab}.csv`, csv);
  };

  const canExport = tab === "industry" ? board.industryAverages.length > 0 : rows.length > 0;

  const handleTabKeyDown = (event: KeyboardEvent<HTMLButtonElement>, index: number) => {
    let nextIndex = index;
    if (event.key === "ArrowRight") nextIndex = (index + 1) % tabs.length;
    else if (event.key === "ArrowLeft") nextIndex = (index - 1 + tabs.length) % tabs.length;
    else if (event.key === "Home") nextIndex = 0;
    else if (event.key === "End") nextIndex = tabs.length - 1;
    else return;
    event.preventDefault();
    const target = tabs[nextIndex];
    if (target) {
      setTab(target.id);
      document.getElementById(`board-tab-${target.id}`)?.focus();
    }
  };

  return (
    <section
      id="board"
      className={
        embedded
          ? "mt-6 scroll-mt-24"
          : "mt-14 scroll-mt-28 border-t border-foreground/20 pt-8 md:scroll-mt-24"
      }
      aria-labelledby="board-title"
      aria-busy={loading || pending}
    >
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h2 id="board-title" className="font-display text-2xl font-bold sm:text-3xl">
            The board
          </h2>
          <p className="mt-1 text-sm text-muted-foreground">
            Based on public signals from lookups run here. Lower is fresher.
          </p>
        </div>
        <IndustryFilterControl
          label="Leaderboard industry"
          value={industry}
          options={board.industries}
          pending={pending}
          onChange={onIndustryChange}
        />
      </div>

      <div className="mt-4 flex flex-col gap-2.5 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between sm:gap-3">
        <div
          role="tablist"
          aria-label="Leaderboard view"
          className="paper-well grid w-full grid-cols-2 gap-1 rounded-sm p-1 sm:flex sm:w-auto"
        >
          {tabs.map((item, index) => {
            const active = tab === item.id;
            return (
              <button
                key={item.id}
                id={`board-tab-${item.id}`}
                role="tab"
                type="button"
                aria-selected={active}
                tabIndex={active ? 0 : -1}
                onClick={() => setTab(item.id)}
                onKeyDown={(e) => handleTabKeyDown(e, index)}
                className={`min-h-10 rounded-xs px-3 py-1.5 text-xs font-medium transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ember sm:min-h-9 ${
                  active
                    ? "paper-btn font-semibold text-foreground"
                    : "text-muted-foreground hover:text-foreground"
                }`}
              >
                {item.label}
              </button>
            );
          })}
        </div>

        <div className="flex w-full items-center justify-between gap-2 sm:w-auto sm:justify-end">
          {canExport && (
            <button
              type="button"
              onClick={exportCsv}
              aria-label="Export leaderboard CSV"
              className="paper-btn inline-flex min-h-9 items-center gap-1.5 rounded-sm px-2.5 py-1.5 text-xs font-medium text-foreground transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ember"
            >
              <Download className="size-3.5" aria-hidden="true" />
              Export CSV
            </button>
          )}
          {tab !== "industry" && rows.length > 0 && (
            <div className="paper-well flex shrink-0 gap-1 rounded-sm p-1">
              {(
                [
                  { id: "grid", label: "Grid view", Icon: LayoutGrid },
                  { id: "list", label: "List view", Icon: List },
                ] as const
              ).map(({ id, label, Icon }) => (
                <button
                  key={id}
                  type="button"
                  onClick={() => setLayout(id)}
                  aria-pressed={layout === id}
                  aria-label={label}
                  className={`inline-flex size-9 items-center justify-center rounded-xs transition ${
                    layout === id
                      ? "paper-btn text-foreground"
                      : "text-muted-foreground hover:text-foreground"
                  }`}
                >
                  <Icon className="size-4" aria-hidden="true" />
                </button>
              ))}
            </div>
          )}
        </div>
      </div>

      {tab === "industry" ? (
        <IndustryAverages
          groups={board.industryAverages}
          activeIndustry={industry}
          onSelectIndustry={(selected) => {
            onIndustryChange(selected);
            setTab("freshest");
          }}
        />
      ) : rows.length === 0 ? (
        <div className="paper-sheet mt-5 rounded-xl border-dashed p-6 text-center text-sm text-muted-foreground">
          {filtered
            ? "No complete scores in this industry yet. Choose another industry or All industries."
            : "Nobody's been scored yet. Look a company up and it'll land here."}
        </div>
      ) : layout === "list" ? (
        <ol
          className={`paper-sheet mt-5 divide-y divide-border overflow-hidden rounded-xl transition-opacity ${
            pending ? "opacity-60" : ""
          }`}
        >
          {rows.map((row, idx) => {
            const level = !row.incomplete && row.score !== null ? cookedLevel(row.score) : null;
            const date = displayDate(row.scoredAt);
            return (
              <li key={row.domain}>
                <button
                  type="button"
                  disabled={loading}
                  onClick={() => onSelect(row.domain)}
                  aria-label={`${tab === "recent" ? "" : `Number ${idx + 1}: `}${row.name}, ${level ? `score ${row.score}, ${level.name}` : "Incomplete"}. Open saved breakdown.`}
                  className="grid w-full grid-cols-[auto_auto_minmax(0,1fr)_auto] items-center gap-2.5 p-3 text-left transition hover:bg-muted/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ember disabled:cursor-wait disabled:opacity-60 sm:gap-3 sm:p-3.5"
                >
                  <span className="w-6 font-mono text-xs font-bold tabular-nums text-muted-foreground sm:w-7">
                    #{idx + 1}
                  </span>
                  <CompanyLogo src={row.logo} name={row.name} size="md" />
                  <span className="min-w-0">
                    <span className="block break-words font-semibold leading-tight sm:truncate">
                      {row.name}
                    </span>
                    <span className="block break-all font-mono text-xs text-muted-foreground sm:truncate">
                      {row.domain} · {row.industry ?? UNCATEGORIZED_LABEL}
                    </span>
                    <time
                      dateTime={row.scoredAt}
                      className="block font-mono text-[10px] text-muted-foreground"
                    >
                      {date}
                    </time>
                  </span>
                  {level && row.score !== null ? (
                    <span className="shrink-0 text-right">
                      <span
                        className="block font-mono text-lg font-semibold tabular-nums"
                        style={{ color: heat(row.score) }}
                      >
                        {row.score}
                      </span>
                      <span className="block text-xs text-muted-foreground">
                        <span aria-hidden="true" className="mr-1">
                          {level.emoji}
                        </span>
                        {level.name}
                      </span>
                    </span>
                  ) : (
                    <Badge
                      variant="secondary"
                      size="sm"
                      radius="full"
                      className="text-muted-foreground"
                    >
                      Incomplete
                    </Badge>
                  )}
                </button>
              </li>
            );
          })}
        </ol>
      ) : (
        <ol
          className={`mt-5 grid gap-3 sm:grid-cols-2 transition-opacity ${
            pending ? "opacity-60" : ""
          }`}
        >
          {rows.map((row, idx) => {
            const level = !row.incomplete && row.score !== null ? cookedLevel(row.score) : null;
            const date = displayDate(row.scoredAt);
            return (
              <li key={row.domain}>
                <button
                  type="button"
                  disabled={loading}
                  onClick={() => onSelect(row.domain)}
                  aria-label={`${tab === "recent" ? "" : `Number ${idx + 1}: `}${row.name}, ${level ? `score ${row.score}, ${level.name}` : "Incomplete"}. Open saved breakdown.`}
                  className="paper-clipping relative grid h-full w-full grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-3 overflow-hidden rounded-xl p-4 pb-5 text-left transition hover:border-foreground/45 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ember disabled:cursor-wait disabled:opacity-60"
                >
                  <CompanyLogo src={row.logo} name={row.name} size="lg" shape="circle" />
                  <span className="min-w-0">
                    <span className="block truncate font-semibold leading-tight">{row.name}</span>
                    <span className="block truncate text-xs text-muted-foreground">
                      {row.industry ?? UNCATEGORIZED_LABEL}
                    </span>
                    <span className="mt-1 flex flex-wrap items-center gap-1.5 font-mono text-[10px] uppercase text-muted-foreground">
                      <span
                        className={
                          idx < 3 && tab !== "recent"
                            ? "rounded bg-foreground/10 px-1.5 py-0.5 font-bold text-foreground"
                            : undefined
                        }
                      >
                        #{idx + 1}
                      </span>
                      <span>· {date}</span>
                    </span>
                  </span>
                  {level && row.score !== null ? (
                    <span className="shrink-0 text-right">
                      <span
                        className="block font-mono text-2xl font-bold tabular-nums leading-none"
                        style={{ color: heat(row.score) }}
                      >
                        {row.score}
                      </span>
                      <span className="mt-1 block text-xs text-muted-foreground">
                        <span aria-hidden="true" className="mr-0.5">
                          {level.emoji}
                        </span>
                        {level.short}
                      </span>
                    </span>
                  ) : (
                    <Badge
                      variant="secondary"
                      size="sm"
                      radius="full"
                      className="text-muted-foreground"
                    >
                      Incomplete
                    </Badge>
                  )}
                  {level && row.score !== null && (
                    <span
                      aria-hidden="true"
                      className="absolute bottom-0 left-0 h-0.5 transition-[width]"
                      style={{
                        width: `${Math.max(6, row.score)}%`,
                        backgroundColor: heat(row.score),
                      }}
                    />
                  )}
                </button>
              </li>
            );
          })}
        </ol>
      )}
    </section>
  );
}
