// Official public records used as extra sourced signals: NVD (vendor-issued CVEs)
// and SEC 8-K Item 1.05 (material cybersecurity incident) filings. Pure, browser-safe.
import {
  CHANGELOG_WINDOW_DAYS,
  type CveFixSource,
  type CveOfficialRecord,
  type GithubReleaseRecords,
  type KevRecords,
  type NvdCve,
  type NvdRecords,
  type SecIncidentFiling,
} from "./scoring";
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

export const KEV_WINDOW_DAYS = 1095;
export const CVE_FIX_LIMIT = 12;

export type CisaKevItem = {
  cveID: string;
  vendorProject: string;
  product: string;
  vulnerabilityName: string;
  dateAdded: string;
};

// Exact CISA vendorProject values. Google/Android, HP/HPE and generic projects stay unmapped.
export const KEV_VENDORS: Record<string, string[]> = {
  "acronis.com": ["Acronis"],
  "adobe.com": ["Adobe"],
  "apple.com": ["Apple"],
  "arista.com": ["Arista"],
  "atlassian.com": ["Atlassian"],
  "barracuda.com": ["Barracuda Networks"],
  "broadcom.com": ["Broadcom"],
  "checkpoint.com": ["Check Point"],
  "cisco.com": ["Cisco"],
  "citrix.com": ["Citrix"],
  "dell.com": ["Dell"],
  "f5.com": ["F5"],
  "fortinet.com": ["Fortinet"],
  "gitlab.com": ["GitLab"],
  "hpe.com": ["Hewlett Packard Enterprise (HPE)"],
  "ibm.com": ["IBM"],
  "intel.com": ["Intel"],
  "ivanti.com": ["Ivanti"],
  "jfrog.com": ["JFrog"],
  "microsoft.com": ["Microsoft"],
  "mitel.com": ["Mitel"],
  "oracle.com": ["Oracle"],
  "paloaltonetworks.com": ["Palo Alto Networks"],
  "qualcomm.com": ["Qualcomm"],
  "sap.com": ["SAP"],
  "sonicwall.com": ["SonicWall"],
  "synology.com": ["Synology"],
  "vmware.com": ["VMware"],
  "zyxel.com": ["Zyxel"],
};

export const kevVendors = (domain: string): string[] => KEV_VENDORS[domain] ?? [];

export function parseKevForDomain(items: CisaKevItem[], domain: string, now: number): KevRecords | null {
  const vendors = kevVendors(domain);
  if (!vendors.length) return null;
  const seen = new Set<string>();
  const cves = items
    .filter((item) => {
      if (!vendors.includes(item.vendorProject) || !/^CVE-\d{4}-\d+$/.test(item.cveID) || seen.has(item.cveID)) return false;
      const added = Date.parse(item.dateAdded);
      if (!Number.isFinite(added) || added > now || now - added > KEV_WINDOW_DAYS * 86_400_000) return false;
      seen.add(item.cveID);
      return true;
    })
    .map((item) => ({ id: item.cveID, dateAdded: item.dateAdded }))
    .sort((a, b) => b.dateAdded.localeCompare(a.dateAdded));
  if (!cves.length) return null;
  const recent = cves.filter((cve) => now - Date.parse(cve.dateAdded) <= 365 * 86_400_000).length;
  return { vendor: vendors.join(" / "), total: cves.length, recent, cves, windowDays: KEV_WINDOW_DAYS };
}

export type OfficialCveCandidate = { id: string; published: string | null; kev: boolean };

export function selectOfficialCveCandidates(kev: KevRecords | null, nvd: NvdRecords | null): OfficialCveCandidate[] {
  const nvdById = new Map((nvd?.cves ?? []).map((cve) => [cve.id, cve]));
  const selected: OfficialCveCandidate[] = [];
  const seen = new Set<string>();
  for (const cve of kev?.cves ?? []) {
    if (selected.length >= CVE_FIX_LIMIT) break;
    seen.add(cve.id);
    selected.push({ id: cve.id, published: nvdById.get(cve.id)?.published ?? null, kev: true });
  }
  for (const cve of nvd?.cves ?? []) {
    if (selected.length >= CVE_FIX_LIMIT) break;
    if (seen.has(cve.id)) continue;
    seen.add(cve.id);
    selected.push({ id: cve.id, published: cve.published, kev: false });
  }
  return selected;
}

