import { createFileRoute } from "@tanstack/react-router";
import { CURRENT_METHOD_VERSION } from "@/lib/history";
import { PUBLIC_CORS_HEADERS } from "@/lib/trust-policy";

const HEALTH_TIMEOUT_MS = 3_000;

export const Route = createFileRoute("/api/public/health")({
  staticData: { sitemap: false },
  server: {
    handlers: {
      OPTIONS: async () => new Response(null, { status: 204, headers: PUBLIC_CORS_HEADERS }),
      GET: async () => {
        const startedAt = Date.now();
        let dbOk = false;
        let timer: ReturnType<typeof setTimeout> | undefined;

        try {
          const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
          const controller = new AbortController();
          const timeoutPromise = new Promise<{ error: Error }>((resolve) => {
            timer = setTimeout(() => {
              controller.abort();
              resolve({ error: new Error("Health probe timed out") });
            }, HEALTH_TIMEOUT_MS);
          });
          // Only check readability. PostgREST can disable row count estimates.
          const queryPromise = supabaseAdmin
            .from("lookups")
            .select("domain", { head: true })
            .limit(1)
            .abortSignal(controller.signal);
          const result = await Promise.race([queryPromise, timeoutPromise]);
          dbOk = !result.error;
        } catch {
          dbOk = false;
        } finally {
          if (timer) clearTimeout(timer);
        }

        const latencyMs = Math.max(0, Date.now() - startedAt);
        const timestamp = new Date().toISOString();

        return Response.json(
          {
            ok: dbOk,
            status: dbOk ? "healthy" : "degraded",
            methodVersion: CURRENT_METHOD_VERSION,
            checks: {
              database: {
                ok: dbOk,
                latencyMs,
              },
            },
            timestamp,
          },
          {
            status: dbOk ? 200 : 503,
            headers: {
              ...PUBLIC_CORS_HEADERS,
              "Cache-Control": "no-store",
            },
          },
        );
      },
    },
  },
});
