import { createFileRoute } from "@tanstack/react-router";
import { authenticateCronRequest } from "@/integrations/supabase/cron-auth";
import { ensureBackfillRequeueOnce } from "@/lib/backfill.server";
import { drainScoreQueue } from "@/lib/feeds.server";
import { fillMissingLogos } from "@/lib/logos.server";
import { backfillIndustries, emptyIndustryCounts } from "@/lib/industry-backfill.server";
import { runDailyHistorySnapshot } from "@/lib/history.server";
import { drainSubprocessors, queueMajorVendors } from "@/lib/subprocessors.server";
import { supabaseAdmin } from "@/integrations/supabase/client.server";

export const Route = createFileRoute("/api/public/jobs/drain-score-queue")({
  staticData: { sitemap: false },
  server: {
    handlers: {
      POST: async ({ request }) => {
        const authFailure = await authenticateCronRequest(request);
        if (authFailure) return authFailure;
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

          let industries = emptyIndustryCounts();
          let logos = 0;
          const summary = await drainScoreQueue(1, async () => {
            industries = await backfillIndustries(25);
            try {
              await drainSubprocessors();
              await queueMajorVendors(supabaseAdmin);
            } catch {
              console.error("Sub-processor maintenance failed.");
            }
            logos = await fillMissingLogos(20).catch(() => 0);
            try {
              await runDailyHistorySnapshot();
            } catch {
              console.error("Daily score history snapshot failed; auto-scoring is unaffected.");
            }
          });
          return Response.json({ ok: true, summary, logos, ...industries });
        } catch {
          return Response.json({ ok: false, message: "Score queue drain failed" }, { status: 500 });
        }
      },
    },
  },
});
