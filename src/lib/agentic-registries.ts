// Pure parsers and validators for verified public Agentic registries and files
// (APIs.guru OpenAPI list, official MCP Registry, Is Agentic, Manufact, llms.txt, official SDK/CLI).
// Browser-safe: no network, no I/O.
import {
  companyGithubOrgs,
  companyPackageScopes,
  getCompanyAlias,
  isOwnedCompanyHost,
  ownedRegistrableDomains,
} from "./company-aliases";
import { isForumOrCommunityUrl, registrableDomain } from "./site-discovery";
import { isSafePublicHttpsUrl } from "./status-page";

const DOMAIN_RE = /^(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,}$/;
const GENERIC_HOSTS = new Set(["github.com", "gitlab.com", "npmjs.com", "pypi.org", "docker.com"]);
const EXCLUDED_MANUFACT_HOSTS = new Set([
  "trycloudflare.com",
  "ngrok.io",
  "ngrok-free.app",
  "run.mcp-use.com",
  "vercel.app",
  "workers.dev",
  "herokuapp.com",
  "github.com",
  "gitlab.com",
  "npmjs.com",
  "pypi.org",
  "docker.com",
  "replit.app",
  "fly.dev",
  "railway.app",
]);

function cleanPublicDomain(domain: string): string | null {
  const cleaned = domain
    .trim()
    .toLowerCase()
    .replace(/^www\./, "")
    .replace(/\.$/, "");
  return DOMAIN_RE.test(cleaned) ? cleaned : null;
}

function ownsDomainHost(urlStr: string, cleanDomain: string): boolean {
  try {
    const host = new URL(urlStr).hostname.toLowerCase().replace(/^www\./, "");
    return host === cleanDomain || host.endsWith(`.${cleanDomain}`);
  } catch {
    return false;
  }
}

function ownsCompanyUrlHost(urlStr: string, cleanDomain: string): boolean {
  try {
    const host = new URL(urlStr).hostname.toLowerCase().replace(/^www\./, "");
    return isOwnedCompanyHost(host, cleanDomain);
  } catch {
    return false;
  }
}

function matchesExcludedHost(host: string, excluded: ReadonlySet<string>): boolean {
  for (const blocked of excluded) {
    if (host === blocked || host.endsWith(`.${blocked}`)) return true;
  }
  return false;
}

function safeHttps(value: unknown): string | null {
  if (typeof value !== "string") return null;
  try {
    const parsed = new URL(value.trim());
    return parsed.protocol === "https:" && !parsed.username && !parsed.password
      ? parsed.href
      : null;
  } catch {
    return null;
  }
}