export type GithubFixReference = {
  kind: "github-commit" | "github-pr" | "github-release";
  url: string;
  apiUrl: string;
};
export type CveFixEvidence = { date: string; source: CveFixSource; sourceUrl: string };
export type ParsedCveOrg = {
  id: string;
  published: string;
  timelineFix: CveFixEvidence | null;
  advisoryFix: CveFixEvidence | null;
  githubReferences: GithubFixReference[];
};
export type CveOrgJson = {
  cveMetadata?: { cveId?: string; state?: string; datePublished?: string };
  containers?: {
    cna?: {
      datePublic?: string;
      timeline?: Array<{ time?: string; value?: string }>;
      references?: Array<{ url?: string; tags?: string[] }>;
      solutions?: Array<{ value?: string }>;
    };
  };
};

const validIsoDate = (value: unknown): string | null => {
  if (typeof value !== "string") return null;
  const timestamp = Date.parse(value);
  return Number.isFinite(timestamp) ? new Date(timestamp).toISOString() : null;
};

export function githubFixReference(url: string): GithubFixReference | null {
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== "https:" || (parsed.hostname !== "github.com" && parsed.hostname !== "www.github.com")) return null;
    const parts = parsed.pathname.split("/").filter(Boolean);
    const owner = parts[0];
    const repo = parts[1];
    const kind = parts[2];
    if (!owner || !repo) return null;
    const base = `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`;
    if (kind === "commit" && parts[3] && /^[a-f\d]{7,40}$/i.test(parts[3])) {
      return { kind: "github-commit", url, apiUrl: `${base}/commits/${encodeURIComponent(parts[3])}` };
    }
    if (kind === "pull" && parts[3] && /^\d+$/.test(parts[3])) {
      return { kind: "github-pr", url, apiUrl: `${base}/pulls/${encodeURIComponent(parts[3])}` };
    }
    if (kind === "releases" && parts[3] === "tag" && parts[4]) {
      const tag = decodeURIComponent(parts[4]);
      return { kind: "github-release", url, apiUrl: `${base}/releases/tags/${encodeURIComponent(tag)}` };
    }
    return null;
  } catch {
    return null;
  }
}

export function parseCveOrg(json: CveOrgJson, expectedId: string, fallbackPublished: string | null = null): ParsedCveOrg | null {
  const metadata = json.cveMetadata;
  const cna = json.containers?.cna;
  if (!metadata || !cna || metadata.state !== "PUBLISHED" || metadata.cveId?.toUpperCase() !== expectedId.toUpperCase()) return null;
  const published = validIsoDate(metadata.datePublished) ?? validIsoDate(fallbackPublished);
  if (!published) return null;
  const recordUrl = `https://cveawg.mitre.org/api/cve/${expectedId}`;
  let timelineFix: CveFixEvidence | null = null;
  for (const entry of cna.timeline ?? []) {
    if (!entry.value || !/fix|patch|resolved|remediat|released|update/i.test(entry.value)) continue;
    const date = validIsoDate(entry.time);
    if (date) {
      timelineFix = { date, source: "timeline", sourceUrl: recordUrl };
      break;
    }
  }
  const hasSolution = (cna.solutions ?? []).some((solution) => typeof solution.value === "string" && solution.value.trim().length > 0);
  const advisoryDate = hasSolution ? validIsoDate(cna.datePublic) : null;
  const advisoryFix = advisoryDate ? { date: advisoryDate, source: "advisory-date" as const, sourceUrl: recordUrl } : null;
  const githubReferences = (cna.references ?? [])
    .filter((reference) => (reference.tags ?? []).some((tag) => ["patch", "vendor-advisory", "release-notes"].includes(tag.toLowerCase())))
    .map((reference) => (reference.url ? githubFixReference(reference.url) : null))
    .filter((reference): reference is GithubFixReference => reference !== null);
  return { id: expectedId, published, timelineFix, advisoryFix, githubReferences };
}

