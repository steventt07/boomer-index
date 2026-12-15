// Pure daily-hack parsers, company directory attribution, and freshness helpers. No network, no I/O.
import { AI_LABS, YC_COMPANIES } from "./cohorts";
import { NEWS_ALIASES, VENDOR_DOMAINS } from "./feeds";
import { FORTUNE_500 } from "./fortune500";
import { classifyIncident, isIncidentSubject } from "./incidents";
import { SEC_CIKS } from "./sec-ciks";

const DAY_MS = 86_400_000;
const DOMAIN_RE = /^(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,}$/;
const LEGAL_SUFFIX_RE =
  /,?\s+(?:incorporated|corporation|technologies|holdings|systems|company|limited|global|group|corp\.?|inc\.?|llc|l\.l\.c\.|ltd\.?|plc|p\.l\.c\.|co\.?)$/i;
const HACK_HEADLINE_RE =
  /\b(?:breach(?:ed|es)?|hack(?:ed|ers?|ing|s)?|ransomware|cyber[- ]?attack(?:s|ed)?|data\s+leak(?:ed|s)?|compromis(?:e|ed|es)|exfiltrat(?:ed|ion)|extortion|intrusion|data\s+stolen|stolen\s+(?:data|records|files|credentials|source\s+code|customer|employee))\b/i;
const PATCH_ONLY_RE =
  /\b(?:patches|fixes|warns\s+(?:of|about)|urges\s+(?:users|admins|customers)|releases?\s+(?:patch|update|fix|security\s+advisory)|discloses?\s+(?:zero[- ]day|flaw|bug|vulnerabilit))/i;
const EXPLICIT_VICTIM_BREACH_RE =
  /\b(?:suffers?|hit\s+by|confirms?\s+(?:a\s+)?(?:data\s+)?(?:breach|hack|ransomware|cyber[- ]?attack)|breached|hacked|ransomware\s+attack\s+on)\b/i;

const ACRONYM_VENDORS = new Set(["ibm", "sap", "amd", "hpe", "f5", "wso2", "at&t"]);

// Common English words that match company names in headlines even in Title Case.
// Multi-word forms ("Target Corporation", "Scale AI", "Discover Financial") remain matchable,
// while exact-domain HIBP and exact-CIK SEC EDGAR matching still attribute all of them accurately.
const AMBIGUOUS_SINGLE_WORDS = new Set([
  "ally",
  "american",
  "apex",
  "ball",
  "bench",
  "block",
  "boom",
  "box",
  "carrier",
  "central",
  "chase",
  "check",
  "chime",
  "citizens",
  "cloud",
  "core",
  "crown",
  "cursor",
  "discover",
  "dollar",
  "dominion",
  "eastern",
  "edge",
  "enterprise",
  "express",
  "first",
  "flex",
  "ford",
  "forge",
  "fortune",
  "fox",
  "frontier",
  "gap",
  "general",
  "genuine",
  "global",
  "graphic",
  "guardian",
  "host",
  "insight",
  "interactive",
  "iron",
  "knight",
  "land",
  "liberty",
  "linear",
  "link",
  "live",
  "marathon",
  "marsh",
  "master",
  "mercury",
  "mint",
  "modal",
  "modern",
  "moment",
  "monster",
  "mosaic",
  "mutual",
  "national",
  "next",
  "northern",
  "peak",
  "pilot",
  "pioneer",
  "post",
  "prime",
  "principal",
  "progressive",
  "pulse",
  "ramp",
  "relay",
  "rippling",
  "runway",
  "scale",
  "shift",
  "southern",
  "spark",
  "standard",
  "target",
  "toast",
  "travelers",
  "united",
  "universal",
  "vanguard",
  "visa",
  "wave",
  "western",
  "wise",
  "writer",
]);

export type HackFeedOrigin =
  | "hibp"
  | "sec_8k"
  | "rss:bleepingcomputer"
  | "rss:thehackernews"
  | "rss:krebs"
  | "rss:securityweek"
  | "rss:databreaches"
  | "news"
  | "cisa";

export type CompanyDirectoryEntry = { domain: string; companyName: string };

export type CompanyAlias = {
  alias: string;
  domain: string;
  companyName: string;
  requireExactCase: boolean;
  requireLeadingUpper: boolean;
};

export type CompanyDirectory = {
  aliases: CompanyAlias[];
  byDomain: Map<string, string>;
  byNormalizedName: Map<string, CompanyDirectoryEntry>;
};

