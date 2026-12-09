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
import { buildHygieneRemediation, type HygieneRemediationItem } from "./hygiene-fixes";
import { scoreHygiene, type Metric } from "./scoring";
import { normalizePublicDomain } from "./trust-policy";

const DOH_TIMEOUT_MS = 4_000;
const SECURITY_TXT_TIMEOUT_MS = 4_000;
const HYGIENE_CACHE_TTL_MS = 10 * 60 * 1000;
const MAX_HYGIENE_CACHE = 500;

export type LiveHygieneAudit = {
  domain: string;
  cached: boolean;
  checkedAt: string;
  metric: Metric;
  records: HygieneOfficialRecords;
  remediations: HygieneRemediationItem[];
};

export type LiveHygieneAuditResponse =
  { ok: true; audit: LiveHygieneAudit } | { ok: false; code: "invalid_domain"; message: string };

type HygieneCacheEntry = {
  expiresAtMs: number;
  audit: LiveHygieneAudit;
};

const hygieneCache = new Map<string, HygieneCacheEntry>();
const hygieneInFlight = new Map<string, Promise<LiveHygieneAuditResponse>>();

export function clearLiveHygieneCacheForTest(): void {
  hygieneCache.clear();
  hygieneInFlight.clear();
}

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
      if (!res.ok) {
        await res.body?.cancel();
        continue;
      }
      const ct = res.headers.get("content-type")?.toLowerCase() ?? "";
      if (ct && !ct.includes("json")) {
        await res.body?.cancel();
        continue;
      }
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
      await res.body?.cancel();
      return { status: "missing", expiresAt: null, hasContact: false, hasCanonical: false };
    }
    if (!res.ok) {
      await res.body?.cancel();
      return null;
    }
    const ct = res.headers.get("content-type")?.toLowerCase() ?? "";
    if (ct.includes("application/json")) {
      await res.body?.cancel();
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

export async function runLiveHygieneAudit(
  rawDomain: string,
  now = new Date(),
): Promise<LiveHygieneAuditResponse> {
  const domain = normalizePublicDomain(rawDomain);
  if (!domain) {
    return {
      ok: false,
      code: "invalid_domain",
      message: "Enter a valid public domain, e.g. stripe.com.",
    };
  }

  const nowMs = now.getTime();
  const hit = hygieneCache.get(domain);
  if (hit && hit.expiresAtMs > nowMs) {
    hygieneCache.delete(domain);
    hygieneCache.set(domain, hit);
    return {
      ok: true,
      audit: {
        ...hit.audit,
        cached: true,
      },
    };
  }

  const pending = hygieneInFlight.get(domain);
  if (pending) {
    return pending;
  }

  const job = (async (): Promise<LiveHygieneAuditResponse> => {
    const records = await fetchHygieneRecords(domain, now);
    const metric = scoreHygiene(records, domain);
    const remediations = buildHygieneRemediation(domain, records, now);
    const audit: LiveHygieneAudit = {
      domain,
      cached: false,
      checkedAt: now.toISOString(),
      metric,
      records,
      remediations,
    };

    if (!metric.noData) {
      if (hygieneCache.has(domain)) {
        hygieneCache.delete(domain);
      } else if (hygieneCache.size >= MAX_HYGIENE_CACHE) {
        const oldestKey = hygieneCache.keys().next().value;
        if (oldestKey) hygieneCache.delete(oldestKey);
      }
      hygieneCache.set(domain, {
        expiresAtMs: nowMs + HYGIENE_CACHE_TTL_MS,
        audit,
      });
    }

    return { ok: true, audit };
  })().finally(() => {
    if (hygieneInFlight.get(domain) === job) {
      hygieneInFlight.delete(domain);
    }
  });

  hygieneInFlight.set(domain, job);
  return job;
}
