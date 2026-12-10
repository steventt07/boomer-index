// Reads a vendor's published CSAF files: provider-metadata.json and only the advisory index/files it links to.
// Capped (25 advisories, 40 CVE.org lookups), timed out, cached in memory. No context.dev credits.
import {
  CSAF_MAX_ADVISORIES,
  buildCsafFixes,
  cveIdsToLookUp,
  latestIndexEntries,
  parseAdvisory,
  parseIndexEntries,
  parseProviderMetadata,
  parseRolieEntries,
  type CsafAdvisory,
  type CsafIndexEntry,
  type CsafSummary,
} from "./csaf";
import type { CveOfficialRecord } from "./scoring";

const UA = "BoomerIndex admin@boomer-index.lovable.app";
const LISTER = "https://wid.cert-bund.de/.well-known/csaf-aggregator/aggregator.json";
const DEADLINE_MS = 28_000;
const MAX_BYTES = 3_000_000;
const CACHE_MS = 6 * 60 * 60 * 1000;
const LISTER_CACHE_MS = 24 * 60 * 60 * 1000;
const MAX_CACHE_ENTRIES = 500;

// Providers whose provider-metadata.json is not at <domain>/.well-known/csaf/ (each URL was opened and checked).
const KNOWN_PROVIDERS: Record<string, string> = {
  "cisco.com": "https://www.cisco.com/.well-known/csaf/provider-metadata.json",
  "microsoft.com": "https://msrc.microsoft.com/csaf/provider-metadata.json",
  "siemens.com": "https://cert-portal.siemens.com/productcert/csaf/provider-metadata.json",
  "paloaltonetworks.com": "https://security.paloaltonetworks.com/.well-known/csaf/provider-metadata.json",
};

export type CsafResult = { fixes: CveOfficialRecord[]; summary: CsafSummary };
const cache = new Map<string, { at: number; value: CsafResult | null }>();
let lister: { at: number; byHost: Map<string, string> } | null = null;

function setCache(domain: string, entry: { at: number; value: CsafResult | null }) {
  const now = Date.now();
  for (const [key, value] of cache) {
    if (now - value.at >= CACHE_MS) cache.delete(key);
  }
  if (cache.size >= MAX_CACHE_ENTRIES && !cache.has(domain)) {
    const oldest = cache.keys().next().value;
    if (oldest !== undefined) cache.delete(oldest);
  }
  cache.set(domain, entry);
}