function asObj(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

export function parseApisGuru(json: unknown): Map<string, { apiUrl: string; specUrl: string }> {
  const map = new Map<string, { apiUrl: string; specUrl: string }>();
  const root = asObj(json);
  if (!root) return map;

  for (const [rawKey, rawEntry] of Object.entries(root)) {
    const provider =
      rawKey
        .split(":")[0]
        ?.trim()
        .toLowerCase()
        .replace(/^www\./, "") ?? "";
    if (!DOMAIN_RE.test(provider)) continue;

    const entry = asObj(rawEntry);
    const versions = asObj(entry?.["versions"]);
    if (!versions) continue;

    const preferred = typeof entry?.["preferred"] === "string" ? entry["preferred"] : "";
    const ver =
      asObj(preferred ? versions[preferred] : undefined) ?? asObj(Object.values(versions)[0]);
    if (!ver) continue;

    const specUrl = safeHttps(ver["swaggerUrl"]) ?? safeHttps(ver["swaggerYamlUrl"]);
    if (!specUrl) continue;

    const info = asObj(ver["info"]);
    const xOrigin = Array.isArray(info?.["x-origin"]) ? asObj(info["x-origin"][0]) : null;
    const externalDocs = asObj(ver["externalDocs"]);
    const apiUrl =
      safeHttps(xOrigin?.["url"]) ??
      safeHttps(externalDocs?.["url"]) ??
      safeHttps(ver["link"]) ??
      specUrl;

    if (!map.has(provider)) map.set(provider, { apiUrl, specUrl });
    const stripped = provider.replace(/^(?:api|developer|developers|docs|platform)\./, "");
    if (stripped !== provider && DOMAIN_RE.test(stripped) && !map.has(stripped)) {
      map.set(stripped, { apiUrl, specUrl });
    }
  }
  return map;
}

export function reverseDomainPrefix(domain: string): string {
  return domain
    .trim()
    .toLowerCase()
    .replace(/^www\./, "")
    .replace(/\.$/, "")
    .split(".")
    .reverse()
    .join(".");
}

export function parseMcpRegistryForDomain(
  json: unknown,
  domain: string,
): { mcpServerUrl: string; mcpServerName: string } | null {
  const cleanDomain = cleanPublicDomain(domain);
  if (!cleanDomain) return null;

  const root = asObj(json);
  const servers = root?.["servers"];
  if (!Array.isArray(servers)) return null;

  const owned = ownedRegistrableDomains(cleanDomain);
  const reversePrefixes = (owned.length ? owned : [cleanDomain]).map((d) =>
    reverseDomainPrefix(d),
  );

  for (const rawEntry of servers) {
    const entry = asObj(rawEntry);
    const server = asObj(entry?.["server"]) ?? entry;
    if (!server) continue;

    const name = typeof server["name"] === "string" ? server["name"].trim() : "";
    const nameLower = name.toLowerCase();
    const nameMatch = reversePrefixes.some(
      (rev) => nameLower === rev || nameLower.startsWith(`${rev}/`) || nameLower.startsWith(`${rev}.`),
    );
    if (cleanDomain === "github.com" && !nameMatch) continue;

    const websiteUrl = safeHttps(server["websiteUrl"]);
    const repository = asObj(server["repository"]);
    const repoUrl = safeHttps(repository?.["url"]);
    const remotes = Array.isArray(server["remotes"])
      ? server["remotes"]
          .map((r) => safeHttps(asObj(r)?.["url"]))
          .filter((u): u is string => u !== null)
      : [];

    const websiteMatch =
      websiteUrl !== null &&
      ownsCompanyUrlHost(websiteUrl, cleanDomain) &&
      (!GENERIC_HOSTS.has(cleanDomain) || nameMatch);
    const repoMatch =
      repoUrl !== null &&
      ownsCompanyUrlHost(repoUrl, cleanDomain) &&
      (!GENERIC_HOSTS.has(cleanDomain) || nameMatch);
    const remoteMatch = remotes.some(
      (u) => ownsCompanyUrlHost(u, cleanDomain) && (!GENERIC_HOSTS.has(cleanDomain) || nameMatch),
    );
    if (!nameMatch && !websiteMatch && !repoMatch && !remoteMatch) continue;

    const mcpServerUrl =
      websiteUrl ??
      repoUrl ??
      remotes[0] ??
      `https://registry.modelcontextprotocol.io/v0/servers?search=${encodeURIComponent(cleanDomain)}`;
    return { mcpServerUrl, mcpServerName: name || cleanDomain };
  }
  return null;
}

export type IsAgenticReportSummary = {
  score: number;
  scoreLabel: string;
  reportUrl: string;
  scannedAt: string | null;
  scannedHost?: string;
};

/** Parses read-only completed report payloads from Is Agentic (Vercel / Ora). */
export function parseIsAgenticReport(json: unknown, domain: string): IsAgenticReportSummary | null {
  const cleanDomain = cleanPublicDomain(domain);
  if (!cleanDomain) return null;

  const root = asObj(json);
  if (!root) return null;

  const rawScore = root["score"];
  if (
    typeof rawScore !== "number" ||
    !Number.isFinite(rawScore) ||
    rawScore < 0 ||
    rawScore > 100
  ) {
    return null;
  }

  const reportUrl = safeHttps(root["report_url"]);
  if (!reportUrl || !ownsDomainHost(reportUrl, "is-agentic.com")) return null;

  const displayTarget = typeof root["display_target"] === "string" ? root["display_target"] : "";
  const rawTarget = typeof root["target"] === "string" ? root["target"] : "";
  const targetDomain =
    cleanPublicDomain(displayTarget) ??
    (() => {
      try {
        return rawTarget ? cleanPublicDomain(new URL(rawTarget).hostname) : null;
      } catch {
        return null;
      }
    })();

  if (!targetDomain || !isOwnedCompanyHost(targetDomain, cleanDomain)) {
    return null;
  }

  const rawLabel = typeof root["score_label"] === "string" ? root["score_label"].trim() : "";
  const rawScannedAt = typeof root["scanned_at"] === "string" ? root["scanned_at"].trim() : "";
  return {
    score: Math.round(rawScore),
    scoreLabel: rawLabel || "Completed scan",
    reportUrl,
    scannedAt: rawScannedAt || null,
    scannedHost: targetDomain,
  };
}

export type ManufactMcpSummary = {
  name: string;
  slug: string;
  serverUrl: string;
  catalogUrl: string;
  score: number | null;
  curated: boolean;
};

/** Parses public Manufact catalog search responses with strict domain ownership and tunnel filtering. */
export function parseManufactCatalogForDomain(
  json: unknown,
  domain: string,
): ManufactMcpSummary | null {
  const cleanDomain = cleanPublicDomain(domain);
  if (!cleanDomain) return null;

  const root = asObj(json);
  const rawItems = root?.["items"];
  if (!Array.isArray(rawItems)) return null;

  const candidates: ManufactMcpSummary[] = [];
  for (const entry of rawItems) {
    const item = asObj(entry);
    if (!item) continue;

    const slug = typeof item["slug"] === "string" ? item["slug"].trim() : "";
    const name = typeof item["name"] === "string" ? item["name"].trim() : "";
    const serverUrl = safeHttps(item["url"]);
    if (!slug || !name || !serverUrl) continue;

    let serverHost = "";
    try {
      serverHost = new URL(serverUrl).hostname.toLowerCase().replace(/^www\./, "");
    } catch {
      continue;
    }
    if (!serverHost || matchesExcludedHost(serverHost, EXCLUDED_MANUFACT_HOSTS)) continue;
    if (!ownsCompanyUrlHost(serverUrl, cleanDomain)) continue;

    const rawScore = item["score"];
    const score =
      typeof rawScore === "number" && Number.isFinite(rawScore) && rawScore >= 0 && rawScore <= 100
        ? Math.round(rawScore)
        : null;

    candidates.push({
      name,
      slug,
      serverUrl,
      catalogUrl: `https://manufact.com/mcp-catalog/${encodeURIComponent(slug)}`,
      score,
      curated: item["curated"] === true,
    });
  }

  if (candidates.length === 0) return null;
  candidates.sort((a, b) => {
    if (a.curated !== b.curated) return a.curated ? -1 : 1;
    const scoreDiff = (b.score ?? -1) - (a.score ?? -1);
    if (scoreDiff !== 0) return scoreDiff;
    return a.slug.length - b.slug.length || a.slug.localeCompare(b.slug);
  });
  return candidates[0] ?? null;
}

const DISALLOWED_LLMS_CONTENT_TYPE_RE =
  /(?:text\/html|application\/xhtml|application\/json|application\/xml|text\/xml|image\/|application\/pdf|application\/octet-stream)/i;
const HTML_OR_XML_PREFIX_RE = /^<(?:!doctype\s+html|html\b|head\b|body\b|\?xml\b)/i;
const HTML_TAG_PAIR_RE = /<(?:html|body|title)\b[^>]*>[\s\S]*<\//i;
const MD_H1_LINE_RE = /^#\s+\S/;
const MD_ERROR_H1_RE = /^#\s*(?:404|not found|page not found|error|access denied|forbidden)\b/i;
const MD_LINK_RE = /\[[^\]\n]{1,120}\]\((?:https?:\/\/|\/)[^\s)]+\)/;

