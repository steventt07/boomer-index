import { createFileRoute } from "@tanstack/react-router";
import { authenticateCronRequest } from "@/integrations/supabase/cron-auth";
import { runXSchedule } from "@/lib/roast-x.server";

export const Route = createFileRoute("/api/public/jobs/post-to-x")({
  staticData: { sitemap: false },
  server: {
    handlers: {
      POST: async ({ request }) => {
        const authFailure = await authenticateCronRequest(request);
        if (authFailure) return authFailure;
        try {
          return Response.json({ ok: true, summary: await runXSchedule() });
        } catch {
          return Response.json({ ok: false, message: "Posting to X failed" }, { status: 500 });
        }
      },
    },
  },
});
