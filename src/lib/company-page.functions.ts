import { createServerFn } from "@tanstack/react-start";
import { companyCohortBadges, type CompanyCohortBadge } from "./company-badges";
import type { CachedLookupResponse } from "./leaderboard.server";
import type { Crowd, Gated, RoastPage } from "./roasts";
import type { PublicSubprocessors } from "./subprocessors.server";
import type { SupplyChainBlastRadius } from "./supply-chain";
import { normalizePublicDomain } from "./trust-policy";

/** What visitors said. Never part of the report, the score or anything we publish as data. */
export type CompanyRoastData = { feed: Gated<RoastPage>; crowd: Gated<{ crowd: Crowd }> };

export type CompanyPageData = {
  domain: string;
  lookup: CachedLookupResponse;
  subprocessors: PublicSubprocessors | null;
  blastRadius: SupplyChainBlastRadius | null;
  cohorts: CompanyCohortBadge[];
  roasts: CompanyRoastData | null;
};

export const getCompanyPageData = createServerFn({ method: "GET" })
  .inputValidator((data: { domain: string }) => ({
    domain: String(data?.domain ?? "")
      .trim()
      .slice(0, 253),
  }))
  .handler(async ({ data }): Promise<CompanyPageData> => {
    const cleanDomain =
      normalizePublicDomain(data.domain) ??
      data.domain
        .trim()
        .toLowerCase()
        .replace(/^www\./, "");

    if (!cleanDomain || !cleanDomain.includes(".")) {
      return {
        domain: cleanDomain || data.domain,
        lookup: {
          ok: false,
          code: "not_found",
          message: "No saved result found for that domain. Run a search on Boomer Index.",
        },
        subprocessors: null,
        blastRadius: null,
        cohorts: [],
        roasts: null,
      };
    }

    const [{ getCachedCompanyLookup, getCachedSubprocessors }, { readVendorBlastRadius }] =
      await Promise.all([import("./cached-reads.server"), import("./supply-chain.server")]);

    const [lookup, subprocessors, blastRadius] = await Promise.all([
      getCachedCompanyLookup(cleanDomain).catch((): CachedLookupResponse => ({
        ok: false,
        code: "not_found",
        message: "Cached lookup unavailable right now.",
      })),
      getCachedSubprocessors(cleanDomain).catch(() => null),
      readVendorBlastRadius(cleanDomain, 4).catch(() => null),
    ]);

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
      subprocessors,
      blastRadius,
      cohorts: companyCohortBadges(cleanDomain),
      roasts:
        lookup.ok && !lookup.result.incomplete && lookup.result.score !== null
          ? await readRoasts(lookup.result.company.domain).catch(() => null)
          : null,
    };
  });
