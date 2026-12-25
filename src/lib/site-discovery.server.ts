import { contextRequest } from "./boomer.server";
// Server caller for context.dev site-map discovery (2 parallel GET /v1/web/urls calls, 1 credit each).
// Failures/timeouts degrade neutrally with no URLs; 402/429 surfaces quota status.
import {
  SITE_DISCOVERY_EXCLUDE_URL_REGEX,
  SITE_DISCOVERY_HOST_ROOTS_MAX_LINKS,
  SITE_DISCOVERY_HOST_ROOTS_URL_REGEX,
  SITE_DISCOVERY_MAX_LINKS,
  SITE_DISCOVERY_URL_REGEX,
  classifySiteUrls,
  rankChangelogCandidates,
  type SiteDiscoveryClassification,
  type SiteDiscoverySummary,
} from "./site-discovery";

const API = "https://api.context.dev/v1";
export const MAP_TIMEOUT_MS = 25_000;

export type SiteDiscoveryFetchResult = {
  ok: boolean;
  quota: boolean;
  status: number;
  discovery: SiteDiscoveryClassification | null;
  summary: SiteDiscoverySummary | null;
  changelogUrls: string[];
};

type MapCallOutcome = {
  ok: boolean;
  quota: boolean;
  status: number;
  urls: string[];
  creditsUsed: number;
};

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

function extractUrlStrings(rawUrls: unknown[]): string[] {
  const out: string[] = [];
  for (const item of rawUrls) {
    if (typeof item === "string") {
      out.push(item);
      continue;
    }
    if (item && typeof item === "object" && !Array.isArray(item)) {
      const url = (item as Record<string, unknown>)["url"];
      if (typeof url === "string") out.push(url);
    }
  }
  return out;
}

async function fetchMapCall(
  label: "host_roots" | "paths",
  cleanDomain: string,
  params: URLSearchParams,
  key: string,
): Promise<MapCallOutcome> {
  try {
    const res = await contextRequest(`${API}/web/urls?${params.toString()}`, {
      method: "GET",
      headers: {
        Authorization: `Bearer ${key}`,
        Accept: "application/json",
      },
      signal: AbortSignal.timeout(MAP_TIMEOUT_MS),
    });

    if (res.status === 402 || res.status === 429) {
      await res.body?.cancel();
      console.warn(`[site-discovery] ${label} ${cleanDomain} quota (${res.status})`);
      return { ok: false, quota: true, status: res.status, urls: [], creditsUsed: 0 };
    }

    if (!res.ok) {
      await res.body?.cancel();
      console.warn(`[site-discovery] ${label} ${cleanDomain} http_${res.status}`);
      return { ok: false, quota: false, status: res.status, urls: [], creditsUsed: 0 };
    }

    const json = parseJsonRecord(await res.text());
    const rawUrls = json?.["urls"];
    if (!Array.isArray(rawUrls)) {
      console.warn(`[site-discovery] ${label} ${cleanDomain} invalid_body (${res.status})`);
      return { ok: false, quota: false, status: res.status, urls: [], creditsUsed: 0 };
    }

    const keyMeta = json?.["key_metadata"];
    const consumed =
      keyMeta && typeof keyMeta === "object" && !Array.isArray(keyMeta)
        ? (keyMeta as Record<string, unknown>)["credits_consumed"]
        : undefined;
    const creditsUsed =
      typeof consumed === "number" && Number.isFinite(consumed) && consumed >= 0 ? consumed : 1;

    return {
      ok: true,
      quota: false,
      status: res.status,
      urls: extractUrlStrings(rawUrls),
      creditsUsed,
    };
  } catch (err) {
    const reason =
      err instanceof Error && err.name === "TimeoutError"
        ? "timeout"
        : err instanceof Error && err.name === "AbortError"
          ? "abort"
          : "network_error";
    console.warn(`[site-discovery] ${label} ${cleanDomain} ${reason}`);
    return { ok: false, quota: false, status: 0, urls: [], creditsUsed: 0 };
  }
}

/**
 * Runs two parallel site-map discovery calls for `domain` (subdomain roots + filtered paths)
 * and classifies same-site HTTPS leads without letting large API-doc trees crowd out roots.
 */
export async function fetchSiteDiscovery(
  domain: string,
  key: string,
  now = Date.now(),
): Promise<SiteDiscoveryFetchResult> {
  const cleanDomain = domain
    .trim()
    .toLowerCase()
    .replace(/^www\./, "")
    .replace(/\.$/, "");
  if (!cleanDomain || !key) {
    return {
      ok: false,
      quota: false,
      status: 0,
      discovery: null,
      summary: null,
      changelogUrls: [],
    };
  }

  const hostRootsParams = new URLSearchParams({
    domain: cleanDomain,
    includeSubdomains: "true",
    urlRegex: SITE_DISCOVERY_HOST_ROOTS_URL_REGEX,
    maxLinks: String(SITE_DISCOVERY_HOST_ROOTS_MAX_LINKS),
  });

  const pathsParams = new URLSearchParams({
    domain: cleanDomain,
    includeSubdomains: "true",
    urlRegex: SITE_DISCOVERY_URL_REGEX,
    excludeUrlRegex: SITE_DISCOVERY_EXCLUDE_URL_REGEX,
    maxLinks: String(SITE_DISCOVERY_MAX_LINKS),
  });

  const [hostRoots, paths] = await Promise.all([
    fetchMapCall("host_roots", cleanDomain, hostRootsParams, key),
    fetchMapCall("paths", cleanDomain, pathsParams, key),
  ]);

  if (hostRoots.quota || paths.quota) {
    const status = hostRoots.quota ? hostRoots.status : paths.status;
    return {
      ok: false,
      quota: true,
      status,
      discovery: null,
      summary: null,
      changelogUrls: [],
    };
  }

  if (!hostRoots.ok && !paths.ok) {
    const status = paths.status || hostRoots.status;
    return {
      ok: false,
      quota: false,
      status,
      discovery: null,
      summary: null,
      changelogUrls: [],
    };
  }

  const mergedUrls = [...hostRoots.urls, ...paths.urls];
  const discovery = classifySiteUrls(mergedUrls, cleanDomain);
  const changelogUrls = rankChangelogCandidates(mergedUrls, cleanDomain, 3);
  const creditsUsed =
    (hostRoots.ok ? hostRoots.creditsUsed : 0) + (paths.ok ? paths.creditsUsed : 0);

  const summary: SiteDiscoverySummary = {
    mappedAt: new Date(now).toISOString(),
    statusPageUrl: discovery.statusPageUrl,
    changelogUrl: discovery.changelogUrl,
    advisoryPageUrl: discovery.advisoryPageUrls[0] ?? null,
    openApiUrl: discovery.openApiUrl,
    developerDocsUrl: discovery.developerDocsUrl,
    mcpUrl: discovery.mcpUrl,
    sdkDocsUrl: discovery.sdkDocsUrl,
    creditsUsed,
  };

  return {
    ok: true,
    quota: false,
    status: paths.ok ? paths.status : hostRoots.status,
    discovery,
    summary,
    changelogUrls,
  };
}
