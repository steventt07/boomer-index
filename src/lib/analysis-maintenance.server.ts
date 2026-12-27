import { readProjection } from "./analysis-projection.server";
import { readAnalysisSnapshot } from "./public-analysis.server";

// Called only inside the existing authenticated maintenance lease. No public
// route can initiate a write. Reuse the exact same checks as a public read.
export async function maintainAnalysisProjection() {
  const previous = await readProjection();
  const current = await readAnalysisSnapshot(previous);
  const { revision, rows, snapshot } = current;
  if (
    !revision ||
    revision === previous?.revision ||
    !rows.length ||
    rows.some((row) => row.review === "unknown")
  )
    return;
  const payload = JSON.stringify({ revision, rows, snapshot });
  if (new TextEncoder().encode(payload).byteLength > 4 * 1024 * 1024) return;
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const { error } = await supabaseAdmin.from("analysis_snapshot_cache").upsert({
    id: "current",
    revision,
    payload,
    refreshed_at: current.asOf,
  });
  if (error) throw new Error("Could not save the verified ranking.");
}
