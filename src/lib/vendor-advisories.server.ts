// Server caller for vendor security-advisory JSON scraping (POST /v1/web/scrape, 5 credits)
// and CVE.org publish-date resolution. Capped, bounded-cached, and neutral on failures.
import type { CveOfficialRecord, KevRecords } from "./scoring";
import { isSameSiteHttpsUrl } from "./site-discovery";
import {
  VENDOR_ADVISORIES_INSTRUCTIONS,
  VENDOR_ADVISORIES_JSON_SCHEMA,
  VENDOR_ADVISORY_MAX_CVES,
  buildVendorAdvisoryFixes,
  parseVendorAdvisories,
  vendorAdvisoryCveIdsToLookUp,
  type VendorAdvisoryEntry,
  type VendorAdvisorySummary,
} from "./vendor-advisories";

const API = "https://api.context.dev/v1";
const UA = "BoomerIndex admin@boomer-index.lovable.app";
const SCRAPE_TIMEOUT_MS = 30_000;
const CVE_DEADLINE_MS = 20_000;
const CVE_REQUEST_TIMEOUT_MS = 6_000;
const CACHE_MS = 6 * 60 * 60 * 1000;
const MAX_SCRAPE_CACHE = 200;
const MAX_CVE_CACHE = 1000;

export type VendorAdvisoryFetchResult = {
  ok: boolean;
  quota: boolean;
  status: number;
  creditsUsed: number;
  fixes: CveOfficialRecord[];
  summary: VendorAdvisorySummary | null;
};

const scrapeCache = new Map<string, { at: number; rawData: unknown }>();
const cvePublishedCache = new Map<string, { at: number; date: string | null }>();

export function clearVendorAdvisoryCaches(): void {
  scrapeCache.clear();
  cvePublishedCache.clear();
}

function setBoundedCache<T extends { at: number }>(
  map: Map<string, T>,
  key: string,
  entry: T,
  maxEntries: number,
  now: number,
): void {
  for (const [k, value] of map) {
    if (now < value.at || now - value.at >= CACHE_MS) map.delete(k);
  }
  if (map.size >= maxEntries && !map.has(key)) {
    const oldest = map.keys().next().value;
    if (oldest !== undefined) map.delete(oldest);
  }
  map.set(key, entry);
}

