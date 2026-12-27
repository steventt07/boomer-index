import type { PublicFeedRow } from "./feeds";
import { localCompanyIcon } from "./logos";

// Artwork for reviewed public records with no linked report. Never use these
// for vendor resolution, incident attribution, navigation, queueing or scores.
type Brand = readonly [name: string, domain: string];
const advisories = new Map<string, Brand>([
  ["CVE-2023-22894", ["Strapi", "strapi.io"]],
  ["CVE-2024-37152", ["Argo Project", "argoproj.github.io"]],
  ["CVE-2025-29927", ["Vercel", "vercel.com"]],
  ["CVE-2025-4123", ["Grafana", "grafana.com"]],
  ["CVE-2025-4576", ["Liferay", "liferay.com"]],
  ["CVE-2025-46337", ["ADOdb", "adodb.org"]],
  ["CVE-2026-106931", ["EG Secure Solutions", "eg-secure.co.jp"]],
  ["CVE-2026-111793", ["Openwave Messaging Limited", "openwave.ai"]],
  ["CVE-2026-125615", ["Six Apart", "sixapart.jp"]],
  ["CVE-2026-133146", ["Ping Identity", "pingidentity.com"]],
  ["CVE-2026-138442", ["ServiceNow", "servicenow.com"]],
  ["CVE-2026-140097", ["Vite", "vite.dev"]],
  ["CVE-2026-156442", ["Quantum", "quantum.com"]],
  ["CVE-2026-23871", ["Meta Platforms", "meta.com"]],
  ["CVE-2026-58072", ["Veeam", "veeam.com"]],
  ["CVE-2026-61500", ["Rejetto", "rejetto.com"]],
  ["CVE-2026-86934", ["Claris", "claris.com"]],
  ["CVE-2026-90817", ["Vanderbilt University", "vanderbilt.edu"]],
]);
const issuers = new Map<string, Brand>([
  ["2069604", ["Park Dental Partners, Inc.", "parkdentalpartners.com"]],
  ["315709", ["INTERNATIONAL BANCSHARES CORP", "ibc.com"]],
  ["880266", ["AGCO CORP /DE", "agcocorp.com"]],
]);

export function feedLogo(row: PublicFeedRow): string | null {
  if (row.domain || row.logo) return row.logo;
  let brand: Brand | undefined;
  if (
    row.sourceLabel === "CISA KEV" &&
    row.cveId &&
    row.sourceUrl === "https://nvd.nist.gov/vuln/detail/" + row.cveId
  ) {
    brand = advisories.get(row.cveId);
  } else if (row.sourceLabel === "SEC 8-K" && !row.cveId) {
    const cik = /^https:\/\/www\.sec\.gov\/Archives\/edgar\/data\/(\d+)\//.exec(row.sourceUrl)?.[1];
    if (cik) brand = issuers.get(cik);
  }
  return brand && brand[0] === row.companyName ? localCompanyIcon(brand[1]) : null;
}
