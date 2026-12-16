// Pure vendor security-advisory schema, parser, date matcher, and merge helpers. Browser-safe, no I/O.
import { canonicalSourceUrl } from "./canonical-url";
import { isDatedFixRecord, type CveOfficialRecord, type Research } from "./scoring";
import {
  advisoryIndexTier,
  isAdvisoryLeafUrl,
  isDedicatedAdvisoryIndexUrl,
  isSameSiteHttpsUrl,
  looksLikeAdvisoryPageUrl,
} from "./site-discovery";
import { parseStrictDay } from "./strict-date";

export const VENDOR_ADVISORY_MAX_ENTRIES = 25;
export const VENDOR_ADVISORY_MAX_CVES = 25;
export const VENDOR_ADVISORY_WINDOW_DAYS = 3 * 365;
export const MAX_VENDOR_PAGE_SCRAPES = 2;

const DAY = 86_400_000;
const CVE_ID_RE = /^CVE-\d{4}-\d{4,}$/i;

export const VENDOR_ADVISORIES_INSTRUCTIONS =
  "List every security advisory on this page. Use only facts stated on the page. Dates exactly as written; null when not stated.";

export const VENDOR_ADVISORIES_JSON_SCHEMA = {
  type: "object",
  properties: {
    advisories: {
      type: "array",
      items: {
        type: "object",
        properties: {
          cve_ids: {
            type: "array",
            items: { type: "string" },
          },
          title: { type: "string" },
          published_date: { type: ["string", "null"] },
          fixed_date: { type: ["string", "null"] },
          fixed_version: { type: ["string", "null"] },
          url: { type: ["string", "null"] },
        },
        required: ["cve_ids", "title", "published_date", "fixed_date", "fixed_version", "url"],
      },
    },
  },
  required: ["advisories"],
} as const;

export const PATCH_RELEASE_INSTRUCTIONS =
  "Extract this page's own release or publication date and every CVE ID explicitly listed as fixed or addressed on this page. Use only facts stated on the page. Dates exactly as written; null if not stated.";

export const PATCH_RELEASE_JSON_SCHEMA = {
  type: "object",
  properties: {
    release_date: { type: ["string", "null"] },
    published_date: { type: ["string", "null"] },
    title: { type: ["string", "null"] },
    cve_ids: {
      type: "array",
      items: { type: "string" },
    },
  },
  required: ["release_date", "published_date", "title", "cve_ids"],
} as const;

export type VendorAdvisoryEntry = {
  cveIds: string[];
  title: string;
  fixDate: string;
  fixedVersion: string | null;
  url: string;
};

export type VendorAdvisorySummary = {
  pageUrl: string;
  advisoriesRead: number;
  datedFixes: number;
};

/**
 * Parses an explicit full calendar date via `parseStrictDay`, rejecting placeholders, partial,
 * impossible, and future dates so dates are never invented.
 */
export function parseAdvisoryDate(raw: unknown, now = Date.now()): string | null {
  const day = parseStrictDay(raw, now);
  return day ? `${day}T00:00:00.000Z` : null;
}

type DerivedParentCandidate = {
  url: string;
  tier: number;
  segments: number;
  sharedCount: number;
};

