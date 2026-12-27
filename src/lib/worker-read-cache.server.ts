import { supabaseAdmin } from "@/integrations/supabase/client.server";
import {
  decodeProjection,
  digestBytes,
  validateProjection,
  type VerifiedSnapshot,
} from "./analysis-projection.server";
import type { PublicHistory } from "./history.server";
import { ALL_INDUSTRIES, type IndustryFilter } from "./industry-stats";
import { UNCATEGORIZED_LABEL } from "./industry";
import type { LeaderboardData, LeaderboardRow } from "./leaderboard";
import type { CachedLookupResponse } from "./leaderboard.server";
import type { BoomerResult } from "./scoring";
import type { PublicSubprocessors } from "./subprocessors.server";
import { KeyedTtlCache } from "./server-cache";
import { publicReadPool } from "./public-read-pool.server";
import { workerBuild } from "./public-read-cache.server";

// A finite key space bounds both storage and the number of distinct cold reads,
// including for arbitrary, missing or aliased input domains.
// The board also includes brand artwork, so use the same inputs as the cards.
export const boardSlot = 128;
export const slots = { analysis: 1, company: boardSlot + 1, history: 32 } as const;
export type WorkerBucket = keyof typeof slots;
export type CompanyRow = { result: BoomerResult; suppliers: PublicSubprocessors };
export type HistoryBlock = {
  notes: PublicHistory["annotations"];
  records: Record<string, PublicHistory["points"]>;
};
export type Shard = Record<string, CompanyRow> | HistoryBlock | VerifiedSnapshot | LeaderboardData;
export function workerSlot(bucket: WorkerBucket, key: string) {
  let hash = 5381;
  for (let i = 0; i < key.length; i++) hash = Math.imul(hash, 33) ^ key.charCodeAt(i);
  return (hash >>> 0) % (bucket === "company" ? boardSlot : slots[bucket]);
}

export function checksum(bucket: WorkerBucket, slot: number, revision: string, payload: string) {
  return digestBytes(
    new TextEncoder().encode([workerBuild(), bucket, slot, revision, payload].join("\n")),
  );
}

type Checked = { at: number; data: Shard };
// This small handoff lets e.g. suppliers reuse the score lookup's verified
// result. Its timestamp remains the *first* verification, including when two
// workers/consumers overlap. No unverified value or expired fallback here.
const blocks = new KeyedTtlCache<Checked | null>({
  scope: "lookup",
  ttlMs: 20_000,
  staleTtlMs: 20_000,
  maxEntries: 192,
  maxSerializedBytes: 5 * 1024 * 1024,
});

async function fetchBlock(bucket: WorkerBucket, slot: number): Promise<Checked | null> {
  // The view checks live source versions and the UTC day in the same SQL
  // snapshot as this SELECT. Never read the unverified table on a public path.
  const at = Date.now();
  const { data, error } = await supabaseAdmin
    .from("verified_worker_read_cache")
    .select("bucket,slot,build,revision,payload,checksum,refreshed_at")
    .eq("bucket", bucket)
    .eq("slot", slot)
    .eq("build", workerBuild())
    .abortSignal(AbortSignal.timeout(1750))
    .maybeSingle();
  if (
    error ||
    !data ||
    data.bucket !== bucket ||
    data.slot !== slot ||
    data.build !== workerBuild() ||
    !data.revision ||
    !/^[0-9a-f]{64}$/.test(data.revision) ||
    !data.payload ||
    data.payload.length > 4 * 1024 * 1024 ||
    !data.refreshed_at ||
    !Number.isFinite(Date.parse(data.refreshed_at)) ||
    Date.parse(data.refreshed_at) > Date.now() ||
    new Date(data.refreshed_at).toISOString().slice(0, 10) !==
      new Date(at).toISOString().slice(0, 10) ||
    data.checksum !== (await checksum(bucket, slot, data.revision, data.payload))
  )
    return null;
  const block = JSON.parse(await decodeProjection(data.payload));
  return block && typeof block === "object" && !Array.isArray(block) ? { at, data: block } : null;
}

