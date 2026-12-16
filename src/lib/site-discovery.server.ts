// Server caller for context.dev site-map discovery (GET /v1/web/urls, 1 credit per call).
// Failures/timeouts degrade neutrally with no URLs; 402/429 surfaces quota status.
import {
  SITE_DISCOVERY_EXCLUDE_URL_REGEX,
  SITE_DISCOVERY_MAX_LINKS,
  SITE_DISCOVERY_URL_REGEX,
  classifySiteUrls,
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

/** Runs one site-map discovery call for `domain` and classifies same-site HTTPS leads. */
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
    return { ok: false, quota: false, status: 0, discovery: null, summary: null };
  }

  const params = new URLSearchParams({
    domain: cleanDomain,
    includeSubdomains: "true",
    urlRegex: SITE_DISCOVERY_URL_REGEX,
    excludeUrlRegex: SITE_DISCOVERY_EXCLUDE_URL_REGEX,
    maxLinks: String(SITE_DISCOVERY_MAX_LINKS),
  });

  try {
    const res = await fetch(`${API}/web/urls?${params.toString()}`, {
      method: "GET",
      headers: {
        Authorization: `Bearer ${key}`,
        Accept: "application/json",
      },
      signal: AbortSignal.timeout(MAP_TIMEOUT_MS),
    });

    if (res.status === 402 || res.status === 429) {
      await res.body?.cancel();
      return { ok: false, quota: true, status: res.status, discovery: null, summary: null };
    }

    if (!res.ok) {
      await res.body?.cancel();
      return { ok: false, quota: false, status: res.status, discovery: null, summary: null };
    }

    const json = parseJsonRecord(await res.text());
    const rawUrls = json?.["urls"];
    if (!Array.isArray(rawUrls)) {
      return { ok: false, quota: false, status: res.status, discovery: null, summary: null };
    }

    const discovery = classifySiteUrls(extractUrlStrings(rawUrls), cleanDomain);
    const keyMeta = json?.["key_metadata"];
    const consumed =
      keyMeta && typeof keyMeta === "object" && !Array.isArray(keyMeta)
        ? (keyMeta as Record<string, unknown>)["credits_consumed"]
        : undefined;
    const creditsUsed =
      typeof consumed === "number" && Number.isFinite(consumed) && consumed >= 0 ? consumed : 1;

    const summary: SiteDiscoverySummary = {
      mappedAt: new Date(now).toISOString(),
      statusPageUrl: discovery.statusPageUrl,
      changelogUrl: discovery.changelogUrl,
      advisoryPageUrl: discovery.advisoryPageUrls[0] ?? null,
      openApiUrl: discovery.openApiUrl,
      developerDocsUrl: discovery.developerDocsUrl,
      mcpUrl: discovery.mcpUrl,
      creditsUsed,
    };

    return { ok: true, quota: false, status: res.status, discovery, summary };
  } catch {
    return { ok: false, quota: false, status: 0, discovery: null, summary: null };
  }
}