function deriveAdvisoryParentCandidates(
  sourceUrls: readonly (string | null | undefined)[] | null | undefined,
  companyDomain: string,
): DerivedParentCandidate[] {
  if (!sourceUrls?.length) return [];

  const byOrigin = new Map<string, Map<string, { cleanUrl: string; segments: string[] }>>();
  for (const raw of sourceUrls) {
    const clean = isSameSiteHttpsUrl(raw, companyDomain);
    if (!clean || !looksLikeAdvisoryPageUrl(clean, companyDomain)) continue;
    let parsed: URL;
    try {
      parsed = new URL(clean);
    } catch {
      continue;
    }
    const segments = parsed.pathname.split("/").filter(Boolean);
    const key = segments.join("/").toLowerCase();
    let originGroup = byOrigin.get(parsed.origin);
    if (!originGroup) {
      originGroup = new Map();
      byOrigin.set(parsed.origin, originGroup);
    }
    if (!originGroup.has(key)) {
      originGroup.set(key, { cleanUrl: clean, segments });
    }
  }

  const candidatesByKey = new Map<string, DerivedParentCandidate>();
  const addCandidate = (rawUrl: string, sharedCount: number) => {
    const clean = isSameSiteHttpsUrl(rawUrl, companyDomain);
    if (!clean || isAdvisoryLeafUrl(clean)) return;
    const tier = advisoryIndexTier(clean, companyDomain);
    if (tier === null) return;
    const dedupeKey = clean.replace(/\/$/, "");
    let segCount = 0;
    try {
      segCount = new URL(clean).pathname.split("/").filter(Boolean).length;
    } catch {
      segCount = 0;
    }
    const prev = candidatesByKey.get(dedupeKey);
    if (!prev) {
      candidatesByKey.set(dedupeKey, { url: clean, tier, segments: segCount, sharedCount });
      return;
    }
    const mergedCount = Math.max(prev.sharedCount, sharedCount);
    const preferredUrl = clean.endsWith("/") && !prev.url.endsWith("/") ? clean : prev.url;
    candidatesByKey.set(dedupeKey, {
      ...prev,
      url: preferredUrl,
      sharedCount: mergedCount,
    });
  };

  for (const [origin, entriesMap] of byOrigin) {
    const entries = [...entriesMap.values()];
    const parentCounts = new Map<string, { url: string; count: number }>();
    for (const entry of entries) {
      if (entry.segments.length >= 2) {
        const parentUrl = `${origin}/${entry.segments.slice(0, -1).join("/")}/`;
        if (!isAdvisoryLeafUrl(parentUrl) && advisoryIndexTier(parentUrl, companyDomain) !== null) {
          const parentKey = parentUrl.toLowerCase();
          const current = parentCounts.get(parentKey);
          parentCounts.set(parentKey, {
            url: current?.url ?? parentUrl,
            count: (current?.count ?? 0) + 1,
          });
        }
      }
    }

    let addedCommonPrefix = false;
    if (entries.length >= 2) {
      const first = entries[0]!.segments;
      let commonLen = first.length;
      for (const entry of entries.slice(1)) {
        commonLen = Math.min(commonLen, entry.segments.length);
        let idx = 0;
        while (
          idx < commonLen &&
          first[idx]!.toLowerCase() === entry.segments[idx]!.toLowerCase()
        ) {
          idx += 1;
        }
        commonLen = idx;
      }
      const prefix = first.slice(0, commonLen);
      const commonUrl = prefix.length ? `${origin}/${prefix.join("/")}/` : `${origin}/`;
      if (!isAdvisoryLeafUrl(commonUrl) && advisoryIndexTier(commonUrl, companyDomain) !== null) {
        addCandidate(commonUrl, entries.length);
        addedCommonPrefix = true;
      }
    }

    for (const { url, count } of parentCounts.values()) {
      addCandidate(url, count);
    }

    if (!addedCommonPrefix && parentCounts.size === 0 && entries.length === 1) {
      const single = entries[0]!;
      addCandidate(single.cleanUrl, 1);
    } else if (!addedCommonPrefix && parentCounts.size === 0) {
      for (const entry of entries) addCandidate(entry.cleanUrl, 1);
    }
  }

  return [...candidatesByKey.values()].sort(
    (a, b) =>
      Number(b.sharedCount >= 2) - Number(a.sharedCount >= 2) ||
      b.sharedCount - a.sharedCount ||
      a.tier - b.tier ||
      a.segments - b.segments ||
      a.url.length - b.url.length ||
      a.url.localeCompare(b.url),
  );
}

/**
 * Derives candidate vendor advisory index pages from real same-site vulnerability source URLs
 * (e.g. common parent path `/security-advisories/`). Never invents unlinked paths or returns leaf pages.
 */
export function deriveAdvisoryParentsFromSources(
  sourceUrls: readonly (string | null | undefined)[] | null | undefined,
  companyDomain: string,
): string[] {
  return deriveAdvisoryParentCandidates(sourceUrls, companyDomain).map((item) => item.url);
}

/**
 * Chooses non-leaf candidate vendor advisory index pages, prioritizing shared parent index paths
 * derived from `research.vulnerabilities[].source` URLs, followed by site-map discovery URLs and
 * dedicated advisory `trust_page_url`.
 */
