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
import { NVD_SOURCES } from "./nvd-sources";
import { SEC_CIKS } from "./sec-ciks";

export { NVD_SOURCES };

export const NVD_WINDOW_DAYS = 120; // NVD's maximum date range per request
export const NVD_SAMPLE = 100; // CVEs read per source, oldest in the window first
export const SEC_LOOKBACK_DAYS = 5 * 365;

export const secCik = (domain: string): number | null => SEC_CIKS[domain] ?? null;
export const nvdSources = (domain: string): string[] => NVD_SOURCES[domain] ?? [];

const STOCK_TICKER_RE = /^[A-Z][A-Z0-9.-]{0,9}$/;
const DOMAIN_RE = /^(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,}$/;

export function extractStockTicker(stock: unknown): string | null {
  let raw: string | null = null;
  if (typeof stock === "string") raw = stock;
  else if (stock && typeof stock === "object" && !Array.isArray(stock)) {
    const obj = stock as Record<string, unknown>;
    const candidate = obj["ticker"] ?? obj["symbol"] ?? obj["stock"];
    if (typeof candidate === "string") raw = candidate;
  }
  if (!raw) return null;
  const part = raw.trim().split(":").pop()?.trim().toUpperCase() ?? "";
  return STOCK_TICKER_RE.test(part) ? part : null;
}

export function parseSecTickers(json: unknown): Map<string, number> {
  const byTicker = new Map<string, number | null>();
  if (!json || typeof json !== "object" || Array.isArray(json)) return new Map();
  for (const value of Object.values(json as Record<string, unknown>)) {
    if (!value || typeof value !== "object" || Array.isArray(value)) continue;
    const row = value as Record<string, unknown>;
    const ticker = typeof row["ticker"] === "string" ? row["ticker"].trim().toUpperCase() : "";
    const cik = row["cik_str"];
    if (
      !STOCK_TICKER_RE.test(ticker) ||
      typeof cik !== "number" ||
      !Number.isInteger(cik) ||
      cik <= 0
    )
      continue;
    if (!byTicker.has(ticker)) byTicker.set(ticker, cik);
    else if (byTicker.get(ticker) !== cik) byTicker.set(ticker, null);
  }
  const out = new Map<string, number>();
  for (const [ticker, cik] of byTicker) {
    if (cik !== null) out.set(ticker, cik);
  }
  return out;
}

function httpsHost(url: unknown): string | null {
  if (typeof url !== "string") return null;
  try {
    const parsed = new URL(url.trim());
    if (parsed.protocol !== "https:") return null;
    const host = parsed.hostname
      .toLowerCase()
      .replace(/^www\./, "")
      .replace(/\.$/, "");
    return DOMAIN_RE.test(host) ? host : null;
  } catch {
    return null;
  }
}

function collectCnaUrls(list: unknown): string[] {
  if (!Array.isArray(list)) return [];
  const hosts: string[] = [];
  for (const item of list) {
    if (!item || typeof item !== "object" || Array.isArray(item)) continue;
    const host = httpsHost((item as Record<string, unknown>)["url"]);
    if (host) hosts.push(host);
  }
  return hosts;
}

function collectCnaEmails(contact: unknown): string[] {
  if (!Array.isArray(contact)) return [];
  const emails: string[] = [];
  for (const item of contact) {
    if (!item || typeof item !== "object" || Array.isArray(item)) continue;
    const row = item as Record<string, unknown>;
    if (typeof row["email"] === "string") emails.push(row["email"].trim().toLowerCase());
    else if (Array.isArray(row["email"])) {
      for (const entry of row["email"]) {
        if (entry && typeof entry === "object" && !Array.isArray(entry)) {
          const addr = (entry as Record<string, unknown>)["emailAddr"];
          if (typeof addr === "string") emails.push(addr.trim().toLowerCase());
        }
      }
    }
  }
  return emails;
}

