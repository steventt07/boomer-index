import { workerBuild } from "./public-read-cache.server";
import { latestIncidents } from "./domain-pages.server";
import type { Episode, Report } from "./incident-watch";
import { presentLookup } from "./scoring-trial.server";
import { readDomainFeedEvidence } from "./feeds.server";
import { isBrokenLogoUrl, resolveDisplayLogo } from "./logos";
import { readBrandLogos } from "./logos.server";
import type { BoomerResult } from "./scoring";
import {
  toLeaderboardRow,
  type LeaderboardData,
  type LeaderboardRow,
  type StoredLeaderboardRow,
} from "./leaderboard";
import {
  ALL_INDUSTRIES,
  availableIndustries,
  groupIndustryAverages,
  type IndustryFilter,
  type IndustryScoreRow,
} from "./industry-stats";
import { CURRENT_METHOD_VERSION } from "./history";
import { UNCATEGORIZED_LABEL } from "./industry";
import {
  applyRankToResult,
  type RankPool,
  compareRankedScores,
  computeRankPool,
  resolveDisplayedScore,
} from "./ranking";
import { parseRankQueryRow, safeGetCachedRankPool, type RawRankQueryRow } from "./ranking.server";

export type CachedLookupResponse =
  { ok: true; result: BoomerResult } | { ok: false; code: "not_found"; message: string };

const COLUMNS =
  "domain, name, logo, score, incomplete, scored_at, industry, result, control_filing:result->annualControl->>filedOn";
// Analysis needs metric evidence and review inputs, not every source archive,
// paired trial observation or brand snapshot stored in a full company report.
// -> retains JSON types (notably false and zero). Preserve the saved domain,
// score and method independently so the rank/detail race checks still apply.
const ANALYSIS_COLUMNS = [
  "domain,name,score,incomplete,scored_at,industry",
  "saved_domain:result->company->>domain,saved_name:result->company->>name",
  "saved_score:result->score,saved_raw:result->rawScore,saved_incomplete:result->incomplete",
  "saved_method:result->>methodVersion,metrics:result->metrics",
  "researched:result->>researchedAt,rescored:result->>rescoredAt",
  "annual:result->annualControl,confirmed:result->confirmedIncident",
  "ledger:result->_incidentLedger,trial_events:result->_trial->events",
  "trial_at:result->_trial->latest->>at,revisions:result->reportRevisions",
  "feed_unavailable:result->feedUnavailable",
].join(",");

type AnalysisDetail = Omit<StoredLeaderboardRow, "result" | "logo"> & {
  saved_domain: string;
  saved_name: string | null;
  saved_score: number | null;
  saved_raw: number | null;
  saved_incomplete: boolean;
  saved_method: string;
  metrics: BoomerResult["metrics"];
  researched: string;
  rescored: string | null;
  annual: BoomerResult["annualControl"] | null;
  confirmed: boolean | null;
  ledger: Episode[] | null;
  trial_events: Episode[] | null;
  trial_at: string | null;
  revisions: string[] | null;
  feed_unavailable: boolean | null;
  revision?: string;
};

function analysisDetail(input: AnalysisDetail) {
  if (
    !input.saved_domain ||
    input.saved_method !== CURRENT_METHOD_VERSION ||
    !Array.isArray(input.metrics) ||
    input.saved_incomplete !== false
  )
    throw new Error("Invalid ranked report.");
  const report: BoomerResult & { _incidentLedger?: Episode[] } = {
    company: { domain: input.saved_domain, name: input.saved_name ?? "", logo: null },
    industry: input.industry ?? null,
    score: input.saved_score,
    rawScore: input.saved_raw,
    incomplete: input.saved_incomplete,
    methodVersion: input.saved_method,
    metrics: input.metrics,
    missingMetrics: [],
    cached: true,
    researchedAt: input.researched,
    ...(input.rescored != null ? { rescoredAt: input.rescored } : {}),
    ...(input.annual ? { annualControl: input.annual } : {}),
    ...(input.confirmed ? { confirmedIncident: true } : {}),
    ...(input.revisions ? { reportRevisions: input.revisions } : {}),
    ...(input.ledger ? { _incidentLedger: input.ledger } : {}),
    ...(input.feed_unavailable ? { feedUnavailable: true } : {}),
  };
  return {
    domain: input.domain,
    name: input.name,
    score: input.score,
    incomplete: input.incomplete,
    scored_at: input.scored_at,
    industry: input.industry ?? null,
    ...(input.revision ? { revision: input.revision } : {}),
    logo: null,
    result: report,
    trial: { events: input.trial_events, at: input.trial_at },
  };
}

