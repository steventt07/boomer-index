import { useQuery } from "@tanstack/react-query";
import { Link, useNavigate } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useMemo, useRef, useState, type MouseEvent, type ReactNode, type RefObject } from "react";
import { getScoredCompanies } from "@/lib/boomer.functions";
import { levelFor } from "@/lib/heat";
import type { LeaderboardRow } from "@/lib/leaderboard";
import type { RecentSearch } from "@/lib/recent-searches";
import { sanitizeText } from "@/lib/safe-text";
import {
  unpackCompanies,
  type ReportFlags,
  type ScoredCompany,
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
              <HeatLogo src={row.logo} name={row.name} score={row.score} />
              <span className="bi-name">
                {sanitizeText(row.name, 80)}
                {row.reviewPending && <small>Still checking some reports</small>}
              </span>
              <span className="bi-display">{row.score}% cooked</span>
            </Link>
          </li>
        ))}
      </ol>
    </section>
  );
}

type SortKey = "name" | "score";
const COLUMNS: { key: SortKey; label: string }[] = [
  { key: "name", label: "Company" },
  { key: "score", label: "How cooked" },
];

function CompanyTable({
  companies,
  flags,
}: {
  companies: readonly ScoredCompany[];
  flags: ReportFlags | null;
}) {
  const navigate = useNavigate();
  const [sort, setSort] = useState<{ key: SortKey; up: boolean }>({ key: "score", up: true });
  const pending = useMemo(() => new Set(flags?.pending), [flags]);
  const sign = sort.up ? 1 : -1;
  const rows = [...companies].sort((a, b) =>
    sort.key === "name" ? sign * a.name.localeCompare(b.name, "en") : sign * (a.index - b.index),
  );
  // One handler for all rows keeps hundreds of links light. They still work as plain links.
  const onClick = (event: MouseEvent) => {
    const domain = (event.target as Element).closest("a")?.dataset["domain"];
    if (!domain || event.metaKey || event.ctrlKey || event.shiftKey || event.button) return;
    event.preventDefault();
    void navigate({ to: "/c/$domain", params: { domain } });
  };
  return (
    <table className="bi-table" onClick={onClick}>
      <caption className="sr-only">All {companies.length} scored companies</caption>
      <thead>
        <tr>
          {COLUMNS.map(({ key, label }) => (
            <th
              key={key}
              scope="col"
              aria-sort={sort.key === key ? (sort.up ? "ascending" : "descending") : "none"}
            >
              <button
                type="button"
                onClick={() => setSort({ key, up: sort.key === key ? !sort.up : true })}
              >
                {label}
                <span aria-hidden="true">{sort.key === key ? (sort.up ? " ↑" : " ↓") : ""}</span>
              </button>
            </th>
          ))}
          <th scope="col">Level</th>
        </tr>
      </thead>
      <tbody>
        {rows.map((c) => (
          <tr key={c.domain}>
            <th scope="row">
              <a href={`/c/${c.domain}`} data-domain={c.domain}>
                {c.name}
              </a>
            </th>
            <td>{c.score}% cooked</td>
            <td>
              {!flags ? "" : pending.has(c.domain) ? "Still checking" : levelFor(c.score).name}
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/** The first part of the home page: the question, the search, the line and its two ends. */
export function HeatHome({
  wire,
  knownFlags,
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
  const companies = useMemo(() => unpackCompanies(wire), [wire]);
  const read = useServerFn(getScoredCompanies);
  const { data: latestFlags, isError: flagsFailed } = useQuery({
    queryKey: ["report-flags"],
    queryFn: async () => (await read({ data: { part: "flags" } })).flags,
    staleTime: 10 * 60_000,
    // Long enough to outlast a load that was dropped half way, see SHARE_LOAD_MS.
    retry: 3,
    retryDelay: 4_000,
  });
  const flags = latestFlags ?? knownFlags;
  const index = useMemo(() => {
    const known = new Map(searchIndex.map((item) => [item.domain, item]));
    for (const c of companies) {
      const old = known.get(c.domain);
      known.set(c.domain, {
        tag: "",
        ...old,
        domain: c.domain,
        name: c.name,
        logo: c.logo,
        score: c.score,
        incomplete: false,
        hasLookup: true,
      });
    }
    return [...known.values()];
  }, [searchIndex, companies]);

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
          recent={recent}
          query={query}
          busy={busy}
          inputRef={inputRef}
          onQueryChange={onQueryChange}
          onPick={(item, from) => {
            const company = companies.find((c) => c.domain === item.domain);
            if (company) strip.current?.drop(company, from);
            else onOpen(item.domain);
          }}
          onLookup={onLookup}
          onClearRecent={onClearRecent}
        />
      </div>

      {companies.length > 0 ? (
        <>
          <Strip ref={strip} companies={companies} flags={flags} flagsFailed={flagsFailed} />
          <div className="bi-tablewrap">
            <button
              type="button"
              className="bi-textbutton"
              aria-expanded={table}
              aria-controls="all-companies"
              onClick={() => setTable(!table)}
            >
              {table ? "Hide the table" : `See all ${companies.length} as a table`}
            </button>
            <div id="all-companies">
              {table && <CompanyTable companies={companies} flags={flags} />}
            </div>
          </div>
        </>
      ) : (
        <p className="bi-empty">
          We can’t load the line right now. Search still works, and so do the lists below.
        </p>
      )}

      {children}

      <div className="bi-fives">
        <Five title="Freshest five" rows={freshest} />
        <Five title="Most cooked five" rows={mostCooked} />
      </div>
    </>
  );
}
