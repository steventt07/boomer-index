import { canStartPaidBatch, stopAutoScoreForDay } from "./provider-pause.server";
import { retrieveBrand } from "./boomer.server";
import { industryStorage } from "./industry";

export type IndustryBackfillCounts = {
  checked: number;
  categorized: number;
  uncategorized: number;
  failed: number;
};
export const emptyIndustryCounts = (): IndustryBackfillCounts => ({
  checked: 0,
  categorized: 0,
  uncategorized: 0,
  failed: 0,
});

export async function backfillIndustries(
  limit = 25,
  deadline = Infinity,
): Promise<IndustryBackfillCounts> {
  const counts = emptyIndustryCounts();
  const boundedLimit = Number.isFinite(limit) ? Math.max(0, Math.min(25, Math.floor(limit))) : 25;
  if (!boundedLimit || !process.env["CONTEXT_DEV_API_KEY"]) return counts;
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const owner = crypto.randomUUID();
  const { data: acquired, error: leaseError } = await supabaseAdmin.rpc("acquire_job_lease", {
    p_name: "industry-backfill",
    p_owner: owner,
    p_seconds: 180,
  });
  if (leaseError) throw leaseError;
  if (!acquired) return counts;
  try {
    const { data: rows, error } = await supabaseAdmin
      .from("lookups")
      .select("domain, industry, industry_raw")
      .is("industry_checked_at", null)
      .order("scored_at", { ascending: true, nullsFirst: false })
      .order("domain", { ascending: true })
      .limit(boundedLimit);
    if (error) throw error;
    let stopped = false;
    // Finish each three-row wave before starting the next, including writes.
    for (let index = 0; index < (rows ?? []).length && !stopped; index += 3) {
      const batch = (rows ?? []).slice(index, index + 3);
      if (
        batch.some((row) => row.industry_raw === null) &&
        !(await canStartPaidBatch(supabaseAdmin, deadline, 16_000))
      )
        break;
      await Promise.all(
        batch.map(async (row) => {
          if (stopped) return;
          try {
            let fields = {
              industry: row.industry,
              industry_raw: row.industry_raw,
              industry_checked_at: new Date().toISOString(),
            };
            const existingRaw = row.industry_raw !== null;
            if (!existingRaw) {
              const response = await retrieveBrand(
                { type: "by_domain", domain: row.domain, maxSpeed: true },
                15_000,
              );
              if (response.status === 402 || response.status === 429) stopped = true;
              if (response.status !== 200 || !response.brand) {
                counts.failed += 1;
                return;
              }
              fields = industryStorage(response.brand.industries?.eic);
            }
            const { data: written, error: writeError } = await supabaseAdmin.rpc(
              "set_lookup_industry",
              {
                p_domain: row.domain,
                ...(fields.industry === null ? {} : { p_industry: fields.industry }),
                ...(fields.industry_raw === null ? {} : { p_raw: fields.industry_raw }),
                p_checked_at: fields.industry_checked_at,
                p_checked_only: existingRaw,
              },
            );
            if (writeError) {
              counts.failed += 1;
              return;
            }
            if (!written) return; // A fresh lookup already checked this company.
            counts.checked += 1;
            if (fields.industry === null) counts.uncategorized += 1;
            else counts.categorized += 1;
          } catch {
            counts.failed += 1; // Leave unchecked so a later run can retry.
          }
        }),
      );
    }
    if (stopped) await stopAutoScoreForDay(supabaseAdmin, "provider_quota (industry)");
    return counts;
  } finally {
    await supabaseAdmin.rpc("release_job_lease", { p_name: "industry-backfill", p_owner: owner });
  }
}