async function readBlock(bucket: WorkerBucket, slot: number) {
  if (!workerBuild()) return null;
  const read = () => publicReadPool.run(() => fetchBlock(bucket, slot)).catch(() => null);
  if (bucket === "analysis") return read();
  return blocks.getOrLoad(bucket + ":" + slot, read, {
    allowStale: false,
    expiresAt: (block) => (block?.at ?? Date.now()) + 20_000,
    isFresh: (block, now) =>
      !block || Math.floor(block.at / 86_400_000) === Math.floor(now / 86_400_000),
  });
}

export async function verifiedAnalysis(key: string) {
  if (key !== "current") return null;
  const block = await readBlock("analysis", 0);
  if (!block) return null;
  const value = await validateProjection(
    block.data as VerifiedSnapshot,
    new Date(block.at).toISOString(),
  );
  return value ? { at: block.at, value } : null;
}

// These lists have already been ordered and reviewed by readLeaderboard.
// Filter before slicing. Keep the global ties, industry averages and the
// separate legacy list intact, even when only one sort was requested.
export async function verifiedBoard(key: string) {
  const [industry, limit, sort] = JSON.parse(key) as [
    IndustryFilter,
    number,
    "least" | "most" | "recent",
  ];
  const block = await readBlock("company", boardSlot);
  if (!block) return null;
  const board = block.data as LeaderboardData;
  const asOf = new Date(block.at).toISOString();
  const select = (rows: LeaderboardRow[]) =>
    rows
      .filter(
        (r) =>
          industry === ALL_INDUSTRIES ||
          (industry === UNCATEGORIZED_LABEL ? r.industry == null : r.industry === industry),
      )
      .slice(0, limit)
      .map((r) => (r.rankPool ? { ...r, rankPool: { ...r.rankPool, asOf } } : r));
  return {
    at: block.at,
    value: {
      ...board,
      leastCooked: sort === "least" ? select(board.leastCooked) : [],
      mostCooked: sort === "most" ? select(board.mostCooked) : [],
      recent: sort === "recent" ? select(board.recent) : [],
      unranked: select(board.unranked ?? []),
    },
  };
}

async function company(key: string) {
  const block = await readBlock("company", workerSlot("company", key));
  if (!block || !Object.hasOwn(block.data, key)) return null;
  const row = (block.data as Record<string, CompanyRow>)[key];
  const value = row?.result;
  if (
    !value ||
    value.company?.domain !== key ||
    !Array.isArray(value.metrics) ||
    !value.cached ||
    value.feedUnavailable ||
    value.scoreBasis === "unavailable" ||
    !Array.isArray(row.suppliers?.vendors) ||
    "_trial" in value ||
    "_incidentLedger" in value ||
    "reportRevisions" in value
  )
    return null;
  return { at: block.at, row };
}

export async function verifiedLookup(
  key: string,
): Promise<{ at: number; value: CachedLookupResponse } | null> {
  const checked = await company(key);
  if (!checked) return null;
  const {
    at,
    row: { result },
  } = checked;
  // The view has just rechecked *all* rank inputs. The presentation time refers
  // to that check, never to promotion from another in-memory or regional cache.
  const report = result.rankPool
    ? { ...result, rankPool: { ...result.rankPool, asOf: new Date(at).toISOString() } }
    : result;
  return { at, value: { ok: true, result: report } };
}

export async function verifiedSuppliers(key: string) {
  const checked = await company(key);
  return checked ? { at: checked.at, value: checked.row.suppliers } : null;
}

export async function verifiedHistory(key: string) {
  const block = await readBlock("history", workerSlot("history", key));
  if (!block) return null;
  const { records, notes } = block.data as HistoryBlock;
  if (!records || !Object.hasOwn(records, key) || !Array.isArray(notes)) return null;
  const points = records[key];
  if (!Array.isArray(points) || points.length > 366) return null;
  return { at: block.at, value: { canonicalDomain: key, points, annotations: notes } };
}
