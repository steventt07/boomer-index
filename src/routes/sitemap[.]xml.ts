import { createFileRoute } from "@tanstack/react-router";
import { getRouterInstance } from "@tanstack/react-start";
import { companyPagePath } from "@/lib/company-seo";
import { sitemapStaticPaths, sitemapXML, type SitemapEntry } from "@/lib/sitemap";
import { normalizePublicDomain } from "@/lib/trust-policy";

const BASE_URL = "https://boomerindex.com";
/** These say "not open yet" until roasts are. */
const ROAST_PAGES = ["/roasts", "/house-rules"];

export const Route = createFileRoute("/sitemap.xml")({
  staticData: { sitemap: false },
  server: {
    handlers: {
      GET: async () => {
        const router = await getRouterInstance();
        const { openRoastStore } = await import("@/lib/roast-stores.server");
        const roasts = await openRoastStore().catch(() => null);
        const entries: SitemapEntry[] = sitemapStaticPaths(router)
          .filter((path) => roasts || !ROAST_PAGES.includes(path))
          .map((path) => ({ path }));

        try {
          const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
          const { data, error } = await supabaseAdmin
            .from("lookups")
            .select("domain, scored_at")
            .eq("incomplete", false)
            .not("score", "is", null)
            .order("scored_at", { ascending: false })
            .limit(2000);

          if (!error && data) {
            for (const row of data) {
              const clean = normalizePublicDomain(row.domain);
              if (!clean) continue;
              const lastmod =
                typeof row.scored_at === "string" && /^\d{4}-\d{2}-\d{2}/.test(row.scored_at)
                  ? row.scored_at.slice(0, 10)
                  : undefined;
              entries.push({
                path: companyPagePath(clean),
                ...(lastmod ? { lastmod } : {}),
              });
            }
          }
        } catch {
          // Keep static sitemap routes even if DB credentials are unavailable.
        }

        if (entries.length === 0) {
          return new Response("No pages are included in this sitemap.", {
            status: 404,
            headers: { "Cache-Control": "no-store" },
          });
        }
        return new Response(sitemapXML(BASE_URL, entries), {
          headers: { "Content-Type": "application/xml", "Cache-Control": "public, max-age=3600" },
        });
      },
    },
  },
});
