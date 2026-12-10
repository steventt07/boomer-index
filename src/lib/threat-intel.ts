// Pure parsers and conservative vendor resolution for external CVE threat feeds
// (Cloudflare Radar Zero Wire RSS and cve.now JSON Feed 1.1). Browser-safe: no network, no I/O.
import { decodeXml, matchDirectoryCompany, type CompanyDirectory } from "./daily-hacks";
import { resolveVendor } from "./feeds";

const DAY_MS = 86_400_000;
const CVE_ID_RE = /\bCVE-\d{4}-\d{4,}\b/gi;
const LEADING_CVE_TITLE_RE = /^CVE-\d{4}-\d{4,}\s*[:\-–—]\s*/i;
const MAX_CVES_PER_BRIEFING = 3;

export type ThreatCveOrigin = "zero-wire" | "cve-now";

export type ThreatCveItem = {
  companyName: string;
  domain: string | null;
  headline: string;
  cveId: string;
  product: string | null;
  publishedOn: string;
  sourceUrl: string;
  origin: ThreatCveOrigin;
};

// Explicit, unambiguous first-party product names -> exact canonical vendor key in VENDOR_DOMAINS.
const PRODUCT_TO_VENDOR: ReadonlyArray<{
  pattern: RegExp;
  vendor: string;
  productLabel: string;
}> = [
  { pattern: /\bBIG-IP\b/i, vendor: "F5", productLabel: "BIG-IP" },
  { pattern: /\bNetScaler\b/i, vendor: "Citrix", productLabel: "NetScaler" },
  { pattern: /\bPAN-OS\b/i, vendor: "Palo Alto Networks", productLabel: "PAN-OS" },
  { pattern: /\bTeamCity\b/i, vendor: "JetBrains", productLabel: "TeamCity" },
  { pattern: /\bFortiAnalyzer\b/i, vendor: "Fortinet", productLabel: "FortiAnalyzer" },
  { pattern: /\bFortiManager\b/i, vendor: "Fortinet", productLabel: "FortiManager" },
  { pattern: /\bFortiOS\b/i, vendor: "Fortinet", productLabel: "FortiOS" },
  {
    pattern: /(?:^|[^A-Za-z0-9])\.NET\s+Framework\b/i,
    vendor: "Microsoft",
    productLabel: ".NET Framework",
  },
  { pattern: /\bASP\.NET\b/i, vendor: "Microsoft", productLabel: "ASP.NET" },
  {
    pattern: /\bIIS\b|\bInternet Information Services\b/i,
    vendor: "Microsoft",
    productLabel: "IIS",
  },
];

const GENERIC_OSS_RE =
  /\b(?:php|phpaftershell|ruby|ruby2shell|nginx|nginx2root|openjdk|java4shell|java|wordpress|drupal|linux|apache|python|node\.js|proftpd|openbsd|typo3|osgeo)\b/i;

function isSafeSourceHost(
  urlStr: string,
  expectedHost: "radar.cloudflare.com" | "cve.now",
): boolean {
  try {
    const parsed = new URL(urlStr.trim());
    if (parsed.protocol !== "https:") return false;
    const host = parsed.hostname.toLowerCase();
    if (expectedHost === "radar.cloudflare.com") {
      return host === "radar.cloudflare.com" && parsed.pathname.startsWith("/zero-wire");
    }
    return host === "cve.now";
  } catch {
    return false;
  }
}

function isWithinWindow(timestamp: number, now: number, windowDays: number): boolean {
  return (
    Number.isFinite(timestamp) &&
    timestamp >= now - windowDays * DAY_MS &&
    timestamp <= now + DAY_MS
  );
}

function detectProductForDomain(text: string, matchedDomain: string): string | null {
  for (const rule of PRODUCT_TO_VENDOR) {
    if (!rule.pattern.test(text)) continue;
    const resolution = resolveVendor(rule.vendor);
    if (!resolution.skipped && resolution.domain === matchedDomain) {
      return rule.productLabel;
    }
  }
  return null;
}

function resolveThreatVendor(
  title: string,
  body: string,
  directory: CompanyDirectory,
): { companyName: string; domain: string; product: string | null } | null {
  const resolveFromSnippet = (
    snippet: string,
  ): { companyName: string; domain: string; product: string | null } | null => {
    for (const rule of PRODUCT_TO_VENDOR) {
      if (!rule.pattern.test(snippet)) continue;
      const resolution = resolveVendor(rule.vendor);
      if (resolution.skipped || !resolution.domain) continue;
      return {
        companyName: directory.byDomain.get(resolution.domain) ?? resolution.companyName,
        domain: resolution.domain,
        product: rule.productLabel,
      };
    }

    const dirMatch = matchDirectoryCompany(snippet, directory, false);
    if (dirMatch) {
      return {
        companyName: dirMatch.companyName,
        domain: dirMatch.domain,
        product: null,
      };
    }
    return null;
  };

  const match = GENERIC_OSS_RE.test(title)
    ? resolveFromSnippet(title)
    : (resolveFromSnippet(title) ?? resolveFromSnippet(body));
  if (!match) return null;

  const product =
    match.product ??
    (GENERIC_OSS_RE.test(title)
      ? detectProductForDomain(title, match.domain)
      : detectProductForDomain(`${title}\n${body}`, match.domain));
  return { ...match, product };
}

