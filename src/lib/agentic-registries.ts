// Pure parsers for verified public Agentic registries (APIs.guru OpenAPI list and official MCP Registry).
// Browser-safe: no network, no I/O.

const DOMAIN_RE = /^(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,}$/;
const GENERIC_HOSTS = new Set(["github.com", "gitlab.com", "npmjs.com", "pypi.org", "docker.com"]);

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
  const cleanDomain = domain
    .trim()
    .toLowerCase()
    .replace(/^www\./, "")
    .replace(/\.$/, "");
  if (!DOMAIN_RE.test(cleanDomain)) return null;

  const root = asObj(json);
  const servers = root?.["servers"];
  if (!Array.isArray(servers)) return null;

  const prefix = `${reverseDomainPrefix(cleanDomain)}/`;
  const ownsHost = (urlStr: string): boolean => {
    try {
      const host = new URL(urlStr).hostname.toLowerCase().replace(/^www\./, "");
      return host === cleanDomain || host.endsWith(`.${cleanDomain}`);
    } catch {
      return false;
    }
  };

  for (const rawEntry of servers) {
    const entry = asObj(rawEntry);
    const server = asObj(entry?.["server"]) ?? entry;
    if (!server) continue;

    const name = typeof server["name"] === "string" ? server["name"].trim() : "";
    const nameMatch = name.toLowerCase().startsWith(prefix);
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
      websiteUrl !== null && ownsHost(websiteUrl) && (!GENERIC_HOSTS.has(cleanDomain) || nameMatch);
    const remoteMatch = remotes.some((u) => ownsHost(u));
    if (!nameMatch && !websiteMatch && !remoteMatch) continue;

    const mcpServerUrl =
      websiteUrl ??
      repoUrl ??
      remotes[0] ??
      `https://registry.modelcontextprotocol.io/v0/servers?search=${encodeURIComponent(cleanDomain)}`;
    return { mcpServerUrl, mcpServerName: name || cleanDomain };
  }
  return null;
}