export function selectAdvisoryCandidates(
  discoveryUrls: readonly string[] | null | undefined,
  trustPageUrl: string | null | undefined,
  companyDomain: string,
  vulnerabilitySourceUrls?: readonly (string | null | undefined)[] | null,
): string[] {
  const seen = new Set<string>();
  const out: Array<{ url: string; priorityGroup: number; tier: number; order: number }> = [];
  const addIfCandidate = (rawUrl: unknown, tier: number | null, priorityGroup: number) => {
    if (tier === null) return;
    const clean = isSameSiteHttpsUrl(rawUrl, companyDomain);
    if (!clean || isAdvisoryLeafUrl(clean)) return;
    const dedupeKey = clean.replace(/\/$/, "");
    if (seen.has(dedupeKey)) return;
    seen.add(dedupeKey);
    out.push({ url: clean, priorityGroup, tier, order: out.length });
  };

  const derivedParents = deriveAdvisoryParentCandidates(vulnerabilitySourceUrls, companyDomain);
  for (const parent of derivedParents) {
    if (parent.sharedCount >= 2) {
      addIfCandidate(parent.url, parent.tier, 0);
    }
  }
  for (const url of discoveryUrls ?? []) {
    addIfCandidate(url, advisoryIndexTier(url, companyDomain), 1);
  }
  for (const parent of derivedParents) {
    if (parent.sharedCount < 2) {
      addIfCandidate(parent.url, parent.tier, 1);
    }
  }
  if (trustPageUrl && isDedicatedAdvisoryIndexUrl(trustPageUrl, companyDomain)) {
    addIfCandidate(trustPageUrl, advisoryIndexTier(trustPageUrl, companyDomain), 1);
  }
  return out
    .sort((a, b) => a.priorityGroup - b.priorityGroup || a.tier - b.tier || a.order - b.order)
    .map((item) => item.url);
}

const PATCH_STATIC_EXT_RE = /\.(?:png|jpe?g|gif|svg|ico|webp|css|js|mjs|cjs|pdf|zip|gz|xml|json)$/i;

/**
 * Selects same-site HTTPS research vulnerability source URLs for recent CVEs lacking a counting
 * dated fix record, ordered as fallback patch-release scrape candidates.
 */
export function selectPatchReleaseCandidates(
  vulns: Research["vulnerabilities"] | null | undefined,
  officialCves: readonly CveOfficialRecord[],
  companyDomain: string,
  now: number,
  excludeUrls: readonly (string | null | undefined)[] = [],
): string[] {
  if (!vulns?.length) return [];
  const datedIds = new Set<string>();
  for (const cve of officialCves) {
    if (isDatedFixRecord(cve, { now })) {
      datedIds.add(cve.id.trim().toUpperCase());
    }
  }
  const excluded = new Set<string>();
  for (const u of excludeUrls) {
    if (typeof u === "string" && u.trim()) excluded.add(canonicalSourceUrl(u));
  }

  const minYear = new Date(now).getUTCFullYear() - 3;
  const seen = new Set<string>();
  const candidates: string[] = [];
  for (const v of vulns) {
    if (!v || typeof v.id !== "string" || typeof v.source !== "string") continue;
    const match = /\b(CVE-(\d{4})-\d{4,})\b/i.exec(v.id);
    if (!match) continue;
    const id = match[1]!.toUpperCase();
    const year = Number(match[2]);
    if (!Number.isFinite(year) || year < minYear) continue;
    if (datedIds.has(id)) continue;

    const cleanUrl = isSameSiteHttpsUrl(v.source, companyDomain);
    if (!cleanUrl) continue;
    try {
      const parsed = new URL(cleanUrl);
      if (parsed.pathname === "/" || parsed.pathname === "") continue;
      if (PATCH_STATIC_EXT_RE.test(parsed.pathname)) continue;
    } catch {
      continue;
    }
    const key = canonicalSourceUrl(cleanUrl);
    if (!key || excluded.has(key) || seen.has(key)) continue;
    seen.add(key);
    candidates.push(cleanUrl);
  }
  return candidates;
}

/**
 * Parses a scraped vendor patch-release page into a dated entry listing every CVE named on that
 * page using only the page's stated release or publication date. Never invents a date.
 */
