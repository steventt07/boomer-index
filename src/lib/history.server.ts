import { verifiedHistory } from "./worker-read-cache.server";
import { PublicReadCache } from "./public-read-cache.server";
import { publicReadPool } from "./public-read-pool.server";
import { readClosedHistory, type HistoryRollup as Rollup } from "./history-aggregate.server";
import { getRequest } from "@tanstack/react-start/server";
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { KeyedTtlCache } from "./server-cache";
import type { BoomerResult } from "./scoring";
import type { Tables, TablesInsert } from "@/integrations/supabase/types";
import {
  CURRENT_METHOD_ANNOTATION,
  biggestMovers,
  finishCompositeSeries,
  historyWeights,
  deriveRestatedPoints,
  historyRowFromResult,
  reconcileLatestPoint,
  snapshotMethod,
  type Annotation,
  type CurrentScoreSnapshot,
  type HistoryPoint,
  type HistoryRow,
} from "./history";

export const HISTORY_RESTATED_REPAIR_STATE_ID = "history_restated_repair_v10_2";

const PAGE_SIZE = 1000;
type StoredPoint = Pick<
  Tables<"score_history">,
  "domain" | "snapshot_date" | "score" | "method_version" | "restated"
>;
const POINT_COLUMNS = "domain, snapshot_date, score, method_version, restated";
// This server-only module never enters the browser graph; the generated client is lazy.
const admin = async () => supabaseAdmin;
let cacheGeneration = 0;
type Summary = {
  series: ReturnType<typeof finishCompositeSeries>;
  movers: ReturnType<typeof biggestMovers>;
  annotations: Annotation[];
  expires: number;
};
let readCache: Summary | undefined;
let readInFlight: Promise<Summary> | undefined;
let older: { before: string; expires: number; value: Rollup } | undefined;
let syncedAnnotationKey: string | null = null;

function invalidateReadCache(changedDay?: string) {
  if (older && (!changedDay || changedDay < older.before)) older = undefined;
  publicHistory.clear();
  publicNotes.clear();
  cacheGeneration += 1;
  readCache = undefined;
  readInFlight = undefined;
}

function storedRow(row: HistoryRow): TablesInsert<"score_history"> {
  return {
    domain: row.domain,
    snapshot_date: row.snapshotDate,
    score: row.score === null ? null : Math.round(row.score),
    incomplete: row.incomplete,
    security: row.security,
    agentic: row.agentic,
    deployment: row.deployment,
    vulnerabilities: row.vulnerabilities,
    reliability: row.reliability,
    weights: historyWeights(row),
    source: row.source,
    method_version: row.methodVersion,
    restated: row.restated,
  };
}

export async function recordScoreHistory(
  result: BoomerResult,
  opts: { restated?: boolean } = {},
): Promise<void> {
  try {
    const db = await admin();
    const row = storedRow(
      historyRowFromResult(result, "scored", result.researchedAt, {
        restated: opts.restated ?? false,
      }),
    );
    const { error } = await db
      .from("score_history")
      .upsert(row, { onConflict: "domain,snapshot_date" });
    if (error) throw new Error("History write failed");
    invalidateReadCache(row.snapshot_date);
  } catch {
    // Never log database errors, request details, or credentials.
    console.error("Score history recording failed; lookup result is unaffected.");
  }
}

export function recordScoreHistoryInBackground(
  result: BoomerResult,
  opts: { restated?: boolean } = {},
): void {
  const task = recordScoreHistory(result, opts).catch(() => {
    console.error("Score history recording failed; lookup result is unaffected.");
  });
  try {
    // Nitro's Worker request carries waitUntil; tests/standalone callers need no request.
    const request = getRequest() as Request & { waitUntil?: (task: Promise<unknown>) => void };
    request.waitUntil?.(task);
  } catch {
    // No active HTTP request in unit tests; the already-started task still settles safely.
  }
}

