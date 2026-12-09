import { createFileRoute } from "@tanstack/react-router";
import { companyCohortBadges } from "@/lib/company-badges";
import { readCachedLookup } from "@/lib/leaderboard.server";
import { evidenceSummary } from "@/lib/scoring";
import { readSubprocessors } from "@/lib/subprocessors.server";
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

        const lookup = await readCachedLookup(domain);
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

        const subprocessors = await readSubprocessors(domain).catch(() => null);
        return Response.json(
          {
            ok: true,
            cached: true,
            domain,
            result: lookup.result,
            evidence: evidenceSummary(lookup.result),
            cohorts: companyCohortBadges(domain),
            subprocessors,
          },
          {
            status: 200,
            headers: {
              ...PUBLIC_CORS_HEADERS,
              "Cache-Control": "public, max-age=300, s-maxage=1800",
            },
          },
        );
      },
    },
  },
});