export function parsePatchReleasePage(
  data: unknown,
  pageUrl: string,
  companyDomain: string,
  now: number,
): VendorAdvisoryEntry[] {
  const cleanPageUrl = isSameSiteHttpsUrl(pageUrl, companyDomain);
  if (!cleanPageUrl || !data || typeof data !== "object" || Array.isArray(data)) return [];
  const row = data as Record<string, unknown>;

  const fixDate =
    parseAdvisoryDate(row["release_date"], now) ?? parseAdvisoryDate(row["published_date"], now);
  if (!fixDate) return [];
  const fixTs = Date.parse(fixDate);
  if (!Number.isFinite(fixTs) || fixTs > now || now - fixTs > VENDOR_ADVISORY_WINDOW_DAYS * DAY) {
    return [];
  }

  const rawCves = row["cve_ids"];
  if (!Array.isArray(rawCves)) return [];
  const cveIds: string[] = [];
  const seenCves = new Set<string>();
  for (const rawCve of rawCves) {
    if (typeof rawCve !== "string") continue;
    const normalized = rawCve.trim().toUpperCase();
    if (!CVE_ID_RE.test(normalized) || seenCves.has(normalized)) continue;
    seenCves.add(normalized);
    cveIds.push(normalized);
  }
  if (!cveIds.length) return [];

  const title = typeof row["title"] === "string" ? row["title"].trim() : "";
  return [{ cveIds, title, fixDate, fixedVersion: null, url: cleanPageUrl }];
}

function resolveEntryUrl(rawUrl: unknown, cleanPageUrl: string, companyDomain: string): string {
  if (typeof rawUrl !== "string") return cleanPageUrl;
  const trimmed = rawUrl.trim();
  if (!trimmed) return cleanPageUrl;
  if (trimmed.startsWith("/")) {
    try {
      const resolved = new URL(trimmed, cleanPageUrl).href;
      return isSameSiteHttpsUrl(resolved, companyDomain) ?? cleanPageUrl;
    } catch {
      return cleanPageUrl;
    }
  }
  return isSameSiteHttpsUrl(trimmed, companyDomain) ?? cleanPageUrl;
}

/**
 * Parses scraped JSON advisories: keeps only entries with valid CVE IDs and a non-future date within
 * the 3-year window. Fix date prefers fixed_date, falling back to published_date. Capped at 25 entries.
 */
export function parseVendorAdvisories(
  data: unknown,
  pageUrl: string,
  companyDomain: string,
  now: number,
): VendorAdvisoryEntry[] {
  const cleanPageUrl = isSameSiteHttpsUrl(pageUrl, companyDomain);
  if (!cleanPageUrl || !data || typeof data !== "object" || Array.isArray(data)) return [];
  const rawList = (data as Record<string, unknown>)["advisories"];
  if (!Array.isArray(rawList)) return [];

  const entries: VendorAdvisoryEntry[] = [];
  for (const item of rawList) {
    if (!item || typeof item !== "object" || Array.isArray(item)) continue;
    const row = item as Record<string, unknown>;
    const rawCves = row["cve_ids"];
    if (!Array.isArray(rawCves)) continue;

    const cveIds: string[] = [];
    const seenCves = new Set<string>();
    for (const rawCve of rawCves) {
      if (typeof rawCve !== "string") continue;
      const normalized = rawCve.trim().toUpperCase();
      if (!CVE_ID_RE.test(normalized) || seenCves.has(normalized)) continue;
      seenCves.add(normalized);
      cveIds.push(normalized);
    }
    if (!cveIds.length) continue;

    const fixDate =
      parseAdvisoryDate(row["fixed_date"], now) ?? parseAdvisoryDate(row["published_date"], now);
    if (!fixDate) continue;
    const fixTs = Date.parse(fixDate);
    if (!Number.isFinite(fixTs) || fixTs > now || now - fixTs > VENDOR_ADVISORY_WINDOW_DAYS * DAY) {
      continue;
    }

    const title = typeof row["title"] === "string" ? row["title"].trim() : "";
    const rawFixedVersion = row["fixed_version"];
    const fixedVersion =
      typeof rawFixedVersion === "string" && rawFixedVersion.trim() ? rawFixedVersion.trim() : null;
    const url = resolveEntryUrl(row["url"], cleanPageUrl, companyDomain);

    entries.push({ cveIds, title, fixDate, fixedVersion, url });
  }

  return entries
    .sort(
      (a, b) =>
        Date.parse(b.fixDate) - Date.parse(a.fixDate) ||
        a.cveIds[0]!.localeCompare(b.cveIds[0]!) ||
        a.url.localeCompare(b.url),
    )
    .slice(0, VENDOR_ADVISORY_MAX_ENTRIES);
}

