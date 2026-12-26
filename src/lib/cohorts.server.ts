// Cohort coverage & queueing: service-role reads of saved lookups plus non-blocking queue writes.
// Zero scores are invented here — every row only shows a score saved by a real lookup.
import { upsertScoreQueueWithPriorityFallback } from "./backfill.server";
import {
  AI_LABS,
  COHORTS,
  YC_COMPANIES,
  buildCohortRows,
  cohortAverageScore,
  cohortCoverage,
  cohortStaleToRequeue,
  cohortToQueue,
  type CohortCompany,
  type CohortData,
  type CohortKey,
  type CohortLookup,
  type CohortQueueEntry,
} from "./cohorts";
import { CURRENT_METHOD_VERSION } from "./history";
import { isBrokenLogoUrl, resolveDisplayLogo } from "./logos";
import { readBrandLogos } from "./logos.server";
import { resolveDisplayedScore, type RankPool } from "./ranking";
import { parseRankQueryRow, safeGetCachedRankPool } from "./ranking.server";

type AdminClient = typeof import("@/integrations/supabase/client.server").supabaseAdmin;

const LOOKUP_COLUMNS =
  "domain, name, logo, score, incomplete, scored_at, control_filing:result->annualControl->>filedOn, method_version:result->>methodVersion, raw_score:result->>rawScore" as const;
const QUEUE_LOOKUP_COLUMNS =
  "domain, name, logo, score, incomplete, scored_at, method_version:result->>methodVersion" as const;
const BATCH_SIZE = 200;

function rankCohortLookups(
  lookups: readonly CohortLookup[],
  pool: RankPool | null,
): CohortLookup[] {
  return lookups.map((row) => {
    const ext = row as CohortLookup & {
      method_version?: string | null;
      raw_score?: string | number | null;
    };
    const parsed = parseRankQueryRow(ext);
    if (!parsed) return { ...row, score: null };
    const resolved = resolveDisplayedScore(parsed, pool);
    return {
      ...row,
      score: resolved.ranked ? resolved.score : null,
      rawScore: resolved.ranked ? resolved.rawScore : null,
      ...(!resolved.ranked && resolved.score !== null ? { unranked: true } : {}),
    };
  });
}

async function admin(): Promise<AdminClient> {
  return (await import("@/integrations/supabase/client.server")).supabaseAdmin;
}

function chunkDomains(domains: readonly string[], size = BATCH_SIZE): string[][] {
  const batches: string[][] = [];
  for (let i = 0; i < domains.length; i += size) batches.push(domains.slice(i, i + size));
  return batches;
}

async function readState(
  supabase: AdminClient,
  domains: readonly string[],
  includeMethodVersion = false,
) {
  if (!domains.length) {
    return { lookups: [] as CohortLookup[], queue: [] as CohortQueueEntry[] };
  }
  const unique = [...new Set(domains)];
  const batches = chunkDomains(unique);
  const results = await Promise.all(
    batches.map(async (batch) =>
      Promise.all([
        includeMethodVersion
          ? supabase.from("lookups").select(QUEUE_LOOKUP_COLUMNS).in("domain", batch)
          : supabase.from("lookups").select(LOOKUP_COLUMNS).in("domain", batch),
        supabase.from("score_queue").select("domain, status").in("domain", batch),
      ]),
    ),
  );
  const lookups: CohortLookup[] = [];
  const queue: CohortQueueEntry[] = [];
  for (const [lookupRes, queueRes] of results) {
    if (lookupRes.error || queueRes.error) {
      console.error("Cohort state read failed", lookupRes.error ?? queueRes.error);
      throw new Error("Cohort rankings are unavailable right now.");
    }
    lookups.push(...((lookupRes.data ?? []) as CohortLookup[]));
    queue.push(...((queueRes.data ?? []) as CohortQueueEntry[]));
  }
  return { lookups, queue };
}

function buildCohortData(
  key: CohortKey,
  lookups: readonly CohortLookup[],
  queue: readonly CohortQueueEntry[],
  brandLogos: Map<string, string | null>,
): CohortData {
  const meta = COHORTS[key];
  const built = buildCohortRows(meta.companies, lookups, queue);
  const rows = built.map((row) => ({
    ...row,
    logo: resolveDisplayLogo(row.logo, brandLogos.get(row.domain)),
  }));
  return {
    key,
    title: meta.title,
    description: meta.description,
    coverage: cohortCoverage(rows),
    averageScore: cohortAverageScore(rows),
    rows,
  };
}

export async function readAllCohorts(): Promise<{ aiLabs: CohortData; yc: CohortData }> {
  const allDomains = [...AI_LABS, ...YC_COMPANIES].map((c) => c.domain);
  const supabase = await admin();
  const [{ lookups, queue }, rankPool] = await Promise.all([
    readState(supabase, allDomains),
    safeGetCachedRankPool(),
  ]);
  const rankedLookups = rankCohortLookups(lookups, rankPool);
  const lookupLogos = new Set(
    rankedLookups
      .filter((row) => !!row.logo && !isBrokenLogoUrl(row.logo))
      .map((row) => row.domain),
  );
  const missingLogoDomains = [...new Set(allDomains)].filter((domain) => !lookupLogos.has(domain));
  const brandLogos = await readBrandLogos(missingLogoDomains).catch(
    () => new Map<string, string>(),
  );

  return {
    aiLabs: buildCohortData("ai-labs", rankedLookups, queue, brandLogos),
    yc: buildCohortData("yc", rankedLookups, queue, brandLogos),
  };
}

