// Pure vendor security-advisory schema, parser, date matcher, and merge helpers. Browser-safe, no I/O.
import { isDatedFixRecord, type CveOfficialRecord } from "./scoring";
import { isSameSiteHttpsUrl, looksLikeAdvisoryPageUrl } from "./site-discovery";

export const VENDOR_ADVISORY_MAX_ENTRIES = 25;
export const VENDOR_ADVISORY_MAX_CVES = 25;
export const VENDOR_ADVISORY_WINDOW_DAYS = 3 * 365;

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

const MONTH_INDEX: Record<string, number> = {
  jan: 0,
  january: 0,
  feb: 1,
  february: 1,
  mar: 2,
  march: 2,
  apr: 3,
  april: 3,
  may: 4,
  jun: 5,
  june: 5,
  jul: 6,
  july: 6,
  aug: 7,
  august: 7,
  sep: 8,
  sept: 8,
  september: 8,
  oct: 9,
  october: 9,
  nov: 10,
  november: 10,
  dec: 11,
  december: 11,
};

const MONTH_PATTERN =
  "january|jan|february|feb|march|mar|april|apr|may|june|jun|july|jul|august|aug|september|sept|sep|october|oct|november|nov|december|dec";
const MDY_RE = new RegExp(
  `^(${MONTH_PATTERN})\\.?\\s+(\\d{1,2})(?:st|nd|rd|th)?,?\\s+(\\d{4})$`,
  "i",
);
const DMY_RE = new RegExp(
  `^(\\d{1,2})(?:st|nd|rd|th)?\\s+(${MONTH_PATTERN})\\.?,?\\s+(\\d{4})$`,
  "i",
);

function utcDateIso(year: number, monthZeroBased: number, day: number): string | null {
  if (
    year < 1999 ||
    year > 2100 ||
    monthZeroBased < 0 ||
    monthZeroBased > 11 ||
    day < 1 ||
    day > 31
  ) {
    return null;
  }
  const ts = Date.UTC(year, monthZeroBased, day);
  const check = new Date(ts);
  if (
    check.getUTCFullYear() !== year ||
    check.getUTCMonth() !== monthZeroBased ||
    check.getUTCDate() !== day
  ) {
    return null;
  }
  return check.toISOString();
}

/**
 * Parses an explicit full calendar date (ISO YYYY-MM-DD, YYYY/MM/DD, Mon DD YYYY, or DD Mon YYYY).
 * Rejects year-only, month-only, and invalid calendar dates so dates are never invented.
 */
export function parseAdvisoryDate(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;

  const isoPrefix = /^(\d{4})-(\d{2})-(\d{2})(?:$|T|\s)/.exec(trimmed);
  if (isoPrefix) {
    const year = Number(isoPrefix[1]);
    const month = Number(isoPrefix[2]) - 1;
    const day = Number(isoPrefix[3]);
    const baseIso = utcDateIso(year, month, day);
    if (!baseIso) return null;
    if (/^\d{4}-\d{2}-\d{2}T/.test(trimmed)) {
      const parsedTs = Date.parse(trimmed);
      if (Number.isFinite(parsedTs)) return new Date(parsedTs).toISOString();
    }
    return baseIso;
  }

  const slash = /^(\d{4})\/(\d{1,2})\/(\d{1,2})$/.exec(trimmed);
  if (slash) {
    return utcDateIso(Number(slash[1]), Number(slash[2]) - 1, Number(slash[3]));
  }

  const mdy = MDY_RE.exec(trimmed);
  if (mdy) {
    const month = MONTH_INDEX[mdy[1]!.toLowerCase()];
    if (month === undefined) return null;
    return utcDateIso(Number(mdy[3]), month, Number(mdy[2]));
  }

  const dmy = DMY_RE.exec(trimmed);
  if (dmy) {
    const month = MONTH_INDEX[dmy[2]!.toLowerCase()];
    if (month === undefined) return null;
    return utcDateIso(Number(dmy[3]), month, Number(dmy[1]));
  }

  return null;
}

/**
 * Derives candidate vendor advisory index pages from real same-site vulnerability source URLs
 * (e.g. common parent path `/security-advisories/`). Never invents or guesses unlinked paths.
 */