/** Returns true only when a fetched body looks like a text/markdown llms.txt file rather than an HTML/error page. */
export function isValidLlmsTxtBody(body: string, contentType?: string | null): boolean {
  if (typeof contentType === "string" && DISALLOWED_LLMS_CONTENT_TYPE_RE.test(contentType)) {
    return false;
  }
  const trimmed = body.replace(/^\uFEFF/, "").trim();
  if (trimmed.length < 10) return false;
  if (
    HTML_OR_XML_PREFIX_RE.test(trimmed) ||
    HTML_TAG_PAIR_RE.test(trimmed) ||
    trimmed.startsWith("{") ||
    trimmed.startsWith("[")
  ) {
    return false;
  }
  const hasH1 = MD_H1_LINE_RE.test(trimmed);
  const hasLink = MD_LINK_RE.test(trimmed);
  if (!hasH1 && !hasLink) return false;
  if (hasH1 && !hasLink && MD_ERROR_H1_RE.test(trimmed)) return false;
  return true;
}

const NON_DEV_SUBDOMAIN_RE =
  /^(?:blog|careers|jobs|status|login|auth|accounts?|billing|shop|store|mail|ir|investors?|press|news|community|discuss|forums?)\./i;
const DEV_SUBDOMAIN_PREFIX_RE =
  /^(?:developers?|dev|docs?|platform|api|reference|sdk|mcp|ai|code|studio|build|portal)\./i;
