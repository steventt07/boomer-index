import { createFileRoute } from "@tanstack/react-router";
import { authenticateCronRequest } from "@/integrations/supabase/cron-auth";
import { drainScoreQueue } from "@/lib/feeds.server";
import { fillMissingLogos } from "@/lib/logos.server";
import { backfillIndustries, emptyIndustryCounts } from "@/lib/industry-backfill.server";
import { runDailyHistorySnapshot } from "@/lib/history.server";

export const Route = createFileRoute("/api/public/jobs/drain-score-queue")({
  staticData: { sitemap: false },
  server: {
    handlers: {
      POST: async ({ request }) => {
        const authFailure = await authenticateCronRequest(request);
        if (authFailure) return authFailure;
        try {
          let industries = emptyIndustryCounts();
          const summary = await drainScoreQueue(5, async () => {
            industries = await backfillIndustries(25);
          });
          const logos = await fillMissingLogos(20).catch(() => 0);
          try {
            await runDailyHistorySnapshot();
          } catch {
            console.error("Daily score history snapshot failed; auto-scoring is unaffected.");
          }
          return Response.json({ ok: true, summary, logos, ...industries });
        } catch {
          return Response.json({ ok: false, message: "Score queue drain failed" }, { status: 500 });
        }
      },
    },
  },
});
