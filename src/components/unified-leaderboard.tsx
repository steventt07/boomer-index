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
import { COOKED_EXPLAINER, cookedLevel, cookedPercent, heat } from "@/lib/levels";
import { REVIEW_PENDING_BADGE, THIN_EVIDENCE_TAG } from "@/lib/review-pending";
import { sanitizeText } from "@/lib/safe-text";

type BoardView = "freshest" | "cooked" | "recent" | "industry";

const BOARD_TABS: ReadonlyArray<{ id: BoardView; label: string }> = [
  { id: "freshest", label: "Freshest" },
  { id: "cooked", label: "Most cooked" },
  { id: "recent", label: "Recently scored" },
  { id: "industry", label: "By industry" },
];

function selectBoardRows(board: LeaderboardData, tab: BoardView): LeaderboardRow[] {
  if (tab === "freshest") return board.leastCooked;
  if (tab === "cooked") return board.mostCooked;
  if (tab === "recent") return board.recent;
  return [];
}

function rowAriaLabel(row: LeaderboardRow, idx: number, tab: BoardView): string {
  const level = !row.incomplete && row.score !== null ? cookedLevel(row.score) : null;
  const prefix = tab === "recent" ? "" : `Number ${idx + 1}: `;
  const status = level
    ? row.reviewPending
      ? `${cookedPercent(row.score!)}, ${REVIEW_PENDING_BADGE}`
      : `${cookedPercent(row.score!)}, level ${level.name}`
    : "Incomplete";
  return `${prefix}${sanitizeText(row.name, 120)}, ${status}${row.thinEvidence ? `, ${THIN_EVIDENCE_TAG}` : ""}${row.limitedEvidence ? ", limited evidence" : ""}. Open saved breakdown.`;
}

