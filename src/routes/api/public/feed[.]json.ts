import { createFileRoute } from "@tanstack/react-router";
import { getCachedVulnerabilityFeed } from "@/lib/cached-reads.server";
import { ALL_INDUSTRIES, type IndustryFilter } from "@/lib/industry-stats";
import { buildDailyHacksJsonFeed } from "@/lib/public-feeds";
import { PUBLIC_CORS_HEADERS } from "@/lib/trust-policy";

export const Route = createFileRoute("/api/public/feed.json")({
  staticData: { sitemap: false },
  server: {
    handlers: {
      OPTIONS: async () => new Response(null, { status: 204, headers: PUBLIC_CORS_HEADERS }),
      GET: async ({ request }) => {
        try {
          const url = new URL(request.url);
          const industryParam = url.searchParams.get("industry")?.trim() ?? "";
          const industry = (industryParam || ALL_INDUSTRIES) as IndustryFilter;
          const feed = await getCachedVulnerabilityFeed(industry);
          const jsonFeed = buildDailyHacksJsonFeed(feed, url.origin, industryParam || undefined);

          return new Response(JSON.stringify(jsonFeed, null, 2), {
            status: 200,
            headers: {
              ...PUBLIC_CORS_HEADERS,
              "Content-Type": "application/feed+json; charset=utf-8",
              "Cache-Control": "public, max-age=300, s-maxage=900, stale-while-revalidate=1800",
            },
          });
        } catch {
          return Response.json(
            { ok: false, code: "service_unavailable", message: "Feed temporarily unavailable." },
            { status: 503, headers: { ...PUBLIC_CORS_HEADERS, "Cache-Control": "no-store" } },
          );
        }
      },
    },
  },
});
