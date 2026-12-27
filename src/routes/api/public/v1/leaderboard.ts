import { publicReadHeaders } from "@/lib/public-read-cache.server";
import { createFileRoute } from "@tanstack/react-router";
import { getPublicLeaderboard } from "@/lib/cached-reads.server";
import { withBoardRanks, type BoardPosition } from "@/lib/leaderboard";
import { scoreWarning } from "@/lib/score-display";
import { companyCohortBadges } from "@/lib/company-badges";
import { companyPagePath } from "@/lib/company-seo";
import { CURRENT_METHOD_VERSION } from "@/lib/history";
import { ALL_INDUSTRIES, type IndustryFilter } from "@/lib/industry-stats";
import { cookedLevel } from "@/lib/levels";
import { PUBLIC_METRICS_GUARANTEES, PUBLIC_SOURCE_COUNT } from "@/lib/public-metrics";
import { PUBLIC_CORS_HEADERS } from "@/lib/trust-policy";

export const Route = createFileRoute("/api/public/v1/leaderboard")({
  staticData: { sitemap: false },
  server: {
    handlers: {
      OPTIONS: async () => new Response(null, { status: 204, headers: PUBLIC_CORS_HEADERS }),
      GET: async ({ request }) => {
        try {
          const url = new URL(request.url);
          if (url.searchParams.has("view")) {
            if (url.searchParams.get("view") !== "analysis") {
              return Response.json(
                { ok: false, code: "invalid_params", message: "Unknown view." },
                { status: 400, headers: { ...PUBLIC_CORS_HEADERS, "Cache-Control": "no-store" } },
              );
            }
            const { analysisResponse } = await import("@/lib/public-analysis.server");
            return await analysisResponse(url);
          }
          const industryParam = url.searchParams.get("industry")?.trim() ?? "";
          const industry = (industryParam || ALL_INDUSTRIES) as IndustryFilter;
          const rawLimit = Number(url.searchParams.get("limit") ?? "100");
          const limit = Number.isFinite(rawLimit)
            ? Math.max(1, Math.min(500, Math.round(rawLimit)))
            : 100;
          const sortParam = url.searchParams.get("sort")?.trim().toLowerCase() ?? "least";
          const sort: "least" | "most" | "recent" =
            sortParam === "most" || sortParam === "recent" ? sortParam : "least";

          const board = await getPublicLeaderboard(industry, limit, sort);
          const present = (row: BoardPosition) => ({
            ...row,
            rankPoolSize: row.rankPool?.size ?? null,
            reviewPending: !!row.reviewPending,
            reviewPendingReasons: row.reviewPendingReasons ?? [],
            thinEvidence: !!row.thinEvidence,
            reviewUnknown: !!row.reviewUnknown,
            verdict:
              scoreWarning(row) ??
              (row.score === null ? "Incomplete" : cookedLevel(row.score).name),
            cohorts: companyCohortBadges(row.domain).map((b) => b.cohort),
            reportUrl: url.origin + companyPagePath(row.domain),
          });
          const companies = withBoardRanks(
            sort === "most"
              ? board.mostCooked
              : sort === "recent"
                ? board.recent
                : board.leastCooked,
            sort,
          ).map(present);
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
              unranked: (board.unranked ?? []).map((row) => present({ ...row, rank: null })),
              industryAverages: board.industryAverages,
            },
            {
              status: 200,
              headers: {
                ...publicReadHeaders(),
                ...PUBLIC_CORS_HEADERS,
                "Cache-Control": "no-store",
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