async function getText(url: string, deadline: number, ms = 8_000): Promise<string | null> {
  const left = deadline - Date.now();
  if (left < 500) return null;
  try {
    const res = await fetch(url, { headers: { "User-Agent": UA, Accept: "application/json,text/plain,*/*" }, signal: AbortSignal.timeout(Math.min(ms, left)), redirect: "follow" });
    if (!res.ok) {
      await res.body?.cancel();
      return null;
    }
    const length = Number(res.headers.get("content-length") ?? 0);
    if (length > MAX_BYTES) {
      await res.body?.cancel();
      return null;
    }
    if (!res.body) {
      const text = await res.text();
      return text.length > MAX_BYTES ? null : text;
    }
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let bytes = 0;
    let text = "";
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        bytes += value.byteLength;
        if (bytes > MAX_BYTES) {
          await reader.cancel();
          return null;
        }
        text += decoder.decode(value, { stream: true });
      }
      return text + decoder.decode();
    } finally {
      reader.releaseLock();
    }
  } catch {
    return null;
  }
}
async function getJson(url: string, deadline: number, ms?: number): Promise<unknown | null> {
  const text = await getText(url, deadline, ms);
  if (!text) return null;
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

// Hosts of CSAF providers listed by the BSI lister (public aggregator list) -> their provider-metadata.json.
async function listedProviders(deadline: number): Promise<Map<string, string>> {
  if (lister && Date.now() - lister.at < LISTER_CACHE_MS) return lister.byHost;
  const json = (await getJson(LISTER, deadline)) as { csaf_providers?: Array<{ metadata?: { url?: string; publisher?: { namespace?: string } } }> } | null;
  const byHost = new Map<string, string>();
  for (const p of json?.csaf_providers ?? []) {
    try {
      const host = new URL(p.metadata?.publisher?.namespace ?? "").hostname.toLowerCase().replace(/^www\./, "");
      const metaUrl = p.metadata?.url;
      if (host && metaUrl) {
        byHost.set(host, metaUrl);
        const labels = host.split(".");
        if (labels.length >= 3 && labels[labels.length - 1]!.length >= 2 && labels[labels.length - 2]!.length > 2) {
          const parent = labels.slice(1).join(".");
          if (!byHost.has(parent)) byHost.set(parent, metaUrl);
        }
      }
    } catch {
      /* skip */
    }
  }
  if (byHost.size) lister = { at: Date.now(), byHost };
  return byHost;
}

async function mapLimit<T, R>(items: T[], limit: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const out: R[] = [];
  for (let i = 0; i < items.length; i += limit) out.push(...(await Promise.all(items.slice(i, i + limit).map(fn))));
  return out;
}

async function discover(domain: string, deadline: number): Promise<{ url: string; provider: NonNullable<ReturnType<typeof parseProviderMetadata>> } | null> {
  const candidates = new Set<string>();
  const knownProvider = KNOWN_PROVIDERS[domain];
  if (knownProvider) candidates.add(knownProvider);
  candidates.add(`https://${domain}/.well-known/csaf/provider-metadata.json`);
  candidates.add(`https://www.${domain}/.well-known/csaf/provider-metadata.json`);
  const tryUrl = async (url: string) => {
    const provider = parseProviderMetadata(await getJson(url, deadline));
    return provider ? { url, provider } : null;
  };
  for (const url of candidates) {
    const found = await tryUrl(url);
    if (found) return found;
  }
  const listed = (await listedProviders(deadline)).get(domain);
  return listed && !candidates.has(listed) ? tryUrl(listed) : null;
}

export async function fetchCsaf(rawDomain: string, now = Date.now()): Promise<CsafResult | null> {
  const domain = rawDomain.toLowerCase().replace(/^www\./, "");
  const hit = cache.get(domain);
  if (hit && Date.now() - hit.at < CACHE_MS) return hit.value;
  const value = await readCsaf(domain, now).catch((e) => {
    console.warn("[csaf] failed", domain, e instanceof Error ? e.message : e);
    return null;
  });
  setCache(domain, { at: Date.now(), value });
  return value;
}

async function readCsaf(domain: string, now: number): Promise<CsafResult | null> {
  const deadline = Date.now() + DEADLINE_MS;
  const found = await discover(domain, deadline);
  if (!found) return null;
  const { url: providerUrl, provider } = found;

  const [rolieLists, dirLists] = await Promise.all([
    mapLimit(provider.rolieFeeds, 4, async (feed) =>
      parseRolieEntries(await getJson(feed, deadline, 12_000), feed),
    ),
    mapLimit(provider.directories, 4, async (dir) => {
      const csv =
        (await getText(`${dir}changes.csv`, deadline, 12_000)) ??
        (await getText(`${dir}index.txt`, deadline, 12_000));
      return csv ? latestIndexEntries(parseIndexEntries(csv, dir)) : [];
    }),
  ]);
  const entries: CsafIndexEntry[] = [...rolieLists.flat(), ...dirLists.flat()];
  const latest = [...new Map(entries.map((e) => [e.url, e])).values()].slice(0, CSAF_MAX_ADVISORIES);
  if (!latest.length) return null;

  const docs = await mapLimit(latest, 6, async (entry) => parseAdvisory(await getJson(entry.url, deadline), entry.url));
  const advisories = docs.filter((a): a is CsafAdvisory => a !== null);
  if (!advisories.length) return null;

  const ids = cveIdsToLookUp(advisories, now);
  const published = new Map<string, string>();
  await mapLimit(ids, 6, async (id) => {
    const json = (await getJson(`https://cveawg.mitre.org/api/cve/${encodeURIComponent(id)}`, deadline, 6_000)) as { cveMetadata?: { datePublished?: string } } | null;
    const date = json?.cveMetadata?.datePublished;
    if (date && Number.isFinite(Date.parse(date))) published.set(id, date);
  });

  const { fixes, usedAdvisories } = buildCsafFixes(advisories, published, now);
  return {
    fixes,
    summary: { providerUrl, publisher: provider.publisher, advisoriesRead: advisories.length, datedFixes: fixes.length, advisoryUrls: usedAdvisories.map((a) => a.url).slice(0, 10) },
  };
}