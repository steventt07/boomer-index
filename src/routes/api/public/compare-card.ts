import { createFileRoute } from "@tanstack/react-router";
import { getCachedCompanyLookup } from "@/lib/cached-reads.server";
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

          const svg =
            lookupA.ok && lookupB.ok
              ? buildCompareCardSvg(lookupA.result, lookupB.result, { theme })
              : buildUnscoredCompareCardSvg(domainA, domainB, { theme });

          return new Response(svg, {
            status: 200,
            headers: {
              ...PUBLIC_CORS_HEADERS,
              "Content-Type": "image/svg+xml; charset=utf-8",
              "Cache-Control": "public, max-age=300, s-maxage=3600, stale-while-revalidate=3600",
            },
          });
        } catch {
          return new Response(buildUnscoredCompareCardSvg(domainA, domainB, { theme }), {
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
