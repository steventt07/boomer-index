// Server fetchers for verified public Agentic registries (APIs.guru OpenAPI directory,
// official MCP Registry, Is Agentic by Vercel/Ora, and Manufact public MCP catalog).
// Zero paid credits; failures stay neutral (null).
import {
  parseApisGuru,
  parseIsAgenticReport,
  parseManufactCatalogForDomain,
  parseMcpRegistryForDomain,
  reverseDomainPrefix,
  type IsAgenticReportSummary,
  type ManufactMcpSummary,
} from "./agentic-registries";
import type { AgenticOfficialRecords } from "./scoring";

const UA = "BoomerIndex admin@boomer-index.lovable.app";
const APIS_GURU_URL = "https://api.apis.guru/v2/list.json";
const MCP_REGISTRY_URL = "https://registry.modelcontextprotocol.io/v0/servers";
const IS_AGENTIC_API_URL = "https://is-agentic.com/api/v1/report";
const MANUFACT_CATALOG_URL = "https://cloud.manufact.com/api/v1/public/catalog/search";
const CACHE_24H = 24 * 3_600_000;
const CACHE_6H = 6 * 3_600_000;
const MAX_DOMAIN_CACHE = 500;

type ApiEntry = { apiUrl: string; specUrl: string };
let apisGuruCache: { at: number; map: Map<string, ApiEntry> } | null = null;
let apisGuruInFlight: Promise<Map<string, ApiEntry>> | null = null;

type McpEntry = { mcpServerUrl: string; mcpServerName: string } | null;
type IsAgenticEntry = IsAgenticReportSummary | null;
type ManufactEntry = ManufactMcpSummary | null;

const mcpCache = new Map<string, { at: number; value: McpEntry }>();
const isAgenticCache = new Map<string, { at: number; value: IsAgenticEntry }>();
const manufactCache = new Map<string, { at: number; value: ManufactEntry }>();

function getCached<T>(
  cache: Map<string, { at: number; value: T }>,
  domain: string,
  now: number,
): { hit: true; value: T } | { hit: false } {
  const entry = cache.get(domain);
  if (!entry || now - entry.at >= CACHE_6H) return { hit: false };
  return { hit: true, value: entry.value };
}

function setCached<T>(
  cache: Map<string, { at: number; value: T }>,
  domain: string,
  value: T,
  now: number,
): void {
  for (const [key, entry] of cache) {
    if (now - entry.at >= CACHE_6H) cache.delete(key);
  }
  if (cache.size >= MAX_DOMAIN_CACHE && !cache.has(domain)) {
    const oldest = cache.keys().next().value;
    if (oldest !== undefined) cache.delete(oldest);
  }
  cache.set(domain, { at: now, value });
}

