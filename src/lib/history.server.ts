import { getRequest } from "@tanstack/react-start/server";
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import type { BoomerResult } from "./scoring";
import type { Tables, TablesInsert } from "@/integrations/supabase/types";
import {
  CURRENT_METHOD_ANNOTATION,
  biggestMovers,
  compositeSeries,
  deriveRestatedPoints,
  deriveRestatedRows,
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
let readCache: { expires: number; rows: StoredPoint[]; annotations: Annotation[] } | undefined;
let readInFlight:
  | Promise<{ expires: number; rows: StoredPoint[]; annotations: Annotation[] }>
  | undefined;
let syncedAnnotationKey: string | null = null;

function invalidateReadCache() {
  cacheGeneration += 1;
  readCache = undefined;
  readInFlight = undefined;
}

function storedRow(row: HistoryRow): TablesInsert<"score_history"> {
  return {
    domain: row.domain,
    snapshot_date: row.snapshotDate,
    score: row.score,
    incomplete: row.incomplete,
    security: row.security,
    agentic: row.agentic,
    deployment: row.deployment,
    vulnerabilities: row.vulnerabilities,
    reliability: row.reliability,
    weights: row.weights,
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
    invalidateReadCache();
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

async function readPoints(domain?: string, before?: string): Promise<StoredPoint[]> {
  const db = await admin();
  const rows: StoredPoint[] = [];
  for (let offset = 0; ; offset += PAGE_SIZE) {
    let query = db.from("score_history").select(POINT_COLUMNS);
    if (domain !== undefined) query = query.eq("domain", domain);
    if (before !== undefined) query = query.lt("snapshot_date", before);
    const page = await query
      .order("snapshot_date")
      .order("domain")
      .range(offset, offset + PAGE_SIZE - 1);
    if (page.error) throw new Error("Score history is unavailable right now.");
    rows.push(...(page.data ?? []));
    if ((page.data?.length ?? 0) < PAGE_SIZE) return rows;
  }
}

async function readAnnotations(): Promise<Annotation[]> {
  const db = await admin();
  const annotations: Annotation[] = [];
  for (let offset = 0; ; offset += PAGE_SIZE) {
    const page = await db
      .from("methodology_annotations")
      .select("key, effective_at, title, description, impacts")
      .order("effective_at")
      .order("key")
      .range(offset, offset + PAGE_SIZE - 1);
    if (page.error) throw new Error("Methodology notes are unavailable right now.");
    for (const row of page.data ?? []) {
      const impacts: Annotation["impacts"] = [];
      for (const impact of Array.isArray(row.impacts) ? row.impacts : []) {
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

async function readAllHistory() {
  if (readCache && readCache.expires > Date.now()) return readCache;
  if (readInFlight) return readInFlight;
  const generation = cacheGeneration;
  const pending = Promise.all([readPoints(), readAnnotations()])
    .then(([rows, annotations]) => {
      const value = { rows, annotations, expires: Date.now() + 60_000 };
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
    for (const row of await readPoints(undefined, today)) previous.set(row.domain, row);
    let inserted = 0;
    let skipped = 0;
    for (let offset = 0; ; offset += PAGE_SIZE) {
      const page = await db
        .from("lookups")
        .select("domain, result")
        .order("domain")
        .range(offset, offset + PAGE_SIZE - 1);
      if (page.error) throw new Error("Saved scores unavailable for history snapshot.");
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
          result.incomplete ? null : result.score,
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
        invalidateReadCache();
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

  const rows = await readPoints();
  const derived = deriveRestatedRows(rows);
  const toUpdate = rows.filter((row, index) => derived[index]?.restated && !row.restated);

  for (let i = 0; i < toUpdate.length; i += 25) {
    const wave = toUpdate.slice(i, i + 25);
    const results = await Promise.all(
      wave.map((row) =>
        db
          .from("score_history")
          .update({ restated: true })
          .eq("domain", row.domain)
          .eq("snapshot_date", row.snapshot_date),
      ),
    );
    const failed = results.find((res) => res.error);
    if (failed?.error) throw new Error("Score history restatement repair failed.");
  }

  if (toUpdate.length > 0) invalidateReadCache();
  const nowIso = now.toISOString();
  const stateWrite = await db.from("feed_state").upsert(
    {
      id: HISTORY_RESTATED_REPAIR_STATE_ID,
      last_success_at: nowIso,
      last_item_count: toUpdate.length,
      updated_at: nowIso,
    },
    { onConflict: "id" },
  );
  if (stateWrite.error) throw new Error("History restatement completion could not be saved.");
  return { updated: toUpdate.length, ran: true };
}

type CurrentLookupRow = {
  score: number | null;
  incomplete: boolean | null;
  scored_at: string | null;
  created_at: string | null;
  method_version: string | null;
  researched_at: string | null;
};

async function readCurrentLookupScore(domain: string): Promise<CurrentScoreSnapshot | null> {
  try {
    const db = await admin();
    const { data, error } = await db
      .from("lookups")
      .select(
        "score, incomplete, scored_at, created_at, method_version:result->>methodVersion, researched_at:result->>researchedAt",
      )
      .eq("domain", domain)
      .maybeSingle();
    if (error || !data) return null;
    const row = data as unknown as CurrentLookupRow;
    if (row.incomplete || typeof row.score !== "number" || !Number.isFinite(row.score)) {
      return null;
    }
    const researchedAt = row.scored_at ?? row.researched_at ?? row.created_at ?? null;
    if (!researchedAt) return null;
    return {
      score: row.score,
      incomplete: false,
      methodVersion: typeof row.method_version === "string" ? row.method_version : null,
      researchedAt,
    };
  } catch {
    return null;
  }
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
  const { rows, annotations } = await readAllHistory();
  const derivedRows = deriveRestatedRows(rows);
  return {
    series: compositeSeries(
      derivedRows.map((row) => ({
        date: row.snapshot_date,
        score: row.score,
        restated: row.restated,
      })),
    ),
    annotations,
  };
}

export async function readBiggestMovers() {
  const { rows, annotations } = await readAllHistory();
  const derivedRows = deriveRestatedRows(rows);
  const byDomain: Record<string, HistoryPoint[]> = Object.create(null);
  for (const row of derivedRows) (byDomain[row.domain] ??= []).push(toPoint(row));
  const movers = biggestMovers(byDomain, 7, 5);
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