/**
 * Parses MITRE CNAsList.json, indexing domain -> verified CNA email addresses.
 * Requires contact email domain to match a verified HTTPS advisory/disclosure URL on the same domain.
 */
export function parseMitreCnas(json: unknown): Map<string, string[]> {
  const byDomain = new Map<string, Set<string>>();
  if (!Array.isArray(json)) return new Map();

  for (const entry of json) {
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) continue;
    const item = entry as Record<string, unknown>;
    const cna =
      item["CNA"] && typeof item["CNA"] === "object" && !Array.isArray(item["CNA"])
        ? (item["CNA"] as Record<string, unknown>)
        : null;
    const roles = cna?.["roles"];
    if (Array.isArray(roles)) {
      const hasCnaRole = roles.some((r) => {
        if (typeof r === "string") return r.toUpperCase() === "CNA";
        if (r && typeof r === "object" && !Array.isArray(r))
          return String((r as Record<string, unknown>)["role"] ?? "").toUpperCase() === "CNA";
        return false;
      });
      if (!hasCnaRole) continue;
    }

    const hosts = [
      ...collectCnaUrls(item["advisories"]),
      ...collectCnaUrls(item["disclosurePolicy"]),
      ...collectCnaUrls(cna?.["advisories"]),
      ...collectCnaUrls(cna?.["disclosurePolicy"]),
    ];
    if (!hosts.length) continue;

    for (const email of collectCnaEmails(item["contact"])) {
      const at = email.lastIndexOf("@");
      if (at <= 0) continue;
      const emailDomain = email.slice(at + 1).replace(/\.$/, "");
      if (!DOMAIN_RE.test(emailDomain)) continue;
      const verified = hosts.some(
        (host) => host === emailDomain || host.endsWith(`.${emailDomain}`),
      );
      if (!verified) continue;
      const set = byDomain.get(emailDomain) ?? new Set<string>();
      set.add(email);
      byDomain.set(emailDomain, set);
    }
  }

  const out = new Map<string, string[]>();
  for (const [domain, emails] of byDomain) out.set(domain, [...emails]);
  return out;
}

type NvdJson = {
  totalResults?: number;
  vulnerabilities?: Array<{
    cve?: { id?: string; published?: string; references?: Array<{ tags?: string[] }> };
  }>;
};

export function parseNvd(json: NvdJson): { total: number; cves: NvdCve[] } {
  const cves: NvdCve[] = [];
  for (const v of json.vulnerabilities ?? []) {
    const id = v.cve?.id;
    if (!id || !/^CVE-\d{4}-\d+$/.test(id) || !v.cve?.published) continue;
    const patchListed = (v.cve.references ?? []).some((r) =>
      (r.tags ?? []).some((t) => t === "Patch" || t === "Vendor Advisory"),
    );
    cves.push({
      id,
      published: v.cve.published,
      patchListed,
      sourceUrl: `https://nvd.nist.gov/vuln/detail/${id}`,
    });
  }
  return { total: typeof json.totalResults === "number" ? json.totalResults : cves.length, cves };
}

export function mergeNvd(parts: Array<{ total: number; cves: NvdCve[] }>): NvdRecords | null {
  if (!parts.length) return null;
  const seen = new Map<string, NvdCve>();
  for (const p of parts) for (const c of p.cves) seen.set(c.id, c);
  return {
    total: parts.reduce((n, p) => n + p.total, 0),
    cves: [...seen.values()].sort((a, b) => b.published.localeCompare(a.published)),
    windowDays: NVD_WINDOW_DAYS,
  };
}

export const KEV_WINDOW_DAYS = 1095;
export const CVE_FIX_LIMIT = 12;