const DEV_LINK_HINT_RE =
  /\b(?:developers?|docs|documentation|api|sdk|reference|platform|llms\.txt)\b/i;

/** Extracts up to 4 owned developer/docs hosts (same registrable domain or verified alias) linked from a company homepage. */
export function extractHomepageDeveloperHosts(html: string, companyDomain: string): string[] {
  const root = registrableDomain(companyDomain);
  const cleanApex = cleanPublicDomain(companyDomain);
  if (!root || !html) return [];

  const owned = ownedRegistrableDomains(companyDomain);
  const hosts = new Set<string>();
  const anchorRe = /<a\b[^>]*href\s*=\s*(?:"([^"]+)"|'([^']+)'|([^\s>]+))[^>]*>([\s\S]*?)<\/a>/gi;
  for (const match of html.matchAll(anchorRe)) {
    const rawHref = (match[1] ?? match[2] ?? match[3] ?? "").trim();
    const anchorText = (match[4] ?? "").replace(/<[^>]+>/g, " ").trim();
    if (!rawHref || /^(?:mailto:|tel:|javascript:|#)/i.test(rawHref)) continue;
    let parsed: URL;
    try {
      parsed = new URL(rawHref, `https://${cleanApex ?? root}/`);
    } catch {
      continue;
    }
    if (parsed.protocol !== "https:") continue;
    const host = parsed.hostname
      .toLowerCase()
      .replace(/^www\./, "")
      .replace(/\.$/, "");
    if (!host || host === root || host === cleanApex) continue;
    const matchedOwned = owned.find((d) => host === d || host.endsWith(`.${d}`));
    if (!matchedOwned) continue;
    const prefix = host === matchedOwned ? "" : host.slice(0, -(matchedOwned.length + 1));
    if (prefix && NON_DEV_SUBDOMAIN_RE.test(`${prefix}.`)) continue;
    if (
      (prefix && DEV_SUBDOMAIN_PREFIX_RE.test(`${prefix}.`)) ||
      DEV_LINK_HINT_RE.test(anchorText) ||
      DEV_LINK_HINT_RE.test(parsed.pathname)
    ) {
      hosts.add(host);
      if (hosts.size >= 4) break;
    }
  }
  return [...hosts];
}

/** Builds a deduplicated priority list of owned hosts (primary + verified aliases) to check for /llms.txt. */
export function buildLlmsTxtCandidateHosts(
  companyDomain: string,
  discoveredHosts: readonly string[] = [],
): string[] {
  const cleanApex = cleanPublicDomain(companyDomain);
  const root = cleanApex ? registrableDomain(cleanApex) : "";
  if (!cleanApex || !root) return [];

  const out: string[] = [];
  const seen = new Set<string>();
  const add = (raw: string) => {
    const host = raw.trim().toLowerCase().replace(/\.$/, "");
    if (!host || seen.has(host) || !DOMAIN_RE.test(host)) return;
    if (!isOwnedCompanyHost(host, cleanApex)) return;
    seen.add(host);
    out.push(host);
  };

  add(cleanApex);
  for (const h of discoveredHosts) add(h);
  add(`docs.${root}`);
  add(`developers.${root}`);
  add(`www.${root}`);
  add(`platform.${root}`);
  add(`developer.${root}`);
  add(`api.${root}`);
  for (const alt of getCompanyAlias(cleanApex)?.alternateDomains ?? []) {
    const altRoot = registrableDomain(alt);
    if (!altRoot) continue;
    add(`docs.${altRoot}`);
    add(`platform.${altRoot}`);
    add(altRoot);
  }
  return out;
}

const UNOFFICIAL_PKG_RE = /(?:^|[-_.])(?:unofficial|community|third[-_]?party)(?:$|[-_.])/i;

/** Accepts only verified official SDK/CLI URLs (company domain or alias, verified GitHub org, or official package pages). */
export function isOfficialSdkOrCliUrl(
  rawUrl: unknown,
  opts?: { domain?: string | null; githubOrg?: string | null },
): boolean {
  if (typeof rawUrl !== "string") return false;
  const trimmed = rawUrl.trim();
  if (!trimmed || !isSafePublicHttpsUrl(trimmed)) return false;

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return false;
  }

  const bareHost = parsed.hostname
    .toLowerCase()
    .replace(/^www\./, "")
    .replace(/\.$/, "");
  const verifiedOrg = opts?.githubOrg?.trim().toLowerCase() || "";
  const cleanDomain = opts?.domain ? cleanPublicDomain(opts.domain) : null;
  if (isForumOrCommunityUrl(parsed, cleanDomain ?? undefined)) return false;
  const domainRoot = cleanDomain ? registrableDomain(cleanDomain) : "";
  const domainStem = domainRoot ? (domainRoot.split(".")[0] ?? "") : "";
  const owned = cleanDomain ? ownedRegistrableDomains(cleanDomain) : [];
  const aliasOrgs = cleanDomain ? companyGithubOrgs(cleanDomain).map((o) => o.toLowerCase()) : [];
  const aliasScopes = cleanDomain ? companyPackageScopes(cleanDomain) : [];

  const allowedOrgs = new Set<string>();
  if (verifiedOrg) allowedOrgs.add(verifiedOrg);
  for (const org of aliasOrgs) allowedOrgs.add(org);

  if (bareHost === "github.com") {
    const parts = parsed.pathname.split("/").filter(Boolean);
    if (parts.length < 2) return false;
    return allowedOrgs.has(parts[0]!.toLowerCase());
  }

  const allowedScopes = new Set<string>();
  if (domainStem.length >= 3) allowedScopes.add(domainStem);
  for (const org of allowedOrgs) allowedScopes.add(org);
  for (const scope of aliasScopes) allowedScopes.add(scope);

  const allowedUnscoped = new Set<string>();
  if (domainStem.length >= 3) {
    allowedUnscoped.add(domainStem);
    allowedUnscoped.add(`${domainStem}-sdk`);
    allowedUnscoped.add(`${domainStem}-cli`);
  }
  for (const org of allowedOrgs) allowedUnscoped.add(org);
  for (const scope of aliasScopes) allowedUnscoped.add(scope);

  if (bareHost === "pkg.go.dev") {
    const lowerPath = parsed.pathname.toLowerCase();
    return Boolean(
      owned.some((d) => lowerPath.startsWith(`/${d}/`)) ||
        [...allowedOrgs].some((org) => lowerPath.startsWith(`/github.com/${org}/`)),
    );
  }

  if (bareHost === "npmjs.com") {
    const match = /^\/package\/(?:@([^/]+)\/([^/]+)|([^/]+))(?:\/|$)/i.exec(parsed.pathname);
    if (!match) return false;
    if (match[1] && match[2]) {
      const scope = match[1].toLowerCase();
      const pkg = match[2].toLowerCase();
      if (UNOFFICIAL_PKG_RE.test(pkg)) return false;
      return allowedScopes.has(scope);
    }
    const pkg = (match[3] ?? "").toLowerCase();
    return allowedUnscoped.has(pkg);
  }

  if (bareHost === "pypi.org") {
    const match = /^\/project\/([^/]+)(?:\/|$)/i.exec(parsed.pathname);
    if (!match) return false;
    const pkg = (match[1] ?? "").toLowerCase();
    return allowedUnscoped.has(pkg);
  }

  if (cleanDomain && isOwnedCompanyHost(bareHost, cleanDomain)) {
    return true;
  }

  return false;
}

