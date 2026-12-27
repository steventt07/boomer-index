import { CURRENT_METHOD_VERSION } from "./history";
import type { AnalysisRow, AnalysisSnapshot } from "./public-analysis";
import { WEIGHTS } from "./scoring";

export type VerifiedSnapshot = AnalysisSnapshot & { revision: string | null };

// Only public, ordered rows define the external pagination token. Neither the
// private input revision nor a verification timestamp belongs in it.
export async function analysisDigest(rows: readonly AnalysisRow[]) {
  const data = new TextEncoder().encode(JSON.stringify([CURRENT_METHOD_VERSION, WEIGHTS, rows]));
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", data));
  return Array.from(digest, (x) => x.toString(16).padStart(2, "0")).join("");
}

// This is only a candidate. The caller must match a fresh, non-null revision
// before it can use the rows. A malformed or partial copy is just a miss.
export async function readProjection(): Promise<VerifiedSnapshot | null> {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const { data, error } = await supabaseAdmin
    .from("analysis_snapshot_cache")
    .select("revision,payload,refreshed_at")
    .eq("id", "current")
    .abortSignal(AbortSignal.timeout(2000))
    .maybeSingle();
  if (error) throw new Error("Saved ranking unavailable.");
  if (!data || !/^[0-9a-f]{64}$/.test(data.revision)) return null;
  try {
    const { rows, snapshot, revision } = JSON.parse(data.payload);
    if (
      revision !== data.revision ||
      !Array.isArray(rows) ||
      !rows.length ||
      rows.some(
        (r) =>
          !Number.isSafeInteger(r.rank) ||
          r.rank < 1 ||
          r.rank > rows.length ||
          (r.review !== "clear" && r.review !== "pending"),
      ) ||
      snapshot !== (await analysisDigest(rows))
    )
      return null;
    const totalRanks = rows.reduce((max, row) => Math.max(max, row.rank), 0);
    return { revision, rows, snapshot, totalRanks, asOf: data.refreshed_at };
  } catch {
    return null;
  }
}
