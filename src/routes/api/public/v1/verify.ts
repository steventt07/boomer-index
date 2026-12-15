import { createFileRoute } from "@tanstack/react-router";
import { getCachedCompanyLookup, getCachedSubprocessors } from "@/lib/cached-reads.server";
import {
  canonicalCompanyPath,
  evaluateTrustPolicy,
  normalizePublicDomain,
  parseTrustPolicyParams,
  PUBLIC_CORS_HEADERS,
} from "@/lib/trust-policy";

export const Route = createFileRoute("/api/public/v1/verify")({
  staticData: { sitemap: false },
  server: {
    handlers: {
      OPTIONS: async () => new Response(null, { status: 204, headers: PUBLIC_CORS_HEADERS }),
      GET: async ({ request }) => {
        const url = new URL(request.url);
        const domain = normalizePublicDomain(url.searchParams.get("domain"));
        if (!domain) {
          return Response.json(
            {
              ok: false,
              pass: false,
              code: "invalid_domain",
              message: "Provide a valid ?domain= parameter.",
            },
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
                pass: false,
                code: "not_found",
                domain,
                message: lookup.message,
                reportUrl: `${url.origin}${canonicalCompanyPath(domain)}`,
              },
              { status: 404, headers: PUBLIC_CORS_HEADERS },
            );
          }

          const policy = parseTrustPolicyParams({
            maxScore: url.searchParams.get("maxScore"),
            blockBreached: url.searchParams.get("blockBreached"),
            blockActiveCritical: url.searchParams.get("blockActiveCritical"),
            blockCriticalSubprocessor: url.searchParams.get("blockCriticalSubprocessor"),
            allowIncomplete: url.searchParams.get("allowIncomplete"),
          });
          const evaluation = evaluateTrustPolicy(lookup.result, subprocessors, policy, url.origin);
          const strictStatus = url.searchParams.get("strictStatus") === "true";

          return Response.json(
            {
              ok: true,
              cached: true,
              ...evaluation,
            },
            {
              status: strictStatus && !evaluation.pass ? 422 : 200,
              headers: {
                ...PUBLIC_CORS_HEADERS,
                "Cache-Control": "public, max-age=120, s-maxage=300, stale-while-revalidate=600",
              },
            },
          );
        } catch {
          return Response.json(
            {
              ok: false,
              pass: false,
              code: "service_unavailable",
              domain,
              message: "Trust verification is temporarily unavailable. Please retry shortly.",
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
