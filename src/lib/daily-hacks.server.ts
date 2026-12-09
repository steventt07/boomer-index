// Server-only daily hack catalog & feed fetchers (HIBP, SEC EFTS Item 1.05, security press RSS).
import {
  formatHibpHeadline,
  normalizeDomain,
  parseHibpBreaches,
  parseSecDailyFilings,
  parseSecurityRssFeed,
  type CompanyDirectory,
  type DailyHackItem,
  type HibpBreachRecord,
} from "./daily-hacks";

const DAY_MS = 86_400_000;
const HIBP_URL = "https://haveibeenpwned.com/api/v3/breaches";
const SEC_EFTS_URL = "https://efts.sec.gov/LATEST/search-index";
const SEC_UA = "BoomerIndex admin@boomer-index.lovable.app";
const HIBP_CACHE_MS = 6 * 3_600_000;
const HIBP_STALE_FALLBACK_MS = 24 * 3_600_000;

const RSS_FEEDS = [
  { origin: "rss:bleepingcomputer", url: "https://www.bleepingcomputer.com/feed/" },
  { origin: "rss:thehackernews", url: "https://feeds.feedburner.com/TheHackersNews" },
  { origin: "rss:krebs", url: "https://krebsonsecurity.com/feed/" },
  { origin: "rss:securityweek", url: "https://feeds.feedburner.com/securityweek" },
  { origin: "rss:databreaches", url: "https://databreaches.net/feed/" },
] as const;

let hibpCache: { fetchedAt: number; records: HibpBreachRecord[] } | null = null;
let hibpInFlight: Promise<HibpBreachRecord[]> | null = null;

function staleHibpFallback(now: number): HibpBreachRecord[] {
  return hibpCache && now - hibpCache.fetchedAt < HIBP_STALE_FALLBACK_MS ? hibpCache.records : [];
}

/** Loads verified HIBP breaches (5-year window), cached 6h in memory with 24h stale fallback. */
export async function loadHibpCatalog(now = Date.now()): Promise<HibpBreachRecord[]> {
  if (hibpCache && now - hibpCache.fetchedAt < HIBP_CACHE_MS) return hibpCache.records;
  if (hibpInFlight) return hibpInFlight;
  hibpInFlight = (async () => {
    try {
      const response = await fetch(HIBP_URL, {
        headers: { "User-Agent": SEC_UA, Accept: "application/json" },
        signal: AbortSignal.timeout(15_000),
      });
      if (!response.ok) {
        await response.body?.cancel();
        return staleHibpFallback(now);
      }
      const payload = (await response.json()) as unknown;
      const records = parseHibpBreaches(payload, now, { breachWindowYears: 5 });
      hibpCache = { fetchedAt: Date.now(), records };
      return records;
    } catch {
      return staleHibpFallback(now);
    } finally {
      hibpInFlight = null;
    }
  })();
  return hibpInFlight;
}

export async function findHibpBreachesForDomain(
  domain: string,
  now = Date.now(),
): Promise<HibpBreachRecord[]> {
  const normalized = normalizeDomain(domain);
  if (!normalized) return [];
  try {
    const records = await loadHibpCatalog(now);
    const cutoffMs = now - 5 * 365 * DAY_MS;
    return records.filter((record) => {
      if (record.domain !== normalized) return false;
      const ts = Date.parse(`${record.breachDate}T00:00:00Z`);
      return Number.isFinite(ts) && ts >= cutoffMs && ts <= now + DAY_MS;
    });
  } catch {
    return [];
  }
}

export async function fetchSecDailyFilings(
  now: number,
  directory: CompanyDirectory,
  windowDays = 90,
): Promise<DailyHackItem[]> {
  const startdt = new Date(now - windowDays * DAY_MS).toISOString().slice(0, 10);
  const enddt = new Date(now).toISOString().slice(0, 10);
  const url = `${SEC_EFTS_URL}?q=%22Item+1.05%22&forms=8-K&dateRange=custom&startdt=${startdt}&enddt=${enddt}`;
  try {
    const response = await fetch(url, {
      headers: { "User-Agent": SEC_UA, Accept: "application/json" },
      signal: AbortSignal.timeout(12_000),
    });
    if (!response.ok) {
      await response.body?.cancel();
      return [];
    }
    const payload = (await response.json()) as unknown;
    return parseSecDailyFilings(payload, directory, now, windowDays);
  } catch {
    return [];
  }
}

export async function fetchSecurityRssHacks(
  now: number,
  directory: CompanyDirectory,
  windowDays = 30,
): Promise<DailyHackItem[]> {
  const settled = await Promise.allSettled(
    RSS_FEEDS.map(async (feed) => {
      const response = await fetch(feed.url, {
        headers: {
          "User-Agent": SEC_UA,
          Accept: "application/rss+xml, application/atom+xml, application/xml, text/xml",
        },
        signal: AbortSignal.timeout(8_000),
      });
      if (!response.ok) {
        await response.body?.cancel();
        return [] as DailyHackItem[];
      }
      const xml = await response.text();
      return parseSecurityRssFeed(xml, feed.origin, directory, now, windowDays);
    }),
  );

  const byUrl = new Map<string, DailyHackItem>();
  for (const result of settled) {
    if (result.status !== "fulfilled") continue;
    for (const item of result.value) {
      if (!byUrl.has(item.sourceUrl)) byUrl.set(item.sourceUrl, item);
    }
  }
  return [...byUrl.values()].sort((a, b) => b.publishedOn.localeCompare(a.publishedOn));
}

export async function fetchDailyHackFeeds(
  now: number,
  directory: CompanyDirectory,
): Promise<{ items: DailyHackItem[]; counts: { hibp: number; sec8k: number; rss: number } }> {
  const [hibpRes, secRes, rssRes] = await Promise.allSettled([
    loadHibpCatalog(now),
    fetchSecDailyFilings(now, directory, 90),
    fetchSecurityRssHacks(now, directory, 30),
  ]);

  const addedCutoffDay = new Date(now - 90 * DAY_MS).toISOString().slice(0, 10);
  const todayDay = new Date(now).toISOString().slice(0, 10);
  const hibpRecords = hibpRes.status === "fulfilled" ? hibpRes.value : [];
  const hibpItems: DailyHackItem[] = hibpRecords
    .filter((r) => r.addedDate >= addedCutoffDay && r.addedDate <= todayDay)
    .map((r) => ({
      companyName: directory.byDomain.get(r.domain) ?? r.title,
      domain: r.domain,
      headline: formatHibpHeadline(r),
      publishedOn: r.addedDate,
      breachDate: r.breachDate,
      sourceUrl: r.sourceUrl,
      origin: "hibp" as const,
    }));

  const secItems = secRes.status === "fulfilled" ? secRes.value : [];
  const rssItems = rssRes.status === "fulfilled" ? rssRes.value : [];

  const byUrl = new Map<string, DailyHackItem>();
  for (const item of [...hibpItems, ...secItems, ...rssItems]) {
    if (!byUrl.has(item.sourceUrl)) byUrl.set(item.sourceUrl, item);
  }
  const items = [...byUrl.values()].sort((a, b) => b.publishedOn.localeCompare(a.publishedOn));

  return {
    items,
    counts: { hibp: hibpItems.length, sec8k: secItems.length, rss: rssItems.length },
  };
}
