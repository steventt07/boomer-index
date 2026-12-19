// Pure signal-source classifier for UI micro-badges. No network, no I/O.
import { NVD_SOURCES } from "./nvd-sources";
import type { Signal } from "./scoring";
import { isSameSiteHttpsUrl, registrableDomain } from "./site-discovery";
import { isSafePublicHttpsUrl } from "./status-page";
import { hostLabel } from "./url-host";

export type SignalTag = {
  label: string;
  official: boolean;
};

const NON_VENDOR_REGISTRY_HOSTS = [
  "cve.org",
  "mitre.org",
  "nvd.nist.gov",
  "github.com",
  "osv.dev",
  "cisa.gov",
];

function cleanHost(rawUrl: string | null | undefined): string | null {
  if (typeof rawUrl !== "string" || !rawUrl.trim()) return null;
  try {
    const parsed = new URL(rawUrl.trim());
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return null;
    return parsed.hostname
      .toLowerCase()
      .replace(/^www\./, "")
      .replace(/\.$/, "");
  } catch {
    return null;
  }
}

function matchesHostOrSubdomain(host: string, target: string): boolean {
  return host === target || host.endsWith(`.${target}`);
}

/** Returns true for cve.org / cveawg.mitre.org / mitre.org / nvd.nist.gov URLs. */
export function isCveRegistryUrl(rawUrl: string | null | undefined): boolean {
  const host = cleanHost(rawUrl);
  if (!host) return false;
  return (
    matchesHostOrSubdomain(host, "cve.org") ||
    matchesHostOrSubdomain(host, "mitre.org") ||
    host === "nvd.nist.gov"
  );
}

/** Returns unique CNA email domains registered for `companyDomain` in `NVD_SOURCES`. */
export function vendorCnaDomains(companyDomain: string): string[] {
  const normalized = companyDomain
    .trim()
    .toLowerCase()
    .replace(/^www\./, "")
    .replace(/\.$/, "");
  if (!normalized) return [];
  const root = registrableDomain(normalized);
  const emails = [
    ...(NVD_SOURCES[normalized] ?? []),
    ...(root && root !== normalized ? (NVD_SOURCES[root] ?? []) : []),
  ];
  const domains = new Set<string>();
  for (const email of emails) {
    const domain = email.split("@").pop()?.trim().toLowerCase();
    if (domain) domains.add(domain);
  }
  return [...domains];
}

/**
 * Returns true only when `rawUrl` is hosted on `companyDomain` (or one of its verified CNA
 * domains) and is never a CVE/NVD/GitHub/OSV/CISA registry URL.
 */
export function isVendorAdvisoryHost(
  rawUrl: string | null | undefined,
  companyDomain?: string | null,
): boolean {
  if (isCveRegistryUrl(rawUrl)) return false;
  const host = cleanHost(rawUrl);
  if (!host) return false;
  const cleanCompany = companyDomain?.trim() ?? "";
  if (cleanCompany) {
    if (isSameSiteHttpsUrl(rawUrl, cleanCompany) !== null) return true;
    return vendorCnaDomains(cleanCompany).some(
      (cnaDomain) => isSameSiteHttpsUrl(rawUrl, cnaDomain) !== null,
    );
  }
  if (typeof rawUrl !== "string") return false;
  try {
    if (new URL(rawUrl.trim()).protocol !== "https:") return false;
  } catch {
    return false;
  }
  return !NON_VENDOR_REGISTRY_HOSTS.some((blocked) => matchesHostOrSubdomain(host, blocked));
}

/**
 * Accepts a research-claimed vulnerability source URL only when it is hosted on the company's own
 * domains (or verified CNA domains), a verified GitHub org of the company, or an authoritative
 * vulnerability registry (`nvd.nist.gov`, `cve.org`, `cveawg.mitre.org`, `cisa.gov`,
 * `github.com/advisories`, `osv.dev`). Rejects third-party PoC repos and blogs.
 */
