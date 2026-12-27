import { createFileRoute } from "@tanstack/react-router";
import { serverCardLogos } from "@/lib/card-logos.server";
import { getCachedCompanyLookup } from "@/lib/cached-reads.server";
import { LEVEL_ART } from "@/lib/level-art-data";
import { buildCompareCardSvg, buildUnscoredCompareCardSvg } from "@/lib/share-card";
import { normalizePublicDomain, PUBLIC_CORS_HEADERS } from "@/lib/trust-policy";

export const Route = createFileRoute("/api/public/compare-card")({
  staticData: { sitemap: false },
  server: {
    handlers: {
      OPTIONS: async () => new Response(null, { status: 204, headers: PUBLIC_CORS_HEADERS }),
      GET: async ({ request }) => {
        const url = new URL(request.url);
        const domainA = normalizePublicDomain(url.searchParams.get("a"));
        const domainB = normalizePublicDomain(url.searchParams.get("b"));
        const theme = url.searchParams.get("theme") === "dark" ? "dark" : "light";

        if (!domainA || !domainB) {
          return new Response(
            buildUnscoredCompareCardSvg(domainA ?? "company-a", domainB ?? "company-b", {
              theme,
              art: LEVEL_ART[theme],
            }),
            {
              status: 400,
              headers: {
                ...PUBLIC_CORS_HEADERS,
                "Content-Type": "image/svg+xml; charset=utf-8",
                "Cache-Control": "public, max-age=60",
              },
            },
          );
        }

        try {
          const [lookupA, lookupB] = await Promise.all([
            getCachedCompanyLookup(domainA),
            getCachedCompanyLookup(domainB),
          ]);

          const logos = await serverCardLogos(
            request,
            lookupA.ok && lookupB.ok
              ? [lookupA.result.company.domain, lookupB.result.company.domain]
              : [domainA, domainB],
          );
          const svg =
            lookupA.ok && lookupB.ok
              ? buildCompareCardSvg(lookupA.result, lookupB.result, {
                  theme,
                  art: LEVEL_ART[theme],
                  logos,
                })
              : buildUnscoredCompareCardSvg(domainA, domainB, {
                  theme,
                  art: LEVEL_ART[theme],
                  logos,
                });

          return new Response(svg, {
            status: 200,
            headers: {
              ...PUBLIC_CORS_HEADERS,
              "Content-Type": "image/svg+xml; charset=utf-8",
              "Cache-Control": "public, no-cache, must-revalidate",
            },
          });
        } catch {
          return new Response(
            buildUnscoredCompareCardSvg(domainA, domainB, { theme, art: LEVEL_ART[theme] }),
            {
              status: 503,
              headers: {
                ...PUBLIC_CORS_HEADERS,
                "Content-Type": "image/svg+xml; charset=utf-8",
                "Cache-Control": "no-store",
              },
            },
          );
        }
      },
    },
  },
});
