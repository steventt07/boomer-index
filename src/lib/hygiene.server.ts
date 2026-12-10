import {
  extractDohCaaAnswers,
  extractDohTxtAnswers,
  parseCloudflarePostQuantumTls,
  parseDmarcRecord,
  parsePageSpeedPerformance,
  parseSecurityTxt,
  parseSpfRecord,
  type DohCaaResult,
  type DohTxtResult,
  type HygieneOfficialRecords,
  type PostQuantumTlsRecord,
  type WebPerformanceRecord,
} from "./hygiene";
import { buildHygieneRemediation, type HygieneRemediationItem } from "./hygiene-fixes";
import { scoreHygiene, type Metric } from "./scoring";
import { normalizePublicDomain } from "./trust-policy";

const DOH_TIMEOUT_MS = 4_000;
const SECURITY_TXT_TIMEOUT_MS = 4_000;
const EXTERNAL_AUDIT_TIMEOUT_MS = 15_000;
const RADAR_PQC_TIMEOUT_MS = 5_000;
const HYGIENE_CACHE_TTL_MS = 10 * 60 * 1000;
const EXTERNAL_AUDIT_CACHE_TTL_MS = 24 * 60 * 60 * 1000;
const MAX_HYGIENE_CACHE = 500;
const CF_RADAR_PQC_URL = "https://api.cloudflare.com/client/v4/radar/post_quantum/tls/support";
const PAGESPEED_API_URL = "https://www.googleapis.com/pagespeedonline/v5/runPagespeed";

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

type TimedCacheEntry<T> = {
  expiresAtMs: number;
  value: T;
};

const hygieneCache = new Map<string, TimedCacheEntry<LiveHygieneAudit>>();
const hygieneInFlight = new Map<string, Promise<LiveHygieneAuditResponse>>();
const postQuantumCache = new Map<string, TimedCacheEntry<PostQuantumTlsRecord>>();
const pageSpeedCache = new Map<string, TimedCacheEntry<WebPerformanceRecord>>();

function getTimedCache<T>(
  cache: Map<string, TimedCacheEntry<T>>,
  domain: string,
  nowMs: number,
): T | null {
  const hit = cache.get(domain);
  if (!hit || hit.expiresAtMs <= nowMs) return null;
  cache.delete(domain);
  cache.set(domain, hit);
  return hit.value;
}

function setTimedCache<T>(
  cache: Map<string, TimedCacheEntry<T>>,
  domain: string,
  value: T,
  ttlMs: number,
  nowMs: number,
): void {
  if (cache.has(domain)) {
    cache.delete(domain);
  } else if (cache.size >= MAX_HYGIENE_CACHE) {
    const oldestKey = cache.keys().next().value;
    if (oldestKey) cache.delete(oldestKey);
  }
  cache.set(domain, {
    expiresAtMs: nowMs + ttlMs,
    value,
  });
}

export function clearLiveHygieneCacheForTest(): void {
  hygieneCache.clear();
  hygieneInFlight.clear();
  postQuantumCache.clear();
  pageSpeedCache.clear();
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

async function fetchPostQuantumTls(
  domain: string,
  nowMs: number,
): Promise<PostQuantumTlsRecord | null> {
  const token = process.env["CLOUDFLARE_API_TOKEN"]?.trim();
  if (!token) return null;

  const cached = getTimedCache(postQuantumCache, domain, nowMs);
  if (cached) return cached;

  try {
    const res = await fetch(`${CF_RADAR_PQC_URL}?host=${encodeURIComponent(domain)}`, {
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: "application/json",
      },
      signal: AbortSignal.timeout(RADAR_PQC_TIMEOUT_MS),
    });
    if (!res.ok) {
      await res.body?.cancel();
      return null;
    }
    const json = (await res.json()) as unknown;
    const parsed = parseCloudflarePostQuantumTls(json, domain);
    if (parsed) setTimedCache(postQuantumCache, domain, parsed, EXTERNAL_AUDIT_CACHE_TTL_MS, nowMs);
    return parsed;
  } catch {
    return null;
  }
}

async function fetchPageSpeedPerformance(
  domain: string,
  nowMs: number,
): Promise<WebPerformanceRecord | null> {
  const apiKey = process.env["GOOGLE_PAGESPEED_API_KEY"]?.trim();
  if (!apiKey) return null;

  const cached = getTimedCache(pageSpeedCache, domain, nowMs);
  if (cached) return cached;

  try {
    const targetUrl = `https://${domain}`;
    const url = `${PAGESPEED_API_URL}?url=${encodeURIComponent(targetUrl)}&category=performance&strategy=mobile&key=${encodeURIComponent(apiKey)}`;
    const res = await fetch(url, {
      headers: { Accept: "application/json" },
      signal: AbortSignal.timeout(EXTERNAL_AUDIT_TIMEOUT_MS),
    });
    if (!res.ok) {
      await res.body?.cancel();
      return null;
    }
    const json = (await res.json()) as unknown;
    const parsed = parsePageSpeedPerformance(json, domain);
    if (parsed) setTimedCache(pageSpeedCache, domain, parsed, EXTERNAL_AUDIT_CACHE_TTL_MS, nowMs);
    return parsed;
  } catch {
    return null;
  }
}

export async function fetchHygieneRecords(
  domain: string,
  now = new Date(),
  options: { includeExternalAudits?: boolean } = {},
): Promise<HygieneOfficialRecords> {
  const nowMs = now.getTime();
  const [dmarcTxt, apexTxt, apexCaa, securityTxt, postQuantumTls, webPerformance] =
    await Promise.all([
      queryDohTxt(`_dmarc.${domain}`),
      queryDohTxt(domain),
      queryDohCaa(domain),
      fetchSecurityTxt(domain, now),
      fetchPostQuantumTls(domain, nowMs),
      options.includeExternalAudits
        ? fetchPageSpeedPerformance(domain, nowMs)
        : Promise.resolve(null),
    ]);

  return {
    dmarc: dmarcTxt.ok ? parseDmarcRecord(dmarcTxt.records) : null,
    spf: apexTxt.ok ? parseSpfRecord(apexTxt.records) : null,
    caa: apexCaa.ok ? { count: apexCaa.records.length, issuers: apexCaa.issuers } : null,
    dnssec: apexTxt.ok ? apexTxt.ad : null,
    securityTxt,
    ...(postQuantumTls ? { postQuantumTls } : {}),
    ...(webPerformance ? { webPerformance } : {}),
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
  const hit = getTimedCache(hygieneCache, domain, nowMs);
  if (hit) {
    return {
      ok: true,
      audit: {
        ...hit,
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
      setTimedCache(hygieneCache, domain, audit, HYGIENE_CACHE_TTL_MS, nowMs);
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