function interleaveCohorts(
  aiDomains: readonly string[],
  ycDomains: readonly string[],
  seen: Set<string>,
): Array<{ domain: string; cohort: CohortKey }> {
  const ordered: Array<{ domain: string; cohort: CohortKey }> = [];
  const maxLen = Math.max(aiDomains.length, ycDomains.length);
  for (let i = 0; i < maxLen; i += 1) {
    const aiDomain = aiDomains[i];
    if (aiDomain && !seen.has(aiDomain)) {
      seen.add(aiDomain);
      ordered.push({ domain: aiDomain, cohort: "ai-labs" });
    }
    const ycDomain = ycDomains[i];
    if (ycDomain && !seen.has(ycDomain)) {
      seen.add(ycDomain);
      ordered.push({ domain: ycDomain, cohort: "yc" });
    }
  }
  return ordered;
}

// Lines up pending and stale pre-current-methodology companies from AI Labs and YC
// interleaved by rank, ahead of Fortune 500, while never overwriting active/failed queue rows.
export async function queueCohorts(): Promise<{
  queued: number;
  byCohort: Record<CohortKey, number>;
}> {
  const supabase = await admin();
  const allEntries: CohortCompany[] = [...AI_LABS, ...YC_COMPANIES];
  const { lookups, queue } = await readState(
    supabase,
    allEntries.map((entry) => entry.domain),
    true,
  );

  const aiRows = buildCohortRows(AI_LABS, lookups, queue);
  const ycRows = buildCohortRows(YC_COMPANIES, lookups, queue);
  const aiPending = cohortToQueue(aiRows);
  const ycPending = cohortToQueue(ycRows);
  const aiStale = cohortStaleToRequeue(AI_LABS, lookups, queue, CURRENT_METHOD_VERSION);
  const ycStale = cohortStaleToRequeue(YC_COMPANIES, lookups, queue, CURRENT_METHOD_VERSION);

  const nameByDomain = new Map<string, string>();
  const rankByDomain = new Map<string, { cohort: CohortKey; rank: number }>();
  for (const entry of AI_LABS) {
    if (!nameByDomain.has(entry.domain)) nameByDomain.set(entry.domain, entry.company);
    if (!rankByDomain.has(entry.domain))
      rankByDomain.set(entry.domain, { cohort: "ai-labs", rank: entry.rank });
  }
  for (const entry of YC_COMPANIES) {
    if (!nameByDomain.has(entry.domain)) nameByDomain.set(entry.domain, entry.company);
    if (!rankByDomain.has(entry.domain))
      rankByDomain.set(entry.domain, { cohort: "yc", rank: entry.rank });
  }
  const queueStatusByDomain = new Map(queue.map((row) => [row.domain, row.status]));

  const seen = new Set<string>();
  const pendingOrdered = interleaveCohorts(aiPending, ycPending, seen);
  const staleOrdered = interleaveCohorts(aiStale, ycStale, seen);

  const byCohort: Record<CohortKey, number> = { "ai-labs": 0, yc: 0 };
  if (!pendingOrdered.length && !staleOrdered.length) return { queued: 0, byCohort };

  const nowIso = new Date().toISOString();
  const buildQueueRow = (item: { domain: string; cohort: CohortKey }) => {
    const info = rankByDomain.get(item.domain);
    const priority =
      info?.cohort === "ai-labs"
        ? Math.min(299, 200 + info.rank)
        : Math.min(399, 300 + (info?.rank ?? 99));
    return {
      cohort: item.cohort,
      row: {
        domain: item.domain,
        company_name: nameByDomain.get(item.domain)!,
        status: "queued" as const,
        attempts: 0,
        last_error: null,
        priority,
        updated_at: nowIso,
      },
    };
  };

  const allBuilt = [...pendingOrdered, ...staleOrdered].map((item) => buildQueueRow(item));

  const freshInserts: Array<(typeof allBuilt)[number]["row"]> = [];
  const requeueDone: Array<(typeof allBuilt)[number]["row"]> = [];
  for (const entry of allBuilt) {
    const existingStatus = queueStatusByDomain.get(entry.row.domain);
    if (!existingStatus) {
      byCohort[entry.cohort] += 1;
      freshInserts.push(entry.row);
    } else if (existingStatus === "done") {
      byCohort[entry.cohort] += 1;
      requeueDone.push(entry.row);
    }
  }

  if (freshInserts.length) {
    const { error } = await upsertScoreQueueWithPriorityFallback(supabase, freshInserts, {
      onConflict: "domain",
      ignoreDuplicates: true,
    });
    if (error) {
      console.error("Cohort queueing failed", error);
      throw new Error("Could not line up cohorts for scoring.");
    }
  }
  if (requeueDone.length) {
    const { error } = await upsertScoreQueueWithPriorityFallback(supabase, requeueDone, {
      onConflict: "domain",
    });
    if (error) {
      console.error("Cohort re-queueing failed", error);
      throw new Error("Could not line up cohorts for scoring.");
    }
  }

  const queued = freshInserts.length + requeueDone.length;
  console.info(
    `[feed] Queued ${queued} cohort companies (ai-labs=${byCohort["ai-labs"]}, yc=${byCohort.yc}, fresh=${freshInserts.length}, stale=${requeueDone.length})`,
  );
  return { queued, byCohort };
}
