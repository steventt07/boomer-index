import { createServerFn } from "@tanstack/react-start";
import { companyCohortBadges, type CompanyCohortBadge } from "./company-badges";
import type { CachedLookupResponse } from "./leaderboard.server";
import type { PublicSubprocessors } from "./subprocessors.server";
import type { SupplyChainBlastRadius } from "./supply-chain";
import { normalizePublicDomain } from "./trust-policy";

export type CompanyPageData = {
  domain: string;
  lookup: CachedLookupResponse;
  subprocessors: PublicSubprocessors | null;
  blastRadius: SupplyChainBlastRadius | null;
  cohorts: CompanyCohortBadge[];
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
      };
    }

    const [{ readCachedLookup }, { readSubprocessors }, { readVendorBlastRadius }] =
      await Promise.all([
        import("./leaderboard.server"),
        import("./subprocessors.server"),
        import("./supply-chain.server"),
      ]);

    const [lookup, subprocessors, blastRadius] = await Promise.all([
      readCachedLookup(cleanDomain).catch((): CachedLookupResponse => ({
        ok: false,
        code: "not_found",
        message: "Cached lookup unavailable right now.",
      })),
      readSubprocessors(cleanDomain).catch(() => null),
      readVendorBlastRadius(cleanDomain, 4).catch(() => null),
    ]);

    return {
      domain: lookup.ok ? lookup.result.company.domain : cleanDomain,
      lookup,
      subprocessors,
      blastRadius,
      cohorts: companyCohortBadges(cleanDomain),
    };
  });
