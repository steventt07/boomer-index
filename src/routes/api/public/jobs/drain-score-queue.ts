import { createFileRoute } from "@tanstack/react-router";
import { authenticateCronRequest } from "@/integrations/supabase/cron-auth";
import { drainScoreQueue } from "@/lib/feeds.server";

export const Route = createFileRoute("/api/public/jobs/drain-score-queue")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        const authFailure = await authenticateCronRequest(request);
        if (authFailure) return authFailure;
        try {
          const summary = await drainScoreQueue(5);
          return Response.json({ ok: true, summary });
        } catch {
          return Response.json({ ok: false, message: "Score queue drain failed" }, { status: 500 });
        }
      },
    },
  },
});
