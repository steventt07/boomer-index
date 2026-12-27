// Only imported by the authenticated drain, inside its existing maintenance
// lease. None of the request-time cache readers writes or starts a job.
import { supabaseAdmin as db } from "@/integrations/supabase/client.server";
import type { TablesInsert } from "@/integrations/supabase/types";
import { maintainAnalysisProjection } from "./analysis-maintenance.server";
import { encodeProjection } from "./analysis-projection.server";
import { companyDirectory } from "./domain-pages.server";
import { readHistoryForCache } from "./history.server";
import { ALL_INDUSTRIES } from "./industry-stats";
import { readCachedLookupsBatch, readLeaderboard } from "./leaderboard.server";
import { workerBuild } from "./public-read-cache.server";
import { readRankPool } from "./ranking.server";
import { readSubprocessorsBatch } from "./subprocessors.server";
import {
  checksum,
  boardSlot,
  slots,
  workerSlot,
  type WorkerBucket,
  type CompanyRow,
  type HistoryBlock,
  type Shard,
} from "./worker-read-cache.server";

type Write = TablesInsert<"worker_read_cache">;
const byteLength = (s: string) => new TextEncoder().encode(s).length;
function checkTime(deadline: number) {
  if (Date.now() >= deadline) throw new Error("Worker cache maintenance out of time.");
}
async function revision(bucket: WorkerBucket) {
  const { data, error } = await db
    .rpc("worker_cache_revision", { p_bucket: bucket }, { get: true })
    .abortSignal(AbortSignal.timeout(4000));
  if (error || !data || !/^[a-f0-9]{64}$/.test(data))
    throw new Error("Cache revision unavailable.");
  return data;
}

async function buildCompanyBlocks(deadline: number) {
  const [directory, pool] = await Promise.all([companyDirectory(db), readRankPool()]);
  // Do not reuse this worker's hot ranking, name or client directory here.
  // They could still be within their normal TTL after a source correction.
  if (!directory.length || directory.length > 2000 || pool.size < 2)
    throw new Error("No complete directory for worker cache.");
  checkTime(deadline);
  const domains = directory.map(({ domain }) => domain);
  const suppliers = await readSubprocessorsBatch(domains, pool);
  const blocks: Record<string, CompanyRow>[] = Array.from({ length: boardSlot }, () =>
    Object.create(null),
  );
  let bytes = 0;
  // Bound the lifetime of the raw report archives to one batch.
  for (let i = 0; i < domains.length; i += 100) {
    checkTime(deadline);
    const batch = domains.slice(i, i + 100);
    const reports = await readCachedLookupsBatch(batch, { maintenancePool: pool });
    for (const domain of batch) {
      const result = reports.get(domain);
      const vendors = suppliers.get(domain);
      if (
        !vendors ||
        !result ||
        !result.cached ||
        result.company.domain !== domain ||
        result.feedUnavailable ||
        result.scoreBasis === "unavailable" ||
        "_trial" in result ||
        "_incidentLedger" in result ||
        "reportRevisions" in result
      )
        throw new Error("Incomplete public scorecard projection.");
      const row = { result, suppliers: vendors };
      bytes += byteLength(JSON.stringify(row));
      if (bytes > 16 * 1024 * 1024) throw new Error("Company cache too large.");
      blocks[workerSlot("company", domain)]![domain] = row;
    }
  }
  checkTime(deadline);
  const board = await readLeaderboard(
    ALL_INDUSTRIES,
    Number.MAX_SAFE_INTEGER,
    undefined,
    undefined,
    true,
  );
  if (
    board.mostCooked.length !== pool.size ||
    [...board.mostCooked, ...(board.unranked ?? [])].some((r) => r.reviewUnknown)
  )
    throw new Error("Incomplete public leaderboard.");
  return [...blocks, board];
}

async function buildHistoryBlocks(deadline: number) {
  const { points, notes } = await readHistoryForCache(deadline);
  const blocks: HistoryBlock[] = Array.from({ length: slots.history }, () => ({
    notes,
    records: Object.create(null),
  }));
  for (const [domain, series] of points)
    blocks[workerSlot("history", domain)]!.records[domain] = series;
  return blocks;
}

async function refresh(bucket: WorkerBucket, deadline: number) {
  checkTime(deadline);
  const before = await revision(bucket);
  const { data, error } = await db
    .from("worker_read_cache")
    .select("slot")
    .eq("bucket", bucket)
    .eq("build", workerBuild())
    .eq("revision", before)
    .abortSignal(AbortSignal.timeout(4000));
  if (error || !data) throw new Error("Cache catalogue unavailable.");
  const existing = new Set(data.map((row) => row.slot));
  if (existing.size === slots[bucket]) return;
  const started = new Date().toISOString();
  let blocks: Shard[];
  if (bucket === "analysis") {
    const snapshot = await maintainAnalysisProjection();
    if (!snapshot) return;
    blocks = [snapshot];
  } else {
    blocks =
      bucket === "company"
        ? await buildCompanyBlocks(deadline)
        : await buildHistoryBlocks(deadline);
  }
  // A concurrent change cancels publication. Subsequent writes are caught
  // atomically at read time by the verified view, even between upload batches.
  checkTime(deadline);
  if (
    (await revision(bucket)) !== before ||
    started.slice(0, 10) !== new Date().toISOString().slice(0, 10)
  )
    return;
  let batch: Write[] = [];
  let bytes = 0;
  const flush = async () => {
    if (!batch.length) return;
    checkTime(deadline);
    const { error } = await db
      .from("worker_read_cache")
      .upsert(batch, { onConflict: "bucket,slot" })
      .abortSignal(AbortSignal.timeout(6000));
    if (error) throw new Error("Cache publication failed.");
    batch = [];
    bytes = 0;
  };
  for (let slot = 0; slot < blocks.length; slot++) {
    if (existing.has(slot)) continue;
    checkTime(deadline);
    const payload = await encodeProjection(JSON.stringify(blocks[slot]), 2048);
    if (!payload) throw new Error("Worker cache block too large.");
    if (bytes + payload.length > 768 * 1024 || batch.length >= 32) await flush();
    batch.push({
      bucket,
      slot,
      build: workerBuild(),
      revision: before,
      refreshed_at: started,
      payload,
      checksum: await checksum(bucket, slot, before, payload),
    });
    bytes += payload.length;
  }
  await flush();
}

export async function maintainWorkerReadCache(deadline: number) {
  if (!workerBuild()) {
    await maintainAnalysisProjection();
    return;
  }
  for (const bucket of ["analysis", "company", "history"] as const) {
    if (Date.now() + 10_000 > deadline) break;
    try {
      await refresh(bucket, deadline - 6500);
    } catch {
      console.error("Could not refresh worker cache", bucket);
    }
  }
}