async function fetchJsonWithTimeout(url: string, timeoutMs: number): Promise<unknown | null> {
  const res = await fetch(url, {
    headers: { "User-Agent": UA, Accept: "application/json" },
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!res.ok) {
    await res.body?.cancel();
    return null;
  }
  return (await res.json()) as unknown;
}

async function loadApisGuru(now = Date.now()): Promise<Map<string, ApiEntry>> {
  if (apisGuruCache && now - apisGuruCache.at < CACHE_24H) return apisGuruCache.map;
  if (apisGuruInFlight) return apisGuruInFlight;
  apisGuruInFlight = (async () => {
    try {
      const json = await fetchJsonWithTimeout(APIS_GURU_URL, 10_000);
      if (!json) return apisGuruCache?.map ?? new Map();
      const map = parseApisGuru(json);
      if (map.size > 0) apisGuruCache = { at: Date.now(), map };
      return map.size > 0 ? map : (apisGuruCache?.map ?? map);
    } catch {
      return apisGuruCache?.map ?? new Map();
    } finally {
      apisGuruInFlight = null;
    }
  })();
  return apisGuruInFlight;
}

async function loadMcpForDomain(domain: string, now = Date.now()): Promise<McpEntry> {
  const cached = getCached(mcpCache, domain, now);
  if (cached.hit) return cached.value;
  try {
    const json = await fetchJsonWithTimeout(
      `${MCP_REGISTRY_URL}?search=${encodeURIComponent(domain)}&limit=20`,
      5_000,
    );
    if (!json) return null;
    let parsed = parseMcpRegistryForDomain(json, domain);
    if (!parsed) {
      const rev = reverseDomainPrefix(domain);
      if (rev && rev !== domain.trim().toLowerCase().replace(/^www\./, "").replace(/\.$/, "")) {
        const revJson = await fetchJsonWithTimeout(
          `${MCP_REGISTRY_URL}?search=${encodeURIComponent(rev)}&limit=20`,
          5_000,
        );
        if (revJson) parsed = parseMcpRegistryForDomain(revJson, domain);
      }
    }
    setCached(mcpCache, domain, parsed, now);
    return parsed;
  } catch {
    return null;
  }
}

async function loadIsAgenticForDomain(domain: string, now = Date.now()): Promise<IsAgenticEntry> {
  const cached = getCached(isAgenticCache, domain, now);
  if (cached.hit) return cached.value;
  try {
    const json = await fetchJsonWithTimeout(
      `${IS_AGENTIC_API_URL}?url=${encodeURIComponent(`https://${domain}`)}`,
      5_000,
    );
    const parsed = json ? parseIsAgenticReport(json, domain) : null;
    setCached(isAgenticCache, domain, parsed, now);
    return parsed;
  } catch {
    return null;
  }
}

async function loadManufactForDomain(domain: string, now = Date.now()): Promise<ManufactEntry> {
  const cached = getCached(manufactCache, domain, now);
  if (cached.hit) return cached.value;
  const stem = domain.split(".")[0]?.trim() ?? "";
  if (stem.length < 2) return null;
  try {
    const json = await fetchJsonWithTimeout(
      `${MANUFACT_CATALOG_URL}?q=${encodeURIComponent(stem)}&limit=10`,
      6_000,
    );
    const parsed = json ? parseManufactCatalogForDomain(json, domain) : null;
    setCached(manufactCache, domain, parsed, now);
    return parsed;
  } catch {
    return null;
  }
}

export async function fetchAgenticOfficialRecords(
  domain: string,
  now = Date.now(),
): Promise<AgenticOfficialRecords | null> {
  const cleanDomain = domain
    .trim()
    .toLowerCase()
    .replace(/^www\./, "")
    .replace(/\.$/, "");
  if (!cleanDomain) return null;

  const [apisGuru, mcp, isAgentic, manufactMcp] = await Promise.all([
    loadApisGuru(now).catch(() => new Map<string, ApiEntry>()),
    loadMcpForDomain(cleanDomain, now).catch(() => null),
    loadIsAgenticForDomain(cleanDomain, now).catch(() => null),
    loadManufactForDomain(cleanDomain, now).catch(() => null),
  ]);
  const apiEntry = apisGuru.get(cleanDomain);
  if (!apiEntry && !mcp && !isAgentic && !manufactMcp) return null;

  const mcpFields: Partial<AgenticOfficialRecords> = mcp
    ? { mcpServerUrl: mcp.mcpServerUrl, mcpServerName: mcp.mcpServerName }
    : manufactMcp
      ? {
          mcpServerUrl: manufactMcp.serverUrl,
          mcpServerName: manufactMcp.name,
          mcpSourceLabel: "Manufact",
        }
      : {};

  return {
    ...(apiEntry ? { publicApiUrl: apiEntry.apiUrl, openApiUrl: apiEntry.specUrl } : {}),
    ...mcpFields,
    ...(isAgentic ? { isAgentic } : {}),
    ...(manufactMcp ? { manufactMcp } : {}),
  };
}
