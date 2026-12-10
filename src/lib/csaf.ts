// Pure CSAF helpers: parse a vendor's published provider metadata, advisory indexes and advisories.
// No network, no I/O. A CVE only counts when the advisory lists a fix for it and CVE.org has a publish date.
import type { CveOfficialRecord } from "./scoring";

export const CSAF_MAX_ADVISORIES = 25;
export const CSAF_MAX_CVES = 40;
export const CSAF_WINDOW_DAYS = 3 * 365;
const DAY = 86_400_000;

export type CsafProvider = { publisher: string; directories: string[]; rolieFeeds: string[] };
export type CsafIndexEntry = { url: string; ts: number };
export type CsafAdvisory = { url: string; id: string; initialRelease: string; cves: Array<{ id: string; fixed: boolean }> };
export type CsafSummary = { providerUrl: string; publisher: string; advisoriesRead: number; datedFixes: number; advisoryUrls: string[] };

const httpsUrl = (value: unknown): URL | null => {
  if (typeof value !== "string") return null;
  try {
    const url = new URL(value.trim());
    return url.protocol === "https:" ? url : null;
  } catch {
    return null;
  }
};
const sameOrigin = (a: URL, b: URL) => a.origin === b.origin;

/** Valid CSAF provider metadata (v2.x) or null. Only https URLs are kept. */
export function parseProviderMetadata(json: unknown): CsafProvider | null {
  const o = json as { metadata_version?: unknown; publisher?: { name?: unknown }; distributions?: unknown } | null;
  if (!o || typeof o !== "object" || typeof o.metadata_version !== "string" || !o.metadata_version.startsWith("2.")) return null;
  const publisher = typeof o.publisher?.name === "string" ? o.publisher.name.trim() : "";
  if (!publisher || !Array.isArray(o.distributions)) return null;
  const directories: string[] = [];
  const rolieFeeds: string[] = [];
  for (const d of o.distributions as Array<{ directory_url?: unknown; rolie?: { feeds?: Array<{ url?: unknown }> } }>) {
    const dir = httpsUrl(d?.directory_url);
    if (dir) directories.push(dir.href.endsWith("/") ? dir.href : `${dir.href}/`);
    for (const feed of d?.rolie?.feeds ?? []) {
      const url = httpsUrl(feed?.url);
      if (url) rolieFeeds.push(url.href);
    }
  }
  return directories.length || rolieFeeds.length ? { publisher, directories, rolieFeeds } : null;
}

/** Entries of a directory's changes.csv ("path","timestamp") or index.txt (path per line). Same origin only. */
export function parseIndexEntries(text: string, directoryUrl: string): CsafIndexEntry[] {
  const base = httpsUrl(directoryUrl);
  if (!base) return [];
  const entries: CsafIndexEntry[] = [];
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line) continue;
    const [pathPart, tsPart] = line.split(",").map((p) => p.trim().replace(/^"|"$/g, ""));
    if (!pathPart || !/\.json$/i.test(pathPart) || /provider-metadata\.json$/i.test(pathPart)) continue;
    let url: URL;
    try {
      url = new URL(pathPart, base);
    } catch {
      continue;
    }
    if (url.protocol !== "https:" || !sameOrigin(url, base) || !url.pathname.startsWith(base.pathname)) continue;
    const ts = tsPart ? Date.parse(tsPart) : NaN;
    entries.push({ url: url.href, ts: Number.isFinite(ts) ? ts : 0 });
  }
  return entries;
}

