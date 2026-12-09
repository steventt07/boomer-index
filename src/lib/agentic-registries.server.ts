// Server fetchers for verified public Agentic registries (APIs.guru OpenAPI directory and official MCP Registry).
// Zero paid credits; failures stay neutral (null).
import { parseApisGuru, parseMcpRegistryForDomain } from "./agentic-registries";
import type { AgenticOfficialRecords } from "./scoring";

const UA = "BoomerIndex admin@boomer-index.lovable.app";
const APIS_GURU_URL = "https://api.apis.guru/v2/list.json";
const MCP_REGISTRY_URL = "https://registry.modelcontextprotocol.io/v0/servers";
const CACHE_24H = 24 * 3_600_000;
const CACHE_6H = 6 * 3_600_000;
const MAX_MCP_CACHE = 500;

type ApiEntry = { apiUrl: string; specUrl: string };
let apisGuruCache: { at: number; map: Map<string, ApiEntry> } | null = null;
let apisGuruInFlight: Promise<Map<string, ApiEntry>> | null = null;

type McpEntry = { mcpServerUrl: string; mcpServerName: string } | null;
const mcpCache = new Map<string, { at: number; value: McpEntry }>();

function setMcpCache(domain: string, value: McpEntry, now: number) {
  for (const [key, entry] of mcpCache) {
    if (now - entry.at >= CACHE_6H) mcpCache.delete(key);
  }
  if (mcpCache.size >= MAX_MCP_CACHE && !mcpCache.has(domain)) {
    const oldest = mcpCache.keys().next().value;
    if (oldest !== undefined) mcpCache.delete(oldest);
  }
  mcpCache.set(domain, { at: now, value });
}

async function loadApisGuru(now = Date.now()): Promise<Map<string, ApiEntry>> {
  if (apisGuruCache && now - apisGuruCache.at < CACHE_24H) return apisGuruCache.map;
  if (apisGuruInFlight) return apisGuruInFlight;
  apisGuruInFlight = (async () => {
    try {
      const res = await fetch(APIS_GURU_URL, {
        headers: { "User-Agent": UA, Accept: "application/json" },
        signal: AbortSignal.timeout(10_000),
      });
      if (!res.ok) {
        await res.body?.cancel();
        return apisGuruCache?.map ?? new Map();
      }
      const json = (await res.json()) as unknown;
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
  const hit = mcpCache.get(domain);
  if (hit && now - hit.at < CACHE_6H) return hit.value;
  try {
    const res = await fetch(`${MCP_REGISTRY_URL}?search=${encodeURIComponent(domain)}&limit=20`, {
      headers: { "User-Agent": UA, Accept: "application/json" },
      signal: AbortSignal.timeout(5_000),
    });
    if (!res.ok) {
      await res.body?.cancel();
      return null;
    }
    const json = (await res.json()) as unknown;
    const parsed = parseMcpRegistryForDomain(json, domain);
    setMcpCache(domain, parsed, now);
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

  const [apisGuru, mcp] = await Promise.all([
    loadApisGuru(now).catch(() => new Map<string, ApiEntry>()),
    loadMcpForDomain(cleanDomain, now).catch(() => null),
  ]);
  const apiEntry = apisGuru.get(cleanDomain);
  if (!apiEntry && !mcp) return null;

  return {
    ...(apiEntry ? { publicApiUrl: apiEntry.apiUrl, openApiUrl: apiEntry.specUrl } : {}),
    ...(mcp ? { mcpServerUrl: mcp.mcpServerUrl, mcpServerName: mcp.mcpServerName } : {}),
  };
}