export const SDK_DOCS_PROBE_PATHS = [
  "/cli/",
  "/sdk/",
  "/sdks/",
  "/libraries/",
  "/docs/cli/",
  "/docs/sdks/",
] as const;

const SDK_DOCS_PATH_RE =
  /(?:^|\/|-|_)(?:sdks?|cli|libraries|client-?libraries|command-?line|developer-?tools|api-?clients?)(?:$|\/|-|_)/i;
const SDK_DOCS_EXCLUDED_SEGMENTS_RE =
  /^(?:404|not-found|error|login|signin|sign-in|auth|oauth|search|home|pricing|blog|news|press|careers|jobs|legal|privacy|terms)$/i;
const SDK_DOCS_LOCALE_SEGMENT_RE = /^(?:[a-z]{2}|[a-z]{2}-[a-z]{2})$/i;
const SDK_DOCS_DISALLOWED_CONTENT_TYPE_RE =
  /(?:application\/json|application\/xml|text\/xml|image\/|application\/pdf|application\/octet-stream)/i;
const SDK_DOCS_ALLOWED_CONTENT_TYPE_RE =
  /(?:text\/html|application\/xhtml|text\/plain|text\/markdown)/i;
const SDK_DOCS_ERROR_TITLE_H1_RE =
  /\b(?:404|page not found|not found|doesn'?t exist|does not exist|couldn'?t find|could not find|no such page|error 404|access denied|forbidden|sign in|log in|just a moment|attention required|verify you are human)\b/i;
