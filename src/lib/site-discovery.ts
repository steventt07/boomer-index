// Pure site-map discovery URL regexes and canonical classifiers. Browser-safe, zero network/I/O.
import { isSafePublicHttpsUrl } from "./status-page";

export const SITE_DISCOVERY_HOST_ROOTS_MAX_LINKS = 50;
export const SITE_DISCOVERY_MAX_LINKS = 100;

// RE2-compatible (<= 256 chars) filter capturing subdomain roots before high-volume API docs saturate path links.
export const SITE_DISCOVERY_HOST_ROOTS_URL_REGEX =
  "(?i)^https://(status|mcp|trust|security|psirt|developers?|docs|platform|api|help|support)\\.[^/]+/?$";

// RE2-compatible (<= 256 chars) filter for candidate trust, status, release, advisory, API, SDK, and MCP pages.
export const SITE_DISCOVERY_URL_REGEX =
  "(?i)(?:^https://(?:status|mcp|trust|security|psirt|developers?|docs|platform|api)\\.|/(?:status|changelog|release-notes|releases|whats-new|security-advisor|advisories|security-bulletins?|psirt|openapi|swagger|api-reference|mcp|sdks?|cli|libraries))";

// RE2-compatible (<= 256 chars) exclusion for locale duplicates, noisy API references, blogs/press, forums, and app directories.
export const SITE_DISCOVERY_EXCLUDE_URL_REGEX =
  "(?i)(?:^https://(?:community|discuss|forums?)\\.|/[a-z]{2}-[a-z]{2}(?:/|$)|/(?:ja|ko|zh|de|fr|es|pt)(?:/|$)|/(?:integrations|apps|marketplace|api-reference|reference|press|blog|forums?|discussions?)(?:/|$)|/docs/api(?:/|$))";

export type SiteDiscoveryClassification = {
  statusPageUrl: string | null;
  changelogUrl: string | null;
  advisoryPageUrls: string[];
  openApiUrl: string | null;
  developerDocsUrl: string | null;
  mcpUrl: string | null;
  sdkDocsUrl: string | null;
  developerHosts: string[];
};

export type SiteDiscoverySummary = {
  mappedAt: string;
  statusPageUrl: string | null;
  changelogUrl: string | null;
  advisoryPageUrl: string | null;
  openApiUrl: string | null;
  developerDocsUrl: string | null;
  mcpUrl: string | null;
  sdkDocsUrl?: string | null;
  creditsUsed: number;
};

const MULTI_LEVEL_TLDS = new Set([
  "co.uk",
  "org.uk",
  "ac.uk",
  "gov.uk",
  "com.au",
  "net.au",
  "org.au",
  "co.jp",
  "ne.jp",
  "or.jp",
  "co.nz",
  "co.za",
  "com.br",
  "com.cn",
  "com.hk",
  "com.mx",
  "com.sg",
  "com.tw",
  "co.in",
  "co.kr",
  "co.il",
  "com.tr",
  "com.ar",
  "com.id",
]);

const LOCALE_SEGMENT_RE = /(?:^|\/)(?:[a-z]{2}-[a-z]{2}|ja|ko|zh|de|fr|es|pt)(?:\/|$)/i;
const MARKETPLACE_SEGMENT_RE = /(?:^|\/)(?:integrations|apps|marketplace)(?:\/|$)/i;
const STATIC_ASSET_RE =
  /\.(?:png|jpe?g|gif|svg|ico|webp|css|js|mjs|cjs|woff2?|ttf|eot|pdf|zip|gz|xml|txt)$/i;
const SPEC_OR_ASSET_RE =
  /\.(?:png|jpe?g|gif|svg|ico|webp|css|js|mjs|cjs|woff2?|ttf|eot|pdf|zip|gz)$/i;
const EDITORIAL_SEGMENT_RE =
  /^(?:blog|news|press|careers|jobs|legal|privacy|terms|pricing|events|webinars|podcast|community|forum|cookies?)$/i;
