// Pure signal-source classifier for UI micro-badges. No network, no I/O.
import type { Signal } from "./scoring";

export type SignalTag = {
  label: string;
  official: boolean;
};

export function signalSourceTag(signal: Signal): SignalTag | null {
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
  if (evidenceLabel === "Vendor advisory") {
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
    text.includes("(GitHub org)") ||
    url.includes("github.com")
  ) {
    return { label: "GitHub", official: true };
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
