// Server-only fetchers for free unauthenticated external CVE intelligence feeds
// (Cloudflare Radar Zero Wire RSS and cve.now KEV/Critical JSON feeds). Never spends paid credits.
import type { CompanyDirectory } from "./daily-hacks";
import { parseCveNowFeed, parseZeroWireRss, type ThreatCveItem } from "./threat-intel";

const ZERO_WIRE_RSS_URL = "https://radar.cloudflare.com/zero-wire/rss";
const CVE_NOW_KEV_URL = "https://cve.now/feed?filter=kev&format=json";
const CVE_NOW_CRITICAL_URL = "https://cve.now/feed?filter=critical&format=json";
const UA = "BoomerIndex admin@boomer-index.lovable.app";
const FETCH_TIMEOUT_MS = 8_000;

async function fetchText(url: string, accept: string): Promise<string | null> {
  try {
    const res = await fetch(url, {
      headers: { "User-Agent": UA, Accept: accept },
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    });
    if (!res.ok) {
      await res.body?.cancel();
      return null;
    }
    return await res.text();
  } catch {
    return null;
  }
}

async function fetchJson(url: string): Promise<unknown | null> {
  try {
    const res = await fetch(url, {
      headers: { "User-Agent": UA, Accept: "application/json, application/feed+json" },
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    });
    if (!res.ok) {
      await res.body?.cancel();
      return null;
    }
    return (await res.json()) as unknown;
  } catch {
    return null;
  }
}

/**
 * Fetches Cloudflare Radar Zero Wire and cve.now feeds in parallel, deduplicating by CVE ID
 * with Zero Wire briefings taking precedence over cve.now entries.
 */
export async function fetchExternalCveFeeds(
  now: number,
  directory: CompanyDirectory,
): Promise<{ items: ThreatCveItem[]; counts: { zeroWire: number; cveNow: number } }> {
  const [zeroWireXml, cveNowKevJson, cveNowCritJson] = await Promise.all([
    fetchText(ZERO_WIRE_RSS_URL, "application/rss+xml, application/xml, text/xml"),
    fetchJson(CVE_NOW_KEV_URL),
    fetchJson(CVE_NOW_CRITICAL_URL),
  ]);

  const zeroWireItems = zeroWireXml ? parseZeroWireRss(zeroWireXml, directory, now, 90) : [];
  const cveNowKev = cveNowKevJson ? parseCveNowFeed(cveNowKevJson, directory, now, 90) : [];
  const cveNowCrit = cveNowCritJson ? parseCveNowFeed(cveNowCritJson, directory, now, 90) : [];

  const byCve = new Map<string, ThreatCveItem>();
  let zeroWire = 0;
  let cveNow = 0;

  for (const item of zeroWireItems) {
    if (byCve.has(item.cveId)) continue;
    byCve.set(item.cveId, item);
    zeroWire += 1;
  }
  for (const item of [...cveNowKev, ...cveNowCrit]) {
    if (byCve.has(item.cveId)) continue;
    byCve.set(item.cveId, item);
    cveNow += 1;
  }

  const items = [...byCve.values()].sort((a, b) => b.publishedOn.localeCompare(a.publishedOn));
  return { items, counts: { zeroWire, cveNow } };
}