/** Distinct CVE IDs from parsed advisories (newest first), capped for CVE.org lookup. */
export function vendorAdvisoryCveIdsToLookUp(
  advisories: readonly VendorAdvisoryEntry[],
  limit = VENDOR_ADVISORY_MAX_CVES,
): string[] {
  const seen = new Set<string>();
  const ids: string[] = [];
  for (const adv of advisories) {
    for (const id of adv.cveIds) {
      if (seen.has(id) || ids.length >= limit) continue;
      seen.add(id);
      ids.push(id);
    }
  }
  return ids;
}

/**
 * Matches parsed vendor advisories with CVE.org publish dates (dropping any CVE without a publish date).
 * Earliest advisory fixDate wins per CVE, mirroring buildCsafFixes.
 */
export function buildVendorAdvisoryFixes(
  advisories: readonly VendorAdvisoryEntry[],
  published: ReadonlyMap<string, string>,
  now: number,
  opts?: { kevIds?: ReadonlySet<string>; epssById?: ReadonlyMap<string, number> },
): { fixes: CveOfficialRecord[]; usedAdvisories: VendorAdvisoryEntry[] } {
  const fixes = new Map<string, CveOfficialRecord>();
  const used = new Set<VendorAdvisoryEntry>();
  const chronological = [...advisories]
    .filter((adv) => {
      const fixTs = Date.parse(adv.fixDate);
      return (
        Number.isFinite(fixTs) && fixTs <= now && now - fixTs <= VENDOR_ADVISORY_WINDOW_DAYS * DAY
      );
    })
    .sort((a, b) => Date.parse(a.fixDate) - Date.parse(b.fixDate));

  for (const adv of chronological) {
    const fixTs = Date.parse(adv.fixDate);
    for (const id of adv.cveIds) {
      if (fixes.has(id)) continue;
      const pub = published.get(id);
      const pubTs = pub ? Date.parse(pub) : NaN;
      if (!Number.isFinite(pubTs)) continue;
      const days = Math.max(0, Math.floor((fixTs - pubTs) / DAY));
      const epss = opts?.epssById?.get(id);
      fixes.set(id, {
        id,
        published: new Date(pubTs).toISOString(),
        sourceUrl: `https://www.cve.org/CVERecord?id=${id}`,
        kev: Boolean(opts?.kevIds?.has(id)),
        fixDate: adv.fixDate,
        daysToFix: days,
        fixSource: "vendor-advisory",
        fixSourceUrl: adv.url,
        ...(typeof epss === "number" ? { epss } : {}),
      });
      used.add(adv);
    }
  }

  return {
    fixes: [...fixes.values()],
    usedAdvisories: chronological.filter((adv) => used.has(adv)),
  };
}

/**
 * Merges vendor-advisory fixes into existing official CVEs without overriding any existing dated fix.
 * Undated records for the same CVE are upgraded in-place so KEV/EPSS context stays attached.
 */
export function mergeVendorAdvisoryFixes(
  existing: readonly CveOfficialRecord[],
  fixes: readonly CveOfficialRecord[],
  now?: number,
): CveOfficialRecord[] {
  if (!fixes.length) return [...existing];
  const fixById = new Map(fixes.map((fix) => [fix.id.trim().toUpperCase(), fix]));
  const merged: CveOfficialRecord[] = [];
  const handled = new Set<string>();
  const datedOpts = now !== undefined ? { now } : undefined;

  for (const record of existing) {
    const id = record.id.trim().toUpperCase();
    const replacement = fixById.get(id);
    const hasDatedFix = isDatedFixRecord(record, datedOpts);
    if (!hasDatedFix && replacement) {
      const epss = record.epss ?? replacement.epss;
      merged.push({
        ...record,
        published: replacement.published,
        sourceUrl: replacement.sourceUrl,
        kev: record.kev || replacement.kev,
        fixDate: replacement.fixDate,
        daysToFix: replacement.daysToFix,
        fixSource: replacement.fixSource,
        fixSourceUrl: replacement.fixSourceUrl,
        ...(replacement.fixedVersionSource
          ? { fixedVersionSource: replacement.fixedVersionSource }
          : {}),
        ...(typeof epss === "number" ? { epss } : {}),
      });
      handled.add(id);
    } else {
      merged.push(record);
      if (hasDatedFix) handled.add(id);
    }
  }

  for (const fix of fixes) {
    const id = fix.id.trim().toUpperCase();
    if (!handled.has(id)) {
      handled.add(id);
      merged.push(fix);
    }
  }
  return merged;
}
