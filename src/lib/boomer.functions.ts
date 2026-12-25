import { createServerFn } from "@tanstack/react-start";
import { getRequestIP } from "@tanstack/react-start/server";
import { z } from "zod";
import { runLookup } from "./boomer.server";
import {
  getCachedCohorts,
  getCachedCompanyLookup,
  getCachedFortune500,
  getCachedLeaderboard,
  getCachedReportFlags,
  getCachedScoredCompanies,
  peekReportFlags,
  getCachedVulnerabilityFeed,
} from "./cached-reads.server";
import { maintainPublicFeeds } from "./feeds.server";
import { generateSecuritySummary, readSecuritySummary } from "./security-summary.server";
import { industryFilterSchema } from "./industry-stats";

export const boomerScore = createServerFn({ method: "POST" })
  .inputValidator((d) =>
    z
      .object({ query: z.string().trim().min(2).max(200), refreshStale: z.boolean().optional() })
      .parse(d),
  )
  .handler(async ({ data }) => {
    const ip = getRequestIP({ xForwardedFor: true }) ?? "unknown";
    return runLookup(data.query, ip, data.refreshStale ? { refreshStale: true } : undefined);
  });

export const getLeaderboard = createServerFn({ method: "GET" })
  .inputValidator((input) => industryFilterSchema.parse(input))
  .handler(async ({ data }) => getCachedLeaderboard(data.industry));

export const getCachedLookup = createServerFn({ method: "POST" })
  .inputValidator((d) => z.object({ domain: z.string().trim().min(3).max(253) }).parse(d))
  .handler(async ({ data }) => getCachedCompanyLookup(data.domain));

export const getVulnerabilityFeed = createServerFn({ method: "GET" })
  .inputValidator((input) => industryFilterSchema.parse(input))
  .handler(async ({ data }) => getCachedVulnerabilityFeed(data.industry));

export const getFortune500 = createServerFn({ method: "GET" }).handler(async () =>
  getCachedFortune500(),
);

export const getCohorts = createServerFn({ method: "GET" }).handler(async () => getCachedCohorts());

/** The home page line. Database reads only. `flags` is the slower half, asked for after the page loads. */
export const getScoredCompanies = createServerFn({ method: "GET" })
  .inputValidator((input) => z.object({ part: z.enum(["companies", "flags"]) }).parse(input))
  .handler(async ({ data }) =>
    data.part === "flags"
      ? { companies: null, flags: await getCachedReportFlags() }
      : { companies: await getCachedScoredCompanies(), flags: peekReportFlags() },
  );

export const maintainFeeds = createServerFn({ method: "POST" }).handler(async () =>
  maintainPublicFeeds(),
);

export const getSecuritySummary = createServerFn({ method: "GET" }).handler(async () => {
  return readSecuritySummary();
});

export const refreshSecuritySummary = createServerFn({ method: "POST" }).handler(async () => {
  try {
    return { ok: true as const, state: await generateSecuritySummary() };
  } catch (error) {
    console.error("Security summary failed", error);
    return {
      ok: false as const,
      message:
        error instanceof Error && !("code" in error)
          ? error.message
          : "The AI summary isn't available right now. Try again later.",
    };
  }
});
