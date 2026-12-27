import { encodeProjection, readProjection } from "./analysis-projection.server";
import { readAnalysisSnapshot } from "./public-analysis.server";

// Called only inside the existing authenticated maintenance lease. No public
// route can initiate a write. Reuse the exact same checks as a public read.
export async function maintainAnalysisProjection() {
  const previous = await readProjection();
  const current = await readAnalysisSnapshot(previous);
  const { revision, rows, snapshot } = current;
  if (!revision || !rows.length || rows.some((row) => row.review === "unknown")) return;
  if (revision === previous?.revision) return current;
  const payload = await encodeProjection(JSON.stringify({ revision, rows, snapshot }));
  if (!payload) return;
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const { error } = await supabaseAdmin.from("analysis_snapshot_cache").upsert({
    id: "current",
    revision,
    payload,
    refreshed_at: current.asOf,
  });
  if (error) throw new Error("Could not save the verified ranking.");
  return current;
}
