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
