// Official public records used as extra sourced signals: NVD (vendor-issued CVEs)
// and SEC 8-K Item 1.05 (material cybersecurity incident) filings. Pure, browser-safe.
import { CHANGELOG_WINDOW_DAYS, type GithubReleaseRecords, type NvdCve, type NvdRecords, type SecIncidentFiling } from "./scoring";
import { SEC_CIKS } from "./sec-ciks";

// Domain → the vendor's own CVE-issuing identities in NVD. Only CVEs the company itself
// published about its own products count; ambiguous vendors are left out on purpose.
export const NVD_SOURCES: Record<string, string[]> = {
  "abc.xyz": ["chrome-cve-admin@google.com", "cve-coordination@google.com"],
  "google.com": ["chrome-cve-admin@google.com", "cve-coordination@google.com"],
  "adobe.com": ["psirt@adobe.com"],
  "amd.com": ["psirt@amd.com"],
  "apple.com": ["product-security@apple.com"],
  "atlassian.com": ["security@atlassian.com"],
  "cisco.com": ["psirt@cisco.com"],
  "delltechnologies.com": ["security_alert@emc.com"],
  "dell.com": ["security_alert@emc.com"],
  "f5.com": ["f5sirt@f5.com"],
  "fortinet.com": ["psirt@fortinet.com"],
  "gitlab.com": ["cve@gitlab.com"],
  "hp.com": ["hp-security-alert@hp.com"],
  "hpe.com": ["security-alert@hpe.com"],
  "ibm.com": ["psirt@us.ibm.com"],
  "intel.com": ["secure@intel.com"],
  "juniper.net": ["sirt@juniper.net"],
  "microsoft.com": ["secure@microsoft.com"],
  "nvidia.com": ["psirt@nvidia.com"],
  "oracle.com": ["secalert_us@oracle.com"],
  "paloaltonetworks.com": ["psirt@paloaltonetworks.com"],
  "qualcomm.com": ["product-security@qualcomm.com"],
  "sap.com": ["cna@sap.com"],
  "vmware.com": ["security@vmware.com"],
};

export const NVD_WINDOW_DAYS = 120; // NVD's maximum date range per request
export const NVD_SAMPLE = 100; // CVEs read per source, oldest in the window first
export const SEC_LOOKBACK_DAYS = 5 * 365;

export const secCik = (domain: string): number | null => SEC_CIKS[domain] ?? null;
export const nvdSources = (domain: string): string[] => NVD_SOURCES[domain] ?? [];

type NvdJson = {
  totalResults?: number;
  vulnerabilities?: Array<{ cve?: { id?: string; published?: string; references?: Array<{ tags?: string[] }> } }>;
};

export function parseNvd(json: NvdJson): { total: number; cves: NvdCve[] } {
  const cves: NvdCve[] = [];
  for (const v of json.vulnerabilities ?? []) {
    const id = v.cve?.id;
    if (!id || !/^CVE-\d{4}-\d+$/.test(id) || !v.cve?.published) continue;
    const patchListed = (v.cve.references ?? []).some((r) => (r.tags ?? []).some((t) => t === "Patch" || t === "Vendor Advisory"));
    cves.push({ id, published: v.cve.published, patchListed, sourceUrl: `https://nvd.nist.gov/vuln/detail/${id}` });
  }
  return { total: typeof json.totalResults === "number" ? json.totalResults : cves.length, cves };
}

export function mergeNvd(parts: Array<{ total: number; cves: NvdCve[] }>): NvdRecords | null {
  if (!parts.length) return null;
  const seen = new Map<string, NvdCve>();
  for (const p of parts) for (const c of p.cves) seen.set(c.id, c);
  return { total: parts.reduce((n, p) => n + p.total, 0), cves: [...seen.values()].sort((a, b) => b.published.localeCompare(a.published)), windowDays: NVD_WINDOW_DAYS };
}

type SecJson = {
  filings?: { recent?: { accessionNumber?: string[]; filingDate?: string[]; form?: string[]; items?: string[]; primaryDocument?: string[] } };
};

