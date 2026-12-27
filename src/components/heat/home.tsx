import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useMemo, useRef, useState, type ReactNode, type RefObject } from "react";
import { getScoredCompanies } from "@/lib/boomer.functions";
import { scoreWarning } from "@/lib/score-display";
import { PanelNotice } from "@/components/optional-panel";
import { CompanyTable } from "./company-table";
import type { LeaderboardRow } from "@/lib/leaderboard";
import type { RecentSearch } from "@/lib/recent-searches";
import { sanitizeText } from "@/lib/safe-text";
import {
  unpackCompanies,
  FLAG_OLDER,
  type ReportFlags,
  type ScoredCompanyWire,
} from "@/lib/scored-companies";
import type { SearchCandidate } from "@/lib/search-suggestions";
import { HeatLogo } from "./parts";
import { Search } from "./search";
import { Strip, type StripHandle } from "./strip";

function Five({ title, rows }: { title: string; rows: readonly LeaderboardRow[] }) {
  if (!rows.length) return null;
  return (
    <section>
      <h2 className="bi-display">{title}</h2>
      <ol className="bi-rows">
        {rows.map((row) => (
          <li key={row.domain}>
            <Link to="/c/$domain" params={{ domain: row.domain }}>
              <HeatLogo src={row.logo} domain={row.domain} name={row.name} score={row.score} />
              <span className="bi-name">
                {sanitizeText(row.name, 80)}
                {scoreWarning(row) && <small>{scoreWarning(row)}</small>}
              </span>
              <span className="bi-display">{row.score}% cooked</span>
            </Link>
          </li>
        ))}
      </ol>
    </section>
  );
}

/** The first part of the home page: the question, the search, the line and its two ends. */
export function HeatHome({
  wire,
  knownFlags,
  directoryUnavailable,
  freshest,
  mostCooked,
  searchIndex,
  recent,
  query,
  busy,
  inputRef,
  onQueryChange,
  onOpen,
  onLookup,
  onClearRecent,
  children,
}: {
  wire: readonly ScoredCompanyWire[];
  /** What the server already knew when it sent the page. The latest is always asked for as well. */
  knownFlags: ReportFlags | null;
  directoryUnavailable: boolean;
  freshest: readonly LeaderboardRow[];
  mostCooked: readonly LeaderboardRow[];
  searchIndex: readonly SearchCandidate[];
  recent: readonly RecentSearch[];
  query: string;
  busy: boolean;
  inputRef: RefObject<HTMLInputElement | null>;
  onQueryChange: (next: string) => void;
  /** A saved company that is not on the line, because it has no score yet. */
  onOpen: (domain: string) => void;
  onLookup: (query: string) => void;
  onClearRecent: () => void;
  /** Sits between the line and its two ends. */
  children?: ReactNode;
}) {
  const strip = useRef<StripHandle>(null);
  const [table, setTable] = useState(false);
  const { companies, unranked } = useMemo(
    () => ({
      companies: unpackCompanies(wire.filter((row) => !(row[4] & FLAG_OLDER))),
      unranked: unpackCompanies(wire.filter((row) => row[4] & FLAG_OLDER)),
    }),
    [wire],
  );
  const showTable = table || !companies.length;
  const read = useServerFn(getScoredCompanies);
  const {
    data: latestFlags,
    isError: flagsFailed,
    isFetching: checking,
    refetch: retryFlags,
  } = useQuery({
    queryKey: ["report-flags"],
    queryFn: async () => (await read({ data: { part: "flags" } })).flags,
    ...(knownFlags ? { initialData: knownFlags } : {}),
    staleTime: 30_000,
    refetchOnWindowFocus: true,
    // Long enough to outlast a load that was dropped half way, see SHARE_LOAD_MS.
    retry: 3,
    retryDelay: 4_000,
  });
  const flags = flagsFailed || checking ? null : (latestFlags ?? knownFlags);
  const index = useMemo(() => {
    const known = new Map(searchIndex.map((item) => [item.domain, item]));
    for (const c of [...companies, ...unranked]) {
      const old = known.get(c.domain);
      known.set(c.domain, {
        ...old,
        tag: c.older ? "Saved · unranked" : (old?.tag ?? ""),
        domain: c.domain,
        name: c.name,
        logo: c.logo ?? old?.logo ?? null,
        score: c.older ? null : c.score,
        incomplete: false,
        hasLookup: true,
      });
    }
    return [...known.values()];
  }, [searchIndex, companies, unranked]);

  return (
    <>
      <div className="bi-intro">
        <h1 className="bi-headline bi-display">
          How cooked <span>are they?</span>
        </h1>
        <p className="bi-lead">
          “Cooked” means falling behind on tech, nothing else.{" "}
          <span>0% is fresh, 100% is fully cooked.</span>
        </p>
        <Search
          index={index}
          directoryUnavailable={directoryUnavailable}
          onOpen={onOpen}
          viewControls={
            companies.length > 0 && (
              <div className="bi-view" role="group" aria-label="Company view">
                <button
                  type="button"
                  aria-pressed={!showTable}
                  aria-controls="all-companies"
                  onClick={() => setTable(false)}
                >
                  Map
                </button>
                <button
                  type="button"
                  aria-pressed={showTable}
                  aria-controls="all-companies"
                  onClick={() => setTable(true)}
                >
                  Table
                </button>
              </div>
            )
          }
          recent={recent}
          query={query}
          busy={busy}
          inputRef={inputRef}
          onQueryChange={onQueryChange}
          onPick={(item, from) => {
            const company = companies.find((c) => c.domain === item.domain);
            if (!showTable && company) strip.current?.drop(company, from);
            else onOpen(item.domain);
          }}
          onLookup={onLookup}
          onClearRecent={onClearRecent}
        />
      </div>

      {flagsFailed && <PanelNotice name="review status" retry={retryFlags} />}
      <div id="all-companies">
        {wire.length === 0 ? (
          <p className="bi-empty" role="status">
            {directoryUnavailable
              ? "The company list is unavailable. Enter a domain to check for its saved report."
              : "No scored companies yet. Search for a company above."}
          </p>
        ) : showTable ? (
          <div className="bi-tablewrap">
            {companies.length > 0 && <CompanyTable companies={companies} flags={flags} />}
            {unranked.length > 0 && <CompanyTable companies={unranked} flags={flags} unranked />}
          </div>
        ) : (
          <>
            <Strip ref={strip} companies={companies} flags={flags} flagsFailed={flagsFailed} />
            <div className="bi-tablewrap">
              <button type="button" className="bi-textbutton" onClick={() => setTable(true)}>
                See all {wire.length} in the table
                {unranked.length ? " (including " + unranked.length + " unranked)" : ""}
              </button>
            </div>
          </>
        )}
      </div>

      {children}

      <div className="bi-fives">
        <Five title="Freshest five" rows={freshest} />
        <Five title="Most cooked five" rows={mostCooked} />
      </div>
    </>
  );
}