export type CisaKevItem = {
  cveID: string;
  vendorProject: string;
  product: string;
  vulnerabilityName: string;
  dateAdded: string;
  dueDate?: string;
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

export function parseKevForDomain(
  items: CisaKevItem[],
  domain: string,
  now: number,
): KevRecords | null {
  const vendors = kevVendors(domain);
  if (!vendors.length) return null;
  const vendorSet = new Set(vendors);
  const seen = new Set<string>();
  const cves = items
    .filter((item) => {
      if (
        !vendorSet.has(item.vendorProject) ||
        !/^CVE-\d{4}-\d+$/.test(item.cveID) ||
        seen.has(item.cveID)
      )
        return false;
      const added = Date.parse(item.dateAdded);
      if (!Number.isFinite(added) || added > now || now - added > KEV_WINDOW_DAYS * 86_400_000)
        return false;
      seen.add(item.cveID);
      return true;
    })
    .map((item) => ({
      id: item.cveID,
      dateAdded: item.dateAdded,
      ...(item.dueDate ? { dueDate: item.dueDate } : {}),
    }))
    .sort((a, b) => b.dateAdded.localeCompare(a.dateAdded));
  if (!cves.length) return null;
  const today = new Date(now).toISOString().slice(0, 10);
  const recent = cves.filter((cve) => now - Date.parse(cve.dateAdded) <= 365 * 86_400_000).length;
  const overdue = cves.filter((cve) => cve.dueDate && cve.dueDate < today).length;
  return {
    vendor: vendors.join(" / "),
    total: cves.length,
    recent,
    ...(overdue > 0 ? { overdue } : {}),
    cves,
    windowDays: KEV_WINDOW_DAYS,
  };
}

export type OfficialCveCandidate = {
  id: string;
  published: string | null;
  kev: boolean;
  epss?: number;
};

export function selectOfficialCveCandidates(
  kev: KevRecords | null,
  nvd: NvdRecords | null,
  epss?: Map<string, number>,
): OfficialCveCandidate[] {
  const nvdById = new Map((nvd?.cves ?? []).map((cve) => [cve.id, cve]));
  const selected: OfficialCveCandidate[] = [];
  const seen = new Set<string>();
  const attachEpss = (id: string) => {
    const val = epss?.get(id.toUpperCase());
    return typeof val === "number" ? { epss: val } : {};
  };

  for (const cve of kev?.cves ?? []) {
    if (selected.length >= CVE_FIX_LIMIT) break;
    seen.add(cve.id);
    selected.push({
      id: cve.id,
      published: nvdById.get(cve.id)?.published ?? null,
      kev: true,
      ...attachEpss(cve.id),
    });
  }

  const remainingNvd = (nvd?.cves ?? []).filter((cve) => !seen.has(cve.id));
  if (epss && epss.size > 0) {
    remainingNvd.sort((a, b) => {
      const ea = epss.get(a.id.toUpperCase()) ?? 0;
      const eb = epss.get(b.id.toUpperCase()) ?? 0;
      const ha = ea >= 0.1 ? 1 : 0;
      const hb = eb >= 0.1 ? 1 : 0;
      if (ha !== hb) return hb - ha;
      if (ha === 1 && eb !== ea) return eb - ea;
      return b.published.localeCompare(a.published);
    });
  }

  for (const cve of remainingNvd) {
    if (selected.length >= CVE_FIX_LIMIT) break;
    seen.add(cve.id);
    selected.push({ id: cve.id, published: cve.published, kev: false, ...attachEpss(cve.id) });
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
  releaseOn?: string;
  openOn?: string;
  fixedVersionSource?: string;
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
      descriptions?: Array<{ lang?: string; value?: string }>;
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
    if (
      parsed.protocol !== "https:" ||
      (parsed.hostname !== "github.com" && parsed.hostname !== "www.github.com")
    )
      return null;
    const parts = parsed.pathname.split("/").filter(Boolean);
    const owner = parts[0];
    const repo = parts[1];
    const kind = parts[2];
    if (!owner || !repo) return null;
    const base = `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`;
    if (kind === "commit" && parts[3] && /^[a-f\d]{7,40}$/i.test(parts[3])) {
      return {
        kind: "github-commit",
        url,
        apiUrl: `${base}/commits/${encodeURIComponent(parts[3])}`,
      };
    }
    if (kind === "pull" && parts[3] && /^\d+$/.test(parts[3])) {
      return { kind: "github-pr", url, apiUrl: `${base}/pulls/${encodeURIComponent(parts[3])}` };
    }
    if (kind === "releases" && parts[3] === "tag" && parts[4]) {
      const tag = decodeURIComponent(parts[4]);
      return {
        kind: "github-release",
        url,
        apiUrl: `${base}/releases/tags/${encodeURIComponent(tag)}`,
      };
    }
    return null;
  } catch {
    return null;
  }
}

// A release version establishes availability, never a release day. Match only
// direct assertions from the assigning authority, not recommendations or ranges.
function namesFixedVersion(cna: NonNullable<NonNullable<CveOrgJson["containers"]>["cna"]>) {
  const texts = [
    ...(Array.isArray(cna.solutions) ? cna.solutions : []),
    ...(Array.isArray(cna.descriptions) ? cna.descriptions : []),
  ].flatMap((entry) => (typeof entry?.value === "string" ? [entry.value] : []));
  const conflict =
    /\b(?:no (?:fix|patch)|not (?:yet )?(?:fixed|patched)|unpatched|unfixed|incomplete fix|withdrawn|reverted|partially fixed|remains vulnerable|regression)\b/i;
  if (texts.some((text) => conflict.test(text))) return false;
  return texts.some((text) =>
    text
      .split(/(?:\.\s+|[\r\n]+)/)
      .some((sentence) =>
        /^(?:(?:this|the) (?:issue|vulnerability|flaw|bug) (?:is |was |has been )?)?(?:fixed|patched|resolved|addressed) in (?:versions? |release )?v?\d+(?:\.\d+){1,4}(?: (?:and later|or newer))?\.?$/i.test(
          sentence.trim(),
        ),
      ),
  );
}

export function parseCveOrg(
  json: CveOrgJson,
  expectedId: string,
  fallbackPublished: string | null = null,
): ParsedCveOrg | null {
  const metadata = json.cveMetadata;
  const cna = json.containers?.cna;
  if (
    !metadata ||
    !cna ||
    metadata.state !== "PUBLISHED" ||
    metadata.cveId?.toUpperCase() !== expectedId.toUpperCase()
  )
    return null;
  const published = validIsoDate(metadata.datePublished) ?? validIsoDate(fallbackPublished);
  if (!published) return null;
  const recordUrl = `https://cveawg.mitre.org/api/cve/${expectedId}`;
  // Separate explicit vendor releases from v9's broad keyword proxy for paired evaluation.
  const evidence: { releaseOn?: string; openOn?: string } = {};
  for (const entry of cna.timeline ?? []) {
    const date = validIsoDate(entry.time)?.slice(0, 10);
    const text = entry.value?.trim() ?? "";
    if (!date || !text || text.includes("?")) continue;
    if (
      /\b(?:no (?:fix|patch) (?:is )?(?:yet )?available|remains unpatched|still unpatched)\b/i.test(
        text,
      )
    ) {
      if (!evidence.openOn || date > evidence.openOn) evidence.openOn = date;
      continue;
    }
    if (
      /\b(?:not|no|pending|pending release|planned|plans?|expected|unreleased|future|unavailable|will|without|scheduled|may|withdrawn|reverted|failed|testing|beta|proposed|partial|incomplete)\b/i.test(
        text,
      )
    )
      continue;
    if (
      /\b(?:(?:patch|fix|security update) (?:was |is |has been )?(?:released|shipped|published|now available|made available)|(?:released|shipped|published) (?:a |the )?(?:fix|patch|security update)|fixed in (?:version |release )?v?\d)/i.test(
        text,
      )
    ) {
      if (!evidence.releaseOn || date < evidence.releaseOn) evidence.releaseOn = date;
    }
  }
  let timelineFix: CveFixEvidence | null = null;
  for (const entry of cna.timeline ?? []) {
    if (!entry.value || !/fix|patch|resolved|remediat|released|update/i.test(entry.value)) continue;
    const date = validIsoDate(entry.time);
    if (date) {
      timelineFix = { date, source: "timeline", sourceUrl: recordUrl };
      break;
    }
  }
  const hasSolution = (cna.solutions ?? []).some(
    (solution) => typeof solution.value === "string" && solution.value.trim().length > 0,
  );
  const advisoryDate = hasSolution ? validIsoDate(cna.datePublic) : null;
  const advisoryFix = advisoryDate
    ? { date: advisoryDate, source: "advisory-date" as const, sourceUrl: recordUrl }
    : null;
  const githubReferences = (cna.references ?? [])
    .filter((reference) =>
      (reference.tags ?? []).some((tag) =>
        ["patch", "vendor-advisory", "release-notes"].includes(tag.toLowerCase()),
      ),
    )
    .map((reference) => (reference.url ? githubFixReference(reference.url) : null))
    .filter((reference): reference is GithubFixReference => reference !== null);
  return {
    ...evidence,
    ...(namesFixedVersion(cna) ? { fixedVersionSource: recordUrl } : {}),
    id: expectedId,
    published,
    timelineFix,
    advisoryFix,
    githubReferences,
  };
}

export function daysToFix(published: string, fixDate: string): number | null {
  const start = Date.parse(published);
  const end = Date.parse(fixDate);
  if (!Number.isFinite(start) || !Number.isFinite(end)) return null;
  return Math.max(0, Math.floor((end - start) / 86_400_000));
}

export function makeCveOfficialRecord(
  parsed: ParsedCveOrg,
  fix: CveFixEvidence | null,
  kev: boolean,
  epss?: number,
): CveOfficialRecord {
  return {
    id: parsed.id,
    ...(parsed.fixedVersionSource ? { fixedVersionSource: parsed.fixedVersionSource } : {}),
    ...(parsed.releaseOn ? { releaseOn: parsed.releaseOn } : {}),
    ...(parsed.openOn ? { openOn: parsed.openOn } : {}),
    published: parsed.published,
    sourceUrl: `https://nvd.nist.gov/vuln/detail/${parsed.id}`,
    kev,
    fixDate: fix?.date ?? null,
    daysToFix: fix ? daysToFix(parsed.published, fix.date) : null,
    fixSource: fix?.source ?? null,
    fixSourceUrl: fix?.sourceUrl ?? null,
    ...(typeof epss === "number" ? { epss } : {}),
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
  filings?: {
    recent?: {
      accessionNumber?: string[];
      filingDate?: string[];
      form?: string[];
      items?: string[];
      primaryDocument?: string[];
    };
  };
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
    out.push({
      form,
      filedAt,
      sourceUrl: `https://www.sec.gov/Archives/edgar/data/${cik}/${acc.replace(/-/g, "")}/${doc}`,
    });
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
export type GithubRepoJson = {
  name?: string;
  fork?: boolean;
  archived?: boolean;
  pushed_at?: string;
  topics?: string[];
  html_url?: string;
  description?: string | null;
};
export type ParsedGithubRelease = { tag: string; publishedAt: string; url: string };

const MCP_TOPICS = new Set(["mcp", "mcp-server", "model-context-protocol", "modelcontextprotocol"]);
const OPENAPI_TOPICS = new Set(["openapi", "openapi-specification", "openapi3", "swagger"]);
const SDK_CLI_TOPICS = new Set([
  "sdk",
  "cli",
  "api-client",
  "client-library",
  "official-sdk",
  "sdk-python",
  "sdk-js",
  "sdk-ts",
  "sdk-go",
  "sdk-java",
  "sdk-ruby",
  "sdk-dotnet",
]);
const MCP_NAME_RE = /(?:^|[-_])mcp(?:$|[-_])|model[-_]?context[-_]?protocol/i;
const OPENAPI_NAME_RE = /(?:^|[-_])(?:openapi|api[-_]?spec|swagger)(?:$|[-_])/i;
const SDK_CLI_NAME_RE =
  /(?:^|[-_.])(?:sdk|cli|api[-_]?client|client[-_]?(?:sdk|lib|library|python|node|js|ts|typescript|go|golang|java|ruby|php|rust|dotnet|csharp|swift|kotlin|dart|elixir)|(?:python|node|nodejs|js|ts|typescript|go|golang|java|ruby|php|rust|dotnet|csharp|swift|kotlin|dart|elixir)[-_](?:sdk|cli|client|api))(?=$|[-_.])/i;
const SDK_LANG_SUFFIX_RE =
  /^[-_](?:python|py|node|nodejs|js|ts|typescript|go|golang|java|ruby|rb|php|rust|rs|dotnet|csharp|swift|kotlin|dart|elixir)$/i;
const SDK_CLI_DESCRIPTION_RE =
  /\b(?:official\s+)?(?:sdk|cli|command[- ]line|api\s+client|client\s+library)\b/i;

function verifiedGithubRepoUrl(org: string, repo: GithubRepoJson): string {
  if (typeof repo.html_url === "string") {
    try {
      const parsed = new URL(repo.html_url);
      if (
        parsed.protocol === "https:" &&
        (parsed.hostname === "github.com" || parsed.hostname === "www.github.com")
      ) {
        return parsed.href;
      }
    } catch {
      /* fall through to canonical URL */
    }
  }
  return `https://github.com/${encodeURIComponent(org)}/${encodeURIComponent(repo.name!)}`;
}

export function extractGithubAgenticSignals(
  org: string,
  repos: GithubRepoJson[],
): { mcpServerUrl?: string; openApiUrl?: string; sdkOrCliUrl?: string } {
  let mcpServerUrl: string | undefined;
  let openApiUrl: string | undefined;
  let sdkOrCliUrl: string | undefined;
  const orgLower = org.trim().toLowerCase();

  for (const repo of repos) {
    if (!repo.name || repo.fork || repo.archived) continue;
    const topics = (repo.topics ?? []).map((t) => t.trim().toLowerCase());
    if (!mcpServerUrl && (topics.some((t) => MCP_TOPICS.has(t)) || MCP_NAME_RE.test(repo.name))) {
      mcpServerUrl = verifiedGithubRepoUrl(org, repo);
    }
    if (
      !openApiUrl &&
      (topics.some((t) => OPENAPI_TOPICS.has(t)) || OPENAPI_NAME_RE.test(repo.name))
    ) {
      openApiUrl = verifiedGithubRepoUrl(org, repo);
    }
    if (!sdkOrCliUrl) {
      const nameLower = repo.name.trim().toLowerCase();
      const orgLangMatch =
        orgLower.length >= 2 &&
        nameLower.startsWith(orgLower) &&
        SDK_LANG_SUFFIX_RE.test(nameLower.slice(orgLower.length)) &&
        /^[a-z0-9-]+$/.test(nameLower);
      const descriptionMatch =
        !NON_PRODUCT_REPOS.test(repo.name) &&
        typeof repo.description === "string" &&
        SDK_CLI_DESCRIPTION_RE.test(repo.description);
      if (
        topics.some((t) => SDK_CLI_TOPICS.has(t)) ||
        SDK_CLI_NAME_RE.test(repo.name) ||
        orgLangMatch ||
        descriptionMatch
      ) {
        sdkOrCliUrl = verifiedGithubRepoUrl(org, repo);
      }
    }
    if (mcpServerUrl && openApiUrl && sdkOrCliUrl) break;
  }

  return {
    ...(mcpServerUrl ? { mcpServerUrl } : {}),
    ...(openApiUrl ? { openApiUrl } : {}),
    ...(sdkOrCliUrl ? { sdkOrCliUrl } : {}),
  };
}

export const GITHUB_ORG_OVERRIDES: Record<string, string> = {
  "abc.xyz": "google",
  "datadoghq.com": "DataDog",
  "thekrogerco.com": "kroger",
  "delltechnologies.com": "dell",
  "thewaltdisneycompany.com": "disney",
};

const NON_PRODUCT_REPOS = /^(?:\.github|docs?|website|blog|brand|community)$/i;

export function githubOrgCandidates(domain: string, name: string): string[] {
  const normalized = domain
    .trim()
    .toLowerCase()
    .replace(/^www\./, "")
    .replace(/\.$/, "");
  const override = GITHUB_ORG_OVERRIDES[normalized];
  const firstLabel = normalized.split(".")[0] ?? "";
  const compactName = name.toLowerCase().replace(/[^a-z0-9]/g, "");
  return [
    ...new Set([override, firstLabel, compactName].filter((v): v is string => Boolean(v))),
  ].slice(0, 2);
}

const normalizedDomain = (domain: string) => domain.trim().toLowerCase().replace(/\.$/, "");
const blogHost = (blog: unknown): string | null => {
  if (typeof blog !== "string" || !blog.trim()) return null;
  try {
    const value = blog.trim();
    const url = new URL(/^[a-z][a-z\d+.-]*:\/\//i.test(value) ? value : `https://${value}`);
    return url.protocol === "http:" || url.protocol === "https:"
      ? normalizedDomain(url.hostname)
      : null;
  } catch {
    return null;
  }
};

// A recognizable name is not enough: the org must prove its company domain via blog or email.
export function acceptsGithubOrg(org: GithubOrgJson, domain: string): boolean {
  if (org.type !== "Organization") return false;
  const companyDomain = normalizedDomain(domain);
  const host = blogHost(org.blog);
  const blogMatches =
    host === companyDomain || (host !== null && host.endsWith(`.${companyDomain}`));
  const emailDomain =
    typeof org.email === "string" ? normalizedDomain(org.email.split("@").pop() ?? "") : "";
  return blogMatches || (!!emailDomain && emailDomain === companyDomain);
}

export function selectGithubRepos(json: GithubRepoJson[], now: number): string[] {
  const active = json
    .filter((repo) => {
      if (!repo.name || repo.fork || repo.archived || !repo.pushed_at) return false;
      const pushed = Date.parse(repo.pushed_at);
      return (
        Number.isFinite(pushed) &&
        pushed <= now &&
        now - pushed <= CHANGELOG_WINDOW_DAYS * 86_400_000
      );
    })
    .sort((a, b) => Date.parse(b.pushed_at!) - Date.parse(a.pushed_at!));
  const product = active.filter((repo) => !NON_PRODUCT_REPOS.test(repo.name!));
  const chosen =
    product.length >= 5
      ? product
      : [...product, ...active.filter((repo) => NON_PRODUCT_REPOS.test(repo.name!))];
  return chosen.slice(0, 5).map((repo) => repo.name!);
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
    return Number.isFinite(point) && point >= 0 && point <= 0x10ffff
      ? String.fromCodePoint(point)
      : entity;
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
    if (
      parsedUrl.protocol !== "https:" ||
      (parsedUrl.hostname !== "github.com" && parsedUrl.hostname !== "www.github.com") ||
      seenLinks.has(url)
    )
      continue;
    seenLinks.add(url);
    const published = Date.parse(updated);
    if (
      !Number.isFinite(published) ||
      published > now ||
      now - published > CHANGELOG_WINDOW_DAYS * 86_400_000
    )
      continue;
    releases.push({ tag: decodeXml(title), publishedAt: new Date(published).toISOString(), url });
  }
  return releases.sort((a, b) => a.publishedAt.localeCompare(b.publishedAt));
}

export function emptyGithubRecords(org: string): GithubReleaseRecords {
  return {
    org,
    orgUrl: `https://github.com/${org}`,
    repos: [],
    dates: [],
    windowDays: CHANGELOG_WINDOW_DAYS,
  };
}
