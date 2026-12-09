import { createFileRoute } from "@tanstack/react-router";
import { readCachedLookup } from "@/lib/leaderboard.server";
import { readSubprocessors } from "@/lib/subprocessors.server";
import {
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

        const lookup = await readCachedLookup(domain);
        if (!lookup.ok) {
          return Response.json(
            {
              ok: false,
              pass: false,
              code: "not_found",
              domain,
              message: lookup.message,
              reportUrl: `${url.origin}/?company=${encodeURIComponent(domain)}`,
            },
            { status: 404, headers: PUBLIC_CORS_HEADERS },
          );
        }

        const subprocessors = await readSubprocessors(domain).catch(() => null);
        const policy = parseTrustPolicyParams({
          maxScore: url.searchParams.get("maxScore"),
          blockBreached: url.searchParams.get("blockBreached"),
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
              "Cache-Control": "public, max-age=120",
            },
          },
        );
      },
    },
  },
});
