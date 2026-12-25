import { createServerFn } from "@tanstack/react-start";
import { companyCohortBadges, type CompanyCohortBadge } from "./company-badges";
import type { CachedLookupResponse } from "./leaderboard.server";
import type { Crowd, Gated, RoastPage } from "./roasts";
import type { SupplyChainBlastRadius } from "./supply-chain";
import { normalizePublicDomain } from "./trust-policy";

/** What visitors said. Never part of the report, the score or anything we publish as data. */
export type CompanyRoastData = { feed: Gated<RoastPage>; crowd: Gated<{ crowd: Crowd }> };

export type CompanyPageData = {
  domain: string;
  lookup:
    | CachedLookupResponse
    | { ok: false; code: "invalid_domain" | "service_unavailable"; message: string };
  cohorts: CompanyCohortBadge[];
  roasts: CompanyRoastData | null;
};

export const getCompanyPageData = createServerFn({ method: "GET" })
  .validator((data: { domain: string }) => ({
    domain: String(data?.domain ?? "")
      .trim()
      .slice(0, 254),
  }))
  .handler(async ({ data }): Promise<CompanyPageData> => {
    const cleanDomain = /^[a-zA-Z0-9.-]+$/.test(data.domain)
      ? normalizePublicDomain(data.domain)
      : null;
    if (!cleanDomain)
      return {
        domain: data.domain,
        lookup: { ok: false, code: "invalid_domain", message: "Enter a valid company domain." },
        cohorts: [],
        roasts: null,
      };
    const { getCachedCompanyLookup } = await import("./cached-reads.server");
    const lookup = await getCachedCompanyLookup(cleanDomain, false).catch(
      (): CompanyPageData["lookup"] => ({
        ok: false,
        code: "service_unavailable",
        message: "The report is temporarily unavailable. Try again shortly.",
      }),
    );
    // Only scored companies can be roasted.
    const readRoasts = async (domain: string): Promise<CompanyRoastData> => {
      const { readCrowd, readFeed } = await import("./roasts.server");
      const [feed, crowd] = await Promise.all([
        readFeed({ sort: "hot", domain }),
        readCrowd(domain),
      ]);
      return { feed, crowd };
    };

    return {
      domain: lookup.ok ? lookup.result.company.domain : cleanDomain,
      lookup,
      cohorts: lookup.ok ? companyCohortBadges(lookup.result.company.domain) : [],
      roasts:
        lookup.ok && !lookup.result.incomplete && lookup.result.score !== null
          ? await readRoasts(lookup.result.company.domain).catch(() => null)
          : null,
    };
  });

// Only requested after opening the full evidence disclosure.
export const getCompanyDependencies = createServerFn({ method: "GET" })
  .validator((data: { domain: string }) => normalizePublicDomain(data?.domain))
  .handler(async ({ data }): Promise<SupplyChainBlastRadius | null> => {
    if (!data) return null;
    const { readVendorBlastRadius } = await import("./supply-chain.server");
    return readVendorBlastRadius(data, 4);
  });

export function companyHeaders(data: CompanyPageData | undefined): Record<string, string> {
  if (!data) return {};
  if (data.lookup.ok) return { "Cache-Control": "no-cache, must-revalidate" };
  const status = data.lookup.code === "service_unavailable" ? 503 : 404;
  return {
    "X-Report-Status": String(status),
    "X-Robots-Tag": "noindex",
    "Cache-Control": "no-store",
    ...(status === 503 ? { "Retry-After": "60" } : {}),
  };
}
