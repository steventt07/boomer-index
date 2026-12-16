import { createFileRoute } from "@tanstack/react-router";
import { getCachedCompanyLookup, getCachedSubprocessors } from "@/lib/cached-reads.server";
import { companyCohortBadges } from "@/lib/company-badges";
import { assessEvidence } from "@/lib/public-metrics";
import { assessReviewPending, assessThinEvidence } from "@/lib/review-pending";
import { normalizePublicDomain, PUBLIC_CORS_HEADERS } from "@/lib/trust-policy";

export const Route = createFileRoute("/api/public/v1/score")({
  staticData: { sitemap: false },
  server: {
    handlers: {
      OPTIONS: async () => new Response(null, { status: 204, headers: PUBLIC_CORS_HEADERS }),
      GET: async ({ request }) => {
        const url = new URL(request.url);
        const domain = normalizePublicDomain(url.searchParams.get("domain"));
        if (!domain) {
          return Response.json(
            { ok: false, code: "invalid_domain", message: "Provide a valid ?domain= parameter." },
            { status: 400, headers: PUBLIC_CORS_HEADERS },
          );
        }

        try {
          const [lookup, subprocessors] = await Promise.all([
            getCachedCompanyLookup(domain),
            getCachedSubprocessors(domain).catch(() => null),
          ]);
          if (!lookup.ok) {
            return Response.json(
              {
                ok: false,
                code: "not_found",
                domain,
                message: lookup.message,
                searchUrl: `${url.origin}/?company=${encodeURIComponent(domain)}`,
              },
              { status: 404, headers: PUBLIC_CORS_HEADERS },
            );
          }

          const review = assessReviewPending(lookup.result);
          const thin = assessThinEvidence(lookup.result);
          return Response.json(
            {
              ok: true,
              cached: true,
              domain,
              result: lookup.result,
              reviewPending: review.pending,
              reviewPendingReasons: review.reasons,
              thinEvidence: thin.thin,
              evidence: assessEvidence(lookup.result),
              cohorts: companyCohortBadges(domain),
              subprocessors,
            },
            {
              status: 200,
              headers: {
                ...PUBLIC_CORS_HEADERS,
                "Cache-Control": "public, max-age=300, s-maxage=1800, stale-while-revalidate=3600",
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
