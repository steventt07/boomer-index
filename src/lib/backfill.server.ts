import {
  BACKFILL_RESET_STATE_ID,
  BACKFILL_TIERS,
  CREDITS_PER_LOOKUP,
  PRIORITY_MIGRATION_SQL,
  buildBackfillPlan,
  isMissingPriorityColumnError,
  type BackfillActionKind,
  type BackfillFeedInput,
  type BackfillLogoInput,
  type BackfillLookupInput,
  type BackfillPlan,
  type BackfillQueueInput,
  type BackfillTier,
  type BackfillTierCounts,
} from "./backfill";
import { autoScoreDailyCap } from "./feeds";
import { CURRENT_METHOD_VERSION } from "./history";

type AdminClient = typeof import("@/integrations/supabase/client.server").supabaseAdmin;

export type ScoreQueueWriteRow = {
  domain: string;
  company_name: string;
  status: string;
  attempts?: number;
  last_error?: string | null;
  priority?: number;
  created_at?: string;
  updated_at?: string;
};

const PAGE_SIZE = 1000;
const DB_BATCH_SIZE = 200;

async function admin(): Promise<AdminClient> {
  return (await import("@/integrations/supabase/client.server")).supabaseAdmin;
}

function chunkList<T>(items: readonly T[], size = DB_BATCH_SIZE): T[][] {
  const chunks: T[][] = [];
  for (let i = 0; i < items.length; i += size) chunks.push(items.slice(i, i + size));
  return chunks;
}

export async function upsertScoreQueueWithPriorityFallback(
  supabase: AdminClient,
  rows: readonly ScoreQueueWriteRow[],
  options: { onConflict?: string; ignoreDuplicates?: boolean } = { onConflict: "domain" },
): Promise<{ error: unknown; prioritySupported: boolean }> {
  if (!rows.length) return { error: null, prioritySupported: true };
  const first = await supabase.from("score_queue").upsert(rows as never, options);
  if (!first.error) return { error: null, prioritySupported: true };
  if (!isMissingPriorityColumnError(first.error)) {
    return { error: first.error, prioritySupported: true };
  }
  const withoutPriority = rows.map(({ priority: _priority, ...rest }) => rest);
  const retry = await supabase.from("score_queue").upsert(withoutPriority as never, options);
  return { error: retry.error, prioritySupported: false };
}

async function readAllLookups(supabase: AdminClient): Promise<BackfillLookupInput[]> {
  const rows: BackfillLookupInput[] = [];
  for (let offset = 0; ; offset += PAGE_SIZE) {
    const { data, error } = await supabase
      .from("lookups")
      .select(
        "domain, name, score, incomplete, scored_at, created_at, method_version:result->>methodVersion",
      )
      .order("domain", { ascending: true })
      .range(offset, offset + PAGE_SIZE - 1);
    if (error) throw error;
    const batch = (data ?? []) as unknown as BackfillLookupInput[];
    rows.push(...batch);
    if (batch.length < PAGE_SIZE) break;
  }
  return rows;
}

async function readAllScoreQueue(
  supabase: AdminClient,
): Promise<{ rows: BackfillQueueInput[]; priorityColumnReady: boolean }> {
  const rows: BackfillQueueInput[] = [];
  let priorityColumnReady = true;

  for (let offset = 0; ; offset += PAGE_SIZE) {
    const selectColumns = priorityColumnReady
      ? "domain, company_name, status, attempts, last_error, priority, created_at, updated_at"
      : "domain, company_name, status, attempts, last_error, created_at, updated_at";
    const { data, error } = await supabase
      .from("score_queue")
      .select(selectColumns)
      .order("domain", { ascending: true })
      .range(offset, offset + PAGE_SIZE - 1);
    if (error) {
      if (priorityColumnReady && isMissingPriorityColumnError(error)) {
        priorityColumnReady = false;
        rows.length = 0;
        offset = -PAGE_SIZE;
        continue;
      }
      throw error;
    }
    const batch = (data ?? []) as unknown as BackfillQueueInput[];
    rows.push(...batch);
    if (batch.length < PAGE_SIZE) break;
  }

  return { rows, priorityColumnReady };
}

async function readAllBrandLogos(supabase: AdminClient): Promise<BackfillLogoInput[]> {
  const rows: BackfillLogoInput[] = [];
  for (let offset = 0; ; offset += PAGE_SIZE) {
    const { data, error } = await supabase
      .from("brand_logos")
      .select("domain, fetched_at")
      .order("domain", { ascending: true })
      .range(offset, offset + PAGE_SIZE - 1);
    if (error) throw error;
    const batch = (data ?? []) as unknown as BackfillLogoInput[];
    rows.push(...batch);
    if (batch.length < PAGE_SIZE) break;
  }
  return rows;
}