// The composite cursor avoids walking an ever larger discarded offset and keeps
// coverage stable when a new row is inserted before the current page.
async function* pointPages(
  opts: {
    domain?: string | undefined;
    onDate?: string | undefined;
    fromDate?: string | undefined;
  } = {},
) {
  const db = await admin();
  let cursor: StoredPoint | undefined;
  for (;;) {
    let query = db.from("score_history").select(POINT_COLUMNS);
    if (opts.domain !== undefined) query = query.eq("domain", opts.domain);
    if (opts.onDate !== undefined) query = query.eq("snapshot_date", opts.onDate);
    if (cursor) {
      const { snapshot_date: date, domain } = cursor;
      if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !/^[a-z0-9.-]{1,253}$/i.test(domain))
        throw new Error("Invalid score history cursor.");
      query = query
        .gte("snapshot_date", date)
        .or("snapshot_date.gt." + date + ',domain.gt."' + domain + '"');
    } else if (opts.fromDate) query = query.gte("snapshot_date", opts.fromDate);
    const page = await query
      .order("snapshot_date")
      .order("domain")
      .range(0, PAGE_SIZE - 1);
    if (page.error || !page.data) throw new Error("Score history is unavailable right now.");
    const last = page.data.at(-1);
    if (
      last &&
      cursor &&
      last.snapshot_date === cursor.snapshot_date &&
      last.domain === cursor.domain
    )
      throw new Error("Score history did not advance.");
    yield page.data;
    if (page.data.length < PAGE_SIZE) return;
    cursor = last;
  }
}

async function readPoints(domain?: string, onDate?: string): Promise<StoredPoint[]> {
  const rows: StoredPoint[] = [];
  for await (const batch of pointPages({ domain, onDate })) rows.push(...batch);
  return rows;
}

async function readAnnotations(includeImpacts = true): Promise<Annotation[]> {
  const db = await admin();
  const annotations: Annotation[] = [];
  for (let offset = 0; ; offset += PAGE_SIZE) {
    const table = db.from("methodology_annotations");
    const query = includeImpacts
      ? table.select("key, effective_at, title, description, impacts")
      : table.select("key, effective_at, title, description");
    const page = await query
      .order("effective_at")
      .order("key")
      .range(offset, offset + PAGE_SIZE - 1);
    if (page.error) throw new Error("Methodology notes are unavailable right now.");
    for (const row of page.data ?? []) {
      const impacts: Annotation["impacts"] = [];
      for (const impact of "impacts" in row && Array.isArray(row.impacts) ? row.impacts : []) {
        if (
          impact &&
          typeof impact === "object" &&
          !Array.isArray(impact) &&
          typeof impact["domain"] === "string" &&
          typeof impact["before"] === "number" &&
          typeof impact["after"] === "number"
        ) {
          impacts.push({
            domain: impact["domain"],
            before: impact["before"],
            after: impact["after"],
          });
        }
      }
      annotations.push({
        key: row.key,
        effectiveAt: row.effective_at,
        title: row.title,
        description: row.description,
        impacts,
      });
    }
    if ((page.data?.length ?? 0) < PAGE_SIZE) return annotations;
  }
}

// Keep one sum/count per day and at most the last seven days plus the
// preceding scored point per company. No raw year-long history array is cached.
function addToRollup(state: Rollup, row: StoredPoint) {
  const prev = state.versions.get(row.domain);
  const restated = row.restated || !!(prev && row.method_version && prev !== row.method_version);
  if (row.method_version) state.versions.set(row.domain, row.method_version);
  if (row.score == null) return;
  const date = row.snapshot_date;
  const total = state.totals.get(date) ?? { sum: 0, n: 0, restated: false };
  state.totals.set(date, {
    sum: total.sum + row.score,
    n: total.n + 1,
    restated: total.restated || restated,
  });
  const points = [...(state.byDomain[row.domain] ?? []), { ...toPoint(row), restated }];
  const cutoff = Date.parse(date) - 7 * 86_400_000;
  while (points[1] && Date.parse(points[1].date) <= cutoff) points.shift();
  state.byDomain[row.domain] = points;
}

