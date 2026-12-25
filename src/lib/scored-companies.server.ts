// Database reads for the home page line. Read-only: never scores, never calls a paid provider.
import { CURRENT_METHOD_VERSION } from "./history";
import { readCachedLookupsBatch } from "./leaderboard.server";
import { isBrokenLogoUrl, resolveDisplayLogo } from "./logos";
import { readBrandLogos } from "./logos.server";
import { computeRankPool, resolveDisplayedScore } from "./ranking";
import { parseRankQueryRow, type RawRankQueryRow } from "./ranking.server";
import { assessReviewPending, assessThinEvidence } from "./review-pending";
import { packCompany, type ReportFlags, type ScoredCompanyWire } from "./scored-companies";

const PAGE_SIZE = 500;
const FLAG_BATCH = 100;
const FLAG_READERS = 3;
const COLUMNS =
  "domain, name, logo, score, incomplete, method_version:result->>methodVersion, raw_score:result->>rawScore, control_filing:result->annualControl->>filedOn";

type Row = RawRankQueryRow & {
  name?: string | null;
  logo?: string | null;
  control_filing?: string | null;
};

/** Same rows, same ranking and same rounding as the leaderboard. */
export async function readScoredCompanies(): Promise<ScoredCompanyWire[]> {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const rows: Row[] = [];
  for (let from = 0; ; from += PAGE_SIZE) {
    const page = await supabaseAdmin
      .from("lookups")
      .select(COLUMNS)
      .eq("incomplete", false)
      .not("score", "is", null)
      .not("scored_at", "is", null)
      .order("domain")
      .range(from, from + PAGE_SIZE - 1);
    if (page.error) throw new Error("The list of companies is unavailable right now.");
    const batch = (page.data ?? []) as unknown as Row[];
    rows.push(...batch);
    if (batch.length < PAGE_SIZE) break;
  }
  const parsed = rows.flatMap((row) => {
    const input = parseRankQueryRow(row);
    return input ? [{ row, input }] : [];
  });
  const pool = computeRankPool(
    parsed.map(({ input }) => input),
    CURRENT_METHOD_VERSION,
  );
  const broken = parsed.filter(({ row }) => !row.logo || isBrokenLogoUrl(row.logo));
  const spare = broken.length
    ? await readBrandLogos(broken.map(({ input }) => input.domain)).catch(
        () => new Map<string, string>(),
      )
    : new Map<string, string>();
  return parsed.flatMap(({ row, input }) => {
    const { score, ranked } = resolveDisplayedScore(input, pool);
    return score === null
      ? []
      : [
          packCompany({
            domain: input.domain,
            name: row.name ?? null,
            logo: resolveDisplayLogo(row.logo, spare.get(input.domain)),
            score,
            older: !ranked,
            limited: Boolean(row.control_filing),
          }),
        ];
  });
}

/**
 * Which reports carry a warning. A few batches are read side by side, because one after another took
 * seconds. Never all at once, so big reports don't pile up in memory.
 */
export async function readReportFlags(domains: readonly string[]): Promise<ReportFlags> {
  const flags: ReportFlags = { pending: [], thin: [] };
  let next = 0;
  const readInTurn = async () => {
    while (next < domains.length) {
      const from = next;
      next += FLAG_BATCH;
      const reports = await readCachedLookupsBatch(domains.slice(from, from + FLAG_BATCH));
      for (const [domain, report] of reports) {
        if (report.incomplete || report.score === null) continue;
        if (assessReviewPending(report).pending) flags.pending.push(domain);
        if (assessThinEvidence(report).thin) flags.thin.push(domain);
      }
    }
  };
  await Promise.all(Array.from({ length: FLAG_READERS }, readInTurn));
  return flags;
}