export function deriveAdvisoryParentsFromSources(
  sourceUrls: readonly (string | null | undefined)[] | null | undefined,
  companyDomain: string,
): string[] {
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

  const candidates: Array<{ url: string; segments: number }> = [];
  const seen = new Set<string>();
  const addCandidate = (rawUrl: string) => {
    const clean = isSameSiteHttpsUrl(rawUrl, companyDomain);
    if (!clean || !looksLikeAdvisoryPageUrl(clean, companyDomain)) return;
    const dedupeKey = clean.replace(/\/$/, "");
    if (seen.has(dedupeKey)) return;
    seen.add(dedupeKey);
    let segCount = 0;
    try {
      segCount = new URL(clean).pathname.split("/").filter(Boolean).length;
    } catch {
      segCount = 0;
    }
    candidates.push({ url: clean, segments: segCount });
  };

  for (const [origin, entriesMap] of byOrigin) {
    const entries = [...entriesMap.values()];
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
      if (looksLikeAdvisoryPageUrl(commonUrl, companyDomain)) {
        addCandidate(commonUrl);
        continue;
      }
      for (const entry of entries) {
        if (entry.segments.length >= 2) {
          const parentUrl = `${origin}/${entry.segments.slice(0, -1).join("/")}/`;
          if (looksLikeAdvisoryPageUrl(parentUrl, companyDomain)) {
            addCandidate(parentUrl);
            continue;
          }
        }
        addCandidate(entry.cleanUrl);
      }
      continue;
    }

    const single = entries[0];
    if (!single) continue;
    if (single.segments.length >= 2) {
      const parentUrl = `${origin}/${single.segments.slice(0, -1).join("/")}/`;
      if (looksLikeAdvisoryPageUrl(parentUrl, companyDomain)) {
        addCandidate(parentUrl);
        continue;
      }
    }
    addCandidate(single.cleanUrl);
  }

  return candidates
    .sort(
      (a, b) =>
        a.segments - b.segments || a.url.length - b.url.length || a.url.localeCompare(b.url),
    )
    .map((item) => item.url);
}

/**
 * Chooses candidate vendor advisory pages in order:
 * 1) site-map discovered advisoryPageUrls
 * 2) common parent paths derived from real research.vulnerabilities[].source URLs
 * 3) research.security_program.trust_page_url only when its path looks like advisories/bulletins.
 */
export function selectAdvisoryCandidates(
  discoveryUrls: readonly string[] | null | undefined,
  trustPageUrl: string | null | undefined,
  companyDomain: string,
  vulnerabilitySourceUrls?: readonly (string | null | undefined)[] | null,
): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  const addIfCandidate = (rawUrl: unknown) => {
    const clean = isSameSiteHttpsUrl(rawUrl, companyDomain);
    if (!clean || !looksLikeAdvisoryPageUrl(clean, companyDomain)) return;
    const dedupeKey = clean.replace(/\/$/, "");
    if (seen.has(dedupeKey)) return;
    seen.add(dedupeKey);
    out.push(clean);
  };
  for (const url of discoveryUrls ?? []) addIfCandidate(url);
  for (const url of deriveAdvisoryParentsFromSources(vulnerabilitySourceUrls, companyDomain)) {
    addIfCandidate(url);
  }
  if (trustPageUrl) addIfCandidate(trustPageUrl);
  return out;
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
      parseAdvisoryDate(row["fixed_date"]) ?? parseAdvisoryDate(row["published_date"]);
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
): CveOfficialRecord[] {
  if (!fixes.length) return [...existing];
  const fixById = new Map(fixes.map((fix) => [fix.id, fix]));
  const merged: CveOfficialRecord[] = [];
  const handled = new Set<string>();

  for (const record of existing) {
    const replacement = fixById.get(record.id);
    const hasDatedFix = isDatedFixRecord(record);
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
        ...(typeof epss === "number" ? { epss } : {}),
      });
      handled.add(record.id);
    } else {
      merged.push(record);
      if (hasDatedFix) handled.add(record.id);
    }
  }

  for (const fix of fixes) {
    if (!handled.has(fix.id)) merged.push(fix);
  }
  return merged;
}
