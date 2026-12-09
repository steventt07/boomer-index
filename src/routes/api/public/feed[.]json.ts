import { createFileRoute } from "@tanstack/react-router";
import { readVulnerabilityFeed } from "@/lib/feeds.server";
import { ALL_INDUSTRIES, type IndustryFilter } from "@/lib/industry-stats";
import { buildDailyHacksJsonFeed } from "@/lib/public-feeds";
import { PUBLIC_CORS_HEADERS } from "@/lib/trust-policy";

export const Route = createFileRoute("/api/public/feed.json")({
  staticData: { sitemap: false },
  server: {
    handlers: {
      OPTIONS: async () => new Response(null, { status: 204, headers: PUBLIC_CORS_HEADERS }),
      GET: async ({ request }) => {
        const url = new URL(request.url);
        const industryParam = url.searchParams.get("industry")?.trim() ?? "";
        const industry = (industryParam || ALL_INDUSTRIES) as IndustryFilter;
        const feed = await readVulnerabilityFeed(industry);
        const jsonFeed = buildDailyHacksJsonFeed(feed, url.origin, industryParam || undefined);

        return new Response(JSON.stringify(jsonFeed, null, 2), {
          status: 200,
          headers: {
            ...PUBLIC_CORS_HEADERS,
            "Content-Type": "application/feed+json; charset=utf-8",
            "Cache-Control": "public, max-age=300, s-maxage=900",
          },
        });
      },
    },
  },
});
