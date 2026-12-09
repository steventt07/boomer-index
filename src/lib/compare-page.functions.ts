import { createServerFn } from "@tanstack/react-start";
import type { CachedLookupResponse } from "./leaderboard.server";
import { normalizePublicDomain } from "./trust-policy";

export type ComparePageData = {
  domainA: string | null;
  domainB: string | null;
  lookupA: CachedLookupResponse | null;
  lookupB: CachedLookupResponse | null;
};

export const getComparePageData = createServerFn({ method: "GET" })
  .inputValidator((data: { a?: string | undefined; b?: string | undefined }) => ({
    a: typeof data?.a === "string" ? data.a.trim().slice(0, 253) : undefined,
    b: typeof data?.b === "string" ? data.b.trim().slice(0, 253) : undefined,
  }))
  .handler(async ({ data }): Promise<ComparePageData> => {
    const domainA = normalizePublicDomain(data.a);
    const domainB = normalizePublicDomain(data.b);

    if (!domainA && !domainB) {
      return { domainA: null, domainB: null, lookupA: null, lookupB: null };
    }

    const { getCachedCompanyLookup } = await import("./cached-reads.server");
    const safeRead = (domain: string | null): Promise<CachedLookupResponse | null> =>
      domain
        ? getCachedCompanyLookup(domain).catch((): CachedLookupResponse => ({
            ok: false,
            code: "not_found",
            message: "Cached lookup unavailable right now.",
          }))
        : Promise.resolve(null);

    const [lookupA, lookupB] = await Promise.all([safeRead(domainA), safeRead(domainB)]);

    return {
      domainA,
      domainB,
      lookupA,
      lookupB,
    };
  });
