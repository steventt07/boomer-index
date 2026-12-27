import { useMemo, useState, useRef } from "react";
import { levelFor } from "@/lib/heat";
import { scoreWarning } from "@/lib/score-display";
import type { ReportFlags, ScoredCompany } from "@/lib/scored-companies";
import { HeatLogo } from "./parts";

const PAGE_SIZE = 25;
type SortKey = "name" | "score";
const COLUMNS: { key: SortKey; label: string }[] = [
  { key: "name", label: "Company" },
  { key: "score", label: "How cooked" },
];

export function CompanyTable({
  companies,
  flags,
  unranked = false,
}: {
  companies: readonly ScoredCompany[];
  flags: ReportFlags | null;
  unranked?: boolean;
}) {
  const [page, setPage] = useState(0);
  const heading = useRef<HTMLHeadingElement>(null);
  const pages = Math.ceil(companies.length / PAGE_SIZE);
  const current = Math.max(0, Math.min(pages - 1, page));
  const start = current * PAGE_SIZE;
  const title = unranked ? "Unranked reports" : "Ranked companies";
  const [sort, setSort] = useState<{ key: SortKey; up: boolean }>({
    key: unranked ? "name" : "score",
    up: true,
  });
  const pending = useMemo(() => new Set(flags?.pending), [flags]);
  const unknown = useMemo(() => new Set(flags?.unknown), [flags]);
  const sorted = useMemo(() => {
    const sign = sort.up ? 1 : -1;
    return [...companies].sort((a, b) =>
      sort.key === "name" ? sign * a.name.localeCompare(b.name, "en") : sign * (a.index - b.index),
    );
  }, [companies, sort]);
  const rows = sorted.slice(start, start + PAGE_SIZE);
  const pager = (bottom = false) => {
    if (pages <= 1) return null;
    const go = (to: number) => {
      setPage(to);
      if (bottom) heading.current?.focus();
    };
    return (
      <div className="bi-pager">
        <button
          type="button"
          className="bi-textbutton"
          disabled={current === 0}
          onClick={() => go(current - 1)}
        >
          Previous
        </button>
        <span aria-live={bottom ? "off" : "polite"}>
          {start + 1}–{start + rows.length} of {companies.length}
        </span>
        <button
          type="button"
          className="bi-textbutton"
          disabled={current === pages - 1}
          onClick={() => go(current + 1)}
        >
          Next
        </button>
      </div>
    );
  };
  return (
    <section>
      <h2 className="bi-display" ref={heading} tabIndex={-1}>
        {title} ({companies.length})
      </h2>
      <p>
        {unranked
          ? "These reports use an earlier method or have too few peers. Their raw points are separate from the ranking."
          : "Companies with the same percentage share a rank. If three tie for first, the next group is second."}
      </p>
      {pager()}
      <table className="bi-table" data-ranked={unranked ? undefined : ""}>
        <caption className="sr-only">
          {title} · page {current + 1} of {pages}
        </caption>
        <thead>
          <tr>
            {!unranked && (
              <th scope="col" className="bi-rank">
                Rank
              </th>
            )}
            {COLUMNS.map(({ key, label }) => (
              <th
                key={key}
                scope="col"
                aria-sort={sort.key === key ? (sort.up ? "ascending" : "descending") : "none"}
              >
                <button
                  type="button"
                  onClick={() => {
                    setPage(0);
                    setSort({ key, up: sort.key === key ? !sort.up : true });
                  }}
                >
                  {key === "score" && unranked ? (
                    "Raw points"
                  ) : key === "score" ? (
                    <>
                      <span className="bi-score-long">{label}</span>
                      <span className="bi-score-short">Score</span>
                    </>
                  ) : (
                    label
                  )}
                  <span aria-hidden="true">{sort.key === key ? (sort.up ? " ↑" : " ↓") : ""}</span>
                </button>
              </th>
            ))}
            <th scope="col">{unranked ? "Status" : "Level"}</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((c, i) => (
            <tr
              key={c.domain}
              data-rank-start={
                !unranked && sort.key === "score" && i > 0 && c.rank !== rows[i - 1]?.rank
                  ? ""
                  : undefined
              }
            >
              {!unranked && <td className="bi-rank">{c.rank === null ? "—" : `#${c.rank}`}</td>}
              <th scope="row">
                <a href={`/c/${c.domain}`}>
                  <HeatLogo
                    src={c.logo}
                    domain={c.domain}
                    name={c.name}
                    score={unranked ? null : c.score}
                  />
                  <span>{c.name}</span>
                </a>
              </th>
              <td>
                {unranked ? (
                  c.score + "/100"
                ) : (
                  <>
                    {c.score}%<span className="bi-score-long"> cooked</span>
                  </>
                )}
              </td>
              <td>
                {scoreWarning({
                  reviewPending: pending.has(c.domain),
                  reviewUnknown: !flags || unknown.has(c.domain),
                  limitedEvidence: c.limited,
                }) ?? (unranked ? "Unranked" : levelFor(c.score).name)}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {pager(true)}
    </section>
  );
}