const ADVISORY_SEGMENT_RE =
  /^(?:security-advisor(?:y|ies)|advisories|security-bulletins?|bulletins|psirt|product-security-advisories|security-updates|cve-advisories)$/i;
const PRIMARY_CHANGELOG_SEGMENT_RE = /^(?:changelogs?|release[-_]?notes?)$/i;
const SECONDARY_CHANGELOG_SEGMENT_RE = /^(?:releases|whats-new)$/i;
const CHANGELOG_SEGMENT_RE = /^(?:changelogs?|release[-_]?notes?|releases|whats-new)$/i;
const DOCS_OR_DEV_HOST_RE = /^(?:docs|developers?)(?:\.|$)/;
const MCP_SEGMENT_RE = /^(?:mcp|mcp-server|model-context-protocol|modelcontextprotocol)$/i;
const SDK_DOCS_SEGMENT_RE = /^(?:sdks?|cli|libraries|client-libraries|developer-tools)$/i;
const DEV_SUBDOMAIN_HOST_RE = /^(?:developers?|docs?|platform|api|dev|mcp)(?:\.|$)/;

type RankedCandidate = {
  url: string;
  tier: number;
  hasQuery: boolean;
  segments: number;
};

function cleanHost(host: string): string {
  return host
    .trim()
    .toLowerCase()
    .replace(/^www\./, "")
    .replace(/\.$/, "");
}

/** Extracts the company's registrable domain, preserving common two-level public suffixes. */
export function registrableDomain(host: string): string {
  const cleaned = cleanHost(host);
  const labels = cleaned.split(".").filter(Boolean);
  if (labels.length <= 2) return labels.join(".");
  const tail2 = labels.slice(-2).join(".");
  if (MULTI_LEVEL_TLDS.has(tail2) && labels.length >= 3) {
    return labels.slice(-3).join(".");
  }
  return tail2;
}

/** Validates that a candidate URL is public HTTPS on the company's registrable domain or a subdomain. */
export function isSameSiteHttpsUrl(rawUrl: unknown, companyDomain: string): string | null {
  if (typeof rawUrl !== "string") return null;
  const trimmed = rawUrl.trim();
  if (!trimmed || !isSafePublicHttpsUrl(trimmed)) return null;
  const root = registrableDomain(companyDomain);
  if (!root) return null;
  try {
    const parsed = new URL(trimmed);
    const host = parsed.hostname.toLowerCase().replace(/\.$/, "");
    if (host !== root && !host.endsWith(`.${root}`)) return null;
    parsed.hash = "";
    return parsed.href;
  } catch {
    return null;
  }
}

/** Returns true for locale-duplicated paths or integration/marketplace directory URLs. */
export function isExcludedDiscoveryPath(pathname: string): boolean {
  return LOCALE_SEGMENT_RE.test(pathname) || MARKETPLACE_SEGMENT_RE.test(pathname);
}

function hostPrefixFor(parsed: URL, rootDomain: string): string {
  const host = parsed.hostname.toLowerCase().replace(/\.$/, "");
  if (host === rootDomain) return "";
  return host.slice(0, -(rootDomain.length + 1));
}

function pathSegments(parsed: URL): string[] {
  return parsed.pathname
    .split("/")
    .filter(Boolean)
    .map((segment) => segment.toLowerCase());
}

const DATE_SLUG_RE =
  /(?:^|[-_])(?:19|20)\d{2}[-_](?:0[1-9]|1[0-2])(?:[-_](?:0[1-9]|[12]\d|3[01]))?(?:$|[-_])|(?:^|[-_])(?:19|20)\d{2}(?:0[1-9]|1[0-2])(?:0[1-9]|[12]\d|3[01])(?:$|[-_])/;