/** Newest first: year folder in the path, then timestamp. Capped. */
export function latestIndexEntries(entries: CsafIndexEntry[], limit = CSAF_MAX_ADVISORIES): CsafIndexEntry[] {
  const year = (url: string) => Number(/\/(20\d{2})\//.exec(url)?.[1] ?? 0);
  return [...entries].sort((a, b) => year(b.url) - year(a.url) || b.ts - a.ts).slice(0, limit);
}

/** ROLIE feed entries: self links on the provider's own origin, newest published first. */
export function parseRolieEntries(json: unknown, feedUrl: string, limit = CSAF_MAX_ADVISORIES): CsafIndexEntry[] {
  const base = httpsUrl(feedUrl);
  const entries = (json as { feed?: { entry?: unknown } } | null)?.feed?.entry;
  if (!base || !Array.isArray(entries)) return [];
  const out: CsafIndexEntry[] = [];
  for (const entry of entries as Array<{ link?: Array<{ rel?: string; href?: string }>; published?: string; updated?: string }>) {
    const self = httpsUrl(entry?.link?.find((l) => l?.rel === "self")?.href);
    const ts = Date.parse(entry?.published ?? entry?.updated ?? "");
    if (self && sameOrigin(self, base) && Number.isFinite(ts)) out.push({ url: self.href, ts });
  }
  return out.sort((a, b) => b.ts - a.ts).slice(0, limit);
}

const CVE_ID = /^CVE-\d{4}-\d{4,}$/i;

/** One CSAF document -> its CVEs and whether the advisory lists a fix for each. */
export function parseAdvisory(json: unknown, url: string): CsafAdvisory | null {
  const doc = json as {
    document?: { tracking?: { id?: unknown; initial_release_date?: unknown } };
    vulnerabilities?: Array<{
      cve?: unknown;
      product_status?: { fixed?: unknown };
      remediations?: Array<{ category?: unknown }>;
    }>;
  } | null;
  const release = doc?.document?.tracking?.initial_release_date;
  if (!doc || typeof release !== "string" || !Number.isFinite(Date.parse(release)) || !Array.isArray(doc.vulnerabilities)) return null;
  const cves: CsafAdvisory["cves"] = [];
  for (const v of doc.vulnerabilities) {
    const id = typeof v?.cve === "string" ? v.cve.trim().toUpperCase() : "";
    if (!CVE_ID.test(id) || cves.some((c) => c.id === id)) continue;
    const fixedList = Array.isArray(v.product_status?.fixed) && v.product_status.fixed.length > 0;
    const vendorFix = (v.remediations ?? []).some((r) => r?.category === "vendor_fix");
    cves.push({ id, fixed: fixedList || vendorFix });
  }
  const id = typeof doc.document?.tracking?.id === "string" ? doc.document.tracking.id : url.split("/").pop() ?? url;
  return { url, id, initialRelease: new Date(Date.parse(release)).toISOString(), cves };
}

/** Distinct fixed CVE ids to look up on CVE.org, newest advisories first, capped. */
export function cveIdsToLookUp(advisories: CsafAdvisory[], now: number, limit = CSAF_MAX_CVES): string[] {
  const seen = new Set<string>();
  const ids: string[] = [];
  for (const a of inWindow(advisories, now)) {
    for (const c of a.cves) {
      if (c.fixed && !seen.has(c.id) && ids.length < limit) {
        seen.add(c.id);
        ids.push(c.id);
      }
    }
  }
  return ids;
}

function inWindow(advisories: CsafAdvisory[], now: number): CsafAdvisory[] {
  return advisories
    .filter((a) => {
      const t = Date.parse(a.initialRelease);
      return t <= now + DAY && now - t <= CSAF_WINDOW_DAYS * DAY;
    })
    .sort((a, b) => Date.parse(b.initialRelease) - Date.parse(a.initialRelease))
    .slice(0, CSAF_MAX_ADVISORIES);
}

/**
 * days-to-fix = advisory initial release - CVE.org publish date. A CVE published after (or on the day of) the
 * advisory means the fix shipped with or before disclosure: 0 days. A CVE without a CVE.org date is skipped.
 */
export function buildCsafFixes(
  advisories: CsafAdvisory[],
  published: Map<string, string>,
  now: number,
): { fixes: CveOfficialRecord[]; usedAdvisories: CsafAdvisory[] } {
  const fixes = new Map<string, CveOfficialRecord>();
  const used = new Set<string>();
  const chronological = [...inWindow(advisories, now)].sort((a, b) => Date.parse(a.initialRelease) - Date.parse(b.initialRelease));
  for (const a of chronological) {
    for (const c of a.cves) {
      const pub = published.get(c.id);
      const pubT = pub ? Date.parse(pub) : NaN;
      if (!c.fixed || !Number.isFinite(pubT) || fixes.has(c.id)) continue;
      const days = Math.max(0, Math.floor((Date.parse(a.initialRelease) - pubT) / DAY));
      fixes.set(c.id, {
        id: c.id,
        published: new Date(pubT).toISOString(),
        sourceUrl: `https://www.cve.org/CVERecord?id=${c.id}`,
        kev: false,
        fixDate: a.initialRelease,
        daysToFix: days,
        fixSource: "csaf-advisory",
        fixSourceUrl: a.url,
      });
      used.add(a.url);
    }
  }
  return { fixes: [...fixes.values()], usedAdvisories: chronological.filter((a) => used.has(a.url)) };
}

export function medianDays(days: number[]): number | null {
  if (!days.length) return null;
  const s = [...days].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  const middle = s[mid];
  if (middle === undefined) return null;
  if (s.length % 2) return middle;
  const previous = s[mid - 1];
  return previous === undefined ? null : (previous + middle) / 2;
}

export function csafSummaryText(summary: CsafSummary, fixes: CveOfficialRecord[]): string {
  const median = medianDays(fixes.filter((f) => f.fixSource === "csaf-advisory").map((f) => f.daysToFix).filter((d): d is number => typeof d === "number"));
  return `Vendor CSAF feed (${summary.publisher}): ${summary.advisoriesRead} advisories read, ${summary.datedFixes} CVE fixes with dates${median !== null ? `; median ${median} days from CVE publication to advisory` : ""}`;
}