const SDK_DOCS_SOFT_404_BODY_RE =
  /\b(?:404\s*(?:error|not found|page not found)|page\s+(?:not\s+found|could\s+not\s+be\s+found|doesn'?t\s+exist|does\s+not\s+exist)|the\s+page\s+you(?:'re|\s+are|\s+were)\s+looking\s+for\s+(?:cannot|could\s+not|doesn'?t|does\s+not|was\s+not)|sorry,?\s+we\s+couldn'?t\s+find\s+that\s+page|nothing\s+was\s+found\s+at\s+this\s+location|enable javascript and cookies to continue)\b/i;
const SDK_DOCS_POSITIVE_KEYWORD_RE =
  /\b(?:sdks?|software development kits?|cli|command[- ]line(?:\s+(?:interface|tool|client))?|client librar(?:y|ies)|official librar(?:y|ies)|api clients?|language bindings?|npm install|pip install|brew install|go get|cargo add|gem install)\b/i;
const SDK_DOCS_LAST_SEGMENT_RE =
  /^(?:sdks?|cli|libraries|client[-_]?libraries|command[-_]?line|developer[-_]?tools)$/i;
const LLMS_TXT_SDK_ANCHOR_RE =
  /\b(?:sdks?|software development kits?|cli|command[- ]line|client librar(?:y|ies)|official librar(?:y|ies))\b/i;
const LLMS_TXT_SDK_ANCHOR_EXCLUDE_RE = /\b(?:blog|changelog|release notes|pricing|security|status)\b/i;
const LLMS_TXT_STATIC_ASSET_RE =
  /\.(?:png|jpe?g|gif|svg|ico|webp|css|js|mjs|cjs|woff2?|ttf|eot|pdf|zip|gz|json|xml|txt)$/i;

function decodeMinimalHtmlEntities(text: string): string {
  return text
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'");
}

function stripTagsToText(html: string): string {
  return decodeMinimalHtmlEntities(html.replace(/<[^>]+>/g, " "))
    .replace(/\s+/g, " ")
    .trim();
}

function normalizedSdkPathSegments(pathname: string): string[] {
  const parts = pathname
    .split("/")
    .filter(Boolean)
    .map((segment) => segment.toLowerCase().replace(/\.(?:html?|md)$/i, ""));
  if (parts.length > 0 && parts[parts.length - 1] === "index") {
    return parts.slice(0, -1);
  }
  return parts;
}

/** Builds a deduplicated priority list of owned developer/docs hosts to probe for SDK/CLI docs pages. */
export function buildSdkDocsCandidateHosts(
  companyDomain: string,
  developerHosts: readonly string[] = [],
): string[] {
  const cleanApex = cleanPublicDomain(companyDomain);
  const root = cleanApex ? registrableDomain(cleanApex) : "";
  if (!cleanApex || !root) return [];

  const out: string[] = [];
  const seen = new Set<string>();
  const add = (raw: string) => {
    const host = raw
      .trim()
      .toLowerCase()
      .replace(/^www\./, "")
      .replace(/\.$/, "");
    if (!host || seen.has(host) || !DOMAIN_RE.test(host)) return;
    if (host === root || host === cleanApex || host === `www.${root}`) return;
    if (!isOwnedCompanyHost(host, cleanApex)) return;
    if (NON_DEV_SUBDOMAIN_RE.test(`${host}.`) || isForumOrCommunityUrl(`https://${host}/`, cleanApex)) {
      return;
    }
    const owned = ownedRegistrableDomains(cleanApex);
    const matchedRoot = owned.find((d) => host.endsWith(`.${d}`));
    if (matchedRoot) {
      const prefix = host.slice(0, -(matchedRoot.length + 1));
      if (prefix && NON_DEV_SUBDOMAIN_RE.test(`${prefix}.`)) return;
    }
    seen.add(host);
    out.push(host);
  };

  const validDevHosts = developerHosts
    .map((h) => h.trim().toLowerCase().replace(/\.$/, ""))
    .filter(Boolean);

  for (const h of validDevHosts) {
    if (/^docs?\./i.test(h)) add(h);
  }
  for (const h of validDevHosts) {
    if (/^developers?\./i.test(h)) add(h);
  }
  for (const h of validDevHosts) {
    if (/^(?:platform|dev)\./i.test(h)) add(h);
  }
  add(`docs.${root}`);
  add(`developer.${root}`);
  add(`developers.${root}`);
  for (const h of validDevHosts) add(h);
  for (const alt of getCompanyAlias(cleanApex)?.alternateDomains ?? []) {
    const altRoot = registrableDomain(alt);
    if (!altRoot) continue;
    add(`docs.${altRoot}`);
    add(`platform.${altRoot}`);
  }
  return out;
}

/** Validates that a final SDK/CLI docs URL stays on an owned company host and looks like an SDK/CLI page, not root or login. */
export function isAcceptableSdkDocsFinalUrl(rawUrl: unknown, companyDomain: string): boolean {
  if (typeof rawUrl !== "string") return false;
  const trimmed = rawUrl.trim();
  const cleanDomain = cleanPublicDomain(companyDomain);
  if (!trimmed || !cleanDomain || !isSafePublicHttpsUrl(trimmed)) return false;

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return false;
  }

  const host = parsed.hostname
    .toLowerCase()
    .replace(/^www\./, "")
    .replace(/\.$/, "");
  if (!host || !isOwnedCompanyHost(host, cleanDomain)) return false;
  if (isForumOrCommunityUrl(parsed, cleanDomain)) return false;

  const segments = normalizedSdkPathSegments(parsed.pathname);
  if (segments.length === 0) return false;
  if (segments.every((segment) => SDK_DOCS_LOCALE_SEGMENT_RE.test(segment))) return false;
  const nonLocale = segments.filter((segment) => !SDK_DOCS_LOCALE_SEGMENT_RE.test(segment));
  if (nonLocale.length === 0) return false;
  if (nonLocale.length === 1 && nonLocale[0] === "docs") return false;
  if (segments.some((segment) => SDK_DOCS_EXCLUDED_SEGMENTS_RE.test(segment))) return false;

  const normalizedPath = parsed.pathname.replace(/\.(?:html?|md)$/i, "");
  return SDK_DOCS_PATH_RE.test(normalizedPath);
}

