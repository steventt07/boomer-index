import { createServerFn } from "@tanstack/react-start";
import type { CompanyPageData } from "./company-page.functions";
type ReportRead = CompanyPageData["lookup"];
import { normalizePublicDomain } from "./trust-policy";

export type ComparePageData = {
  domainA: string | null;
  domainB: string | null;
  lookupA: ReportRead | null;
  lookupB: ReportRead | null;
};

export const getComparePageData = createServerFn({ method: "GET" })
  .validator((data: { a?: string | undefined; b?: string | undefined }) => ({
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
    const safeRead = (domain: string | null): Promise<ReportRead | null> =>
      domain
        ? getCachedCompanyLookup(domain, false).catch((): ReportRead => ({
            ok: false,
            code: "service_unavailable",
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

export function compareFailed(data: ComparePageData) {
  return [data.lookupA, data.lookupB].some(
    (read) => read && !read.ok && read.code === "service_unavailable",
  );
}

export function compareHeaders(data: ComparePageData | undefined): Record<string, string> {
  if (!data || (!data.domainA && !data.domainB)) return {};
  if (data.lookupA?.ok && data.lookupB?.ok) return { "Cache-Control": "no-cache, must-revalidate" };
  return {
    "X-Robots-Tag": "noindex",
    "Cache-Control": "no-store",
    ...(compareFailed(data) ? { "X-Report-Status": "503", "Retry-After": "60" } : {}),
  };
}