async function rollupHistory(generation: number) {
  const today = new Date().toISOString().slice(0, 10);
  const base = older && older.expires > Date.now() && older.before === today ? older : undefined;
  const grouped = base ? null : await readClosedHistory(await admin(), today);
  const state: Rollup = grouped ?? {
    totals: new Map(base?.value.totals),
    versions: new Map(base?.value.versions),
    byDomain: Object.assign(Object.create(null), base?.value.byDomain),
  };
  const recent: StoredPoint[] = [];
  for await (const batch of pointPages({ fromDate: base || grouped ? today : undefined })) {
    for (const row of batch) {
      if (row.snapshot_date < today) addToRollup(state, row);
      else recent.push(row);
    }
  }
  // Daily snapshots and today's fresh lookups only invalidate the mutable tail.
  if (!base && generation === cacheGeneration) {
    older = {
      before: today,
      expires: Date.now() + 6 * 3_600_000,
      value: {
        totals: new Map(state.totals),
        versions: new Map(state.versions),
        byDomain: Object.assign(Object.create(null), state.byDomain),
      },
    };
  }
  for (const row of recent) addToRollup(state, row);
  return {
    series: finishCompositeSeries(state.totals),
    movers: biggestMovers(state.byDomain, 7, 5),
  };
}

async function readAllHistory() {
  if (readCache && readCache.expires > Date.now()) return readCache;
  if (readInFlight) return readInFlight;
  const generation = cacheGeneration;
  const pending = Promise.all([rollupHistory(generation), readAnnotations()])
    .then(([summary, annotations]) => {
      const value = { ...summary, annotations, expires: Date.now() + 60_000 };
      if (cacheGeneration === generation) readCache = value;
      return value;
    })
    .finally(() => {
      if (readInFlight === pending) readInFlight = undefined;
    });
  readInFlight = pending;
  return pending;
}

const toPoint = (row: StoredPoint): HistoryPoint => ({
  date: row.snapshot_date,
  score: row.score,
  methodVersion: row.method_version,
  restated: row.restated,
});

async function ensureCurrentMethodologyAnnotation(db: typeof supabaseAdmin): Promise<void> {
  try {
    const { error } = await db.from("methodology_annotations").upsert(
      {
        key: CURRENT_METHOD_ANNOTATION.key,
        effective_at: CURRENT_METHOD_ANNOTATION.effectiveAt,
        title: CURRENT_METHOD_ANNOTATION.title,
        description: CURRENT_METHOD_ANNOTATION.description,
        impacts: CURRENT_METHOD_ANNOTATION.impacts,
      },
      { onConflict: "key", ignoreDuplicates: true },
    );
    if (error) console.error("Methodology annotation sync failed.");
    else {
      syncedAnnotationKey = CURRENT_METHOD_ANNOTATION.key;
      invalidateReadCache();
    }
  } catch {
    console.error("Methodology annotation sync failed.");
  }
}