/** Returns true only when a fetched SDK/CLI docs page contains genuine SDK/CLI content and is not a soft-404 or interstitial. */
export function isValidSdkDocsPage(body: string, contentType?: string | null): boolean {
  if (typeof contentType === "string" && contentType.trim()) {
    if (SDK_DOCS_DISALLOWED_CONTENT_TYPE_RE.test(contentType)) return false;
    if (!SDK_DOCS_ALLOWED_CONTENT_TYPE_RE.test(contentType)) return false;
  }
  if (!body || !body.trim()) return false;

  const titleMatch = /<title\b[^>]*>([\s\S]*?)<\/title>/i.exec(body);
  const titleText = titleMatch ? stripTagsToText(titleMatch[1] ?? "") : "";
  const h1Matches = [...body.matchAll(/<h1\b[^>]*>([\s\S]*?)<\/h1>/gi)].map((m) =>
    stripTagsToText(m[1] ?? ""),
  );
  const metaDescMatch =
    /<meta\b[^>]*name\s*=\s*(?:"description"|'description'|description)[^>]*content\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i.exec(
      body,
    ) ??
    /<meta\b[^>]*content\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))[^>]*name\s*=\s*(?:"description"|'description'|description)/i.exec(
      body,
    );
  const metaDescText = metaDescMatch
    ? decodeMinimalHtmlEntities(metaDescMatch[1] ?? metaDescMatch[2] ?? metaDescMatch[3] ?? "").trim()
    : "";

  if (titleText && SDK_DOCS_ERROR_TITLE_H1_RE.test(titleText)) return false;
  if (h1Matches.some((h) => h && SDK_DOCS_ERROR_TITLE_H1_RE.test(h))) return false;

  const withoutNonVisible = body
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, " ")
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, " ")
    .replace(/<noscript\b[^>]*>[\s\S]*?<\/noscript>/gi, " ")
    .replace(/<svg\b[^>]*>[\s\S]*?<\/svg>/gi, " ");
  const fullVisibleText = stripTagsToText(withoutNonVisible);
  if (SDK_DOCS_SOFT_404_BODY_RE.test(fullVisibleText)) return false;

  const withoutChrome = withoutNonVisible
    .replace(/<nav\b[^>]*>[\s\S]*?<\/nav>/gi, " ")
    .replace(/<footer\b[^>]*>[\s\S]*?<\/footer>/gi, " ");
  const mainVisibleText = stripTagsToText(withoutChrome);
  const combined = [titleText, ...h1Matches, metaDescText, mainVisibleText]
    .filter(Boolean)
    .join(" ");
  if (combined.length < 40) return false;

  return SDK_DOCS_POSITIVE_KEYWORD_RE.test(combined);
}