async function readAllFeedItemDomains(supabase: AdminClient): Promise<BackfillFeedInput[]> {
  const rows: BackfillFeedInput[] = [];
  for (let offset = 0; ; offset += PAGE_SIZE) {
    const { data, error } = await supabase
      .from("feed_items")
      .select("id, domain, company_name")
      .not("domain", "is", null)
      .order("id", { ascending: true })
      .range(offset, offset + PAGE_SIZE - 1);
    if (error) throw error;
    const batch = (data ?? []) as unknown as Array<BackfillFeedInput & { id: string }>;
    for (const row of batch) {
      rows.push({ domain: row.domain, company_name: row.company_name });
    }
    if (batch.length < PAGE_SIZE) break;
  }
  return rows;
}

export async function readHomepageBoardDomains(supabase?: AdminClient): Promise<string[]> {
  const db = supabase ?? (await admin());
  const completeQuery = () =>
    db
      .from("lookups")
      .select("domain")
      .eq("incomplete", false)
      .not("score", "is", null)
      .not("scored_at", "is", null);

  const [least, most, recent] = await Promise.all([
    completeQuery()
      .order("score", { ascending: true })
      .order("scored_at", { ascending: false })
      .limit(10),
    completeQuery()
      .order("score", { ascending: false })
      .order("scored_at", { ascending: false })
      .limit(10),
    completeQuery().order("scored_at", { ascending: false }).limit(10),
  ]);

  if (least.error || most.error || recent.error) {
    throw least.error ?? most.error ?? recent.error;
  }

  const ordered: string[] = [];
  const seen = new Set<string>();
  for (const row of [...(least.data ?? []), ...(most.data ?? []), ...(recent.data ?? [])]) {
    if (typeof row.domain === "string" && !seen.has(row.domain)) {
      seen.add(row.domain);
      ordered.push(row.domain);
    }
  }
  return ordered;
}

async function readLeaderboardTop100Domains(supabase: AdminClient): Promise<string[]> {
  const { data, error } = await supabase
    .from("lookups")
    .select("domain")
    .eq("incomplete", false)
    .not("score", "is", null)
    .not("scored_at", "is", null)
    .order("score", { ascending: true })
    .order("scored_at", { ascending: false })
    .limit(100);
  if (error) throw error;
  return (data ?? [])
    .map((row) => row.domain)
    .filter((domain): domain is string => typeof domain === "string");
}

async function readAlreadyResetMaxAttempts(supabase: AdminClient): Promise<boolean> {
  const { data, error } = await supabase
    .from("feed_state")
    .select("last_success_at")
    .eq("id", BACKFILL_RESET_STATE_ID)
    .maybeSingle();
  if (error) throw error;
  return Boolean(data?.last_success_at);
}

async function loadBackfillUniverse(opts: { resetFailedBeforeIso: string }): Promise<{
  supabase: AdminClient;
  plan: BackfillPlan;
  priorityColumnReady: boolean;
  alreadyResetMaxAttempts: boolean;
  scoreQueue: BackfillQueueInput[];
}> {
  const supabase = await admin();
  const [
    lookups,
    queueResult,
    brandLogos,
    feedItems,
    homepageDomains,
    leaderboardDomains,
    alreadyResetMaxAttempts,
  ] = await Promise.all([
    readAllLookups(supabase),
    readAllScoreQueue(supabase),
    readAllBrandLogos(supabase),
    readAllFeedItemDomains(supabase),
    readHomepageBoardDomains(supabase),
    readLeaderboardTop100Domains(supabase),
    readAlreadyResetMaxAttempts(supabase),
  ]);

  const dailyCap = autoScoreDailyCap(process.env["AUTO_SCORE_DAILY_CAP"]);
  const plan = buildBackfillPlan({
    lookups,
    scoreQueue: queueResult.rows,
    brandLogos,
    feedItems,
    homepageDomains,
    leaderboardDomains,
    currentMethodVersion: CURRENT_METHOD_VERSION,
    dailyCap,
    resetFailedBeforeIso: opts.resetFailedBeforeIso,
    alreadyResetMaxAttempts,
  });

  return {
    supabase,
    plan,
    priorityColumnReady: queueResult.priorityColumnReady,
    alreadyResetMaxAttempts,
    scoreQueue: queueResult.rows,
  };
}