const ADVISORY_LEAF_PREFIX_RE =
  /^(?:security-advisor(?:y|ies)|advisor(?:y|ies)|security-bulletins?|bulletins?|sa)-.+/i;

/** Returns true when a URL path looks like an individual advisory detail/leaf page rather than an index. */
export function isAdvisoryLeafUrl(rawOrUrl: URL | string): boolean {
  let parsed: URL;
  try {
    parsed = typeof rawOrUrl === "string" ? new URL(rawOrUrl) : rawOrUrl;
  } catch {
    return false;
  }
  const segments = pathSegments(parsed);
  if (segments.length > 5) return true;
  if (segments.some((s) => /\bcve-\d{4}-\d{4,}\b/i.test(s) || DATE_SLUG_RE.test(s))) return true;
  const last = segments.at(-1) ?? "";
  if (ADVISORY_LEAF_PREFIX_RE.test(last)) return true;
  const secondLast = segments.at(-2) ?? "";
  if (
    segments.length >= 2 &&
    ADVISORY_SEGMENT_RE.test(secondLast) &&
    !ADVISORY_SEGMENT_RE.test(last)
  ) {
    return true;
  }
  return false;
}

function advisoryTier(parsed: URL, rootDomain: string): number | null {
  if (isExcludedDiscoveryPath(parsed.pathname) || STATIC_ASSET_RE.test(parsed.pathname)) {
    return null;
  }
  const segments = pathSegments(parsed);
  if (segments.some((segment) => EDITORIAL_SEGMENT_RE.test(segment))) return null;
  const last = segments.at(-1) ?? "";
  const secondLast = segments.at(-2) ?? "";
  const prefix = hostPrefixFor(parsed, rootDomain);

  if (!isAdvisoryLeafUrl(parsed)) {
    if (segments.length >= 1 && segments.length <= 4 && ADVISORY_SEGMENT_RE.test(last)) {
      return 0;
    }
    if ((prefix === "psirt" || prefix.startsWith("psirt.")) && segments.length <= 2) {
      return 1;
    }
    if (
      segments.length >= 1 &&
      segments.length <= 3 &&
      segments.some((segment) =>
        /security-advisor|advisories|security-bulletin|psirt/i.test(segment),
      )
    ) {
      return 1;
    }
    if (
      (segments.length === 2 && segments[0] === "trust" && segments[1] === "security") ||
      (segments.length === 1 &&
        last === "security" &&
        (prefix === "" || prefix === "trust" || prefix === "security"))
    ) {
      return 2;
    }
    return null;
  }

  if (
    segments.length <= 5 &&
    (ADVISORY_SEGMENT_RE.test(secondLast) ||
      segments.some((segment) =>
        /security-advisor|advisories|security-bulletin|psirt/i.test(segment),
      ))
  ) {
    return 3;
  }
  return null;
}

/** Returns the index tier (0–2) when a same-site HTTPS URL is a non-leaf security index page, else null. */
export function advisoryIndexTier(rawUrl: unknown, companyDomain: string): number | null {
  const cleanUrl = isSameSiteHttpsUrl(rawUrl, companyDomain);
  if (!cleanUrl) return null;
  const root = registrableDomain(companyDomain);
  try {
    const tier = advisoryTier(new URL(cleanUrl), root);
    return tier !== null && tier <= 2 ? tier : null;
  } catch {
    return null;
  }
}

/** Returns true when a same-site HTTPS URL is a dedicated advisory/bulletin index page (excludes generic `/security`). */
export function isDedicatedAdvisoryIndexUrl(rawUrl: unknown, companyDomain: string): boolean {
  const tier = advisoryIndexTier(rawUrl, companyDomain);
  return tier !== null && tier <= 1;
}