export async function runDailyHistorySnapshot(
  now = new Date(),
): Promise<{ inserted: number; skipped: number; ran: boolean }> {
  const db = await admin();
  const dateIso = now.toISOString();
  const today = dateIso.slice(0, 10);
  const owner = crypto.randomUUID();
  const lease = await db.rpc("acquire_job_lease", {
    p_name: "history_snapshot",
    p_owner: owner,
    p_seconds: 300,
  });
  if (lease.error) throw new Error("History snapshot lock unavailable.");
  if (!lease.data) return { inserted: 0, skipped: 0, ran: false };
  try {
    const state = await db
      .from("feed_state")
      .select("last_success_at")
      .eq("id", "history_snapshot")
      .maybeSingle();
    if (state.error) throw new Error("History snapshot state unavailable.");
    if (
      state.data?.last_success_at &&
      new Date(state.data.last_success_at).toISOString().slice(0, 10) === today
    ) {
      if (syncedAnnotationKey !== CURRENT_METHOD_ANNOTATION.key) {
        await ensureCurrentMethodologyAnnotation(db);
      }
      return { inserted: 0, skipped: 0, ran: false };
    }
    const previous = new Map<string, StoredPoint>();
    const yesterday = new Date(now.getTime() - 86_400_000).toISOString().slice(0, 10);
    for (const row of await readPoints(undefined, yesterday)) previous.set(row.domain, row);
    let inserted = 0;
    let skipped = 0;
    let cursor: string | undefined;
    for (;;) {
      let query = db.from("lookups").select("domain, result");
      if (cursor) query = query.gt("domain", cursor);
      const page = await query.order("domain").range(0, PAGE_SIZE - 1);
      if (page.error || !page.data)
        throw new Error("Saved scores unavailable for history snapshot.");
      if (cursor && page.data.at(-1)?.domain === cursor)
        throw new Error("History snapshot did not advance.");
      cursor = page.data.at(-1)?.domain;
      // Only missing companies need a look further back than yesterday.
      // Remove each resolved domain before querying the next batch. New
      // companies with no history take a single empty read per batch.
      const missing = (page.data ?? []).map((row) => row.domain).filter((d) => !previous.has(d));
      for (let start = 0; start < missing.length; start += 40) {
        let unresolved = missing.slice(start, start + 40);
        while (unresolved.length) {
          const olderPage = await db
            .from("score_history")
            .select(POINT_COLUMNS)
            .in("domain", unresolved)
            .lt("snapshot_date", yesterday)
            .order("snapshot_date", { ascending: false })
            .order("domain")
            .limit(unresolved.length);
          if (olderPage.error) throw new Error("Previous scores unavailable for history snapshot.");
          for (const row of olderPage.data ?? [])
            if (!previous.has(row.domain)) previous.set(row.domain, row);
          if ((olderPage.data?.length ?? 0) < unresolved.length) break;
          unresolved = unresolved.filter((d) => !previous.has(d));
        }
      }
      const rows: TablesInsert<"score_history">[] = [];
      for (const lookup of page.data ?? []) {
        const result = lookup.result as unknown as BoomerResult | null;
        if (!result || !Array.isArray(result.metrics) || !result.company) {
          skipped += 1;
          continue;
        }
        const prev = previous.get(lookup.domain);
        const method = snapshotMethod(
          prev ? { score: prev.score, methodVersion: prev.method_version } : null,
          result.incomplete ? null : (result.rawScore ?? result.score),
          result.methodVersion,
        );
        const row = historyRowFromResult(result, "snapshot", dateIso, method);
        // The stored lookup key, not a brand alias, is the history company ID.
        rows.push(storedRow({ ...row, domain: lookup.domain }));
      }
      if (rows.length) {
        const write = await db
          .from("score_history")
          .upsert(rows, { onConflict: "domain,snapshot_date", ignoreDuplicates: true })
          .select("domain");
        if (write.error) throw new Error("History snapshot insert failed.");
        const count = write.data?.length ?? 0;
        inserted += count;
        skipped += rows.length - count;
        invalidateReadCache(today);
      }
      if ((page.data?.length ?? 0) < PAGE_SIZE) break;
    }
    await ensureCurrentMethodologyAnnotation(db);
    const stateWrite = await db
      .from("feed_state")
      .upsert({ id: "history_snapshot", last_success_at: dateIso, updated_at: dateIso });
    if (stateWrite.error) throw new Error("History snapshot completion could not be saved.");
    return { inserted, skipped, ran: true };
  } finally {
    try {
      const release = await db.rpc("release_job_lease", {
        p_name: "history_snapshot",
        p_owner: owner,
      });
      if (release.error) console.error("History snapshot lock release failed.");
    } catch {
      console.error("History snapshot lock release failed.");
    }
  }
}