export function daysToFix(published: string, fixDate: string): number | null {
  const start = Date.parse(published);
  const end = Date.parse(fixDate);
  if (!Number.isFinite(start) || !Number.isFinite(end)) return null;
  return Math.max(0, Math.floor((end - start) / 86_400_000));
}

export function makeCveOfficialRecord(parsed: ParsedCveOrg, fix: CveFixEvidence | null, kev: boolean): CveOfficialRecord {
  return {
    id: parsed.id,
    published: parsed.published,
    sourceUrl: `https://nvd.nist.gov/vuln/detail/${parsed.id}`,
    kev,
    fixDate: fix?.date ?? null,
    daysToFix: fix ? daysToFix(parsed.published, fix.date) : null,
    fixSource: fix?.source ?? null,
    fixSourceUrl: fix?.sourceUrl ?? null,
  };
}

export function parseGithubFixDate(kind: GithubFixReference["kind"], json: unknown): string | null {
  if (!json || typeof json !== "object") return null;
  const value = json as Record<string, unknown>;
  if (kind === "github-pr") return validIsoDate(value["merged_at"]);
  if (kind === "github-release") return validIsoDate(value["published_at"]);
  const commit = value["commit"];
  if (!commit || typeof commit !== "object") return null;
  const committer = (commit as Record<string, unknown>)["committer"];
  if (!committer || typeof committer !== "object") return null;
  return validIsoDate((committer as Record<string, unknown>)["date"]);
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
export type ParsedGithubRelease = { tag: string; publishedAt: string; url: string };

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
    .slice(0, 5)
    .map((repo) => repo.name!);
}

function decodeXml(value: string): string {
  return value.replace(/&(#x[\da-f]+|#\d+|amp|lt|gt|quot|apos);/gi, (entity, code: string) => {
    if (code === "amp") return "&";
    if (code === "lt") return "<";
    if (code === "gt") return ">";
    if (code === "quot") return '"';
    if (code === "apos") return "'";
    const radix = code.startsWith("#x") ? 16 : 10;
    const point = Number.parseInt(code.slice(radix === 16 ? 2 : 1), radix);
    return Number.isFinite(point) && point >= 0 && point <= 0x10ffff ? String.fromCodePoint(point) : entity;
  });
}

// GitHub's public Atom feed is not REST-rate-limited. Drafts are absent from the feed;
// links, not tags or days, identify distinct releases. Ten valid entries means "10+".
export function parseGithubReleaseAtom(xml: string, now: number): ParsedGithubRelease[] {
  if (!/<feed(?:\s|>)/i.test(xml) || !/<\/feed\s*>/i.test(xml)) return [];
  const entries = [...xml.matchAll(/<entry\b[^>]*>([\s\S]*?)<\/entry\s*>/gi)].slice(0, 10);
  const seenLinks = new Set<string>();
  const releases: ParsedGithubRelease[] = [];
  for (const entry of entries) {
    const body = entry[1]!;
    const updated = body.match(/<updated\b[^>]*>([\s\S]*?)<\/updated\s*>/i)?.[1]?.trim();
    const title = body.match(/<title\b[^>]*>([\s\S]*?)<\/title\s*>/i)?.[1]?.trim();
    const href = body.match(/<link\b[^>]*?\bhref\s*=\s*["']([^"']+)["'][^>]*>/i)?.[1]?.trim();
    if (!updated || !title || !href) continue;
    const url = decodeXml(href);
    let parsedUrl: URL;
    try {
      parsedUrl = new URL(url);
    } catch {
      continue;
    }
    if (parsedUrl.protocol !== "https:" || (parsedUrl.hostname !== "github.com" && parsedUrl.hostname !== "www.github.com") || seenLinks.has(url)) continue;
    seenLinks.add(url);
    const published = Date.parse(updated);
    if (!Number.isFinite(published) || published > now || now - published > CHANGELOG_WINDOW_DAYS * 86_400_000) continue;
    releases.push({ tag: decodeXml(title), publishedAt: new Date(published).toISOString(), url });
  }
  return releases.sort((a, b) => a.publishedAt.localeCompare(b.publishedAt));
}

export function emptyGithubRecords(org: string): GithubReleaseRecords {
  return { org, orgUrl: `https://github.com/${org}`, repos: [], dates: [], windowDays: CHANGELOG_WINDOW_DAYS };
}