export type HibpBreachRecord = {
  name: string;
  title: string;
  domain: string;
  breachDate: string;
  addedDate: string;
  pwnCount: number;
  dataClasses: string[];
  sourceUrl: string;
};

export type DailyHackItem = {
  companyName: string;
  domain: string | null;
  headline: string;
  publishedOn: string;
  breachDate?: string;
  sourceUrl: string;
  origin: Exclude<HackFeedOrigin, "cisa">;
};

export type PendingBreachAlert = {
  headline: string;
  date: string;
  sourceUrl: string;
  sourceLabel: string;
};

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

export function normalizeDomain(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const host = raw
    .trim()
    .toLowerCase()
    .replace(/^[a-z][a-z0-9+.-]*:\/\//, "")
    .replace(/^www\./, "")
    .split(/[/?#]/)[0]
    ?.replace(/:\d+$/, "")
    .replace(/\.+$/, "");
  return host && DOMAIN_RE.test(host) ? host : null;
}

export function normalizeCompanyName(raw: string): string {
  let cleaned = raw
    .replace(/\(\s*CIK\b[^)]*\)/gi, " ")
    .replace(/\([A-Z0-9.,\s-]{1,12}\)\s*$/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  while (LEGAL_SUFFIX_RE.test(cleaned)) {
    const stripped = cleaned.replace(LEGAL_SUFFIX_RE, "").trim();
    if (!stripped || stripped === cleaned) break;
    cleaned = stripped;
  }
  return cleaned
    .toLowerCase()
    .replace(/[^a-z0-9&]+/g, " ")
    .trim();
}

const DOMAIN_BY_CIK = (() => {
  const map = new Map<number, string>();
  for (const [domain, cik] of Object.entries(SEC_CIKS)) {
    if (!map.has(cik)) map.set(cik, domain);
  }
  return map;
})();

export function buildCompanyDirectory(
  extraCompanies: readonly { domain: string; name?: string | null }[] = [],
  recentVendors: readonly string[] = [],
): CompanyDirectory {
  const byDomain = new Map<string, string>();
  const byNormalizedName = new Map<string, CompanyDirectoryEntry>();
  const aliasMap = new Map<string, CompanyAlias>();

  const registerNameVariants = (
    rawAlias: string,
    domain: string,
    displayName: string,
    allowAcronym = true,
  ) => {
    const trimmed = rawAlias.trim();
    if (trimmed.length < 2) return;
    const isSingle = !/\s/.test(trimmed);
    const lower = trimmed.toLowerCase();
    const isAllCaps =
      allowAcronym &&
      trimmed === trimmed.toUpperCase() &&
      /[A-Z]/.test(trimmed) &&
      trimmed.length <= 5;

    if (isSingle) {
      if (AMBIGUOUS_SINGLE_WORDS.has(lower)) return;
      if (trimmed.length < 3 && !isAllCaps && trimmed !== "F5") return;
    }

    const key = `${domain}|${lower}`;
    if (!aliasMap.has(key)) {
      aliasMap.set(key, {
        alias: trimmed,
        domain,
        companyName: displayName,
        requireExactCase: isAllCaps || trimmed === "F5",
        requireLeadingUpper: isSingle && !isAllCaps && trimmed !== "F5",
      });
    }
  };

  const addEntry = (domainRaw: string, rawName: string, fromLowercaseVendor = false) => {
    const domain = normalizeDomain(domainRaw);
    const cleanName = rawName.trim();
    if (!domain || !cleanName) return;

    const existingDisplay = byDomain.get(domain);
    const displayName = existingDisplay ?? cleanName;
    if (!existingDisplay) byDomain.set(domain, displayName);

    const norm = normalizeCompanyName(cleanName);
    if (norm && !byNormalizedName.has(norm)) {
      byNormalizedName.set(norm, { domain, companyName: displayName });
    }

    if (fromLowercaseVendor) {
      const lower = cleanName.toLowerCase();
      if (ACRONYM_VENDORS.has(lower)) {
        registerNameVariants(cleanName.toUpperCase(), domain, displayName, true);
        return;
      }
      registerNameVariants(cleanName, domain, displayName, false);
      return;
    }

    registerNameVariants(cleanName, domain, displayName, true);
    let stripped = cleanName;
    while (LEGAL_SUFFIX_RE.test(stripped)) {
      const next = stripped.replace(LEGAL_SUFFIX_RE, "").trim();
      if (!next || next === stripped) break;
      stripped = next;
    }
    if (stripped !== cleanName && stripped.length >= 4) {
      registerNameVariants(stripped, domain, displayName, true);
    }
  };

  for (const row of FORTUNE_500) addEntry(row.domain, row.company);
  for (const row of [...AI_LABS, ...YC_COMPANIES]) addEntry(row.domain, row.company);
  for (const row of extraCompanies) {
    if (row.name && row.name.trim()) addEntry(row.domain, row.name);
  }
  for (const [vendorKey, domain] of Object.entries(VENDOR_DOMAINS)) {
    const existing = byDomain.get(domain);
    if (existing) {
      addEntry(domain, vendorKey, true);
    } else {
      const display =
        vendorKey === "jetbrains"
          ? "JetBrains"
          : ACRONYM_VENDORS.has(vendorKey)
            ? vendorKey.toUpperCase()
            : vendorKey.replace(/\b[a-z]/g, (ch) => ch.toUpperCase());
      addEntry(domain, display, false);
    }
  }
  for (const [alias, vendor] of Object.entries(NEWS_ALIASES)) {
    const domain = VENDOR_DOMAINS[vendor.toLowerCase()];
    if (domain) addEntry(domain, alias, !ACRONYM_VENDORS.has(alias.toLowerCase()));
  }
  for (const vendor of recentVendors) {
    const domain = VENDOR_DOMAINS[vendor.trim().toLowerCase()];
    if (domain) addEntry(domain, vendor);
  }

  const aliases = [...aliasMap.values()].sort(
    (a, b) => b.alias.length - a.alias.length || a.domain.localeCompare(b.domain),
  );
  return { aliases, byDomain, byNormalizedName };
}

export function isConfirmedHackHeadline(title: string): boolean {
  if (typeof title !== "string" || !title.trim()) return false;
  if (!HACK_HEADLINE_RE.test(title)) return false;
  if (classifyIncident(title) !== "security") return false;
  if (PATCH_ONLY_RE.test(title) && !EXPLICIT_VICTIM_BREACH_RE.test(title)) return false;
  return true;
}

export function matchDirectoryCompany(
  text: string,
  directory: CompanyDirectory,
  requireIncidentSubject = false,
): CompanyDirectoryEntry | null {
  for (const entry of directory.aliases) {
    const re = new RegExp(
      `(^|[^A-Za-z0-9&])(${escapeRegExp(entry.alias)})(?=$|[^A-Za-z0-9&])`,
      "i",
    );
    const match = re.exec(text);
    if (!match?.[2]) continue;
    const token = match[2];
    if (entry.requireExactCase && token !== entry.alias) continue;
    if (entry.requireLeadingUpper && !/^[A-Z]/.test(token)) continue;
    if (requireIncidentSubject && !isIncidentSubject(text, entry.alias)) continue;
    return { domain: entry.domain, companyName: entry.companyName };
  }
  return null;
}

export function resolveDailyHackCompany(
  title: string,
  directory: CompanyDirectory,
): CompanyDirectoryEntry | null {
  if (!isConfirmedHackHeadline(title)) return null;
  return matchDirectoryCompany(title, directory, true);
}

function formatPwnCount(count: number): string {
  if (!Number.isFinite(count) || count <= 0) return "";
  if (count >= 1_000_000_000)
    return `${(count / 1_000_000_000).toFixed(1).replace(/\.0$/, "")}B accounts`;
  if (count >= 1_000_000) return `${(count / 1_000_000).toFixed(1).replace(/\.0$/, "")}M accounts`;
  if (count >= 1_000) return `${(count / 1_000).toFixed(1).replace(/\.0$/, "")}K accounts`;
  return `${count} accounts`;
}

export function formatHibpHeadline(
  record: Pick<HibpBreachRecord, "pwnCount" | "breachDate" | "dataClasses">,
): string {
  const details: string[] = [];
  const count = formatPwnCount(record.pwnCount);
  if (count) details.push(`${count} exposed`);
  if (record.breachDate) details.push(`breached ${record.breachDate}`);
  if (record.dataClasses.length) details.push(record.dataClasses.slice(0, 3).join(", "));
  return details.length ? `Verified data breach (${details.join("; ")})` : "Verified data breach";
}

export function extractHibpBreachDate(headline: string): string | null {
  const match = /\bbreached\s+(\d{4}-\d{2}-\d{2})\b/i.exec(headline);
  return match?.[1] ?? null;
}

export function parseHibpBreaches(
  raw: unknown,
  now: number,
  options: { breachWindowYears?: number; addedWindowDays?: number } = {},
): HibpBreachRecord[] {
  if (!Array.isArray(raw)) return [];
  const breachWindowYears = options.breachWindowYears ?? 5;
  const breachCutoffMs = now - breachWindowYears * 365 * DAY_MS;
  const addedCutoffMs =
    typeof options.addedWindowDays === "number" ? now - options.addedWindowDays * DAY_MS : null;

  const out: HibpBreachRecord[] = [];
  for (const item of raw) {
    if (!item || typeof item !== "object") continue;
    const b = item as Record<string, unknown>;
    if (
      b["IsVerified"] !== true ||
      b["IsFabricated"] === true ||
      b["IsSpamList"] === true ||
      b["IsMalware"] === true ||
      b["IsStealerLog"] === true ||
      b["IsRetired"] === true
    ) {
      continue;
    }
    const name = typeof b["Name"] === "string" ? b["Name"].trim() : "";
    const title = typeof b["Title"] === "string" && b["Title"].trim() ? b["Title"].trim() : name;
    const domain = normalizeDomain(b["Domain"]);
    const breachDate =
      typeof b["BreachDate"] === "string" ? b["BreachDate"].trim().slice(0, 10) : "";
    const addedDateRaw = typeof b["AddedDate"] === "string" ? b["AddedDate"].trim() : "";
    if (!name || !domain || !/^\d{4}-\d{2}-\d{2}$/.test(breachDate)) continue;

    const breachTs = Date.parse(`${breachDate}T00:00:00Z`);
    if (!Number.isFinite(breachTs) || breachTs < breachCutoffMs || breachTs > now + DAY_MS)
      continue;

    const addedTs = Date.parse(addedDateRaw);
    const addedDate = Number.isFinite(addedTs)
      ? new Date(addedTs).toISOString().slice(0, 10)
      : breachDate;
    if (addedCutoffMs !== null) {
      if (!Number.isFinite(addedTs) || addedTs < addedCutoffMs || addedTs > now + DAY_MS) continue;
    }

    const pwnCount =
      typeof b["PwnCount"] === "number" && Number.isFinite(b["PwnCount"]) ? b["PwnCount"] : 0;
    const dataClasses = Array.isArray(b["DataClasses"])
      ? b["DataClasses"]
          .filter((c): c is string => typeof c === "string" && c.trim().length > 0)
          .slice(0, 5)
      : [];

    out.push({
      name,
      title,
      domain,
      breachDate,
      addedDate,
      pwnCount,
      dataClasses,
      sourceUrl: `https://haveibeenpwned.com/PwnedWebsites#${encodeURIComponent(name)}`,
    });
  }

  return out.sort(
    (a, b) => b.addedDate.localeCompare(a.addedDate) || b.breachDate.localeCompare(a.breachDate),
  );
}

function cleanSecEntityName(raw: string): string {
  return raw
    .replace(/\(\s*CIK\b[^)]*\)/gi, " ")
    .replace(/\([A-Z0-9.,\s-]{1,12}\)\s*$/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function parseSecDailyFilings(
  payload: unknown,
  directory: CompanyDirectory,
  now: number,
  windowDays = 90,
): DailyHackItem[] {
  if (!payload || typeof payload !== "object") return [];
  const hitsObj = (payload as { hits?: { hits?: unknown } }).hits;
  const hits = Array.isArray(hitsObj?.hits) ? hitsObj.hits : [];
  const cutoffMs = now - windowDays * DAY_MS;

  const items: DailyHackItem[] = [];
  const seenUrls = new Set<string>();
  for (const hit of hits) {
    if (!hit || typeof hit !== "object") continue;
    const record = hit as { _id?: unknown; _source?: unknown };
    const source =
      record._source && typeof record._source === "object"
        ? (record._source as Record<string, unknown>)
        : null;
    if (!source) continue;

    if (source["form"] !== "8-K") continue;
    const filingItems = Array.isArray(source["items"]) ? source["items"] : [];
    if (!filingItems.includes("1.05")) continue;

    const fileDate =
      typeof source["file_date"] === "string" ? source["file_date"].trim().slice(0, 10) : "";
    const fileTs = Date.parse(`${fileDate}T00:00:00Z`);
    if (
      !/^\d{4}-\d{2}-\d{2}$/.test(fileDate) ||
      !Number.isFinite(fileTs) ||
      fileTs < cutoffMs ||
      fileTs > now + DAY_MS
    ) {
      continue;
    }

    const ciks = Array.isArray(source["ciks"]) ? source["ciks"] : [];
    const cikNum = Number(String(ciks[0] ?? "").replace(/^0+/, "") || "0");
    const adsh = typeof source["adsh"] === "string" ? source["adsh"].trim() : "";
    const rawId = typeof record._id === "string" ? record._id : "";
    const primaryDoc = rawId.includes(":") ? rawId.split(":").slice(1).join(":").trim() : "";
    if (!Number.isInteger(cikNum) || cikNum <= 0 || !adsh || !primaryDoc) continue;

    const sourceUrl = `https://www.sec.gov/Archives/edgar/data/${cikNum}/${adsh.replace(/-/g, "")}/${primaryDoc}`;
    if (seenUrls.has(sourceUrl)) continue;
    seenUrls.add(sourceUrl);

    const cikDomain = DOMAIN_BY_CIK.get(cikNum) ?? null;
    const displayNames = Array.isArray(source["display_names"]) ? source["display_names"] : [];
    const rawDisplay =
      typeof displayNames[0] === "string" ? cleanSecEntityName(displayNames[0]) : "";
    const nameMatch = rawDisplay
      ? directory.byNormalizedName.get(normalizeCompanyName(rawDisplay))
      : undefined;

    const domain = cikDomain ?? nameMatch?.domain ?? null;
    const companyName =
      (domain ? directory.byDomain.get(domain) : undefined) ??
      nameMatch?.companyName ??
      (rawDisplay || `SEC CIK ${cikNum}`);

    items.push({
      companyName,
      domain,
      headline: "SEC Form 8-K (Item 1.05): Material cybersecurity incident disclosed",
      publishedOn: fileDate,
      sourceUrl,
      origin: "sec_8k",
    });
  }

  return items.sort((a, b) => b.publishedOn.localeCompare(a.publishedOn));
}

export function decodeXml(value: string): string {
  const withoutCdata = value.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1");
  return withoutCdata
    .replace(/&(#x[\da-f]+|#\d+|amp|lt|gt|quot|apos|nbsp);/gi, (entity, code: string) => {
      const lower = code.toLowerCase();
      if (lower === "amp") return "&";
      if (lower === "lt") return "<";
      if (lower === "gt") return ">";
      if (lower === "quot") return '"';
      if (lower === "apos") return "'";
      if (lower === "nbsp") return " ";
      const radix = lower.startsWith("#x") ? 16 : 10;
      const point = Number.parseInt(lower.slice(radix === 16 ? 2 : 1), radix);
      return Number.isFinite(point) && point > 0 && point <= 0x10ffff
        ? String.fromCodePoint(point)
        : entity;
    })
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function readAttr(tag: string, name: string): string | null {
  const re = new RegExp(`\\b${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, "i");
  const match = re.exec(tag);
  const raw = match?.[1] ?? match?.[2] ?? match?.[3];
  return raw ? decodeXml(raw) : null;
}

function isValidHttpUrl(value: string): boolean {
  try {
    const parsed = new URL(value.trim());
    return (
      (parsed.protocol === "https:" || parsed.protocol === "http:") &&
      DOMAIN_RE.test(parsed.hostname)
    );
  } catch {
    return false;
  }
}

export function parseSecurityRssFeed(
  xml: string,
  origin: Extract<
    HackFeedOrigin,
    | "rss:bleepingcomputer"
    | "rss:thehackernews"
    | "rss:krebs"
    | "rss:securityweek"
    | "rss:databreaches"
  >,
  directory: CompanyDirectory,
  now: number,
  windowDays = 30,
): DailyHackItem[] {
  const items: DailyHackItem[] = [];
  const seenUrls = new Set<string>();
  const cutoffMs = now - windowDays * DAY_MS;

  const pushEntry = (
    titleRaw: string | undefined,
    dateRaw: string | undefined,
    linkRaw: string | undefined | null,
  ) => {
    const title = titleRaw ? decodeXml(titleRaw) : "";
    const dateValue = dateRaw ? decodeXml(dateRaw) : "";
    const link = linkRaw ? decodeXml(linkRaw).trim() : "";
    if (!title || !dateValue || !link || !isValidHttpUrl(link) || seenUrls.has(link)) return;
    const ts = Date.parse(dateValue);
    if (!Number.isFinite(ts) || ts < cutoffMs || ts > now + DAY_MS) return;

    const attribution = resolveDailyHackCompany(title, directory);
    if (!attribution) return;

    seenUrls.add(link);
    items.push({
      companyName: attribution.companyName,
      domain: attribution.domain,
      headline: title,
      publishedOn: new Date(ts).toISOString().slice(0, 10),
      sourceUrl: link,
      origin,
    });
  };

  for (const match of xml.matchAll(/<item\b[^>]*>([\s\S]*?)<\/item\s*>/gi)) {
    const body = match[1] ?? "";
    const title = body.match(/<title\b[^>]*>([\s\S]*?)<\/title\s*>/i)?.[1];
    const date =
      body.match(/<pubDate\b[^>]*>([\s\S]*?)<\/pubDate\s*>/i)?.[1] ??
      body.match(/<dc:date\b[^>]*>([\s\S]*?)<\/dc:date\s*>/i)?.[1];
    const link = body.match(/<link\b[^>]*>([\s\S]*?)<\/link\s*>/i)?.[1];
    pushEntry(title, date, link);
  }

  for (const match of xml.matchAll(/<entry\b[^>]*>([\s\S]*?)<\/entry\s*>/gi)) {
    const body = match[1] ?? "";
    const title = body.match(/<title\b[^>]*>([\s\S]*?)<\/title\s*>/i)?.[1];
    const date =
      body.match(/<published\b[^>]*>([\s\S]*?)<\/published\s*>/i)?.[1] ??
      body.match(/<updated\b[^>]*>([\s\S]*?)<\/updated\s*>/i)?.[1];
    const linkTags = [...body.matchAll(/<link\b[^>]*>/gi)].map((m) => m[0]);
    const preferredLink =
      linkTags.find((tag) => /\balternate\b/i.test(readAttr(tag, "rel") ?? "")) ?? linkTags[0];
    const href = preferredLink ? readAttr(preferredLink, "href") : null;
    pushEntry(title, date, href);
  }

  return items.sort((a, b) => b.publishedOn.localeCompare(a.publishedOn));
}

export function feedOriginLabel(
  product: string | null | undefined,
  cveId: string | null | undefined,
  sourceUrl = "",
): { label: string; kind: "hack" | "cve" } {
  const url = sourceUrl.toLowerCase();
  if (cveId) {
    if (url.includes("radar.cloudflare.com/zero-wire")) {
      return { label: "Cloudflare Zero Wire", kind: "cve" };
    }
    if (url.includes("cve.now/")) {
      return { label: "cve.now", kind: "cve" };
    }
    return { label: "CISA KEV", kind: "cve" };
  }
  if (product === "hibp" || url.includes("haveibeenpwned.com")) {
    return { label: "HIBP Verified", kind: "hack" };
  }
  if (product === "sec_8k" || url.includes("sec.gov")) {
    return { label: "SEC 8-K", kind: "hack" };
  }
  if (product === "rss:bleepingcomputer") return { label: "BleepingComputer", kind: "hack" };
  if (product === "rss:thehackernews") return { label: "The Hacker News", kind: "hack" };
  if (product === "rss:krebs") return { label: "Krebs on Security", kind: "hack" };
  if (product === "rss:securityweek") return { label: "SecurityWeek", kind: "hack" };
  if (product === "rss:databreaches") return { label: "DataBreaches", kind: "hack" };
  return { label: "Public news", kind: "hack" };
}

type FeedEvidence = Pick<
  import("./feeds").StoredFeedItem,
  "source_url" | "published_on" | "headline" | "product"
>;
// Feed updated_at changes on every poll. Only a new source or a content revision counts.
export function reportRevision(row: FeedEvidence) {
  return JSON.stringify([
    row.source_url,
    row.published_on,
    row.product ?? null,
    row.headline.trim(),
  ]);
}
export function isHackNewerThanLookup(
  row: FeedEvidence,
  scoredAt: string | null | undefined,
  seen: readonly string[] | null | undefined,
): boolean {
  if (!scoredAt) return true;
  if (seen?.includes(reportRevision(row))) return false;
  if (seen?.some((key) => key.startsWith("[" + JSON.stringify(row.source_url) + ","))) return true;
  return row.published_on >= scoredAt.slice(0, 10);
}