/** Returns true only when a same-site HTTPS URL looks like a dedicated security-advisory or bulletin page. */
export function looksLikeAdvisoryPageUrl(rawUrl: unknown, companyDomain: string): boolean {
  const cleanUrl = isSameSiteHttpsUrl(rawUrl, companyDomain);
  if (!cleanUrl) return false;
  const root = registrableDomain(companyDomain);
  try {
    const tier = advisoryTier(new URL(cleanUrl), root);
    return tier !== null && (tier <= 1 || tier === 3);
  } catch {
    return false;
  }
}

function statusTier(parsed: URL, rootDomain: string): number | null {
  if (isExcludedDiscoveryPath(parsed.pathname) || STATIC_ASSET_RE.test(parsed.pathname)) {
    return null;
  }
  const segments = pathSegments(parsed);
  if (
    segments.some(
      (segment) =>
        EDITORIAL_SEGMENT_RE.test(segment) ||
        segment === "docs" ||
        segment === "api" ||
        segment === "status-codes" ||
        segment === "http-status",
    )
  ) {
    return null;
  }
  const prefix = hostPrefixFor(parsed, rootDomain);
  if (prefix === "status" || prefix.startsWith("status.")) {
    if (segments.length === 0) return 0;
    if (segments.length <= 1) return 1;
    return null;
  }
  const last = segments.at(-1) ?? "";
  if (
    segments.length >= 1 &&
    segments.length <= 2 &&
    /^(?:status|system-status|service-status)$/i.test(last)
  ) {
    return 2;
  }
  return null;
}

function normalizeChangelogSegments(segments: readonly string[]): string[] {
  const stripped = segments.map((segment) => segment.replace(/\.html?$/i, ""));
  return stripped.length > 1 && stripped[stripped.length - 1] === "index"
    ? stripped.slice(0, -1)
    : stripped;
}