export function isAcceptedVulnSourceUrl(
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

  const host = parsed.hostname.toLowerCase().replace(/\.$/, "");
  const bareHost = host.replace(/^www\./, "");

  if (
    bareHost === "nvd.nist.gov" ||
    bareHost === "cve.org" ||
    bareHost.endsWith(".cve.org") ||
    bareHost === "cveawg.mitre.org" ||
    bareHost === "cisa.gov" ||
    bareHost.endsWith(".cisa.gov") ||
    bareHost === "osv.dev" ||
    bareHost.endsWith(".osv.dev")
  ) {
    return true;
  }

  // Evaluate github.com before company-domain matching so third-party PoC repos are rejected even on github.com.
  if (bareHost === "github.com") {
    const parts = parsed.pathname.split("/").filter(Boolean);
    const owner = parts[0]?.toLowerCase() ?? "";
    if (!owner) return false;
    if (owner === "advisories") return true;
    const verifiedOrg = opts?.githubOrg?.trim().toLowerCase() ?? "";
    return Boolean(verifiedOrg && owner === verifiedOrg);
  }

  const companyDomain = opts?.domain?.trim() ?? "";
  if (companyDomain && isVendorAdvisoryHost(trimmed, companyDomain)) {
    return true;
  }

  return false;
}

export function isVendorAdvisoryLabel(label: string | null | undefined): boolean {
  return /^vendor\s+advisory$/i.test((label ?? "").trim());
}

/**
 * Resolves the display label for a signal link, ensuring cve.org/cveawg/nvd/mitre links always
 * display "CVE record" and "Vendor advisory" only appears for vendor-domain/CNA links.
 */
export function resolveSignalLinkLabel(
  url: string,
  rawLabel: string | null | undefined,
  companyDomain?: string | null,
  opts?: { fallback?: string },
): string {
  if (isCveRegistryUrl(url)) return "CVE record";
  if (isVendorAdvisoryLabel(rawLabel)) {
    return isVendorAdvisoryHost(url, companyDomain)
      ? "Vendor advisory"
      : (opts?.fallback ?? hostLabel(url));
  }
  const trimmed = rawLabel?.trim();
  if (trimmed) return trimmed;
  return opts?.fallback ?? hostLabel(url);
}