export type BackfillRequeueResult =
  | {
      ok: true;
      dryRun: boolean;
      methodVersion: string;
      priorityColumnReady: boolean;
      tiers: Record<BackfillTier, BackfillTierCounts>;
      bucketA: number;
      bucketB: number;
      total: number;
      estimatedCredits: number;
      estimatedUsd: { low: number; high: number };
      dailyCap: number;
      daysAtCap: number | null;
      actions: Record<BackfillActionKind, number>;
    }
  | {
      ok: false;
      code: "migration_required";
      dryRun: false;
      methodVersion: string;
      priorityColumnReady: false;
      message: string;
      migrationSql: string;
      tiers: Record<BackfillTier, BackfillTierCounts>;
      bucketA: number;
      bucketB: number;
      total: number;
      estimatedCredits: number;
      estimatedUsd: { low: number; high: number };
      dailyCap: number;
      daysAtCap: number | null;
      actions: Record<BackfillActionKind, number>;
    };

export async function runBackfillRequeue(opts: {
  dryRun: boolean;
  resetFailedBefore?: string;
  now?: Date;
  logDryRun?: boolean;
}): Promise<BackfillRequeueResult> {
  const now = opts.now ?? new Date();
  const nowIso = now.toISOString();
  const resetFailedBeforeIso = opts.resetFailedBefore ?? nowIso;
  const { supabase, plan, priorityColumnReady, alreadyResetMaxAttempts, scoreQueue } =
    await loadBackfillUniverse({ resetFailedBeforeIso });

  const summary = {
    methodVersion: CURRENT_METHOD_VERSION,
    tiers: plan.tiers,
    bucketA: plan.bucketA,
    bucketB: plan.bucketB,
    total: plan.total,
    estimatedCredits: plan.estimatedCredits,
    estimatedUsd: plan.estimatedUsd,
    dailyCap: plan.dailyCap,
    daysAtCap: plan.daysAtCap,
    actions: plan.actions,
  };

  if (opts.dryRun) {
    return {
      ok: true,
      dryRun: true,
      priorityColumnReady,
      ...summary,
    };
  }

  if (!priorityColumnReady) {
    if (opts.logDryRun) {
      console.info("[backfill] auto-requeue waiting for score_queue.priority migration (0011)");
    }
    return {
      ok: false,
      code: "migration_required",
      dryRun: false,
      priorityColumnReady: false,
      message: "Add the priority column to score_queue before executing backfill requeue.",
      migrationSql: PRIORITY_MIGRATION_SQL,
      ...summary,
    };
  }

  if (opts.logDryRun) {
    const tierSummary = BACKFILL_TIERS.map(
      (tier) =>
        `${tier}:${plan.tiers[tier].total}(A:${plan.tiers[tier].bucketA},B:${plan.tiers[tier].bucketB})`,
    ).join(" ");
    console.info(
      `[backfill] dry-run method=${CURRENT_METHOD_VERSION} total=${plan.total} bucketA=${plan.bucketA} bucketB=${plan.bucketB} credits=${plan.estimatedCredits} usd=$${plan.estimatedUsd.low}-$${plan.estimatedUsd.high} daysAtCap=${plan.daysAtCap ?? "n/a"} ${tierSummary}`,
    );
  }

  const existingByDomain = new Map(scoreQueue.map((row) => [row.domain, row]));
  const inserts: ScoreQueueWriteRow[] = [];
  const requeues: ScoreQueueWriteRow[] = [];
  const priorityUpdates: Array<{ domain: string; priority: number }> = [];

  for (const item of plan.items) {
    if (item.action === "insert") {
      inserts.push({
        domain: item.domain,
        company_name: item.companyName,
        status: "queued",
        attempts: 0,
        last_error: null,
        priority: item.priority,
        updated_at: nowIso,
      });
    } else if (item.action === "requeueDone" || item.action === "resetFailed") {
      const existing = existingByDomain.get(item.domain);
      requeues.push({
        domain: item.domain,
        company_name: item.companyName,
        status: "queued",
        attempts: 0,
        last_error: null,
        priority: item.priority,
        ...(existing?.created_at ? { created_at: existing.created_at } : {}),
        updated_at: nowIso,
      });
    } else if (item.action === "lowerPriority") {
      priorityUpdates.push({ domain: item.domain, priority: item.priority });
    }
  }

  for (const batch of chunkList(inserts)) {
    const { error } = await supabase
      .from("score_queue")
      .upsert(batch as never, { onConflict: "domain", ignoreDuplicates: true });
    if (error) throw error;
  }

  for (const batch of chunkList(requeues)) {
    const { error } = await supabase
      .from("score_queue")
      .upsert(batch as never, { onConflict: "domain" });
    if (error) throw error;
  }

  for (const wave of chunkList(priorityUpdates, 25)) {
    const results = await Promise.all(
      wave.map((item) =>
        supabase
          .from("score_queue")
          .update({ priority: item.priority } as never)
          .eq("domain", item.domain)
          .in("status", ["queued", "running"]),
      ),
    );
    for (const res of results) {
      if (res.error) throw res.error;
    }
  }

  if (!alreadyResetMaxAttempts) {
    const { error: stateError } = await supabase.from("feed_state").upsert(
      {
        id: BACKFILL_RESET_STATE_ID,
        last_success_at: nowIso,
        last_item_count: plan.actions.resetFailed,
        last_company_count: plan.total,
        updated_at: nowIso,
      },
      { onConflict: "id" },
    );
    if (stateError) throw stateError;
  }

  if (opts.logDryRun) {
    console.info(
      `[backfill] requeue applied total=${plan.total} inserted=${plan.actions.insert} requeued=${plan.actions.requeueDone} resetFailed=${plan.actions.resetFailed} loweredPriority=${plan.actions.lowerPriority}`,
    );
  }

  return {
    ok: true,
    dryRun: false,
    priorityColumnReady: true,
    ...summary,
  };
}

