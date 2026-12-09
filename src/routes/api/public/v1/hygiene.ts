import { createFileRoute } from "@tanstack/react-router";
import { runLiveHygieneAudit } from "@/lib/hygiene.server";
import { PUBLIC_CORS_HEADERS } from "@/lib/trust-policy";

export const Route = createFileRoute("/api/public/v1/hygiene")({
  staticData: { sitemap: false },
  server: {
    handlers: {
      OPTIONS: async () => new Response(null, { status: 204, headers: PUBLIC_CORS_HEADERS }),
      GET: async ({ request }) => {
        const url = new URL(request.url);
        const rawDomain = url.searchParams.get("domain") ?? "";
        const res = await runLiveHygieneAudit(rawDomain);

        if (!res.ok) {
          return Response.json(
            { ok: false, code: res.code, error: res.message },
            { status: 400, headers: PUBLIC_CORS_HEADERS },
          );
        }

        return Response.json(
          {
            ok: true,
            passive: true,
            ...res.audit,
          },
          {
            status: 200,
            headers: {
              ...PUBLIC_CORS_HEADERS,
              "Cache-Control": "public, max-age=300, s-maxage=600",
            },
          },
        );
      },
    },
  },
});