// Keeps 8-K and 8-K/A filings that list Item 1.05 within the lookback window.
export function parseSecIncidents(json: SecJson, cik: number, now: number): SecIncidentFiling[] {
  const r = json.filings?.recent;
  if (!r?.form) return [];
  const out: SecIncidentFiling[] = [];
  for (let i = 0; i < r.form.length; i += 1) {
    const form = r.form[i];
    if (form !== "8-K" && form !== "8-K/A") continue;
    const items = (r.items?.[i] ?? "").split(",").map((s) => s.trim());
    if (!items.includes("1.05")) continue;
    const filedAt = r.filingDate?.[i];
    const acc = r.accessionNumber?.[i];
    const doc = r.primaryDocument?.[i];
    if (!filedAt || !acc || !doc) continue;
    const t = Date.parse(filedAt);
    if (!Number.isFinite(t) || now - t > SEC_LOOKBACK_DAYS * 86_400_000) continue;
    out.push({ form, filedAt, sourceUrl: `https://www.sec.gov/Archives/edgar/data/${cik}/${acc.replace(/-/g, "")}/${doc}` });
  }
  return out;
}

export type GithubOrgJson = {
  login?: string;
  type?: string;
  blog?: string;
  email?: string;
  is_verified?: boolean;
  html_url?: string;
};
export type GithubRepoJson = { name?: string; fork?: boolean; archived?: boolean; pushed_at?: string };
export type GithubReleaseJson = { tag_name?: string; draft?: boolean; published_at?: string };
export type ParsedGithubRelease = { tag: string; publishedAt: string };

export function githubOrgCandidates(domain: string, name: string): string[] {
  const firstLabel = domain.trim().toLowerCase().split(".")[0] ?? "";
  const compactName = name.toLowerCase().replace(/[^a-z0-9]/g, "");
  return [...new Set([firstLabel, compactName].filter(Boolean))].slice(0, 2);
}

const normalizedDomain = (domain: string) => domain.trim().toLowerCase().replace(/\.$/, "");
const blogHost = (blog: unknown): string | null => {
  if (typeof blog !== "string" || !blog.trim()) return null;
  try {
    const value = blog.trim();
    const url = new URL(/^[a-z][a-z\d+.-]*:\/\//i.test(value) ? value : `https://${value}`);
    return url.protocol === "http:" || url.protocol === "https:" ? normalizedDomain(url.hostname) : null;
  } catch {
    return null;
  }
};

// A recognizable name is not enough: the org must prove its company domain via blog or email.
export function acceptsGithubOrg(org: GithubOrgJson, domain: string): boolean {
  if (org.type !== "Organization") return false;
  const companyDomain = normalizedDomain(domain);
  const host = blogHost(org.blog);
  const blogMatches = host === companyDomain || (host !== null && host.endsWith(`.${companyDomain}`));
  const emailDomain = typeof org.email === "string" ? normalizedDomain(org.email.split("@").pop() ?? "") : "";
  return blogMatches || (!!emailDomain && emailDomain === companyDomain);
}

export function selectGithubRepos(json: GithubRepoJson[], now: number): string[] {
  return json
    .filter((repo) => {
      if (!repo.name || repo.fork || repo.archived || !repo.pushed_at) return false;
      const pushed = Date.parse(repo.pushed_at);
      return Number.isFinite(pushed) && pushed <= now && now - pushed <= CHANGELOG_WINDOW_DAYS * 86_400_000;
    })
    .sort((a, b) => Date.parse(b.pushed_at!) - Date.parse(a.pushed_at!))
    .slice(0, 8)
    .map((repo) => repo.name!);
}

// Dedupe a repo by tag, not by day: two distinct releases may ship on the same day.
export function parseGithubReleases(json: GithubReleaseJson[], now: number): ParsedGithubRelease[] {
  const seenTags = new Set<string>();
  const releases: ParsedGithubRelease[] = [];
  for (const release of json) {
    const tag = release.tag_name?.trim();
    if (!tag || release.draft || !release.published_at || seenTags.has(tag)) continue;
    const published = Date.parse(release.published_at);
    if (!Number.isFinite(published) || published > now || now - published > CHANGELOG_WINDOW_DAYS * 86_400_000) continue;
    seenTags.add(tag);
    releases.push({ tag, publishedAt: new Date(published).toISOString() });
  }
  return releases.sort((a, b) => a.publishedAt.localeCompare(b.publishedAt));
}

export function emptyGithubRecords(org: string): GithubReleaseRecords {
  return { org, orgUrl: `https://github.com/${org}`, repos: [], dates: [], windowDays: CHANGELOG_WINDOW_DAYS };
}