type AdminClient = typeof import("@/integrations/supabase/client.server").supabaseAdmin;

export async function readFeedHacksByDomains(
  supabaseAdmin: AdminClient,
  domains: readonly string[],
  nowMs = Date.now(),
): Promise<{ hacksByDomain: Map<string, Report[]>; available: boolean }> {
  const uniqueDomains = [...new Set(domains.filter(Boolean))];
  const hacksByDomain = new Map<string, Report[]>();
  if (!uniqueDomains.length) return { hacksByDomain, available: true };
  try {
    for (const row of await latestIncidents(supabaseAdmin, uniqueDomains, nowMs)) {
      if (!row.domain) continue;
      const list = hacksByDomain.get(row.domain) ?? [];
      list.push({
        headline: row.headline,
        published_on: row.published_on,
        source_url: row.source_url,
        product: row.product ?? null,
      });
      hacksByDomain.set(row.domain, list);
    }
    return { hacksByDomain, available: true };
  } catch {
    return { hacksByDomain, available: false };
  }
}

type ScanRow = RawRankQueryRow & {
  industry?: string | null;
  scored_at?: string | null;
  revision?: string;
};
const RANK_COLUMNS =
  "domain, industry, score, incomplete, scored_at, method_version:result->>methodVersion, raw_score:result->>rawScore";

// PostgreSQL assigns a new xmin to an updated row, including a same-score
// correction. Treat it as an opaque, short-lived equality check, never a clock.
async function rankRows(
  db: AdminClient,
  view: "board" | "analysis" | "versions",
  versions = view !== "board",
): Promise<ScanRow[]> {
  const rows: ScanRow[] = [];
  const size = view === "board" ? 500 : 1000;
  const fields = view === "versions" ? "domain" : RANK_COLUMNS;
  const columns = versions ? fields + ", revision:xmin" : fields;
  for (let offset = 0; ; offset += size) {
    const page = await db
      .from("lookups")
      .select(columns)
      .eq("incomplete", false)
      .not("score", "is", null)
      .not("scored_at", "is", null)
      .order("domain")
      .range(offset, offset + size - 1);
    if (versions && page.error?.code === "42703") return rankRows(db, view, false);
    if (page.error || !page.data) throw new Error("The board is unavailable right now.");
    const batch = page.data as unknown as ScanRow[];
    rows.push(...batch);
    if (batch.length < size) return rows;
  }
}

// Read the small eligible news set once for the entire export. If the window
// fills a page, use the existing per-domain paginator instead of truncating it.
async function analysisNews(db: AdminClient, now: number) {
  const hacksByDomain = new Map<string, Report[]>();
  try {
    const day = (at: number) => new Date(at).toISOString().slice(0, 10);
    const { data, error } = await db
      .from("feed_items")
      .select("domain, headline, published_on, source_url, product")
      .eq("source", "news")
      .is("cve_id", null)
      .gte("published_on", day(now - 1825 * 86_400_000))
      .lte("published_on", day(now))
      .order("domain")
      .order("published_on", { ascending: false })
      .order("id")
      .limit(1000);
    if (error || !data) throw new Error("Incident feed is unavailable.");
    if (data.length >= 1000) return null;
    for (const { domain, headline, published_on, source_url, product } of data) {
      if (!domain) continue;
      const list = hacksByDomain.get(domain) ?? [];
      if (list.length < 20) list.push({ headline, published_on, source_url, product });
      hacksByDomain.set(domain, list);
    }
    return { hacksByDomain, available: true };
  } catch {
    return { hacksByDomain, available: false };
  }
}

