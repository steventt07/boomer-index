import { maintainWorkerReadCache } from "@/lib/worker-cache-maintenance.server";
import { readJobStatus } from "@/lib/job-status.server";
import { forgetOldAddresses } from "@/lib/address-retention.server";
import { createFileRoute } from "@tanstack/react-router";
import { authenticateCronRequest } from "@/integrations/supabase/cron-auth";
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
      GET: async ({ request }) => {
        const authFailure = await authenticateCronRequest(request);
        if (authFailure) return authFailure;
        const headers = { "Cache-Control": "private, no-store" };
        try {
          return Response.json(await readJobStatus(supabaseAdmin), { headers });
        } catch {
          return Response.json(
            { ok: false, message: "Job status is temporarily unavailable." },
            { status: 503, headers },
          );
        }
      },
      POST: async ({ request }) => {
        const authFailure = await authenticateCronRequest(request);
        if (authFailure) return authFailure;
        try {
          const deadline = Date.now() + 140_000;
          const hasMaintenanceTime = (minRemainingMs: number) =>
            deadline - Date.now() >= minRemainingMs;

          // History has its own daily lease. A busy, disabled or exhausted paid
          // queue must never prevent a snapshot or the one-time repair.
          try {
            await runDailyHistorySnapshot();
          } catch {
            console.error("Daily score history snapshot failed; auto-scoring is unaffected.");
          }
          try {
            await repairHistoryRestatementsOnce();
          } catch {
            console.error("Score history restatement repair failed; auto-scoring is unaffected.");
          }
          await forgetOldAddresses(supabaseAdmin);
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

          let industries = emptyIndustryCounts();
          let logos = 0;
          const summary = await drainScoreQueue({
            deadline,
            afterDrain: async () => {
              if (hasMaintenanceTime(20_000)) {
                industries = await backfillIndustries(25, deadline);
              }
              if (hasMaintenanceTime(20_000)) {
                try {
                  await drainSubprocessors(6, deadline);
                  await queueMajorVendors(supabaseAdmin);
                } catch {
                  console.error("Sub-processor maintenance failed.");
                }
              }
              if (hasMaintenanceTime(15_000)) {
                logos = await fillMissingLogos(20, deadline).catch(() => 0);
              }
              if (hasMaintenanceTime(15_000)) {
                try {
                  await syncPageMonitors({ deadline });
                } catch {
                  console.error("Page monitor sync failed; auto-scoring is unaffected.");
                }
              }
              if (hasMaintenanceTime(15_000)) {
                try {
                  await maintainWorkerReadCache(deadline);
                } catch {
                  console.error("Ranking cache refresh failed. Public reads can still rebuild it.");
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