function changelogTier(parsed: URL, rootDomain: string): number | null {
  if (isExcludedDiscoveryPath(parsed.pathname) || STATIC_ASSET_RE.test(parsed.pathname)) {
    return null;
  }
  if (/\/20\d{2}\/\d{2}\//.test(parsed.pathname)) return null;
  const rawSegments = pathSegments(parsed);
  if (rawSegments.some((segment) => EDITORIAL_SEGMENT_RE.test(segment))) return null;
  const norm = normalizeChangelogSegments(rawSegments);
  const prefix = hostPrefixFor(parsed, rootDomain);
  const isDocsOrDevHost = DOCS_OR_DEV_HOST_RE.test(prefix);
  if ((prefix === "changelog" || prefix === "releases") && norm.length === 0) {
    return 0;
  }
  const last = norm.at(-1) ?? "";
  if (
    isDocsOrDevHost &&
    norm.length >= 1 &&
    norm.length <= 3 &&
    PRIMARY_CHANGELOG_SEGMENT_RE.test(last)
  ) {
    return 0;
  }
  if (norm.length >= 1 && norm.length <= 2 && PRIMARY_CHANGELOG_SEGMENT_RE.test(last)) {
    return 1;
  }
  if (
    isDocsOrDevHost &&
    norm.length >= 1 &&
    norm.length <= 3 &&
    SECONDARY_CHANGELOG_SEGMENT_RE.test(last)
  ) {
    return 1;
  }
  if (isDocsOrDevHost && norm.length === 4 && PRIMARY_CHANGELOG_SEGMENT_RE.test(last)) {
    return 1;
  }
  if (
    norm.length === 2 &&
    PRIMARY_CHANGELOG_SEGMENT_RE.test(norm[0] ?? "") &&
    !/\b(?:19|20)\d{2}\b/.test(norm[1] ?? "") &&
    !/^(?:19|20)\d{2}[-_]/.test(norm[1] ?? "") &&
    /^[a-z0-9-]{2,20}$/.test(norm[1] ?? "")
  ) {
    return 2;
  }
  if (norm.length >= 1 && norm.length <= 2 && SECONDARY_CHANGELOG_SEGMENT_RE.test(last)) {
    return 3;
  }
  if (
    norm.length >= 1 &&
    norm.length <= 3 &&
    norm.some((segment) => CHANGELOG_SEGMENT_RE.test(segment))
  ) {
    return 4;
  }
  return null;
}

const FORUM_SUBDOMAIN_LABEL_RE = /^(?:community|discuss|forums?)$/i;
const FORUM_PATH_SEGMENT_RE =
  /^(?:community|discuss|discussions?|forums?|threads?|topics?|questions|q-and-a)$/i;

/** Returns true when a URL points to a community/forum/discussion host or thread path. */
export function isForumOrCommunityUrl(rawOrUrl: URL | string, companyDomain?: string): boolean {
  let parsed: URL;
  try {
    parsed = typeof rawOrUrl === "string" ? new URL(rawOrUrl.trim()) : rawOrUrl;
  } catch {
    return false;
  }
  const host = parsed.hostname
    .toLowerCase()
    .replace(/^www\./, "")
    .replace(/\.$/, "");
  const root = companyDomain ? registrableDomain(companyDomain) : registrableDomain(host);
  if (root && host !== root && host.endsWith(`.${root}`)) {
    const subPrefix = host.slice(0, -(root.length + 1));
    if (subPrefix.split(".").some((label) => FORUM_SUBDOMAIN_LABEL_RE.test(label))) {
      return true;
    }
  } else {
    const hostLabels = host.split(".");
    if (hostLabels.slice(0, -2).some((label) => FORUM_SUBDOMAIN_LABEL_RE.test(label))) {
      return true;
    }
  }
  const segments = pathSegments(parsed);
  if (segments.some((segment) => FORUM_PATH_SEGMENT_RE.test(segment))) {
    return true;
  }
  if (segments[0] === "t" && segments.length >= 2) {
    return true;
  }
  for (let i = 0; i < segments.length; i += 1) {
    if (segments[i] !== "t") continue;
    const next1 = segments[i + 1] ?? "";
    const next2 = segments[i + 2] ?? "";
    if (/^\d+$/.test(next1) || /^\d+$/.test(next2)) {
      return true;
    }
  }
  return false;
}

function openApiTier(parsed: URL, rootDomain: string): number | null {
  if (
    isForumOrCommunityUrl(parsed, rootDomain) ||
    isExcludedDiscoveryPath(parsed.pathname) ||
    SPEC_OR_ASSET_RE.test(parsed.pathname)
  ) {
    return null;
  }
  const segments = pathSegments(parsed);
  if (segments.some((segment) => EDITORIAL_SEGMENT_RE.test(segment))) return null;
  if (/\/(?:openapi|swagger)\.(?:json|ya?ml)$/i.test(parsed.pathname)) {
    return 0;
  }
  if (
    segments.length >= 1 &&
    segments.length <= 3 &&
    segments.some((segment) =>
      /^(?:openapi|swagger|api-spec|openapi-spec)(?:[-_](?:spec|docs?|schema|reference|v\d+))?$/i.test(
        segment,
      ),
    )
  ) {
    return 1;
  }
  return null;
}

function developerDocsTier(parsed: URL, rootDomain: string): number | null {
  if (
    isForumOrCommunityUrl(parsed, rootDomain) ||
    isExcludedDiscoveryPath(parsed.pathname) ||
    STATIC_ASSET_RE.test(parsed.pathname)
  ) {
    return null;
  }
  const segments = pathSegments(parsed);
  if (
    segments.some(
      (segment) =>
        EDITORIAL_SEGMENT_RE.test(segment) ||
        CHANGELOG_SEGMENT_RE.test(segment) ||
        MCP_SEGMENT_RE.test(segment) ||
        ADVISORY_SEGMENT_RE.test(segment) ||
        segment === "status",
    )
  ) {
    return null;
  }
  const prefix = hostPrefixFor(parsed, rootDomain);
  const isDevSubdomain = /^(?:developers?|api|platform)(?:\.|$)/.test(prefix);
  if (isDevSubdomain && segments.length <= 1) return 0;
  const joined = segments.join("/");
  if (
    segments.length >= 1 &&
    segments.length <= 2 &&
    /^(?:api-reference|api-docs|developers?|docs\/api)$/i.test(joined)
  ) {
    return 0;
  }
  if (
    prefix === "docs" &&
    segments.length >= 1 &&
    segments.length <= 2 &&
    /^(?:api|api-reference|api-docs|developers?|reference)$/i.test(segments[0] ?? "")
  ) {
    return 1;
  }
  if (isDevSubdomain && segments.length <= 2) return 1;
  return null;
}

function sdkDocsTier(parsed: URL, rootDomain: string): number | null {
  if (
    isForumOrCommunityUrl(parsed, rootDomain) ||
    isExcludedDiscoveryPath(parsed.pathname) ||
    STATIC_ASSET_RE.test(parsed.pathname)
  ) {
    return null;
  }
  const segments = pathSegments(parsed);
  if (segments.some((segment) => EDITORIAL_SEGMENT_RE.test(segment))) return null;
  if (segments.length < 1 || segments.length > 3) return null;
  const last = segments.at(-1) ?? "";
  const prefix = hostPrefixFor(parsed, rootDomain);
  const isDevHost = /^(?:developers?|docs?|platform|api)(?:\.|$)/.test(prefix);
  if (isDevHost && SDK_DOCS_SEGMENT_RE.test(last)) return 0;
  if (SDK_DOCS_SEGMENT_RE.test(last)) return 1;
  if (segments.some((segment) => SDK_DOCS_SEGMENT_RE.test(segment))) return 2;
  return null;
}

function mcpTier(parsed: URL, rootDomain: string): number | null {
  if (
    isForumOrCommunityUrl(parsed, rootDomain) ||
    isExcludedDiscoveryPath(parsed.pathname) ||
    STATIC_ASSET_RE.test(parsed.pathname)
  ) {
    return null;
  }
  const segments = pathSegments(parsed);
  if (segments.some((segment) => EDITORIAL_SEGMENT_RE.test(segment))) return null;
  const prefix = hostPrefixFor(parsed, rootDomain);
  if (prefix === "mcp" && segments.length <= 1) return 0;
  const last = segments.at(-1) ?? "";
  if (segments.length >= 1 && segments.length <= 4 && MCP_SEGMENT_RE.test(last)) {
    return 0;
  }
  if (
    segments.length >= 1 &&
    segments.length <= 4 &&
    segments.some((segment) => MCP_SEGMENT_RE.test(segment))
  ) {
    return 1;
  }
  return null;
}

function rankCandidates(candidates: RankedCandidate[]): string[] {
  return [...candidates]
    .sort(
      (a, b) =>
        a.tier - b.tier ||
        Number(a.hasQuery) - Number(b.hasQuery) ||
        a.segments - b.segments ||
        a.url.length - b.url.length ||
        a.url.localeCompare(b.url),
    )
    .map((item) => item.url);
}

/** Returns up to `limit` ranked same-site changelog / release-notes URLs. */
export function rankChangelogCandidates(
  urls: readonly string[],
  companyDomain: string,
  limit = 3,
): string[] {
  const root = registrableDomain(companyDomain);
  if (!root) return [];
  const seen = new Set<string>();
  const candidates: RankedCandidate[] = [];
  for (const raw of urls) {
    const cleanUrl = isSameSiteHttpsUrl(raw, root);
    if (!cleanUrl || seen.has(cleanUrl)) continue;
    seen.add(cleanUrl);
    let parsed: URL;
    try {
      parsed = new URL(cleanUrl);
    } catch {
      continue;
    }
    const cTier = changelogTier(parsed, root);
    if (cTier !== null) {
      candidates.push({
        url: cleanUrl,
        tier: cTier,
        hasQuery: parsed.search.length > 0,
        segments: pathSegments(parsed).length,
      });
    }
  }
  return rankCandidates(candidates).slice(0, limit);
}

/** Classifies site-map URLs into canonical same-site HTTPS leads. Never fabricates a URL. */
export function classifySiteUrls(
  urls: readonly string[],
  companyDomain: string,
): SiteDiscoveryClassification {
  const root = registrableDomain(companyDomain);
  if (!root) {
    return {
      statusPageUrl: null,
      changelogUrl: null,
      advisoryPageUrls: [],
      openApiUrl: null,
      developerDocsUrl: null,
      mcpUrl: null,
      sdkDocsUrl: null,
      developerHosts: [],
    };
  }

  const seen = new Set<string>();
  const statusCandidates: RankedCandidate[] = [];
  const changelogCandidates: RankedCandidate[] = [];
  const advisoryCandidates: RankedCandidate[] = [];
  const openApiCandidates: RankedCandidate[] = [];
  const developerDocsCandidates: RankedCandidate[] = [];
  const mcpCandidates: RankedCandidate[] = [];
  const sdkDocsCandidates: RankedCandidate[] = [];
  const developerHostSet = new Set<string>();

  for (const raw of urls) {
    const cleanUrl = isSameSiteHttpsUrl(raw, root);
    if (!cleanUrl || seen.has(cleanUrl)) continue;
    seen.add(cleanUrl);
    let parsed: URL;
    try {
      parsed = new URL(cleanUrl);
    } catch {
      continue;
    }
    const base = {
      url: cleanUrl,
      hasQuery: parsed.search.length > 0,
      segments: pathSegments(parsed).length,
    };

    const host = parsed.hostname
      .toLowerCase()
      .replace(/^www\./, "")
      .replace(/\.$/, "");
    const prefix = hostPrefixFor(parsed, root);
    if (host !== root && DEV_SUBDOMAIN_HOST_RE.test(prefix)) {
      developerHostSet.add(host);
    }

    const sTier = statusTier(parsed, root);
    if (sTier !== null) statusCandidates.push({ ...base, tier: sTier });

    const cTier = changelogTier(parsed, root);
    if (cTier !== null) changelogCandidates.push({ ...base, tier: cTier });

    const aTier = advisoryTier(parsed, root);
    if (aTier !== null) advisoryCandidates.push({ ...base, tier: aTier });

    const oTier = openApiTier(parsed, root);
    if (oTier !== null) openApiCandidates.push({ ...base, tier: oTier });

    const dTier = developerDocsTier(parsed, root);
    if (dTier !== null) developerDocsCandidates.push({ ...base, tier: dTier });

    const mTier = mcpTier(parsed, root);
    if (mTier !== null) mcpCandidates.push({ ...base, tier: mTier });

    const sdkTier = sdkDocsTier(parsed, root);
    if (sdkTier !== null) sdkDocsCandidates.push({ ...base, tier: sdkTier });
  }

  // Never surface a standalone advisory leaf URL as the sole candidate when no index exists.
  const hasAdvisoryIndex = advisoryCandidates.some((c) => c.tier <= 2);

  return {
    statusPageUrl: rankCandidates(statusCandidates)[0] ?? null,
    changelogUrl: rankCandidates(changelogCandidates)[0] ?? null,
    advisoryPageUrls: hasAdvisoryIndex ? rankCandidates(advisoryCandidates).slice(0, 3) : [],
    openApiUrl: rankCandidates(openApiCandidates)[0] ?? null,
    developerDocsUrl: rankCandidates(developerDocsCandidates)[0] ?? null,
    mcpUrl: rankCandidates(mcpCandidates)[0] ?? null,
    sdkDocsUrl: rankCandidates(sdkDocsCandidates)[0] ?? null,
    developerHosts: [...developerHostSet].sort(),
  };
}