async function analysisRevision(
  rows: ScanRow[],
  feed: Awaited<ReturnType<typeof analysisNews>>,
  now: number,
) {
  let revision: string | null = null;
  if (
    feed?.available &&
    rows.every((r) => typeof r.revision === "string" && /^[0-9]+$/.test(r.revision))
  ) {
    // Include membership, active news and the UTC day for time-based reviews.
    // Only this internal digest is retained. No source records go into the public cache.
    const input = JSON.stringify([
      workerBuild() || "standalone",
      CURRENT_METHOD_VERSION,
      new Date(now).toISOString().slice(0, 10),
      rows.map((r) => [r.domain, r.revision]),
      [...feed.hacksByDomain],
    ]);
    const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(input));
    revision = Array.from(new Uint8Array(hash), (x) => x.toString(16).padStart(2, "0")).join("");
  }
  return revision;
}

// An unchanged ranking only needs membership and row versions. Avoid
// opening every large JSON report to extract its method and raw score.
export async function readAnalysisInputs(now: number) {
  const { supabaseAdmin: db } = await import("@/integrations/supabase/client.server");
  const [rows, feed] = await Promise.all([rankRows(db, "versions"), analysisNews(db, now)]);
  return { feed, revision: await analysisRevision(rows, feed, now), now };
}

// A write may land between the check and a rebuild. Recompute the revision
// from the rank scan used to build the rows, never from the earlier check.
export async function readAnalysisRanks({
  feed,
  now,
}: Awaited<ReturnType<typeof readAnalysisInputs>>) {
  const { supabaseAdmin: db } = await import("@/integrations/supabase/client.server");
  const rows = await rankRows(db, "analysis");
  return { rows, feed, revision: await analysisRevision(rows, feed, now), now };
}

