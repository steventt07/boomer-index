import { publicReadHeaders } from "@/lib/public-read-cache.server";
import { readScorecard } from "@/lib/public-score";
import { createFileRoute } from "@tanstack/react-router";
import { getCachedCompanyLookup, getCachedSubprocessors } from "@/lib/cached-reads.server";
import { normalizePublicDomain, PUBLIC_CORS_HEADERS } from "@/lib/trust-policy";

export const Route = createFileRoute("/api/public/v1/score")({
  staticData: { sitemap: false },
  server: {
    handlers: {
      OPTIONS: async () => new Response(null, { status: 204, headers: PUBLIC_CORS_HEADERS }),
      GET: async ({ request }) => {
        const url = new URL(request.url);
        if (url.searchParams.has("view")) {
          if (url.searchParams.get("view") !== "history") {
            return Response.json(
              { ok: false, code: "invalid_params", message: "Unknown view." },
              { status: 400, headers: { ...PUBLIC_CORS_HEADERS, "Cache-Control": "no-store" } },
            );
          }
          const { historyResponse } = await import("@/lib/public-analysis.server");
          return historyResponse(url);
        }
        const domain = normalizePublicDomain(url.searchParams.get("domain"));
        if (!domain) {
          return Response.json(
            { ok: false, code: "invalid_domain", message: "Provide a valid ?domain= parameter." },
            { status: 400, headers: PUBLIC_CORS_HEADERS },
          );
        }

        try {
          const lookup = await readScorecard(
            domain,
            (key, confirmed) => getCachedCompanyLookup(key, false, confirmed),
            getCachedSubprocessors,
          );
          if (!lookup.ok) {
            return Response.json(
              {
                ok: false,
                code: "not_found",
                domain,
                message: lookup.message,
                searchUrl: `${url.origin}/?find=${encodeURIComponent(domain)}`,
              },
              { status: 404, headers: { ...PUBLIC_CORS_HEADERS, "Cache-Control": "no-store" } },
            );
          }

          return Response.json(
            { ok: true, cached: true, ...lookup.data },
            {
              status: 200,
              headers: {
                ...publicReadHeaders(),
                ...PUBLIC_CORS_HEADERS,
                "Cache-Control": "no-store",
              },
            },
          );
        } catch {
          return Response.json(
            {
              ok: false,
              code: "service_unavailable",
              domain,
              message: "Scorecard data is temporarily unavailable. Please retry shortly.",
            },
            {
              status: 503,
              headers: { ...PUBLIC_CORS_HEADERS, "Cache-Control": "no-store" },
            },
          );
        }
      },
    },
  },
});