export async function ensureBackfillRequeueOnce(
  now = new Date(),
): Promise<
  | { ran: true; result: Extract<BackfillRequeueResult, { ok: true }> }
  | { ran: false; reason: "already_completed" | "lease_busy" | "migration_required" }
> {
  const supabase = await admin();
  if (await readAlreadyResetMaxAttempts(supabase)) {
    return { ran: false, reason: "already_completed" };
  }

  const owner = crypto.randomUUID();
  const { data: acquired, error: acquireError } = await supabase.rpc("acquire_job_lease", {
    p_name: "backfill-requeue-once",
    p_owner: owner,
    p_seconds: 60,
  });
  if (acquireError) throw acquireError;
  if (!acquired) return { ran: false, reason: "lease_busy" };

  try {
    if (await readAlreadyResetMaxAttempts(supabase)) {
      return { ran: false, reason: "already_completed" };
    }
    const result = await runBackfillRequeue({ dryRun: false, now, logDryRun: true });
    return result.ok ? { ran: true, result } : { ran: false, reason: result.code };
  } finally {
    try {
      const { error: releaseError } = await supabase.rpc("release_job_lease", {
        p_name: "backfill-requeue-once",
        p_owner: owner,
      });
      if (releaseError) console.error("Could not release backfill-requeue-once lease.");
    } catch {
      console.error("Could not release backfill-requeue-once lease.");
    }
  }
}

export async function readBackfillStatus(now = new Date()) {
  const today = now.toISOString().slice(0, 10);
  const { supabase, plan, priorityColumnReady, alreadyResetMaxAttempts, scoreQueue } =
    await loadBackfillUniverse({ resetFailedBeforeIso: now.toISOString() });

  const { data: dailyRow, error: dailyError } = await supabase
    .from("auto_score_daily")
    .select("day, scored_count, stopped_at, stop_reason")
    .eq("day", today)
    .maybeSingle();
  if (dailyError) throw dailyError;

  const queueCounts = { queued: 0, running: 0, done: 0, failed: 0 };
  const failedMap = new Map<string, { count: number; sampleDomains: string[] }>();

  for (const row of scoreQueue) {
    if (row.status === "queued") queueCounts.queued += 1;
    else if (row.status === "running") queueCounts.running += 1;
    else if (row.status === "done") queueCounts.done += 1;
    else if (row.status === "failed") {
      queueCounts.failed += 1;
      const errKey = row.last_error?.trim() || "unknown";
      const entry = failedMap.get(errKey) ?? { count: 0, sampleDomains: [] };
      entry.count += 1;
      if (entry.sampleDomains.length < 10) entry.sampleDomains.push(row.domain);
      failedMap.set(errKey, entry);
    }
  }

  const failedByError = [...failedMap.entries()]
    .map(([error, info]) => ({ error, count: info.count, sampleDomains: info.sampleDomains }))
    .sort((a, b) => b.count - a.count || a.error.localeCompare(b.error));

  const scoredToday = dailyRow?.scored_count ?? 0;
  const remainingToday = Math.max(0, plan.dailyCap - scoredToday);
  const actionableRemaining = alreadyResetMaxAttempts
    ? plan.total - plan.actions.skipFailed
    : plan.total;
  const etaDays = plan.dailyCap > 0 ? Math.ceil(actionableRemaining / plan.dailyCap) : null;

  return {
    ok: true,
    methodVersion: CURRENT_METHOD_VERSION,
    priorityColumnReady,
    remainingByTier: plan.tiers,
    totalRemaining: plan.total,
    actionableRemaining,
    nonCurrentLookups: plan.bucketA,
    neverScored: plan.bucketB,
    estimatedRemainingCredits: actionableRemaining * CREDITS_PER_LOOKUP,
    queueCounts,
    today: {
      day: today,
      scoredCount: scoredToday,
      cap: plan.dailyCap,
      remainingToday,
      stoppedAt: dailyRow?.stopped_at ?? null,
      stopReason: dailyRow?.stop_reason ?? null,
    },
    failedByError,
    etaDays,
  };
}