export async function readLeaderboard(
  industry: IndustryFilter = ALL_INDUSTRIES,
  limit = 10,
  only?: "least" | "most" | "recent",
  // Collect a narrow projection during the same reads that determine review status.
  // The research export needs every current row, including those awaiting review.
  analysis?: {
    inputs: Awaited<ReturnType<typeof readAnalysisRanks>>;
    collect: (row: LeaderboardRow, report: BoomerResult) => void;
  },
  strictLogos = false,
): Promise<LeaderboardData> {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const scanRows = analysis?.inputs.rows ?? (await rankRows(supabaseAdmin, "board"));

  const rankPool = computeRankPool(
    scanRows
      .map((row) => parseRankQueryRow(row))
      .filter((row): row is NonNullable<typeof row> => row !== null),
    CURRENT_METHOD_VERSION,
  );

  rankPool.asOf = new Date().toISOString();
  const entries = scanRows.map((row) => {
    const parsed = parseRankQueryRow(row);
    const resolved = parsed ? resolveDisplayedScore(parsed, rankPool) : null;
    const displayScore = resolved ? resolved.score : (row.score ?? null);
    return {
      domain: row.domain ?? "",
      industry: row.industry ?? null,
      revision: row.revision,
      scoredAt: row.scored_at ?? "",
      incomplete: Boolean(row.incomplete),
      score: displayScore,
      ranked: resolved?.ranked === true,
      place: resolved?.place,
      rawScore: resolved?.rawScore ?? parsed?.score ?? null,
      methodVersion: typeof row.method_version === "string" ? row.method_version : null,
    };
  });

  const rankedEntries = entries.filter((entry) => entry.ranked);
  const industryAverages = groupIndustryAverages(
    rankedEntries.map((entry): IndustryScoreRow => ({
      industry: entry.industry,
      score: entry.score,
      incomplete: entry.incomplete,
    })),
  );

  const matches = (entry: (typeof entries)[number]) => {
    if (!entry.domain || entry.score === null) return false;
    if (industry === ALL_INDUSTRIES) return true;
    return industry === UNCATEGORIZED_LABEL ? entry.industry === null : entry.industry === industry;
  };
  const matchingEntries = rankedEntries.filter(matches);

  const byDateDesc = (a: (typeof matchingEntries)[number], b: (typeof matchingEntries)[number]) =>
    Date.parse(b.scoredAt) - Date.parse(a.scoredAt) || a.domain.localeCompare(b.domain);

  const least =
    only && only !== "least"
      ? []
      : [...matchingEntries].sort((a, b) => compareRankedScores(a, b) || byDateDesc(a, b));
  const most =
    only && only !== "most"
      ? []
      : [...matchingEntries]
          .sort((a, b) => compareRankedScores(b, a) || byDateDesc(a, b))
          .slice(0, limit);
  const recent =
    only && only !== "recent" ? [] : [...matchingEntries].sort(byDateDesc).slice(0, limit);
  const unranked = analysis
    ? []
    : entries
        .filter((e) => !e.ranked && matches(e))
        .sort(byDateDesc)
        .slice(0, limit);
  const details = new Map<string, LeaderboardRow>();
  const load = async (selected: typeof entries) => {
    const wanted = new Map(
      selected.filter((e) => !details.has(e.domain)).map((e) => [e.domain, e]),
    );
    const domains = [...wanted.keys()];
    const batchSize = 100;
    const now = analysis?.inputs.now ?? Date.now();
    const sharedFeed = analysis?.inputs.feed;
    const columns = analysis
      ? ANALYSIS_COLUMNS + (analysis.inputs.revision ? ",revision:xmin" : "")
      : COLUMNS;
    const loadBatch = async (start: number) => {
      const batch = domains.slice(start, start + batchSize);
      const [res, feed] = await Promise.all([
        supabaseAdmin.from("lookups").select(columns).in("domain", batch),
        sharedFeed ?? readFeedHacksByDomains(supabaseAdmin, batch, now),
      ]);
      if (res.error) throw new Error("The board is unavailable right now.");
      const rows: (StoredLeaderboardRow & {
        revision?: string;
        trial?: ReturnType<typeof analysisDetail>["trial"];
      })[] = analysis
        ? ((res.data ?? []) as unknown as AnalysisDetail[]).map(analysisDetail)
        : ((res.data ?? []) as unknown as StoredLeaderboardRow[]);
      const broken = analysis
        ? []
        : rows.filter((r) => isBrokenLogoUrl(r.logo)).map((r) => r.domain);
      const logos =
        !analysis && broken.length
          ? strictLogos
            ? await readBrandLogos(broken, { strict: true })
            : await readBrandLogos(broken).catch(() => new Map<string, string>())
          : new Map<string, string>();
      for (const row of rows) {
        const input = wanted.get(row.domain);
        if (!input || row.incomplete || row.score === null) continue;
        const saved = row.result as BoomerResult | undefined;
        // Don't attach a newer report to an older rank if a rescore landed mid-read.
        if (
          row.scored_at !== input.scoredAt ||
          (analysis?.inputs.revision && row.revision !== input.revision) ||
          (saved?.methodVersion && saved.methodVersion !== input.methodVersion)
        )
          continue;
        const presented =
          saved?.company && Array.isArray(saved.metrics)
            ? presentLookup(
                saved,
                feed.hacksByDomain.get(row.domain) ?? [],
                now,
                feed.available,
                row.trial,
              )
            : undefined;
        const detail: LeaderboardRow = {
          ...toLeaderboardRow(
            {
              ...row,
              score: input.score,
              logo: analysis ? null : resolveDisplayLogo(row.logo, logos.get(row.domain)),
            },
            presented,
            now,
          ),
          methodVersion: input.methodVersion,
          rawScore: input.rawScore,
          scoreBasis: input.ranked
            ? "percentile"
            : input.methodVersion === CURRENT_METHOD_VERSION
              ? "singleton"
              : "legacy",
          ...(input.methodVersion === CURRENT_METHOD_VERSION
            ? {
                rankPool: {
                  ...input.place,
                  size: rankPool.size,
                  asOf: rankPool.asOf!,
                  methodVersion: CURRENT_METHOD_VERSION,
                },
              }
            : {}),
          ...(!presented || !feed.available ? { reviewUnknown: true } : {}),
        };
        if (analysis) {
          if (
            !presented ||
            presented.company.domain !== row.domain ||
            presented.methodVersion !== CURRENT_METHOD_VERSION ||
            presented.incomplete ||
            (presented.rawScore ?? presented.score) !== input.rawScore ||
            (row.industry ?? null) !== input.industry
          )
            throw new Error("The ranking changed during the export.");
          analysis.collect(detail, presented);
        }
        details.set(row.domain, detail);
      }
    };
    // Stay within six simultaneous database requests whether the incident
    // query is shared or each batch needs its own paginated feed.
    const width = analysis ? (sharedFeed ? 6 : 3) : 1;
    for (let start = 0; start < domains.length; start += batchSize * width) {
      const pending: Promise<void>[] = [];
      for (let slot = 0; slot < width && start + slot * batchSize < domains.length; slot++) {
        pending.push(loadBatch(start + slot * batchSize));
      }
      await Promise.all(pending);
    }
  };
  const selectRows = (list: typeof entries) =>
    list.flatMap((entry) => {
      const row = details.get(entry.domain);
      return row ? [row] : [];
    });
  // Keep reading until the requested number of reviewed results is reached.
  // A long run of pending reports must not hide all eligible companies.
  const pageSize = Math.min(100, Math.max(20, limit));
  await load([...least.slice(0, pageSize), ...most, ...recent, ...unranked]);
  const comparableCount = rankPool.size < 2 ? 0 : rankPool.size;
  if (analysis && (details.size !== comparableCount || rankedEntries.length !== comparableCount)) {
    throw new Error("The ranking changed during the export.");
  }
  const leastCooked: LeaderboardRow[] = [];
  for (let start = 0; start < least.length && leastCooked.length < limit; start += pageSize) {
    const batch = least.slice(start, start + pageSize);
    if (start) await load(batch);
    leastCooked.push(...selectRows(batch).filter((r) => !r.reviewPending && !r.reviewUnknown));
  }
  return {
    leastCooked: leastCooked.slice(0, limit),
    mostCooked: selectRows(most),
    recent: selectRows(recent),
    unranked: selectRows(unranked),
    industryAverages,
    industries: availableIndustries(industryAverages.map((group) => group.industry)),
  };
}