function parseJsonRecord(text: string): Record<string, unknown> | null {
  try {
    const parsed = JSON.parse(text) as unknown;
    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

async function mapLimit<T, R>(
  items: readonly T[],
  limit: number,
  fn: (item: T) => Promise<R>,
): Promise<R[]> {
  const out: R[] = [];
  for (let i = 0; i < items.length; i += limit) {
    out.push(...(await Promise.all(items.slice(i, i + limit).map(fn))));
  }
  return out;
}

async function fetchCvePublishedDate(
  cveId: string,
  deadline: number,
  now: number,
): Promise<string | null> {
  const cached = cvePublishedCache.get(cveId);
  if (cached && now >= cached.at && now - cached.at < CACHE_MS) {
    return cached.date;
  }
  const left = deadline - Date.now();
  if (left < 500) return null;
  try {
    const res = await fetch(`https://cveawg.mitre.org/api/cve/${encodeURIComponent(cveId)}`, {
      headers: { "User-Agent": UA, Accept: "application/json" },
      signal: AbortSignal.timeout(Math.min(CVE_REQUEST_TIMEOUT_MS, left)),
    });
    if (res.status === 404) {
      await res.body?.cancel();
      setBoundedCache(cvePublishedCache, cveId, { at: now, date: null }, MAX_CVE_CACHE, now);
      return null;
    }
    if (!res.ok) {
      await res.body?.cancel();
      return null;
    }
    const json = (await res.json()) as { cveMetadata?: { datePublished?: unknown } } | null;
    const rawDate = json?.cveMetadata?.datePublished;
    const ts = typeof rawDate === "string" ? Date.parse(rawDate) : NaN;
    const iso = Number.isFinite(ts) ? new Date(ts).toISOString() : null;
    setBoundedCache(cvePublishedCache, cveId, { at: now, date: iso }, MAX_CVE_CACHE, now);
    return iso;
  } catch {
    return null;
  }
}

/**
 * Scrapes one vendor security-advisory page via context.dev JSON extraction (5 credits),
 * matches CVEs against CVE.org publish dates, and returns dated vendor-advisory fixes.
 */
export async function fetchVendorAdvisories(
  pageUrl: string,
  companyDomain: string,
  key: string,
  now = Date.now(),
  opts: { existingCves?: readonly CveOfficialRecord[]; kev?: KevRecords | null } = {},
): Promise<VendorAdvisoryFetchResult> {
  const cleanPageUrl = isSameSiteHttpsUrl(pageUrl, companyDomain);
  if (!cleanPageUrl || !key) {
    return { ok: false, quota: false, status: 0, creditsUsed: 0, fixes: [], summary: null };
  }

  const cacheKey = `${companyDomain.trim().toLowerCase()}|${cleanPageUrl}`;
  const cachedScrape = scrapeCache.get(cacheKey);
  let entries: VendorAdvisoryEntry[];
  let creditsUsed = 0;
  let status = 200;

  if (cachedScrape && now >= cachedScrape.at && now - cachedScrape.at < CACHE_MS) {
    entries = parseVendorAdvisories(cachedScrape.rawData, cleanPageUrl, companyDomain, now);
  } else {
    try {
      const res = await fetch(`${API}/web/scrape`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${key}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          url: cleanPageUrl,
          formats: { json: true },
          jsonParams: {
            schema: VENDOR_ADVISORIES_JSON_SCHEMA,
            instructions: VENDOR_ADVISORIES_INSTRUCTIONS,
          },
        }),
        signal: AbortSignal.timeout(SCRAPE_TIMEOUT_MS),
      });
      status = res.status;

      if (res.status === 402 || res.status === 429) {
        await res.body?.cancel();
        return {
          ok: false,
          quota: true,
          status: res.status,
          creditsUsed: 0,
          fixes: [],
          summary: null,
        };
      }

      if (!res.ok) {
        await res.body?.cancel();
        return {
          ok: false,
          quota: false,
          status: res.status,
          creditsUsed: 0,
          fixes: [],
          summary: null,
        };
      }

      creditsUsed = 5;
      const body = parseJsonRecord(await res.text());
      const jsonBlock = body?.["json"];
      const jsonObj =
        jsonBlock && typeof jsonBlock === "object" && !Array.isArray(jsonBlock)
          ? (jsonBlock as Record<string, unknown>)
          : null;
      if (!jsonObj || jsonObj["success"] !== true || jsonObj["data"] == null) {
        return {
          ok: false,
          quota: false,
          status: res.status,
          creditsUsed,
          fixes: [],
          summary: null,
        };
      }

      entries = parseVendorAdvisories(jsonObj["data"], cleanPageUrl, companyDomain, now);
      setBoundedCache(
        scrapeCache,
        cacheKey,
        { at: now, rawData: jsonObj["data"] },
        MAX_SCRAPE_CACHE,
        now,
      );
    } catch {
      return { ok: false, quota: false, status: 0, creditsUsed: 0, fixes: [], summary: null };
    }
  }

  const published = new Map<string, string>();
  const kevIds = new Set<string>((opts.kev?.cves ?? []).map((c) => c.id.toUpperCase()));
  const epssById = new Map<string, number>();

  for (const existing of opts.existingCves ?? []) {
    const id = existing.id.toUpperCase();
    if (existing.kev) kevIds.add(id);
    if (typeof existing.epss === "number") epssById.set(id, existing.epss);
    const pubTs = Date.parse(existing.published);
    if (Number.isFinite(pubTs)) published.set(id, new Date(pubTs).toISOString());
  }

  const idsToFetch = vendorAdvisoryCveIdsToLookUp(entries, VENDOR_ADVISORY_MAX_CVES).filter(
    (id) => !published.has(id),
  );
  if (idsToFetch.length) {
    const deadline = Date.now() + CVE_DEADLINE_MS;
    await mapLimit(idsToFetch, 6, async (id) => {
      const date = await fetchCvePublishedDate(id, deadline, now);
      if (date) published.set(id, date);
    });
  }

  const { fixes } = buildVendorAdvisoryFixes(entries, published, now, { kevIds, epssById });
  return {
    ok: true,
    quota: false,
    status,
    creditsUsed,
    fixes,
    summary: {
      pageUrl: cleanPageUrl,
      advisoriesRead: entries.length,
      datedFixes: fixes.length,
    },
  };
}
