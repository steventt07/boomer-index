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
import { applyRankToResult, computeRankPool, resolveDisplayedScore } from "@/lib/ranking";
import { parseRankQueryRow, type RawRankQueryRow } from "@/lib/ranking.server";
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
          const sortParam = url.searchParams.get("sort")?.trim().toLowerCase() ?? "least";
          const sort: "least" | "most" | "recent" =
            sortParam === "most" || sortParam === "recent" ? sortParam : "least";

          const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
          type ScanRow = RawRankQueryRow & {
            scored_at?: string | null;
            industry?: string | null;
          };
          const scanRows: ScanRow[] = [];
          for (let from = 0; ; from += 1000) {
            const page = await supabaseAdmin
              .from("lookups")
              .select(
                "domain, score, incomplete, scored_at, industry, method_version:result->>methodVersion, raw_score:result->>rawScore",
              )
              .eq("incomplete", false)
              .not("score", "is", null)
              .not("scored_at", "is", null)
              .order("domain", { ascending: true })
              .range(from, from + 999);
            if (page.error) {
              return Response.json(
                { ok: false, code: "db_error", message: "Leaderboard dataset unavailable." },
                { status: 503, headers: { ...PUBLIC_CORS_HEADERS, "Cache-Control": "no-store" } },
              );
            }
            const batch = (page.data ?? []) as unknown as ScanRow[];
            scanRows.push(...batch);
            if (batch.length < 1000) break;
          }

          const rankPool = computeRankPool(
            scanRows
              .map((row) => parseRankQueryRow(row))
              .filter((row): row is NonNullable<typeof row> => row !== null),
            CURRENT_METHOD_VERSION,
          );

          const rankedCandidates = scanRows
            .map((row) => {
              const parsed = parseRankQueryRow(row);
              if (!parsed || typeof row.scored_at !== "string") return null;
              const resolved = resolveDisplayedScore(parsed, rankPool);
              if (resolved.score === null) return null;
              return {
                domain: parsed.domain,
                score: resolved.score,
                rawScore: resolved.rawScore,
                ranked: resolved.ranked,
                poolSize: resolved.poolSize,
                scoredAt: row.scored_at,
                industry: row.industry ?? null,
              };
            })
            .filter((row): row is NonNullable<typeof row> => row !== null)
            .filter((row) => {
              if (industry === ALL_INDUSTRIES) return true;
              return industry === UNCATEGORIZED_LABEL
                ? row.industry === null
                : row.industry === industry;
            })
            .sort((a, b) => {
              if (sort === "recent") {
                return Date.parse(b.scoredAt) - Date.parse(a.scoredAt) || a.domain.localeCompare(b.domain);
              }
              const diff = sort === "most" ? b.score - a.score : a.score - b.score;
              return diff !== 0 ? diff : Date.parse(b.scoredAt) - Date.parse(a.scoredAt);
            })
            .slice(0, limit);

          const selectedDomains = rankedCandidates.map((r) => r.domain);
          const detailByDomain = new Map<
            string,
            {
              domain: string;
              name: string | null;
              logo: string | null;
              score: number | null;
              scored_at: string | null;
              industry: string | null;
              result?: unknown;
              control_filing?: unknown;
            }
          >();
          const batches: string[][] = [];
          for (let i = 0; i < selectedDomains.length; i += 200) {
            batches.push(selectedDomains.slice(i, i + 200));
          }
          const [detailPages, board] = await Promise.all([
            Promise.all(
              batches.map((batch) =>
                supabaseAdmin
                  .from("lookups")
                  .select(
                    "domain, name, logo, score, scored_at, industry, result, control_filing:result->annualControl->>filedOn",
                  )
                  .in("domain", batch),
              ),
            ),
            getCachedLeaderboard(industry).catch(() => null),
          ]);
          for (const page of detailPages) {
            if (page.error) {
              return Response.json(
                { ok: false, code: "db_error", message: "Leaderboard dataset unavailable." },
                { status: 503, headers: { ...PUBLIC_CORS_HEADERS, "Cache-Control": "no-store" } },
              );
            }
            for (const row of page.data ?? []) {
              detailByDomain.set(row.domain, row);
            }
          }

          const nowMs = Date.now();
          const feedMeta = await readFeedHacksByDomains(supabaseAdmin, selectedDomains, nowMs);

          const companies = rankedCandidates.map((candidate) => {
            const row = detailByDomain.get(candidate.domain);
            const saved = (row as { result?: unknown } | undefined)?.result as BoomerResult | undefined;
            const presented =
              saved && typeof saved === "object" && Array.isArray(saved.metrics)
                ? applyRankToResult(
                    presentLookup(
                      saved,
                      feedMeta.hacksByDomain.get(candidate.domain) ?? [],
                      nowMs,
                      feedMeta.available,
                    ),
                    rankPool,
                  )
                : null;
            const displayScore =
              presented && typeof presented.score === "number" ? presented.score : candidate.score;
            const review = presented
              ? assessReviewPending(presented, nowMs)
              : { pending: false, reasons: [] };
            const thinSource =
              presented && presented.incomplete && saved && Array.isArray(saved.metrics)
                ? saved
                : presented;
            const thin = thinSource ? assessThinEvidence(thinSource) : { thin: false };
            return {
              domain: candidate.domain,
              name: row?.name?.trim() || candidate.domain,
              logo: row?.logo ?? null,
              score: displayScore,
              ...(typeof candidate.rawScore === "number"
                ? { rawScore: candidate.rawScore, rankPoolSize: candidate.poolSize }
                : {}),
              ...(row?.control_filing || presented?.annualControl ? { limitedEvidence: true } : {}),
              verdict: review.pending ? REVIEW_PENDING_BADGE : cookedLevel(displayScore).name,
              reviewPending: review.pending,
              reviewPendingReasons: review.reasons,
              thinEvidence: thin.thin,
              industry: row?.industry ?? candidate.industry ?? null,
              cohorts: companyCohortBadges(candidate.domain).map((b) => b.cohort),
              scoredAt: row?.scored_at ?? candidate.scoredAt,
              reportUrl: `${url.origin}${companyPagePath(candidate.domain)}`,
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
