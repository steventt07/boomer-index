import {
  extractDohCaaAnswers,
  extractDohTxtAnswers,
  parseDmarcRecord,
  parseSecurityTxt,
  parseSpfRecord,
  type DohCaaResult,
  type DohTxtResult,
  type HygieneOfficialRecords,
} from "./hygiene";

const DOH_TIMEOUT_MS = 4_000;
const SECURITY_TXT_TIMEOUT_MS = 4_000;

async function fetchDohJson(name: string, rrtype: "TXT" | "CAA"): Promise<unknown | null> {
  const encodedName = encodeURIComponent(name);
  const endpoints = [
    `https://cloudflare-dns.com/dns-query?name=${encodedName}&type=${rrtype}`,
    `https://dns.google/resolve?name=${encodedName}&type=${rrtype}`,
  ];
  for (const url of endpoints) {
    try {
      const res = await fetch(url, {
        headers: { accept: "application/dns-json" },
        signal: AbortSignal.timeout(DOH_TIMEOUT_MS),
      });
      if (!res.ok) continue;
      const ct = res.headers.get("content-type")?.toLowerCase() ?? "";
      if (ct && !ct.includes("json")) continue;
      return (await res.json()) as unknown;
    } catch {
      // Try next DoH resolver; total failure falls back to no data.
    }
  }
  return null;
}

async function queryDohTxt(name: string): Promise<DohTxtResult> {
  const json = await fetchDohJson(name, "TXT");
  return extractDohTxtAnswers(json);
}

async function queryDohCaa(name: string): Promise<DohCaaResult> {
  const json = await fetchDohJson(name, "CAA");
  return extractDohCaaAnswers(json);
}

async function fetchSecurityTxt(
  domain: string,
  now: Date,
): Promise<HygieneOfficialRecords["securityTxt"]> {
  try {
    const res = await fetch(`https://${domain}/.well-known/security.txt`, {
      headers: { accept: "text/plain" },
      redirect: "follow",
      signal: AbortSignal.timeout(SECURITY_TXT_TIMEOUT_MS),
    });
    if (res.status === 404 || res.status === 410) {
      return { status: "missing", expiresAt: null, hasContact: false, hasCanonical: false };
    }
    if (!res.ok) return null;
    const ct = res.headers.get("content-type")?.toLowerCase() ?? "";
    if (ct.includes("application/json")) {
      return null;
    }
    const text = await res.text();
    const trimmed = text.trim();
    if ((trimmed.startsWith("{") || trimmed.startsWith("[")) && !/^\s*Contact:/im.test(trimmed)) {
      return null;
    }
    return parseSecurityTxt(text, now);
  } catch {
    return null;
  }
}

export async function fetchHygieneRecords(
  domain: string,
  now = new Date(),
): Promise<HygieneOfficialRecords> {
  const [dmarcTxt, apexTxt, apexCaa, securityTxt] = await Promise.all([
    queryDohTxt(`_dmarc.${domain}`),
    queryDohTxt(domain),
    queryDohCaa(domain),
    fetchSecurityTxt(domain, now),
  ]);

  return {
    dmarc: dmarcTxt.ok ? parseDmarcRecord(dmarcTxt.records) : null,
    spf: apexTxt.ok ? parseSpfRecord(apexTxt.records) : null,
    caa: apexCaa.ok ? { count: apexCaa.records.length, issuers: apexCaa.issuers } : null,
    dnssec: apexTxt.ok ? apexTxt.ad : null,
    securityTxt,
  };
}
