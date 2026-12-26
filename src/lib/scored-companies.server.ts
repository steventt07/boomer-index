import { KeyedTtlCache } from "./server-cache";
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
    const { score, ranked, rawScore } = resolveDisplayedScore(input, pool);
    return score === null
      ? []
      : [
          packCompany({
            domain: input.domain,
            name: row.name ?? null,
            logo: resolveDisplayLogo(row.logo, spare.get(input.domain)),
            score,
            rawScore,
            older: !ranked,
            limited: Boolean(row.control_filing),
          }),
        ];
  });
}

type Flag = { pending: boolean; thin: boolean; unknown: boolean; revision: string };
const flagsByDomain = new KeyedTtlCache<Flag>({
  scope: "report-flag",
  ttlMs: 30 * 60_000,
  staleTtlMs: 30 * 60_000,
  maxEntries: 5000,
});

// Current-day timestamps are enough to detect a new report or changed feed
// evidence in another worker. Switching UTC days rechecks time-based rules.
// Local writes also invalidate the individual domain and the aggregate directly.
export async function readFlagRevisions(now = Date.now()) {
  const { supabaseAdmin: db } = await import("@/integrations/supabase/client.server");
  const since = new Date(now).toISOString().slice(0, 10) + "T00:00:00Z";
  const saved = new Map<string, string>();
  const incident = new Map<string, string>();
  for (let start = 0; ; start += PAGE_SIZE) {
    const page = await db
      .from("lookups")
      .select("domain,created_at")
      .gte("created_at", since)
      .order("domain")
      .range(start, start + PAGE_SIZE - 1);
    if (page.error || !page.data) throw new Error("Report revisions unavailable.");
    for (const row of page.data) saved.set(row.domain, row.created_at);
    if (page.data.length < PAGE_SIZE) break;
  }
  for (let start = 0; ; start += PAGE_SIZE) {
    const page = await db
      .from("feed_items")
      .select("domain,updated_at")
      .eq("source", "news")
      .is("cve_id", null)
      .gte("updated_at", since)
      .order("updated_at")
      .order("id")
      .range(start, start + PAGE_SIZE - 1);
    if (page.error || !page.data) throw new Error("Incident revisions unavailable.");
    for (const row of page.data) if (row.domain) incident.set(row.domain, row.updated_at);
    if (page.data.length < PAGE_SIZE) break;
  }
  return (domain: string) =>
    since + "|" + (saved.get(domain) ?? "") + "|" + (incident.get(domain) ?? "");
}

export async function readReportFlags(
  domains: readonly string[],
  revision: (domain: string) => string = () => "",
) {
  const flags: ReportFlags = { pending: [], thin: [], unknown: [] };
  let next = 0;
  const readInTurn = async () => {
    while (next < domains.length) {
      const from = next;
      next += FLAG_BATCH;
      const batch = domains.slice(from, from + FLAG_BATCH);
      const now = Date.now();
      const need = batch.filter((domain) => {
        const cached = flagsByDomain.peek(domain, now);
        if (!cached) return true;
        if (cached.revision === revision(domain)) return false;
        flagsByDomain.invalidate(domain);
        return true;
      });
      let shared: ReturnType<typeof readCachedLookupsBatch> | undefined;
      const read = async (domain: string): Promise<Flag> => {
        const reports = await (shared ??= readCachedLookupsBatch(need, { reviewOnly: true }));
        const report = reports.get(domain);
        if (!report || report.incomplete || report.score === null || report.feedUnavailable)
          return { revision: revision(domain), pending: false, thin: false, unknown: true };
        return {
          revision: revision(domain),
          pending: assessReviewPending(report).pending,
          thin: assessThinEvidence(report).thin,
          unknown: false,
        };
      };
      const values = await Promise.all(
        batch.map((domain) =>
          flagsByDomain.getOrLoad(domain, () => read(domain), {
            now,
            allowStale: false,
            shouldCache: (f) => !f.unknown,
          }),
        ),
      );
      values.forEach((flag, i) => {
        const domain = batch[i]!;
        if (flag.unknown || flag.revision !== revision(domain)) {
          flags.unknown!.push(domain);
          return;
        }
        if (flag.pending) flags.pending.push(domain);
        if (flag.thin) flags.thin.push(domain);
      });
    }
  };
  await Promise.all(Array.from({ length: FLAG_READERS }, readInTurn));
  return flags;
}