/** Scans an already-fetched llms.txt body for an official SDK/CLI link on company-owned hosts. */
export function extractLlmsTxtSdkOrCliUrl(
  body: string,
  companyDomain: string,
  baseUrl?: string,
): string | null {
  const cleanDomain = cleanPublicDomain(companyDomain);
  if (!body || !cleanDomain) return null;

  type Candidate = {
    url: string;
    tier: number;
    hasQuery: boolean;
    segments: number;
  };
  const seen = new Set<string>();
  const candidates: Candidate[] = [];

  const consider = (rawHref: string, anchorText: string | null) => {
    const cleaned = rawHref.trim().replace(/[),.;:!?]+$/g, "");
    if (!cleaned || /^(?:mailto:|tel:|javascript:|#)/i.test(cleaned)) return;

    let parsed: URL;
    try {
      parsed = baseUrl ? new URL(cleaned, baseUrl) : new URL(cleaned);
    } catch {
      return;
    }
    parsed.hash = "";
    const href = parsed.href;
    if (seen.has(href)) return;
    if (!isSafePublicHttpsUrl(href)) return;

    const host = parsed.hostname
      .toLowerCase()
      .replace(/^www\./, "")
      .replace(/\.$/, "");
    if (!host || !isOwnedCompanyHost(host, cleanDomain)) return;
    if (isForumOrCommunityUrl(parsed, cleanDomain)) return;
    if (!isOfficialSdkOrCliUrl(href, { domain: cleanDomain })) return;
    if (LLMS_TXT_STATIC_ASSET_RE.test(parsed.pathname)) return;

    const segments = normalizedSdkPathSegments(parsed.pathname);
    if (segments.length === 0) return;
    if (segments.every((segment) => SDK_DOCS_LOCALE_SEGMENT_RE.test(segment))) return;
    const nonLocale = segments.filter((segment) => !SDK_DOCS_LOCALE_SEGMENT_RE.test(segment));
    if (nonLocale.length === 0) return;
    if (segments.some((segment) => SDK_DOCS_EXCLUDED_SEGMENTS_RE.test(segment))) return;

    const last = segments[segments.length - 1] ?? "";
    const normalizedPath = parsed.pathname.replace(/\.(?:html?|md)$/i, "");
    let tier: number | null = null;
    if (SDK_DOCS_LAST_SEGMENT_RE.test(last)) {
      tier = 0;
    } else if (SDK_DOCS_PATH_RE.test(normalizedPath)) {
      tier = 1;
    } else if (
      anchorText &&
      LLMS_TXT_SDK_ANCHOR_RE.test(anchorText) &&
      !LLMS_TXT_SDK_ANCHOR_EXCLUDE_RE.test(anchorText)
    ) {
      tier = 2;
    }
    if (tier === null) return;

    seen.add(href);
    candidates.push({
      url: href,
      tier,
      hasQuery: parsed.search.length > 0,
      segments: segments.length,
    });
  };

  const mdLinkRe = /\[([^\]\n]{1,160})\]\(([^)\s]+)\)/g;
  for (const match of body.matchAll(mdLinkRe)) {
    consider(match[2] ?? "", match[1] ?? "");
  }
  const bareUrlRe = /https:\/\/[^\s)<>"']+/gi;
  for (const match of body.matchAll(bareUrlRe)) {
    consider(match[0] ?? "", null);
  }

  if (candidates.length === 0) return null;
  candidates.sort(
    (a, b) =>
      a.tier - b.tier ||
      Number(a.hasQuery) - Number(b.hasQuery) ||
      a.segments - b.segments ||
      a.url.length - b.url.length ||
      a.url.localeCompare(b.url),
  );
  return candidates[0]?.url ?? null;
}