export async function repairHistoryRestatementsOnce(
  now = new Date(),
): Promise<{ updated: number; ran: boolean }> {
  const db = await admin();
  const state = await db
    .from("feed_state")
    .select("last_success_at")
    .eq("id", HISTORY_RESTATED_REPAIR_STATE_ID)
    .maybeSingle();
  if (state.error) throw new Error("History restatement state unavailable.");
  if (state.data?.last_success_at) return { updated: 0, ran: false };

  // A first deployment can encounter years of rows. Keep just the last
  // method per domain and the current page of corrections in memory.
  const previous = new Map<string, string>();
  let updated = 0;
  for await (const rows of pointPages()) {
    const corrections = rows.filter((row) => {
      const prior = previous.get(row.domain);
      if (row.method_version) previous.set(row.domain, row.method_version);
      return prior && row.method_version && prior !== row.method_version && !row.restated;
    });
    for (let start = 0; start < corrections.length; start += 25) {
      const results = await Promise.all(
        corrections
          .slice(start, start + 25)
          .map((row) =>
            db
              .from("score_history")
              .update({ restated: true })
              .eq("domain", row.domain)
              .eq("snapshot_date", row.snapshot_date),
          ),
      );
      if (results.some((res) => res.error))
        throw new Error("Score history restatement repair failed.");
      updated += results.length;
    }
  }
  if (updated > 0) invalidateReadCache();
  const nowIso = now.toISOString();
  const stateWrite = await db.from("feed_state").upsert(
    {
      id: HISTORY_RESTATED_REPAIR_STATE_ID,
      last_success_at: nowIso,
      last_item_count: updated,
      updated_at: nowIso,
    },
    { onConflict: "id" },
  );
  if (stateWrite.error) throw new Error("History restatement completion could not be saved.");
  return { updated: updated, ran: true };
}

type CurrentLookupRow = {
  score: number | null;
  incomplete: boolean | null;
  scored_at: string | null;
  created_at: string | null;
  method_version: string | null;
  researched_at: string | null;
  rescored_at?: string | null;
};

const CURRENT_COLUMNS =
  "score, incomplete, scored_at, created_at, method_version:result->>methodVersion, researched_at:result->>researchedAt, rescored_at:result->>rescoredAt";

async function lookupScoreRow(domain: string): Promise<CurrentLookupRow | null> {
  const db = await admin();
  const { data, error } = await db
    .from("lookups")
    .select(CURRENT_COLUMNS)
    .eq("domain", domain)
    .maybeSingle();
  if (error) throw new Error("Saved score unavailable.");
  return data as unknown as CurrentLookupRow | null;
}

function currentSnapshot(row: CurrentLookupRow | null): CurrentScoreSnapshot | null {
  if (!row || row.incomplete || typeof row.score !== "number" || !Number.isFinite(row.score))
    return null;
  const researchedAt = row.rescored_at ?? row.scored_at ?? row.researched_at ?? row.created_at;
  if (!researchedAt) return null;
  return {
    score: row.score,
    incomplete: false,
    methodVersion: typeof row.method_version === "string" ? row.method_version : null,
    researchedAt,
  };
}

async function readCurrentLookupScore(domain: string): Promise<CurrentScoreSnapshot | null> {
  try {
    return currentSnapshot(await lookupScoreRow(domain));
  } catch {
    return null;
  }
}

// Notebook requests for different companies can share the same short-lived notes.
// The public time series never needs a full lookup, a rank scan, or impact arrays.
export type PublicHistory = {
  canonicalDomain: string;
  points: HistoryPoint[];
  annotations: Annotation[];
};
const publicCacheOptions = { scope: "leaderboard", ttlMs: 30_000, staleTtlMs: 30_000 } as const;
const publicNotes = new KeyedTtlCache<Annotation[]>({ ...publicCacheOptions, maxEntries: 1 });
const publicHistory = new PublicReadCache<PublicHistory | null>({
  bucket: "history",
  verified: verifiedHistory,
  aheadMs: 10_000,
  refreshKey: loadPublicHistory,
  cacheable: (value) =>
    !!value &&
    Array.isArray(value.points) &&
    value.points.length <= 366 &&
    Array.isArray(value.annotations),
  ...publicCacheOptions,
  maxEntries: 768,
  maxSerializedBytes: 8 * 1024 * 1024,
});

export function readAnalysisHistory(domain: string) {
  return publicHistory.read(domain, () => loadPublicHistory(domain));
}

