import { CLEANUP_ID } from "./address-retention.server";
import { autoScoreConfig, STALE_RUNNING_MS } from "./feeds";
import { workerHolds } from "./gate-observations.server";
import { rankPoolState } from "./ranking.server";
type Admin = typeof import("@/integrations/supabase/client.server").supabaseAdmin;

/** Only aggregate counters and timestamps leave this authenticated endpoint. */
export async function readJobStatus(db: Admin, now = Date.now()) {
  const today = new Date(now).toISOString().slice(0, 10);
  const ageSeconds = (time: string | null | undefined) =>
    time ? Math.max(0, Math.floor((now - Date.parse(time)) / 1000)) : null;
  const signal = AbortSignal.timeout(5000);
  const [state, oldest, stuck, saves, day] = await Promise.all([
    db
      .from("feed_state")
      .select("id,last_ingest_at,last_success_at")
      .in("id", ["history_snapshot", "public_feeds", CLEANUP_ID])
      .abortSignal(signal),
    db
      .from("score_queue")
      .select("created_at")
      .eq("status", "queued")
      .order("created_at")
      .limit(1)
      .abortSignal(signal)
      .maybeSingle(),
    db
      .from("score_queue")
      .select("status", { count: "exact", head: true })
      .eq("status", "running")
      .lt("updated_at", new Date(now - STALE_RUNNING_MS).toISOString())
      .abortSignal(signal),
    db
      .from("score_queue")
      .select("status", { count: "exact", head: true })
      .eq("last_error", "save_failed")
      .abortSignal(signal),
    db
      .from("auto_score_daily")
      .select("scored_count,stopped_at")
      .eq("day", today)
      .abortSignal(signal)
      .maybeSingle(),
  ]);
  if (
    [state, oldest, stuck, saves, day].some((r) => r.error) ||
    stuck.count == null ||
    saves.count == null
  )
    throw new Error("Job status unavailable.");
  const row = (id: string) => state.data?.find((x) => x.id === id);
  const feed = row("public_feeds");
  const lastSnapshot = row("history_snapshot")?.last_success_at ?? null;
  const cleanup = row(CLEANUP_ID)?.last_success_at ?? null;
  const config = autoScoreConfig(process.env["AUTO_SCORE_DAILY_CAP"]);
  const claimed = day.data?.scored_count ?? 0;
  return {
    ok: true,
    asOf: new Date(now).toISOString(),
    history: {
      lastSnapshot,
      ageSeconds: ageSeconds(lastSnapshot),
      completeToday: lastSnapshot?.slice(0, 10) === today,
    },
    ingest: {
      lastAttempt: feed?.last_ingest_at ?? null,
      lastSuccess: feed?.last_success_at ?? null,
      ageSeconds: ageSeconds(feed?.last_success_at),
    },
    cleanup: { lastSuccess: cleanup, ageSeconds: ageSeconds(cleanup) },
    queue: {
      oldestQueuedSeconds: ageSeconds(oldest.data?.created_at),
      stuckRunning: stuck.count,
      failedSaves: saves.count,
    },
    automaticScoring: {
      ...config,
      claimed,
      remaining: Math.max(0, config.cap - claimed),
      pausedAt: day.data?.stopped_at ?? null,
      providerConfigured: Boolean(process.env["CONTEXT_DEV_API_KEY"]),
    },
    worker: { rankPool: rankPoolState(now), verificationHolds: workerHolds(now) },
    usesForwardedIp: process.env["TRUST_FORWARDED_IP"] !== "0",
  };
}
