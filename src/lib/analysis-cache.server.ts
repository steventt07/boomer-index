import { verifiedAnalysis } from "./worker-read-cache.server";
import type { VerifiedSnapshot } from "./analysis-projection.server";
import { PublicReadCache } from "./public-read-cache.server";

const WINDOW_MS = 30_000;

export const snapshots = new PublicReadCache<VerifiedSnapshot>({
  bucket: "analysis",
  verified: verifiedAnalysis,
  scope: "leaderboard",
  ttlMs: WINDOW_MS,
  // A previous projection is only a candidate for a database comparison.
  // It must never be served after expiry when either source fails.
  compareMs: 5 * 60_000,
  aheadMs: 10_000,
  maxEntries: 1,
  cacheable: (data) => Array.isArray(data.rows) && !data.rows.some((r) => r.review === "unknown"),
});

// The retained copy can live for five minutes for comparison only. A scorecard
// must never treat it, or an unchecked projection from storage, as current.
export function recentAnalysis(now = Date.now()) {
  const entry = snapshots.peek("current", now);
  if (
    !entry ||
    entry.at > now ||
    Math.floor(entry.at / 86_400_000) !== Math.floor(now / 86_400_000) ||
    now - entry.at >= WINDOW_MS
  )
    return null;
  const verified = Date.parse(entry.value.asOf);
  return verified >= entry.at && verified <= now ? entry.value : null;
}