function loadPublicHistory(domain: string): Promise<PublicHistory | null> {
  return publicReadPool.run(async () => {
    let canonicalDomain = domain;
    // Overlap the directory and time-series reads on the direct path.
    // If this is an alias, discard those points and use its verified owner.
    const [direct, directPoints, notes] = await Promise.all([
      lookupScoreRow(domain),
      readPoints(domain).catch(() => null),
      // Notes are independent of the domain. Keep not-found semantics if they fail.
      publicNotes
        .getOrLoad("notes", () => readAnnotations(false), { allowStale: false })
        .catch(() => null),
    ]);
    let row = direct;
    if (!row) {
      const db = await admin();
      const alias = await db
        .from("lookup_aliases")
        .select("domain")
        .eq("input", "domain:" + domain)
        .maybeSingle();
      if (alias.error) throw new Error("Company directory unavailable.");
      if (!alias.data?.domain || alias.data.domain === domain) return null;
      canonicalDomain = alias.data.domain;
      row = await lookupScoreRow(canonicalDomain);
      if (!row) return null;
    }
    const rows = direct ? directPoints : await readPoints(canonicalDomain);
    if (!rows || !notes) throw new Error("Score history is unavailable.");
    return {
      canonicalDomain,
      points: reconcileLatestPoint(deriveRestatedPoints(rows.map(toPoint)), currentSnapshot(row)),
      annotations: notes,
    };
  });
}

// Only the maintenance job materializes multiple histories. Keep one set of
// public notes per block, no annotation impacts, and reconcile exactly as for
// a single request. Falling back for long histories preserves their full range.
export async function readHistoryForCache(deadline: number) {
  const db = await admin();
  const notes = await readAnnotations(false);
  const rows = new Map<string, CurrentLookupRow>();
  for (let from = 0; ; from += PAGE_SIZE) {
    if (Date.now() >= deadline || from >= 5000) throw new Error("History cache budget exceeded.");
    const page = await db
      .from("lookups")
      .select("domain, " + CURRENT_COLUMNS)
      .order("domain")
      .range(from, from + PAGE_SIZE - 1);
    if (page.error || !page.data) throw new Error("History directory unavailable.");
    for (const row of page.data as unknown as (CurrentLookupRow & { domain: string })[])
      rows.set(row.domain, row);
    if (page.data.length < PAGE_SIZE) break;
  }
  const points = new Map<string, HistoryPoint[]>();
  let total = 0;
  for await (const page of pointPages()) {
    total += page.length;
    if (Date.now() >= deadline || total > 100_000)
      throw new Error("History cache budget exceeded.");
    for (const row of page) {
      if (!rows.has(row.domain)) continue;
      const list = points.get(row.domain) ?? [];
      if (list.length <= 366) list.push(toPoint(row));
      points.set(row.domain, list);
    }
  }
  for (const [domain, row] of rows) {
    const values = points.get(domain) ?? [];
    const result = reconcileLatestPoint(deriveRestatedPoints(values), currentSnapshot(row));
    if (result.length > 366) points.delete(domain);
    else points.set(domain, result);
  }
  return { points, notes };
}

export async function readCompanyHistory(
  domain: string,
): Promise<{ points: HistoryPoint[]; annotations: Annotation[] }> {
  const [rows, annotations, current] = await Promise.all([
    readPoints(domain),
    readAnnotations(),
    readCurrentLookupScore(domain),
  ]);
  return {
    points: reconcileLatestPoint(deriveRestatedPoints(rows.map(toPoint)), current),
    annotations,
  };
}

export async function readCompositeHistory() {
  const { series, annotations } = await readAllHistory();
  return { series, annotations };
}

export async function readBiggestMovers() {
  const { movers, annotations } = await readAllHistory();
  if (!movers.length) return { movers: [], annotations };
  const db = await admin();
  const companies = await db
    .from("lookups")
    .select("domain, name, logo, industry")
    .in(
      "domain",
      movers.map((mover) => mover.domain),
    )
    .order("domain")
    .limit(5);
  if (companies.error) throw new Error("Company details unavailable for history movers.");
  const details = new Map((companies.data ?? []).map((row) => [row.domain, row]));
  return {
    movers: movers.map((mover) => {
      const company = details.get(mover.domain);
      return {
        ...mover,
        name: company?.name ?? mover.domain,
        logo: company?.logo ?? null,
        industry: company?.industry ?? null,
      };
    }),
    annotations,
  };
}
