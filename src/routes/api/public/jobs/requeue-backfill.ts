import { createFileRoute } from "@tanstack/react-router";
import { authenticateCronRequest } from "@/integrations/supabase/cron-auth";
import { runBackfillRequeue } from "@/lib/backfill.server";

export const Route = createFileRoute("/api/public/jobs/requeue-backfill")({
  staticData: { sitemap: false },
  server: {
    handlers: {
      POST: async ({ request }) => {
        const authFailure = await authenticateCronRequest(request);
        if (authFailure) return authFailure;

        try {
          const url = new URL(request.url);
          const dryRunParam = url.searchParams.get("dryRun");
          const dryRun = dryRunParam === "1" || dryRunParam === "true";
          const resetFailedBeforeParam = url.searchParams.get("resetFailedBefore")?.trim();
          const resetFailedBefore =
            resetFailedBeforeParam && Number.isFinite(Date.parse(resetFailedBeforeParam))
              ? new Date(Date.parse(resetFailedBeforeParam)).toISOString()
              : undefined;

          const result = await runBackfillRequeue({
            dryRun,
            ...(resetFailedBefore ? { resetFailedBefore } : {}),
          });

          const status = !result.ok && result.code === "migration_required" ? 409 : 200;
          return Response.json(result, {
            status,
            headers: { "Cache-Control": "no-store" },
          });
        } catch {
          return Response.json(
            { ok: false, message: "Backfill requeue failed" },
            { status: 500, headers: { "Cache-Control": "no-store" } },
          );
        }
      },
    },
  },
});