/** Parses Cloudflare Radar Zero Wire RSS XML into conservatively vendor-attributed CVE alerts. */
export function parseZeroWireRss(
  xml: string,
  directory: CompanyDirectory,
  now: number,
  windowDays = 90,
): ThreatCveItem[] {
  if (typeof xml !== "string" || !xml.trim()) return [];
  const items: ThreatCveItem[] = [];
  const seenCves = new Set<string>();

  for (const match of xml.matchAll(/<item\b[^>]*>([\s\S]*?)<\/item\s*>/gi)) {
    const raw = match[1] ?? "";
    const titleRaw = raw.match(/<title\b[^>]*>([\s\S]*?)<\/title\s*>/i)?.[1];
    const linkRaw = raw.match(/<link\b[^>]*>([\s\S]*?)<\/link\s*>/i)?.[1];
    const pubDateRaw = raw.match(/<pubDate\b[^>]*>([\s\S]*?)<\/pubDate\s*>/i)?.[1];
    const descRaw = raw.match(/<description\b[^>]*>([\s\S]*?)<\/description\s*>/i)?.[1] ?? "";
    const encodedRaw =
      raw.match(/<content:encoded\b[^>]*>([\s\S]*?)<\/content:encoded\s*>/i)?.[1] ?? "";

    const headline = titleRaw ? decodeXml(titleRaw) : "";
    const link = linkRaw ? decodeXml(linkRaw).trim() : "";
    const pubDate = pubDateRaw ? decodeXml(pubDateRaw).trim() : "";
    const body = `${decodeXml(descRaw)} ${decodeXml(encodedRaw)}`.trim();

    if (!headline || !link || !pubDate || !isSafeSourceHost(link, "radar.cloudflare.com")) continue;
    const ts = Date.parse(pubDate);
    if (!isWithinWindow(ts, now, windowDays)) continue;

    const cves = [
      ...new Set((`${headline}\n${body}`.match(CVE_ID_RE) ?? []).map((id) => id.toUpperCase())),
    ];
    if (cves.length === 0) continue;

    const vendor = resolveThreatVendor(headline, body, directory);
    if (!vendor) continue;

    const publishedOn = new Date(ts).toISOString().slice(0, 10);
    for (const cveId of cves.slice(0, MAX_CVES_PER_BRIEFING)) {
      if (seenCves.has(cveId)) continue;
      seenCves.add(cveId);
      items.push({
        companyName: vendor.companyName,
        domain: vendor.domain,
        headline,
        cveId,
        product: vendor.product,
        publishedOn,
        sourceUrl: link,
        origin: "zero-wire",
      });
    }
  }

  return items.sort((a, b) => b.publishedOn.localeCompare(a.publishedOn));
}

/** Parses cve.now JSON Feed 1.1 payloads into conservatively vendor-attributed CVE alerts. */
export function parseCveNowFeed(
  json: unknown,
  directory: CompanyDirectory,
  now: number,
  windowDays = 90,
): ThreatCveItem[] {
  if (!json || typeof json !== "object" || Array.isArray(json)) return [];
  const rawItems = (json as Record<string, unknown>)["items"];
  if (!Array.isArray(rawItems)) return [];

  const items: ThreatCveItem[] = [];
  const seenCves = new Set<string>();

  for (const rawEntry of rawItems) {
    if (!rawEntry || typeof rawEntry !== "object" || Array.isArray(rawEntry)) continue;
    const entry = rawEntry as Record<string, unknown>;
    const meta =
      entry["_cve_now"] &&
      typeof entry["_cve_now"] === "object" &&
      !Array.isArray(entry["_cve_now"])
        ? (entry["_cve_now"] as Record<string, unknown>)
        : null;

    const rawId =
      typeof meta?.["id"] === "string"
        ? meta["id"]
        : typeof entry["id"] === "string"
          ? (entry["id"].split("#")[0] ?? "")
          : "";
    const cveId = rawId.trim().toUpperCase();
    if (!/^CVE-\d{4}-\d{4,}$/.test(cveId) || seenCves.has(cveId)) continue;

    const url = typeof entry["url"] === "string" ? entry["url"].trim() : "";
    const rawTitle = typeof entry["title"] === "string" ? entry["title"].trim() : "";
    const body = typeof entry["content_text"] === "string" ? entry["content_text"].trim() : "";
    const dateRaw = typeof entry["date_modified"] === "string" ? entry["date_modified"].trim() : "";
    if (!url || !rawTitle || !dateRaw || !isSafeSourceHost(url, "cve.now")) continue;

    const ts = Date.parse(dateRaw);
    if (!isWithinWindow(ts, now, windowDays)) continue;

    const headline = rawTitle.replace(LEADING_CVE_TITLE_RE, "").trim() || rawTitle;
    const vendor = resolveThreatVendor(headline, body, directory);
    if (!vendor) continue;

    seenCves.add(cveId);
    items.push({
      companyName: vendor.companyName,
      domain: vendor.domain,
      headline,
      cveId,
      product: vendor.product,
      publishedOn: new Date(ts).toISOString().slice(0, 10),
      sourceUrl: url,
      origin: "cve-now",
    });
  }

  return items.sort((a, b) => b.publishedOn.localeCompare(a.publishedOn));
}
