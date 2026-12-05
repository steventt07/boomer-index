import { createFileRoute } from "@tanstack/react-router";
import { authenticateCronRequest } from "@/integrations/supabase/cron-auth";
import { ingestPublicFeeds } from "@/lib/feeds.server";

export const Route = createFileRoute("/api/public/jobs/ingest-feeds")({
  staticData: { sitemap: false },
  server: {
    handlers: {
      POST: async ({ request }) => {
        const authFailure = await authenticateCronRequest(request);
        if (authFailure) return authFailure;
        try {
          const summary = await ingestPublicFeeds();
          return Response.json({ ok: true, summary });
        } catch {
          return Response.json({ ok: false, message: "Public feed ingest failed" }, { status: 500 });
        }
      },
    },
  },
});
