import { createFileRoute } from "@tanstack/react-router";
import { authenticateCronRequest } from "@/integrations/supabase/cron-auth";
import { forgetOldAddresses } from "@/lib/address-retention.server";
import { ensureBackfillRequeueOnce } from "@/lib/backfill.server";
import { drainScoreQueue } from "@/lib/feeds.server";
import { fillMissingLogos } from "@/lib/logos.server";
import { backfillIndustries, emptyIndustryCounts } from "@/lib/industry-backfill.server";
import { repairHistoryRestatementsOnce, runDailyHistorySnapshot } from "@/lib/history.server";
import { syncPageMonitors } from "@/lib/monitors.server";
import { drainSubprocessors, queueMajorVendors } from "@/lib/subprocessors.server";
import { supabaseAdmin } from "@/integrations/supabase/client.server";

export const Route = createFileRoute("/api/public/jobs/drain-score-queue")({
  staticData: { sitemap: false },
  server: {
    handlers: {
      POST: async ({ request }) => {
        const authFailure = await authenticateCronRequest(request);
        if (authFailure) return authFailure;
        // First, because the rest can stop early when another run is busy or credits are paused.
        await forgetOldAddresses();
        try {
          try {
            const backfill = await ensureBackfillRequeueOnce();
            if (backfill.ran) {
              return Response.json({
                ok: true,
                backfillRequeue: backfill.result,
                summary: { drained: 0, reason: "backfill_requeued" },
                logos: 0,
                ...emptyIndustryCounts(),
              });
            }
          } catch {
            console.error("Backfill auto-requeue check failed; continuing with drain.");
          }

          const MAINTENANCE_HARD_CAP_MS = 140_000;
          const tickStartedAt = Date.now();
          const hasMaintenanceTime = (minRemainingMs: number) =>
            MAINTENANCE_HARD_CAP_MS - (Date.now() - tickStartedAt) >= minRemainingMs;

          let industries = emptyIndustryCounts();
          let logos = 0;
          const summary = await drainScoreQueue({
            afterDrain: async () => {
              if (hasMaintenanceTime(20_000)) {
                industries = await backfillIndustries(25);
              }
              if (hasMaintenanceTime(20_000)) {
                try {
                  await drainSubprocessors();
                  await queueMajorVendors(supabaseAdmin);
                } catch {
                  console.error("Sub-processor maintenance failed.");
                }
              }
              if (hasMaintenanceTime(15_000)) {
                logos = await fillMissingLogos(20).catch(() => 0);
              }
              if (hasMaintenanceTime(15_000)) {
                try {
                  await syncPageMonitors();
                } catch {
                  console.error("Page monitor sync failed; auto-scoring is unaffected.");
                }
              }
              if (hasMaintenanceTime(5_000)) {
                try {
                  await runDailyHistorySnapshot();
                } catch {
                  console.error("Daily score history snapshot failed; auto-scoring is unaffected.");
                }
              }
              if (hasMaintenanceTime(5_000)) {
                try {
                  await repairHistoryRestatementsOnce();
                } catch {
                  console.error(
                    "Score history restatement repair failed; auto-scoring is unaffected.",
                  );
                }
              }
            },
          });
          return Response.json({ ok: true, summary, logos, ...industries });
        } catch {
          return Response.json({ ok: false, message: "Score queue drain failed" }, { status: 500 });
        }
      },
    },
  },
});
