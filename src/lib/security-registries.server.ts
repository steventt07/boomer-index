// Server loaders for Disclose.io VDP/bounty registry and GSA FedRAMP Marketplace catalog.
// Zero paid credits; 24h in-memory cache + single-flight coalescing; failures stay neutral (null).
import type { SecurityOfficialRecords } from "./scoring";
import {
  parseDiscloseIo,
  parseFedrampMarketplace,
  type DiscloseEntry,
  type FedrampEntry,
} from "./security-registries";

const UA = "BoomerIndex admin@boomer-index.lovable.app";
const DISCLOSE_URL = "https://raw.githubusercontent.com/disclose/diodb/master/program-list.json";
const FEDRAMP_URL =
  "https://raw.githubusercontent.com/FedRAMP/marketplace-fedramp-gov-data/main/data.json";
const CACHE_24H = 24 * 3_600_000;

let discloseCache: { at: number; map: Map<string, DiscloseEntry> } | null = null;
let discloseInFlight: Promise<Map<string, DiscloseEntry>> | null = null;

let fedrampCache: { at: number; map: Map<string, FedrampEntry> } | null = null;
let fedrampInFlight: Promise<Map<string, FedrampEntry>> | null = null;

async function fetchJson(url: string): Promise<unknown | null> {
  try {
    const res = await fetch(url, {
      headers: { "User-Agent": UA, Accept: "application/json" },
      signal: AbortSignal.timeout(10_000),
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

async function loadDisclose(now = Date.now()): Promise<Map<string, DiscloseEntry>> {
  if (discloseCache && now - discloseCache.at < CACHE_24H) return discloseCache.map;
  if (discloseInFlight) return discloseInFlight;
  discloseInFlight = (async () => {
    try {
      const json = await fetchJson(DISCLOSE_URL);
      if (!json) return discloseCache?.map ?? new Map();
      const map = parseDiscloseIo(json);
      if (map.size > 0) discloseCache = { at: Date.now(), map };
      return map.size > 0 ? map : (discloseCache?.map ?? map);
    } catch {
      return discloseCache?.map ?? new Map();
    } finally {
      discloseInFlight = null;
    }
  })();
  return discloseInFlight;
}

async function loadFedramp(now = Date.now()): Promise<Map<string, FedrampEntry>> {
  if (fedrampCache && now - fedrampCache.at < CACHE_24H) return fedrampCache.map;
  if (fedrampInFlight) return fedrampInFlight;
  fedrampInFlight = (async () => {
    try {
      const json = await fetchJson(FEDRAMP_URL);
      if (!json) return fedrampCache?.map ?? new Map();
      const map = parseFedrampMarketplace(json);
      if (map.size > 0) fedrampCache = { at: Date.now(), map };
      return map.size > 0 ? map : (fedrampCache?.map ?? map);
    } catch {
      return fedrampCache?.map ?? new Map();
    } finally {
      fedrampInFlight = null;
    }
  })();
  return fedrampInFlight;
}

export async function fetchSecurityOfficialRecords(
  domain: string,
  now = Date.now(),
): Promise<SecurityOfficialRecords | null> {
  const cleanDomain = domain
    .trim()
    .toLowerCase()
    .replace(/^www\./, "")
    .replace(/\.$/, "");
  if (!cleanDomain) return null;

  const [discloseMap, fedrampMap] = await Promise.all([
    loadDisclose(now).catch(() => new Map<string, DiscloseEntry>()),
    loadFedramp(now).catch(() => new Map<string, FedrampEntry>()),
  ]);
  const vdp = discloseMap.get(cleanDomain) ?? null;
  const fedramp = fedrampMap.get(cleanDomain) ?? null;
  if (!vdp && !fedramp) return null;

  return {
    ...(vdp ? { vdp } : {}),
    ...(fedramp ? { fedramp } : {}),
  };
}
