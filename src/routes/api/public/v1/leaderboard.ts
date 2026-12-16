import { createFileRoute } from "@tanstack/react-router";
import { getCachedLeaderboard } from "@/lib/cached-reads.server";
import { companyCohortBadges } from "@/lib/company-badges";
import { companyPagePath } from "@/lib/company-seo";
import { CURRENT_METHOD_VERSION } from "@/lib/history";
import { UNCATEGORIZED_LABEL } from "@/lib/industry";
import { ALL_INDUSTRIES, type IndustryFilter } from "@/lib/industry-stats";
import { readFeedHacksByDomains } from "@/lib/leaderboard.server";
import { cookedLevel } from "@/lib/levels";
import { PUBLIC_METRICS_GUARANTEES, PUBLIC_SOURCE_COUNT } from "@/lib/public-metrics";
import {
  assessReviewPending,
  assessThinEvidence,
  REVIEW_PENDING_BADGE,
} from "@/lib/review-pending";
import type { BoomerResult } from "@/lib/scoring";
import { presentLookup } from "@/lib/scoring-trial.server";
import { PUBLIC_CORS_HEADERS } from "@/lib/trust-policy";

export const Route = createFileRoute("/api/public/v1/leaderboard")({
  staticData: { sitemap: false },
  server: {
    handlers: {
      OPTIONS: async () => new Response(null, { status: 204, headers: PUBLIC_CORS_HEADERS }),
      GET: async ({ request }) => {
        try {
          const url = new URL(request.url);
          const industryParam = url.searchParams.get("industry")?.trim() ?? "";
          const industry = (industryParam || ALL_INDUSTRIES) as IndustryFilter;
          const rawLimit = Number(url.searchParams.get("limit") ?? "100");
          const limit = Number.isFinite(rawLimit)
            ? Math.max(1, Math.min(500, Math.round(rawLimit)))
            : 100;

          const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
          let query = supabaseAdmin
            .from("lookups")
            .select(
              "domain, name, logo, score, scored_at, industry, result, control_filing:result->annualControl->>filedOn",
            )
            .eq("incomplete", false)
            .not("score", "is", null)
            .not("scored_at", "is", null)
            .order("score", { ascending: true })
            .order("scored_at", { ascending: false })
            .limit(limit);

          if (industry !== ALL_INDUSTRIES) {
            query =
              industry === UNCATEGORIZED_LABEL
                ? query.is("industry", null)
                : query.eq("industry", industry);
          }

          const [rowsRes, board] = await Promise.all([
            query,
            getCachedLeaderboard(industry).catch(() => null),
          ]);
          if (rowsRes.error) {
            return Response.json(
              { ok: false, code: "db_error", message: "Leaderboard dataset unavailable." },
              { status: 503, headers: { ...PUBLIC_CORS_HEADERS, "Cache-Control": "no-store" } },
            );
          }

          const validRows = (rowsRes.data ?? []).filter(
            (row): row is typeof row & { score: number; scored_at: string } =>
              typeof row.score === "number" && typeof row.scored_at === "string",
          );
          const nowMs = Date.now();
          const feedMeta = await readFeedHacksByDomains(
            supabaseAdmin,
            validRows.map((r) => r.domain),
            nowMs,
          );

          const companies = validRows.map((row) => {
            const saved = (row as { result?: unknown }).result as BoomerResult | undefined;
            const presented =
              saved && typeof saved === "object" && Array.isArray(saved.metrics)
                ? presentLookup(
                    saved,
                    feedMeta.hacksByDomain.get(row.domain) ?? [],
                    nowMs,
                    feedMeta.available,
                  )
                : null;
            const review = presented
              ? assessReviewPending(presented, nowMs)
              : { pending: false, reasons: [] };
            const thinSource =
              presented && presented.incomplete && saved && Array.isArray(saved.metrics)
                ? saved
                : presented;
            const thin = thinSource ? assessThinEvidence(thinSource) : { thin: false };
            return {
              domain: row.domain,
              name: row.name?.trim() || row.domain,
              logo: row.logo ?? null,
              score: row.score,
              ...(row.control_filing || presented?.annualControl ? { limitedEvidence: true } : {}),
              verdict: review.pending ? REVIEW_PENDING_BADGE : cookedLevel(row.score).name,
              reviewPending: review.pending,
              reviewPendingReasons: review.reasons,
              thinEvidence: thin.thin,
              industry: row.industry ?? null,
              cohorts: companyCohortBadges(row.domain).map((b) => b.cohort),
              scoredAt: row.scored_at,
              reportUrl: `${url.origin}${companyPagePath(row.domain)}`,
            };
          });

          return Response.json(
            {
              ok: true,
              cached: true,
              methodVersion: CURRENT_METHOD_VERSION,
              sourceCount: PUBLIC_SOURCE_COUNT,
              guarantees: PUBLIC_METRICS_GUARANTEES.map((g) => g.title),
              industry,
              count: companies.length,
              companies,
              industryAverages: board?.industryAverages ?? [],
            },
            {
              status: 200,
              headers: {
                ...PUBLIC_CORS_HEADERS,
                "Cache-Control": "public, max-age=300, s-maxage=1800, stale-while-revalidate=3600",
              },
            },
          );
        } catch {
          return Response.json(
            {
              ok: false,
              code: "service_unavailable",
              message: "Leaderboard dataset is temporarily unavailable.",
            },
            { status: 503, headers: { ...PUBLIC_CORS_HEADERS, "Cache-Control": "no-store" } },
          );
        }
      },
    },
  },
});
