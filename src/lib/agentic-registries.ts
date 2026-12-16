// Pure parsers for verified public Agentic registries (APIs.guru OpenAPI list and official MCP Registry).
// Browser-safe: no network, no I/O.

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
    const stripped = provider.replace(/^(?:api|developer|developers|docs)\./, "");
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

  const rev = reverseDomainPrefix(cleanDomain);
  const slashPrefix = `${rev}/`;
  const dotPrefix = `${rev}.`;

  for (const rawEntry of servers) {
    const entry = asObj(rawEntry);
    const server = asObj(entry?.["server"]) ?? entry;
    if (!server) continue;

    const name = typeof server["name"] === "string" ? server["name"].trim() : "";
    const nameLower = name.toLowerCase();
    const nameMatch =
      nameLower === rev || nameLower.startsWith(slashPrefix) || nameLower.startsWith(dotPrefix);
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
      ownsDomainHost(websiteUrl, cleanDomain) &&
      (!GENERIC_HOSTS.has(cleanDomain) || nameMatch);
    const repoMatch =
      repoUrl !== null &&
      ownsDomainHost(repoUrl, cleanDomain) &&
      (!GENERIC_HOSTS.has(cleanDomain) || nameMatch);
    const remoteMatch = remotes.some(
      (u) => ownsDomainHost(u, cleanDomain) && (!GENERIC_HOSTS.has(cleanDomain) || nameMatch),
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

  if (
    !targetDomain ||
    (targetDomain !== cleanDomain && !targetDomain.endsWith(`.${cleanDomain}`))
  ) {
    return null;
  }

  const rawLabel = typeof root["score_label"] === "string" ? root["score_label"].trim() : "";
  const rawScannedAt = typeof root["scanned_at"] === "string" ? root["scanned_at"].trim() : "";
  return {
    score: Math.round(rawScore),
    scoreLabel: rawLabel || "Completed scan",
    reportUrl,
    scannedAt: rawScannedAt || null,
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
    if (!ownsDomainHost(serverUrl, cleanDomain)) continue;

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
