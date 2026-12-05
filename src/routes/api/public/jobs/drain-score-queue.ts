import { createFileRoute } from "@tanstack/react-router";
import { authenticateCronRequest } from "@/integrations/supabase/cron-auth";
import { drainScoreQueue } from "@/lib/feeds.server";
import { fillMissingLogos } from "@/lib/logos.server";

export const Route = createFileRoute("/api/public/jobs/drain-score-queue")({
  staticData: { sitemap: false },
  server: {
    handlers: {
      POST: async ({ request }) => {
        const authFailure = await authenticateCronRequest(request);
        if (authFailure) return authFailure;
        try {
          const summary = await drainScoreQueue(5);
          const logos = await fillMissingLogos(20).catch(() => 0);
          return Response.json({ ok: true, summary, logos });
        } catch {
          return Response.json({ ok: false, message: "Score queue drain failed" }, { status: 500 });
        }
      },
    },
  },
});
