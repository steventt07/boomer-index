import { createFileRoute } from "@tanstack/react-router";
import { serverCardLogos } from "@/lib/card-logos.server";
import { getCachedCompanyLookup } from "@/lib/cached-reads.server";
import { buildScoreBadgeSvg, buildUnscoredBadgeSvg } from "@/lib/share-card";
import { normalizePublicDomain, PUBLIC_CORS_HEADERS } from "@/lib/trust-policy";

export const Route = createFileRoute("/api/public/badge")({
  staticData: { sitemap: false },
  server: {
    handlers: {
      OPTIONS: async () => new Response(null, { status: 204, headers: PUBLIC_CORS_HEADERS }),
      GET: async ({ request }) => {
        const domain = normalizePublicDomain(new URL(request.url).searchParams.get("domain"));
        if (!domain) {
          return new Response(buildUnscoredBadgeSvg(""), {
            status: 400,
            headers: {
              ...PUBLIC_CORS_HEADERS,
              "Content-Type": "image/svg+xml; charset=utf-8",
              "Cache-Control": "public, max-age=60",
            },
          });
        }

        try {
          const lookup = await getCachedCompanyLookup(domain);
          const logos = await serverCardLogos(request, [
            lookup.ok ? lookup.result.company.domain : domain,
          ]);
          const svg = lookup.ok
            ? buildScoreBadgeSvg(lookup.result, logos)
            : buildUnscoredBadgeSvg(domain, logos);
          return new Response(svg, {
            status: 200,
            headers: {
              ...PUBLIC_CORS_HEADERS,
              "Content-Type": "image/svg+xml; charset=utf-8",
              "Cache-Control": "public, no-cache, must-revalidate",
            },
          });
        } catch {
          return new Response(buildUnscoredBadgeSvg(domain), {
            status: 503,
            headers: {
              ...PUBLIC_CORS_HEADERS,
              "Content-Type": "image/svg+xml; charset=utf-8",
              "Cache-Control": "no-store",
            },
          });
        }
      },
    },
  },
});