function LeaderboardControlsBar({
  tab,
  layout,
  canExport,
  showLayoutToggle,
  onTabChange,
  onLayoutChange,
  onExportCsv,
}: {
  tab: BoardView;
  layout: "grid" | "list";
  canExport: boolean;
  showLayoutToggle: boolean;
  onTabChange: (next: BoardView) => void;
  onLayoutChange: (next: "grid" | "list") => void;
  onExportCsv: () => void;
}) {
  const handleTabKeyDown = (event: KeyboardEvent<HTMLButtonElement>, index: number) => {
    let nextIndex = index;
    if (event.key === "ArrowRight") nextIndex = (index + 1) % BOARD_TABS.length;
    else if (event.key === "ArrowLeft")
      nextIndex = (index - 1 + BOARD_TABS.length) % BOARD_TABS.length;
    else if (event.key === "Home") nextIndex = 0;
    else if (event.key === "End") nextIndex = BOARD_TABS.length - 1;
    else return;
    event.preventDefault();
    const target = BOARD_TABS[nextIndex];
    if (target) {
      onTabChange(target.id);
      document.getElementById(`board-tab-${target.id}`)?.focus();
    }
  };

  return (
    <div className="mt-4 flex flex-col gap-2.5 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between sm:gap-3">
      <div
        role="tablist"
        aria-label="Leaderboard view"
        className="paper-well grid w-full grid-cols-2 gap-1 rounded-sm p-1 sm:flex sm:w-auto"
      >
        {BOARD_TABS.map((item, index) => {
          const active = tab === item.id;
          return (
            <button
              key={item.id}
              id={`board-tab-${item.id}`}
              role="tab"
              type="button"
              aria-selected={active}
              tabIndex={active ? 0 : -1}
              onClick={() => onTabChange(item.id)}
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
            onClick={onExportCsv}
            aria-label="Export leaderboard CSV"
            className="paper-btn inline-flex min-h-9 items-center gap-1.5 rounded-sm px-2.5 py-1.5 text-xs font-medium text-foreground transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ember"
          >
            <Download className="size-3.5" aria-hidden="true" />
            Export CSV
          </button>
        )}
        {showLayoutToggle && (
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
                onClick={() => onLayoutChange(id)}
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
  );
}

function LeaderboardListRow({
  row,
  idx,
  tab,
  loading,
  onSelect,
}: {
  row: LeaderboardRow;
  idx: number;
  tab: BoardView;
  loading: boolean;
  onSelect: (domain: string) => void;
}) {
  const level = !row.incomplete && row.score !== null ? cookedLevel(row.score) : null;
  const date = displayDate(row.scoredAt);
  return (
    <li>
      <button
        type="button"
        disabled={loading}
        onClick={() => onSelect(row.domain)}
        aria-label={rowAriaLabel(row, idx, tab)}
        className="grid w-full grid-cols-[auto_auto_minmax(0,1fr)_auto] items-center gap-2.5 p-3 text-left transition hover:bg-muted/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ember disabled:cursor-wait disabled:opacity-60 sm:gap-3 sm:p-3.5"
      >
        <span className="w-6 font-mono text-xs font-bold tabular-nums text-muted-foreground sm:w-7">
          #{idx + 1}
        </span>
        <CompanyLogo src={row.logo} name={row.name} size="md" />
        <span className="min-w-0">
          <span className="block break-words font-semibold leading-tight sm:truncate">
            {sanitizeText(row.name, 120)}
          </span>
          <span className="block break-all font-mono text-xs text-muted-foreground sm:truncate">
            {sanitizeText(row.domain, 253)} ·{" "}
            {row.industry ? sanitizeText(row.industry, 100) : UNCATEGORIZED_LABEL}
          </span>
          {row.limitedEvidence && (
            <span className="block text-xs font-medium">Limited evidence</span>
          )}
          {row.thinEvidence && (
            <span className="block text-xs font-medium text-muted-foreground">
              {THIN_EVIDENCE_TAG}
            </span>
          )}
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
              {row.score}%
            </span>
            {row.reviewPending ? (
              <span className="block text-xs font-medium text-warning-foreground">
                {REVIEW_PENDING_BADGE}
              </span>
            ) : (
              <span className="block text-xs text-muted-foreground">
                <span aria-hidden="true" className="mr-1">
                  {level.emoji}
                </span>
                {level.name}
              </span>
            )}
          </span>
        ) : (
          <Badge variant="secondary" size="sm" radius="full" className="text-muted-foreground">
            Incomplete
          </Badge>
        )}
      </button>
    </li>
  );
}

function LeaderboardGridCard({
  row,
  idx,
  tab,
  loading,
  onSelect,
}: {
  row: LeaderboardRow;
  idx: number;
  tab: BoardView;
  loading: boolean;
  onSelect: (domain: string) => void;
}) {
  const level = !row.incomplete && row.score !== null ? cookedLevel(row.score) : null;
  const date = displayDate(row.scoredAt);
  const rankBadgeClass =
    idx < 3 && tab !== "recent"
      ? "rounded bg-foreground/10 px-1.5 py-0.5 font-bold text-foreground"
      : undefined;

  return (
    <li>
      <button
        type="button"
        disabled={loading}
        onClick={() => onSelect(row.domain)}
        aria-label={rowAriaLabel(row, idx, tab)}
        className="paper-clipping relative grid h-full w-full grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-3 overflow-hidden rounded-xl p-4 pb-5 text-left transition hover:border-foreground/45 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ember disabled:cursor-wait disabled:opacity-60"
      >
        <CompanyLogo src={row.logo} name={row.name} size="lg" shape="circle" />
        <span className="min-w-0">
          <span className="block truncate font-semibold leading-tight">
            {sanitizeText(row.name, 120)}
          </span>
          <span className="block truncate text-xs text-muted-foreground">
            {row.industry ? sanitizeText(row.industry, 100) : UNCATEGORIZED_LABEL}
          </span>
          <span className="mt-1 flex flex-wrap items-center gap-1.5 font-mono text-[10px] uppercase text-muted-foreground">
            <span className={rankBadgeClass}>#{idx + 1}</span>
            <span>· {date}</span>
            {row.limitedEvidence && <span>· Limited evidence</span>}
            {row.thinEvidence && <span>· {THIN_EVIDENCE_TAG}</span>}
          </span>
        </span>
        {level && row.score !== null ? (
          <span className="shrink-0 text-right">
            <span
              className="block font-mono text-2xl font-bold tabular-nums leading-none"
              style={{ color: heat(row.score) }}
            >
              {row.score}%
            </span>
            {row.reviewPending ? (
              <span className="mt-1 block max-w-[9.5rem] text-xs font-medium leading-tight text-warning-foreground">
                {REVIEW_PENDING_BADGE}
              </span>
            ) : (
              <span className="mt-1 block text-xs text-muted-foreground">
                <span aria-hidden="true" className="mr-0.5">
                  {level.emoji}
                </span>
                {level.short}
              </span>
            )}
          </span>
        ) : (
          <Badge variant="secondary" size="sm" radius="full" className="text-muted-foreground">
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
}

function exportBoardCsv(board: LeaderboardData, tab: BoardView, rows: LeaderboardRow[]): void {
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
}

function LeaderboardBody({
  tab,
  layout,
  rows,
  board,
  industry,
  pending,
  filtered,
  loading,
  onIndustryChange,
  onTabChange,
  onSelect,
}: {
  tab: BoardView;
  layout: "grid" | "list";
  rows: LeaderboardRow[];
  board: LeaderboardData;
  industry: IndustryFilter;
  pending: boolean;
  filtered: boolean;
  loading: boolean;
  onIndustryChange: (value: IndustryFilter) => void;
  onTabChange: (next: BoardView) => void;
  onSelect: (domain: string) => void;
}) {
  if (tab === "industry") {
    return (
      <IndustryAverages
        groups={board.industryAverages}
        activeIndustry={industry}
        onSelectIndustry={(selected) => {
          onIndustryChange(selected);
          onTabChange("freshest");
        }}
      />
    );
  }
  if (rows.length === 0) {
    return (
      <div className="paper-sheet mt-5 rounded-xl border-dashed p-6 text-center text-sm text-muted-foreground">
        {filtered
          ? "No complete scores in this industry yet. Choose another industry or All industries."
          : "Nobody's been scored yet. Look a company up and it'll land here."}
      </div>
    );
  }
  const opacityClass = pending ? "opacity-60" : "";
  if (layout === "list") {
    return (
      <ol
        className={`paper-sheet mt-5 divide-y divide-border overflow-hidden rounded-xl transition-opacity ${opacityClass}`}
      >
        {rows.map((row, idx) => (
          <LeaderboardListRow
            key={row.domain}
            row={row}
            idx={idx}
            tab={tab}
            loading={loading}
            onSelect={onSelect}
          />
        ))}
      </ol>
    );
  }
  return (
    <ol className={`mt-5 grid gap-3 sm:grid-cols-2 transition-opacity ${opacityClass}`}>
      {rows.map((row, idx) => (
        <LeaderboardGridCard
          key={row.domain}
          row={row}
          idx={idx}
          tab={tab}
          loading={loading}
          onSelect={onSelect}
        />
      ))}
    </ol>
  );
}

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
  const rows = selectBoardRows(board, tab);
  const canExport = tab === "industry" ? board.industryAverages.length > 0 : rows.length > 0;
  const sectionClass = embedded
    ? "mt-6 scroll-mt-24"
    : "mt-14 scroll-mt-28 border-t border-foreground/20 pt-8 md:scroll-mt-24";

  return (
    <section
      id="board"
      className={sectionClass}
      aria-labelledby="board-title"
      aria-busy={loading || pending}
    >
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h2 id="board-title" className="font-display text-2xl font-bold sm:text-3xl">
            The board
          </h2>
          <p className="mt-1 text-sm text-muted-foreground">
            {COOKED_EXPLAINER} Based on public signals from lookups run here.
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

      <LeaderboardControlsBar
        tab={tab}
        layout={layout}
        canExport={canExport}
        showLayoutToggle={tab !== "industry" && rows.length > 0}
        onTabChange={setTab}
        onLayoutChange={setLayout}
        onExportCsv={() => exportBoardCsv(board, tab, rows)}
      />

      <LeaderboardBody
        tab={tab}
        layout={layout}
        rows={rows}
        board={board}
        industry={industry}
        pending={pending}
        filtered={filtered}
        loading={loading}
        onIndustryChange={onIndustryChange}
        onTabChange={setTab}
        onSelect={onSelect}
      />
    </section>
  );
}