export function signalSourceTag(signal: Signal, companyDomain?: string | null): SignalTag | null {
  const url = signal.sourceUrl.toLowerCase();
  const evidenceUrl = signal.evidenceUrl?.toLowerCase() ?? "";
  const evidenceLabel = signal.evidenceLabel ?? "";
  const text = signal.text;

  if (/^Sub-processor hack\b/.test(text)) {
    return {
      label: "Sub-processor",
      official: url.includes("sec.gov") || url.includes("haveibeenpwned.com"),
    };
  }
  if (/^SEC Form 10-K\b/.test(text) && url.startsWith("https://www.sec.gov/archives/edgar/data/")) {
    return { label: "SEC 10-K", official: true };
  }
  if (/^SEC filing\b/.test(text) || url.includes("sec.gov")) {
    return { label: "SEC 8-K", official: true };
  }
  if (url.includes("haveibeenpwned.com")) {
    return { label: "HIBP", official: true };
  }
  if (/^CISA KEV\b/i.test(text) || url.includes("cisa.gov")) {
    return { label: "CISA KEV", official: true };
  }
  if (/^FedRAMP Authorized\b/.test(text) || url.includes("marketplace.fedramp.gov")) {
    return { label: "FedRAMP", official: true };
  }
  if (/\(Disclose\.io\)/.test(text) || url.includes("disclose.io")) {
    return { label: "Disclose.io", official: true };
  }
  if (/^Vendor CSAF feed\b/.test(text) || evidenceLabel === "vendor CSAF advisory") {
    return { label: "CSAF", official: true };
  }
  if (
    (isVendorAdvisoryLabel(signal.sourceLabel) &&
      isVendorAdvisoryHost(signal.sourceUrl, companyDomain)) ||
    (isVendorAdvisoryLabel(evidenceLabel) &&
      isVendorAdvisoryHost(signal.evidenceUrl ?? signal.sourceUrl, companyDomain)) ||
    (/\(\s*vendor advisory\s*\)/i.test(text) &&
      isVendorAdvisoryHost(signal.sourceUrl, companyDomain))
  ) {
    return { label: "Vendor advisory", official: true };
  }
  if (evidenceLabel === "OSV / GitHub fix" || evidenceUrl.includes("osv.dev")) {
    return { label: "OSV", official: true };
  }
  if (evidenceLabel === "GitHub security advisory") {
    return { label: "GHSA", official: true };
  }
  if (
    evidenceLabel === "CVE.org timeline" ||
    evidenceLabel === "CVE record" ||
    evidenceLabel === "advisory date" ||
    url.includes("cve.org") ||
    url.includes("cveawg.mitre.org")
  ) {
    return { label: "CVE.org", official: true };
  }
  if (/^NVD sample:/.test(text) || url.includes("nvd.nist.gov")) {
    return { label: "NVD", official: true };
  }
  if (/EPSS \d+%/.test(text) || url.includes("first.org")) {
    return { label: "EPSS", official: true };
  }
  if (/\(MCP Registry\)/.test(text) || url.includes("registry.modelcontextprotocol.io")) {
    return { label: "MCP Registry", official: true };
  }
  if (evidenceLabel === "Manufact" || /\(Manufact\)/.test(text) || url.includes("manufact.com")) {
    return { label: "Manufact", official: true };
  }
  if (evidenceLabel === "Is Agentic" || url.includes("is-agentic.com")) {
    return { label: "Is Agentic", official: true };
  }
  if (/\(APIs\.guru\)/.test(text) || url.includes("api.apis.guru")) {
    return { label: "APIs.guru", official: true };
  }
  if (evidenceLabel === "Cloudflare Radar" || url.includes("radar.cloudflare.com")) {
    return { label: "Cloudflare Radar", official: true };
  }
  if (evidenceLabel === "PageSpeed" || url.includes("pagespeed.web.dev")) {
    return { label: "PageSpeed", official: true };
  }
  if (
    /^GitHub org\b/.test(text) ||
    evidenceLabel.startsWith("GitHub") ||
    text.includes("(GitHub)") ||
    text.includes("(GitHub org)") ||
    text.includes("(GitHub, as of ") ||
    url.includes("github.com")
  ) {
    return { label: "GitHub", official: true };
  }
  if (evidenceLabel === "llms.txt" || signal.sourceLabel === "llms.txt") {
    return { label: "llms.txt", official: true };
  }
  if (evidenceLabel === "SDK/CLI" || signal.sourceLabel === "SDK/CLI") {
    return { label: "SDK/CLI", official: true };
  }
  if (text.includes("(official feed checked)") || /^Status page:/i.test(text)) {
    return { label: "Status", official: true };
  }
  if (/^Changelog feed:/.test(text)) {
    return { label: "Changelog feed", official: true };
  }
  if (
    evidenceLabel === "DNS" ||
    url.includes("dns.google/resolve") ||
    url.includes("cloudflare-dns.com")
  ) {
    return { label: "DNS", official: true };
  }
  if (evidenceLabel === "security.txt" || url.includes("/.well-known/security.txt")) {
    return { label: "security.txt", official: true };
  }
  return null;
}

/** Trims redundant badge prefixes from rendered signal copy (e.g. `FedRAMP` badge + `FedRAMP Authorized`). */
export function formatSignalDisplayText(text: string, tag: SignalTag | null): string {
  if (!tag) return text;
  if (tag.label === "FedRAMP") {
    const trimmed = text.replace(/^FedRAMP\s+/i, "").trim();
    return trimmed || text;
  }
  return text;
}
