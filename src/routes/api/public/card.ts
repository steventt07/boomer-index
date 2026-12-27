import { createFileRoute } from "@tanstack/react-router";
import { serverCardLogos } from "@/lib/card-logos.server";
import { getCachedCompanyLookup } from "@/lib/cached-reads.server";
import { LEVEL_ART } from "@/lib/level-art-data";
import { buildScoreCardSvg, buildUnscoredCardSvg } from "@/lib/share-card";
import { normalizePublicDomain, PUBLIC_CORS_HEADERS } from "@/lib/trust-policy";

export const Route = createFileRoute("/api/public/card")({
  staticData: { sitemap: false },
  server: {
    handlers: {
      OPTIONS: async () => new Response(null, { status: 204, headers: PUBLIC_CORS_HEADERS }),
      GET: async ({ request }) => {
        const url = new URL(request.url);
        const domain = normalizePublicDomain(url.searchParams.get("domain"));
        const theme = url.searchParams.get("theme") === "dark" ? "dark" : "light";

        if (!domain) {
          return new Response(buildUnscoredCardSvg("", { theme, art: LEVEL_ART[theme] }), {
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
            ? buildScoreCardSvg(lookup.result, { theme, art: LEVEL_ART[theme], logos })
            : buildUnscoredCardSvg(domain, { theme, art: LEVEL_ART[theme], logos });

          return new Response(svg, {
            status: 200,
            headers: {
              ...PUBLIC_CORS_HEADERS,
              "Content-Type": "image/svg+xml; charset=utf-8",
              "Cache-Control": "public, no-cache, must-revalidate",
            },
          });
        } catch {
          return new Response(buildUnscoredCardSvg(domain, { theme, art: LEVEL_ART[theme] }), {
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