export async function readCachedLookup(
  rawDomain: string,
  confirmed?: (canonical: string) => void,
): Promise<CachedLookupResponse> {
  let domain = rawDomain
    .trim()
    .toLowerCase()
    .replace(/^[a-z]+:\/\//, "")
    .replace(/^www\./, "")
    .split(/[/?#]/)[0];
  if (!domain || !domain.includes(".")) {
    return {
      ok: false,
      code: "not_found",
      message: "No saved result found for that domain. Run a search above.",
    };
  }

  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const find = (key: string) =>
    supabaseAdmin.from("lookups").select("result").eq("domain", key).maybeSingle();
  let { data, error } = await find(domain);
  if (error) {
    console.error("Cached lookup failed.");
    throw new Error("The saved result is unavailable right now.");
  }
  if (!data) {
    const alias = await supabaseAdmin
      .from("lookup_aliases")
      .select("domain")
      .eq("input", "domain:" + domain)
      .maybeSingle();
    if (alias.error) throw new Error("The company directory is unavailable right now.");
    if (alias.data?.domain && alias.data.domain !== domain) {
      domain = alias.data.domain;
      ({ data, error } = await find(domain));
      if (error) throw new Error("The saved result is unavailable right now.");
    }
  }
  if (!data) {
    return {
      ok: false,
      code: "not_found",
      message: "No saved result found for that domain. Run a search above.",
    };
  }

  const saved = data.result as unknown as BoomerResult;
  if (!saved?.company?.domain || saved.company.domain !== domain || !Array.isArray(saved.metrics))
    throw new Error("Invalid saved report.");
  confirmed?.(domain);
  const needsFallbackLogo = Boolean(saved.company && isBrokenLogoUrl(saved.company.logo));
  const [fallbackLogos, hacks, rankPool] = await Promise.all([
    needsFallbackLogo
      ? readBrandLogos([domain]).catch(() => new Map<string, string>())
      : Promise.resolve(new Map<string, string>()),
    readDomainFeedEvidence(domain),
    safeGetCachedRankPool(),
  ]);
  const normalizedCompany = saved.company
    ? { ...saved.company, logo: resolveDisplayLogo(saved.company.logo, fallbackLogos.get(domain)) }
    : saved.company;
  const presented = {
    ...presentLookup(saved, hacks ?? [], Date.now(), hacks !== null),
    ...(normalizedCompany ? { company: normalizedCompany } : {}),
    industry: saved.industry ?? null,
    cached: true,
  };
  return {
    ok: true,
    result: applyRankToResult(presented, rankPool),
  };
}

export async function readCachedLookupsBatch(
  rawDomains: readonly string[],
  options: { resolveAliases?: boolean; reviewOnly?: boolean; maintenancePool?: RankPool } = {},
): Promise<Map<string, BoomerResult>> {
  const uniqueDomains = [
    ...new Set(
      rawDomains
        .map(
          (raw) =>
            raw
              .trim()
              .toLowerCase()
              .replace(/^[a-z]+:\/\//, "")
              .replace(/^www\./, "")
              .split(/[/?#]/)[0] ?? "",
        )
        .filter((d) => d.includes(".")),
    ),
  ];
  const out = new Map<string, BoomerResult>();
  if (!uniqueDomains.length) return out;

  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const savedByDomain = new Map<string, BoomerResult>();
  const brokenLogoDomains: string[] = [];
  const load = async (domains: string[]) => {
    for (let start = 0; start < domains.length; start += 200) {
      const page = await supabaseAdmin
        .from("lookups")
        .select("domain, result")
        .in("domain", domains.slice(start, start + 200));
      if (page.error || !page.data) throw new Error("Cached lookups are unavailable right now.");
      for (const row of page.data) {
        const saved = row.result as unknown as BoomerResult | null;
        if (
          !saved?.company?.domain ||
          saved.company.domain !== row.domain ||
          !Array.isArray(saved.metrics)
        ) {
          throw new Error("Invalid saved report.");
        }
        savedByDomain.set(row.domain, saved);
        if (isBrokenLogoUrl(saved.company.logo)) brokenLogoDomains.push(row.domain);
      }
    }
  };
  await load(uniqueDomains);
  // Apply the same exact stored alias mapping as a single-domain read.
  // Company directories already contain canonical names and never need this query.
  const aliases = new Map<string, string>();
  if (options.resolveAliases) {
    const missing = uniqueDomains.filter((domain) => !savedByDomain.has(domain));
    for (let start = 0; start < missing.length; start += 100) {
      const page = await supabaseAdmin
        .from("lookup_aliases")
        .select("input,domain")
        .in(
          "input",
          missing.slice(start, start + 100).map((domain) => "domain:" + domain),
        );
      if (page.error || !page.data) throw new Error("The company directory is unavailable.");
      for (const row of page.data) aliases.set(row.input.slice("domain:".length), row.domain);
    }
    await load([...new Set(aliases.values())].filter((domain) => !savedByDomain.has(domain)));
  }

  const foundDomains = [...savedByDomain.keys()];
  if (!foundDomains.length) return out;

  // Review flags do not need artwork, a rank pool or supplier data.
  if (options.reviewOnly) {
    const { hacksByDomain, available } = await readFeedHacksByDomains(supabaseAdmin, foundDomains);
    const now = Date.now();
    for (const [domain, saved] of savedByDomain) {
      out.set(domain, presentLookup(saved, hacksByDomain.get(domain) ?? [], now, available));
    }
    return out;
  }
  const [brandLogos, { hacksByDomain, available }, rankPool] = await Promise.all([
    brokenLogoDomains.length
      ? options.maintenancePool
        ? readBrandLogos(brokenLogoDomains, { strict: true })
        : readBrandLogos(brokenLogoDomains).catch(() => new Map<string, string>())
      : Promise.resolve(new Map<string, string>()),
    readFeedHacksByDomains(supabaseAdmin, foundDomains),
    options.maintenancePool ?? safeGetCachedRankPool(),
  ]);

  for (const [domain, saved] of savedByDomain) {
    const normalizedCompany = saved.company
      ? { ...saved.company, logo: resolveDisplayLogo(saved.company.logo, brandLogos.get(domain)) }
      : saved.company;
    const hacks = hacksByDomain.get(domain) ?? [];
    const presented = {
      ...presentLookup(saved, hacks, Date.now(), available),
      ...(normalizedCompany ? { company: normalizedCompany } : {}),
      industry: saved.industry ?? null,
      cached: true,
    };
    out.set(domain, applyRankToResult(presented, rankPool));
  }

  for (const [alias, canonical] of aliases) {
    const report = out.get(canonical);
    if (report) out.set(alias, report);
  }
  for (const canonical of aliases.values())
    if (!uniqueDomains.includes(canonical)) out.delete(canonical);
  return out;
}
