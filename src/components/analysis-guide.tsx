import { useEffect, useState } from "react";
import { Check, Copy, Download, ExternalLink, Play } from "lucide-react";
import { CompanyLogo } from "@/components/company-logo";
import { Frame, FramePanel } from "@/components/ui/frame";
import { ANALYSIS_COHORTS, ANALYSIS_INDUSTRIES } from "@/lib/analysis-options";
import type { AnalysisPage } from "@/lib/public-analysis";

const control =
  "paper-btn inline-flex min-h-10 items-center justify-center gap-1.5 rounded-sm px-3 py-2 text-xs font-semibold text-foreground hover:border-ember";
const select = "paper-well mt-1 h-10 w-full rounded-sm px-2 font-mono text-xs text-foreground";
const endpoint = "/api/public/v1/leaderboard?view=analysis";

function Preview({ query }: { query: string }) {
  const [data, setData] = useState<AnalysisPage | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    fetch(query + "&limit=5", { signal: controller.signal })
      .then(async (response) => {
        if (!response.ok) throw new Error("Unavailable");
        const result = (await response.json()) as AnalysisPage;
        if (!result.ok || !Array.isArray(result.companies)) throw new Error("Unavailable");
        if (!controller.signal.aborted) setData(result);
      })
      .catch(() => {
        if (!controller.signal.aborted) setFailed(true);
      });
    return () => controller.abort();
  }, [query]);
  if (failed)
    return (
      <p className="text-sm" role="alert">
        The preview is unavailable. Close it and try again.
      </p>
    );
  if (!data)
    return (
      <p className="text-sm" role="status">
        Loading saved reports…
      </p>
    );
  if (!data.total)
    return (
      <p className="text-sm" role="status">
        No ranked companies match these filters.
      </p>
    );
  return (
    <div>
      <p role="status" className="mb-2 text-sm font-semibold">
        Showing {data.count} of {data.total} · {data.summary.qualifying} with qualifying AI evidence
      </p>
      <table
        className="w-full table-fixed text-left font-mono text-xs"
        aria-label="Ranked company preview"
      >
        <thead>
          <tr className="border-b border-border text-muted-foreground">
            <th className="w-10 py-2" scope="col">
              Rank
            </th>
            <th scope="col">Company</th>
            <th className="w-12 text-right" scope="col">
              Score
            </th>
            <th className="w-[62px] text-right" scope="col">
              AI credit
            </th>
          </tr>
        </thead>
        <tbody>
          {data.companies.map((row) => (
            <tr key={row.domain} className="border-b border-border">
              <td>#{row.rank}</td>
              <th className="py-2 pr-1 font-medium" scope="row">
                <a href={row.reportUrl} className="flex min-w-0 items-center gap-2 hover:underline">
                  <CompanyLogo domain={row.domain} name={row.name} size="xs" />
                  <span className="min-w-0">{row.name}</span>
                </a>
                {row.review !== "clear" && (
                  <span className="text-muted-foreground">
                    {row.review === "pending" ? "Review pending" : "Review unavailable"}
                  </span>
                )}
              </th>
              <td className="text-right">{row.score}%</td>
              <td className="text-right">
                {row.ai.credit === null
                  ? row.ai.status === "neutral"
                    ? "Neutral"
                    : "—"
                  : Number(row.ai.credit.toFixed(2))}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function AnalysisGuide({
  origin,
  copiedId,
  onCopy,
}: {
  origin: string;
  copiedId: string | null;
  onCopy: (id: string, value: string) => void;
}) {
  const [cohort, setCohort] = useState("all");
  const [industry, setIndustry] = useState("all");
  const [review, setReview] = useState("all");
  const [sort, setSort] = useState("rank");
  const [visible, setVisible] = useState(false);
  const params = new URLSearchParams();
  if (cohort !== "all") params.set("cohort", cohort);
  if (industry !== "all") params.set("industry", industry);
  if (review !== "all") params.set("review", review);
  if (sort !== "rank") params.set("sort", sort);
  const query = endpoint + (params.size ? "&" + params.toString() : "");
  const mcp = origin + "/api/public/mcp?mode=analysis";
  const copy = (label: string, value: string) => (
    <button type="button" className={control} onClick={() => onCopy(value, value)}>
      {copiedId === value ? (
        <Check className="size-3.5" aria-hidden="true" />
      ) : (
        <Copy className="size-3.5" aria-hidden="true" />
      )}
      {copiedId === value ? "Copied" : label}
    </button>
  );

  return (
    <section id="analysis" className="scroll-mt-24" aria-labelledby="analysis-title">
      <Frame>
        <FramePanel className="paper-sheet space-y-5 p-5 sm:p-6">
          <div>
            <p className="text-[11px] font-semibold uppercase tracking-widest text-ember">
              Read-only · No key required
            </p>
            <h2 id="analysis-title" className="mt-1 font-display text-xl font-bold tracking-tight">
              Analyze the rankings
            </h2>
            <p className="mt-1 max-w-prose text-sm text-muted-foreground">
              Export current ranked reports with all eight metrics, effective weights and AI
              evidence links. Lower percentiles are better. Higher AI credit is better. Tied
              companies keep their global rank when you filter.
            </p>
          </div>
          <div className="grid gap-3 text-xs font-semibold sm:grid-cols-2 lg:grid-cols-4">
            <label>
              Group
              <select className={select} value={cohort} onChange={(e) => setCohort(e.target.value)}>
                <option value="all">All companies</option>
                {ANALYSIS_COHORTS.map((c) => (
                  <option key={c}>{c}</option>
                ))}
              </select>
            </label>
            <label>
              Industry
              <select
                className={select}
                value={industry}
                onChange={(e) => setIndustry(e.target.value)}
              >
                {ANALYSIS_INDUSTRIES.map((i) => (
                  <option value={i} key={i}>
                    {i === "all" ? "All industries" : i}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Incident review
              <select className={select} value={review} onChange={(e) => setReview(e.target.value)}>
                <option value="all">All statuses</option>
                <option value="clear">No pending review</option>
                <option value="pending">Pending</option>
                <option value="unknown">Unavailable</option>
              </select>
            </label>
            <label>
              Sort by
              <select className={select} value={sort} onChange={(e) => setSort(e.target.value)}>
                <option value="rank">Global rank</option>
                <option value="aiCredit">Highest AI credit</option>
                <option value="domain">Domain</option>
              </select>
            </label>
          </div>
          <code className="paper-well block rounded-sm p-3 font-code text-xs">
            {origin}
            {query}
          </code>
          <div className="flex flex-wrap gap-2">
            <button
              className={control}
              type="button"
              aria-expanded={visible}
              onClick={() => setVisible((v) => !v)}
            >
              <Play className="size-3.5" aria-hidden="true" />
              {visible ? "Close preview" : "Preview results"}
            </button>
            <a href={query + "&format=csv"} className={control} download>
              <Download className="size-3.5" aria-hidden="true" />
              Download CSV
            </a>
            <a href={query} className={control} target="_blank" rel="noopener noreferrer">
              Open JSON <ExternalLink className="size-3.5" aria-hidden="true" />
            </a>
            {copy("Copy API URL", origin + query)}
          </div>
          {visible && <Preview key={query} query={query} />}
          <div className="border-t border-border pt-4">
            <h3 className="font-display font-bold">Connect an MCP client</h3>
            <p className="my-1.5 max-w-prose text-sm text-muted-foreground">
              Use this Streamable HTTP URL for <code>analyze_companies</code>,{" "}
              <code>lookup_company_score</code> and <code>get_company_history</code>. It only reads
              saved data.
            </p>
            <div className="flex flex-wrap items-center gap-3">
              <code className="min-w-0 font-code text-xs">{mcp}</code>
              {copy("Copy MCP URL", mcp)}
            </div>
          </div>
          <details className="text-sm">
            <summary className="cursor-pointer font-semibold">
              Pagination, history and missing data
            </summary>
            <div className="mt-3 max-w-prose space-y-2 leading-relaxed text-muted-foreground">
              <p>
                JSON returns 50 rows by default and accepts up to 100. MCP returns 10 by default and
                accepts up to 25. CSV includes up to 10,000 matching rows. To compare specific
                companies, pass up to 25 canonical domains in <code>domains</code>, comma-separated
                over HTTP or as an array in MCP.
              </p>
              <p>
                Send <code>nextOffset</code> as <code>offset</code> with the same{" "}
                <code>snapshot</code> and filters until the next offset is null. Restart on{" "}
                <code>snapshot_changed</code> (HTTP 409). CSV exposes X-Boomer-Snapshot,
                X-Next-Offset and X-Total-Count. Summary statistics cover every match, including
                rows outside the current page.
              </p>
              <p>
                A neutral AI review receives no credit and keeps the AI component at 50. Missing
                values are null in JSON and blank in CSV. Metric means exclude missing and assumed
                observations. Use <code>review=clear</code> to omit pending or unavailable incident
                reviews.
              </p>
              <p>
                <a className="underline" href="/api/public/v1/score?view=history&domain=mistral.ai">
                  Score history
                </a>{" "}
                returns raw points in UTC date order. Use <code>nextBefore</code> as{" "}
                <code>before</code> for older points. Check <code>methodVersion</code> and{" "}
                <code>restated</code> before comparing dates.
              </p>
            </div>
          </details>
        </FramePanel>
      </Frame>
    </section>
  );
}
