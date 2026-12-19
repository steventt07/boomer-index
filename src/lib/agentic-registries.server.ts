// Server fetchers for verified public Agentic registries and files (APIs.guru OpenAPI directory,
// official MCP Registry, Is Agentic by Vercel/Ora, Manufact public MCP catalog, llms.txt, and owned SDK/CLI docs).
// Zero paid credits; failed/blocked checks report "unknown" (distinguishable from "not_found"), which counts against the checklist score.
import {
  SDK_DOCS_PROBE_PATHS,
  buildLlmsTxtCandidateHosts,
  buildSdkDocsCandidateHosts,
  extractHomepageDeveloperHosts,
  extractLlmsTxtSdkOrCliUrl,
  isAcceptableSdkDocsFinalUrl,
  isValidLlmsTxtBody,
  isValidSdkDocsPage,
  parseApisGuru,
  parseIsAgenticReport,
  parseManufactCatalogForDomain,
  parseMcpRegistryForDomain,
  reverseDomainPrefix,
  type IsAgenticReportSummary,
  type ManufactMcpSummary,
} from "./agentic-registries";
import {
  getCompanyAlias,
  isOwnedCompanyHost,
  ownedRegistrableDomains,
} from "./company-aliases";
import type { AgenticCheckRecord, AgenticOfficialRecords } from "./scoring";
import { isForumOrCommunityUrl, registrableDomain } from "./site-discovery";
import { isSafePublicHttpsUrl } from "./status-page";

const UA = "BoomerIndex admin@boomer-index.lovable.app";
const APIS_GURU_URL = "https://api.apis.guru/v2/list.json";
const MCP_REGISTRY_URL = "https://registry.modelcontextprotocol.io/v0/servers";
const IS_AGENTIC_API_URL = "https://is-agentic.com/api/v1/report";
const MANUFACT_CATALOG_URL = "https://cloud.manufact.com/api/v1/public/catalog/search";
const CACHE_24H = 24 * 3_600_000;
const CACHE_6H = 6 * 3_600_000;
const MAX_DOMAIN_CACHE = 500;
export const MAX_LLMS_TXT_REQUESTS = 6;
const LLMS_TXT_TIMEOUT_MS = 3_500;
const LLMS_TXT_MAX_REDIRECTS = 4;
const LLMS_TXT_MAX_BODY_CHARS = 256 * 1024;
export const MAX_SDK_DOCS_REQUESTS = 12;
const SDK_DOCS_TIMEOUT_MS = 3_500;
const SDK_DOCS_MAX_REDIRECTS = 4;
const SDK_DOCS_MAX_BODY_CHARS = 256 * 1024;
const IS_AGENTIC_WEAK_SCORE_THRESHOLD = 70;
const MAX_IS_AGENTIC_DEV_HOSTS = 3;

type ApiEntry = { apiUrl: string; specUrl: string };
let apisGuruCache: { at: number; map: Map<string, ApiEntry> } | null = null;
let apisGuruInFlight: Promise<{ ok: boolean; map: Map<string, ApiEntry> }> | null = null;

type McpEntry = { mcpServerUrl: string; mcpServerName: string } | null;
type IsAgenticEntry = IsAgenticReportSummary | null;
type ManufactEntry = ManufactMcpSummary | null;

export type LlmsTxtFetchResult = {
  url: string | null;
  host: string | null;
  sdkOrCliUrl?: string;
  check: AgenticCheckRecord;
};

export type SdkDocsProbeResult = {
  url: string | null;
  check: AgenticCheckRecord;
};

const mcpCache = new Map<string, { at: number; value: McpEntry }>();
const isAgenticCache = new Map<string, { at: number; value: IsAgenticEntry }>();
const manufactCache = new Map<string, { at: number; value: ManufactEntry }>();
const llmsTxtCache = new Map<string, { at: number; value: LlmsTxtFetchResult }>();
const sdkDocsCache = new Map<string, { at: number; value: SdkDocsProbeResult }>();

export function clearAgenticCachesForTest(): void {
  apisGuruCache = null;
  apisGuruInFlight = null;
  mcpCache.clear();
  isAgenticCache.clear();
  manufactCache.clear();
  llmsTxtCache.clear();
  sdkDocsCache.clear();
}

function normalizeHost(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/^www\./, "")
    .replace(/\.$/, "");
}

function getCached<T>(
  cache: Map<string, { at: number; value: T }>,
  key: string,
  now: number,
): { hit: true; value: T } | { hit: false } {
  const entry = cache.get(key);
  if (!entry || now - entry.at >= CACHE_6H) return { hit: false };
  return { hit: true, value: entry.value };
}

function setCached<T>(
  cache: Map<string, { at: number; value: T }>,
  key: string,
  value: T,
  now: number,
): void {
  for (const [existingKey, entry] of cache) {
    if (now - entry.at >= CACHE_6H) cache.delete(existingKey);
  }
  if (cache.size >= MAX_DOMAIN_CACHE && !cache.has(key)) {
    const oldest = cache.keys().next().value;
    if (oldest !== undefined) cache.delete(oldest);
  }
  cache.set(key, { at: now, value });
}

type JsonOutcome = { ok: boolean; status: number; json: unknown | null };

async function fetchJsonOutcome(url: string, timeoutMs: number): Promise<JsonOutcome> {
  try {
    const res = await fetch(url, {
      headers: { "User-Agent": UA, Accept: "application/json" },
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (res.status === 404 || res.status === 410) {
      await res.body?.cancel();
      return { ok: true, status: res.status, json: null };
    }
    if (!res.ok) {
      await res.body?.cancel();
      return { ok: false, status: res.status, json: null };
    }
    const json = (await res.json()) as unknown;
    return { ok: true, status: res.status, json };
  } catch {
    return { ok: false, status: 0, json: null };
  }
}

async function loadApisGuru(
  now = Date.now(),
): Promise<{ ok: boolean; map: Map<string, ApiEntry> }> {
  if (apisGuruCache && now - apisGuruCache.at < CACHE_24H) {
    return { ok: true, map: apisGuruCache.map };
  }
  if (apisGuruInFlight) return apisGuruInFlight;
  apisGuruInFlight = (async () => {
    try {
      const outcome = await fetchJsonOutcome(APIS_GURU_URL, 10_000);
      if (!outcome.ok || !outcome.json) {
        return apisGuruCache
          ? { ok: true, map: apisGuruCache.map }
          : { ok: false, map: new Map<string, ApiEntry>() };
      }
      const map = parseApisGuru(outcome.json);
      if (map.size > 0) {
        apisGuruCache = { at: Date.now(), map };
        return { ok: true, map };
      }
      return apisGuruCache ? { ok: true, map: apisGuruCache.map } : { ok: true, map };
    } catch {
      return apisGuruCache
        ? { ok: true, map: apisGuruCache.map }
        : { ok: false, map: new Map<string, ApiEntry>() };
    } finally {
      apisGuruInFlight = null;
    }
  })();
  return apisGuruInFlight;
}

async function loadMcpForDomain(
  domain: string,
  now = Date.now(),
): Promise<{ ok: boolean; value: McpEntry; checkedUrl: string }> {
  const checkedUrl = `${MCP_REGISTRY_URL}?search=${encodeURIComponent(domain)}&limit=20`;
  const cached = getCached(mcpCache, domain, now);
  if (cached.hit) return { ok: true, value: cached.value, checkedUrl };

  const primary = await fetchJsonOutcome(checkedUrl, 5_000);
  if (!primary.ok) return { ok: false, value: null, checkedUrl };
  let parsed = primary.json ? parseMcpRegistryForDomain(primary.json, domain) : null;
  if (!parsed) {
    const rev = reverseDomainPrefix(domain);
    if (rev && rev !== normalizeHost(domain)) {
      const revUrl = `${MCP_REGISTRY_URL}?search=${encodeURIComponent(rev)}&limit=20`;
      const secondary = await fetchJsonOutcome(revUrl, 5_000);
      if (!secondary.ok) return { ok: false, value: null, checkedUrl };
      if (secondary.json) parsed = parseMcpRegistryForDomain(secondary.json, domain);
    }
  }
  setCached(mcpCache, domain, parsed, now);
  return { ok: true, value: parsed, checkedUrl };
}

async function loadManufactForDomain(
  domain: string,
  now = Date.now(),
): Promise<{ ok: boolean; value: ManufactEntry; checkedUrl: string }> {
  const stem = domain.split(".")[0]?.trim() ?? "";
  if (stem.length < 2) return { ok: false, value: null, checkedUrl: "" };
  const checkedUrl = `${MANUFACT_CATALOG_URL}?q=${encodeURIComponent(stem)}&limit=10`;
  const cached = getCached(manufactCache, domain, now);
  if (cached.hit) return { ok: true, value: cached.value, checkedUrl };

  const outcome = await fetchJsonOutcome(checkedUrl, 6_000);
  if (!outcome.ok) return { ok: false, value: null, checkedUrl };
  const parsed = outcome.json ? parseManufactCatalogForDomain(outcome.json, domain) : null;
  setCached(manufactCache, domain, parsed, now);
  return { ok: true, value: parsed, checkedUrl };
}

async function fetchIsAgenticHost(
  host: string,
  rootDomain: string,
  now: number,
): Promise<{ ok: boolean; value: IsAgenticEntry; checkedUrl: string }> {
  const checkedUrl = `${IS_AGENTIC_API_URL}?url=${encodeURIComponent(`https://${host}`)}`;
  const cached = getCached(isAgenticCache, host, now);
  if (cached.hit) return { ok: true, value: cached.value, checkedUrl };

  const outcome = await fetchJsonOutcome(checkedUrl, 5_000);
  if (!outcome.ok) return { ok: false, value: null, checkedUrl };
  const parsed = outcome.json ? parseIsAgenticReport(outcome.json, rootDomain) : null;
  setCached(isAgenticCache, host, parsed, now);
  return { ok: true, value: parsed, checkedUrl };
}

function selectIsAgenticDevHosts(
  cleanDomain: string,
  root: string,
  developerHosts: readonly string[],
): string[] {
  const out: string[] = [];
  const seen = new Set<string>([cleanDomain, root, `www.${root}`]);
  const add = (raw: string) => {
    const h = raw.trim().toLowerCase().replace(/\.$/, "");
    if (!h || seen.has(h) || !isOwnedCompanyHost(h, root)) return;
    seen.add(h);
    out.push(h);
  };
  for (const h of developerHosts) add(h);
  add(`docs.${root}`);
  add(`developers.${root}`);
  add(`platform.${root}`);
  for (const alt of getCompanyAlias(root)?.alternateDomains ?? []) {
    const altRoot = registrableDomain(alt);
    if (!altRoot) continue;
    add(`platform.${altRoot}`);
    add(`docs.${altRoot}`);
  }
  return out.slice(0, MAX_IS_AGENTIC_DEV_HOSTS);
}

async function loadIsAgenticForDomain(
  domain: string,
  now = Date.now(),
  developerHosts: readonly string[] = [],
): Promise<{ ok: boolean; value: IsAgenticEntry; checkedUrl: string }> {
  const root = registrableDomain(domain);
  const apex = await fetchIsAgenticHost(domain, root || domain, now);
  if (apex.value && apex.value.score >= IS_AGENTIC_WEAK_SCORE_THRESHOLD) {
    return apex;
  }

  const devCandidates = root ? selectIsAgenticDevHosts(domain, root, developerHosts) : [];
  if (devCandidates.length === 0) return apex;

  const devResults = await Promise.all(
    devCandidates.map((host) => fetchIsAgenticHost(host, root, now)),
  );
  let best: { ok: boolean; value: IsAgenticEntry; checkedUrl: string } = apex;
  for (const candidate of devResults) {
    if (!candidate.value) continue;
    if (!best.value || candidate.value.score > best.value.score) {
      best = candidate;
    }
  }
  if (best.value) return best;
  const anyCompleted = apex.ok || devResults.some((item) => item.ok);
  return { ok: anyCompleted, value: null, checkedUrl: apex.checkedUrl };
}

function isRedirectStatus(status: number): boolean {
  return status === 301 || status === 302 || status === 303 || status === 307 || status === 308;
}

async function readBoundedText(res: Response, maxChars: number): Promise<string> {
  const text = await res.text();
  return text.length > maxChars ? text.slice(0, maxChars) : text;
}

type SingleLlmsOutcome =
  | { kind: "found"; url: string; host: string; sdkOrCliUrl: string | null }
  | { kind: "not_found"; externalHost?: string }
  | { kind: "skipped" }
  | { kind: "blocked"; url: string; note: string }
  | { kind: "network_error"; url: string };

async function fetchSingleLlmsTxt(
  startUrl: string,
  rootDomain: string,
  budget: { used: number },
  visitedUrls: Set<string>,
): Promise<SingleLlmsOutcome> {
  let currentUrl = startUrl;
  for (let hop = 0; hop <= LLMS_TXT_MAX_REDIRECTS; hop += 1) {
    if (budget.used >= MAX_LLMS_TXT_REQUESTS) {
      return { kind: "not_found" };
    }
    if (!isSafePublicHttpsUrl(currentUrl)) {
      return { kind: "not_found" };
    }
    let parsedCurrent: URL;
    try {
      parsedCurrent = new URL(currentUrl);
    } catch {
      return { kind: "not_found" };
    }
    const currentHost = parsedCurrent.hostname.toLowerCase().replace(/\.$/, "");
    if (!isOwnedCompanyHost(currentHost, rootDomain)) {
      return { kind: "not_found", externalHost: currentHost };
    }
    const canonicalUrl = `${parsedCurrent.origin}${parsedCurrent.pathname}${parsedCurrent.search}`;
    if (visitedUrls.has(canonicalUrl)) {
      return { kind: "skipped" };
    }
    visitedUrls.add(canonicalUrl);

    budget.used += 1;
    let res: Response;
    try {
      res = await fetch(currentUrl, {
        method: "GET",
        headers: { "User-Agent": UA, Accept: "text/plain, text/markdown;q=0.9, */*;q=0.1" },
        redirect: "manual",
        signal: AbortSignal.timeout(LLMS_TXT_TIMEOUT_MS),
      });
    } catch (err) {
      const name = err instanceof Error ? err.name : "";
      if (name === "TimeoutError" || name === "AbortError") {
        return { kind: "blocked", url: currentUrl, note: "Request timed out" };
      }
      return { kind: "network_error", url: currentUrl };
    }

    if (isRedirectStatus(res.status)) {
      const location = res.headers.get("location");
      await res.body?.cancel();
      if (!location || hop === LLMS_TXT_MAX_REDIRECTS) {
        return { kind: "not_found" };
      }
      let nextUrl: string;
      try {
        nextUrl = new URL(location, currentUrl).href;
      } catch {
        return { kind: "not_found" };
      }
      if (!isSafePublicHttpsUrl(nextUrl)) {
        return { kind: "not_found" };
      }
      const nextHost = new URL(nextUrl).hostname.toLowerCase().replace(/\.$/, "");
      if (!isOwnedCompanyHost(nextHost, rootDomain)) {
        return { kind: "not_found", externalHost: nextHost };
      }
      currentUrl = nextUrl;
      continue;
    }

    if (res.status === 403 || res.status === 429 || res.status >= 500) {
      await res.body?.cancel();
      return { kind: "blocked", url: currentUrl, note: `HTTP ${res.status}` };
    }

    if (res.status === 404 || res.status === 410 || !res.ok) {
      await res.body?.cancel();
      return { kind: "not_found" };
    }

    let finalUrl = currentUrl;
    if (res.url) {
      try {
        const parsedFinal = new URL(res.url);
        if (parsedFinal.protocol === "https:" || parsedFinal.protocol === "http:") {
          finalUrl = parsedFinal.href;
        }
      } catch {
        /* keep currentUrl */
      }
    }
    const finalHost = new URL(finalUrl).hostname.toLowerCase().replace(/\.$/, "");
    if (!isOwnedCompanyHost(finalHost, rootDomain)) {
      await res.body?.cancel();
      return { kind: "not_found", externalHost: finalHost };
    }

    const contentType = res.headers.get("content-type");
    const body = await readBoundedText(res, LLMS_TXT_MAX_BODY_CHARS);
    if (isValidLlmsTxtBody(body, contentType)) {
      const sdkOrCliUrl = extractLlmsTxtSdkOrCliUrl(body, rootDomain, finalUrl);
      return { kind: "found", url: finalUrl, host: finalHost, sdkOrCliUrl };
    }
    return { kind: "not_found" };
  }

  return { kind: "not_found" };
}

async function discoverHomepageDevHosts(
  cleanDomain: string,
  rootDomain: string,
  budget: { used: number },
): Promise<string[]> {
  if (budget.used >= MAX_LLMS_TXT_REQUESTS) return [];
  budget.used += 1;
  try {
    const res = await fetch(`https://${cleanDomain}/`, {
      method: "GET",
      headers: { "User-Agent": UA, Accept: "text/html,application/xhtml+xml;q=0.9,*/*;q=0.1" },
      redirect: "manual",
      signal: AbortSignal.timeout(LLMS_TXT_TIMEOUT_MS),
    });
    if (!res.ok) {
      await res.body?.cancel();
      return [];
    }
    const ct = (res.headers.get("content-type") ?? "").toLowerCase();
    if (ct && !ct.includes("html")) {
      await res.body?.cancel();
      return [];
    }
    const html = await readBoundedText(res, LLMS_TXT_MAX_BODY_CHARS);
    const hosts = extractHomepageDeveloperHosts(html, cleanDomain);
    return hosts.filter((h) => isOwnedCompanyHost(h, rootDomain));
  } catch {
    return [];
  }
}

/** Fetches public /llms.txt across apex and owned developer hosts (<= 6 requests). */
export async function fetchLlmsTxtForDomain(
  domain: string,
  opts: { developerHosts?: readonly string[]; now?: number } = {},
): Promise<LlmsTxtFetchResult> {
  const cleanDomain = normalizeHost(domain);
  const rootDomain = registrableDomain(cleanDomain);
  const apexUrl = `https://${cleanDomain}/llms.txt`;
  if (!cleanDomain || !rootDomain) {
    return { url: null, host: null, check: { status: "unknown", checkedUrl: null } };
  }

  const now = opts.now ?? Date.now();
  const normalizedDevHosts = (opts.developerHosts ?? [])
    .map((h) => h.trim().toLowerCase().replace(/\.$/, ""))
    .filter((h) => h && isOwnedCompanyHost(h, rootDomain))
    .sort();
  const cacheKey = `${cleanDomain}|${normalizedDevHosts.join(",")}`;
  const cached = getCached(llmsTxtCache, cacheKey, now);
  if (cached.hit) return cached.value;

  const budget = { used: 0 };
  const visitedUrls = new Set<string>();
  let externalHost: string | null = null;
  let blocked: { url: string; note: string } | null = null;
  let anyCompleted = false;

  const apexOutcome = await fetchSingleLlmsTxt(apexUrl, rootDomain, budget, visitedUrls);
  if (apexOutcome.kind === "found") {
    const result: LlmsTxtFetchResult = {
      url: apexOutcome.url,
      host: apexOutcome.host,
      ...(apexOutcome.sdkOrCliUrl ? { sdkOrCliUrl: apexOutcome.sdkOrCliUrl } : {}),
      check: { status: "found", checkedUrl: apexOutcome.url, sourceLabel: "llms.txt" },
    };
    setCached(llmsTxtCache, cacheKey, result, now);
    return result;
  }
  if (apexOutcome.kind === "not_found") {
    anyCompleted = true;
    if (apexOutcome.externalHost) externalHost = apexOutcome.externalHost;
  } else if (apexOutcome.kind === "blocked") {
    blocked = { url: apexOutcome.url, note: apexOutcome.note };
  }

  let extraHosts = normalizedDevHosts;
  if (
    extraHosts.length === 0 &&
    apexOutcome.kind === "not_found" &&
    MAX_LLMS_TXT_REQUESTS - budget.used >= 2
  ) {
    extraHosts = await discoverHomepageDevHosts(cleanDomain, rootDomain, budget);
  }

  const queue = buildLlmsTxtCandidateHosts(cleanDomain, extraHosts);
  for (const host of queue) {
    if (budget.used >= MAX_LLMS_TXT_REQUESTS) break;
    const candidateUrl = `https://${host}/llms.txt`;
    if (visitedUrls.has(candidateUrl)) continue;
    const outcome = await fetchSingleLlmsTxt(candidateUrl, rootDomain, budget, visitedUrls);
    if (outcome.kind === "found") {
      const result: LlmsTxtFetchResult = {
        url: outcome.url,
        host: outcome.host,
        ...(outcome.sdkOrCliUrl ? { sdkOrCliUrl: outcome.sdkOrCliUrl } : {}),
        check: {
          status: "found",
          checkedUrl: outcome.url,
          sourceLabel: "llms.txt",
          ...(externalHost
            ? { note: `Apex redirected to external host ${externalHost} (not counted)` }
            : {}),
        },
      };
      setCached(llmsTxtCache, cacheKey, result, now);
      return result;
    }
    if (outcome.kind === "not_found") {
      anyCompleted = true;
      if (!externalHost && outcome.externalHost) externalHost = outcome.externalHost;
    } else if (outcome.kind === "blocked" && !blocked) {
      blocked = { url: outcome.url, note: outcome.note };
    }
  }

  if (blocked) {
    return {
      url: null,
      host: null,
      check: {
        status: "unknown",
        checkedUrl: blocked.url,
        note: blocked.note,
      },
    };
  }

  if (!anyCompleted) {
    return {
      url: null,
      host: null,
      check: {
        status: "unknown",
        checkedUrl: apexUrl,
        note: "Network error",
      },
    };
  }

  const notFoundResult: LlmsTxtFetchResult = {
    url: null,
    host: null,
    check: {
      status: "not_found",
      checkedUrl: apexUrl,
      ...(externalHost
        ? { note: `Redirected to external host ${externalHost} (not counted)` }
        : {}),
    },
  };
  setCached(llmsTxtCache, cacheKey, notFoundResult, now);
  return notFoundResult;
}

type SingleSdkDocsOutcome =
  | { kind: "found"; url: string }
  | { kind: "not_found"; checkedUrl: string }
  | { kind: "skipped" }
  | { kind: "blocked"; url: string; note: string }
  | { kind: "network_error"; url: string };

async function fetchSingleSdkDocsPage(
  startUrl: string,
  rootDomain: string,
  budget: { used: number },
  visitedUrls: Set<string>,
): Promise<SingleSdkDocsOutcome> {
  let currentUrl = startUrl;
  for (let hop = 0; hop <= SDK_DOCS_MAX_REDIRECTS; hop += 1) {
    if (budget.used >= MAX_SDK_DOCS_REQUESTS) {
      return { kind: "skipped" };
    }
    if (!isSafePublicHttpsUrl(currentUrl)) {
      return { kind: "not_found", checkedUrl: startUrl };
    }
    let parsedCurrent: URL;
    try {
      parsedCurrent = new URL(currentUrl);
    } catch {
      return { kind: "not_found", checkedUrl: startUrl };
    }
    const currentHost = parsedCurrent.hostname
      .toLowerCase()
      .replace(/^www\./, "")
      .replace(/\.$/, "");
    if (!isOwnedCompanyHost(currentHost, rootDomain) || isForumOrCommunityUrl(parsedCurrent, rootDomain)) {
      return { kind: "not_found", checkedUrl: startUrl };
    }
    const canonicalUrl = `${parsedCurrent.origin}${parsedCurrent.pathname}${parsedCurrent.search}`;
    if (visitedUrls.has(canonicalUrl)) {
      return { kind: "skipped" };
    }
    visitedUrls.add(canonicalUrl);

    budget.used += 1;
    let res: Response;
    try {
      res = await fetch(currentUrl, {
        method: "GET",
        headers: {
          "User-Agent": UA,
          Accept: "text/html,application/xhtml+xml,text/plain;q=0.9,*/*;q=0.1",
        },
        redirect: "manual",
        signal: AbortSignal.timeout(SDK_DOCS_TIMEOUT_MS),
      });
    } catch (err) {
      const name = err instanceof Error ? err.name : "";
      if (name === "TimeoutError" || name === "AbortError") {
        return { kind: "blocked", url: currentUrl, note: "Request timed out" };
      }
      return { kind: "network_error", url: currentUrl };
    }

    if (isRedirectStatus(res.status)) {
      const location = res.headers.get("location");
      await res.body?.cancel();
      if (!location || hop === SDK_DOCS_MAX_REDIRECTS) {
        return { kind: "not_found", checkedUrl: startUrl };
      }
      let nextUrl: string;
      try {
        nextUrl = new URL(location, currentUrl).href;
      } catch {
        return { kind: "not_found", checkedUrl: startUrl };
      }
      if (!isAcceptableSdkDocsFinalUrl(nextUrl, rootDomain)) {
        return { kind: "not_found", checkedUrl: startUrl };
      }
      currentUrl = nextUrl;
      continue;
    }

    if (res.status === 403 || res.status === 429 || res.status >= 500) {
      await res.body?.cancel();
      return { kind: "blocked", url: currentUrl, note: `HTTP ${res.status}` };
    }

    if (res.status !== 200) {
      await res.body?.cancel();
      return { kind: "not_found", checkedUrl: startUrl };
    }

    let finalUrl = currentUrl;
    if (res.url) {
      try {
        const parsedFinal = new URL(res.url);
        if (parsedFinal.protocol === "https:" || parsedFinal.protocol === "http:") {
          finalUrl = parsedFinal.href;
        }
      } catch {
        /* keep currentUrl */
      }
    }
    if (!isAcceptableSdkDocsFinalUrl(finalUrl, rootDomain)) {
      await res.body?.cancel();
      return { kind: "not_found", checkedUrl: startUrl };
    }

    const contentType = res.headers.get("content-type");
    const body = await readBoundedText(res, SDK_DOCS_MAX_BODY_CHARS);
    if (isValidSdkDocsPage(body, contentType)) {
      return { kind: "found", url: finalUrl };
    }
    return { kind: "not_found", checkedUrl: startUrl };
  }

  return { kind: "not_found", checkedUrl: startUrl };
}

/** Probes owned company developer/docs hosts for official SDK/CLI documentation pages (<= 12 requests). */
export async function probeSdkDocsForDomain(
  domain: string,
  opts: { developerHosts?: readonly string[]; now?: number } = {},
): Promise<SdkDocsProbeResult> {
  const cleanDomain = normalizeHost(domain);
  const rootDomain = registrableDomain(cleanDomain);
  if (!cleanDomain || !rootDomain) {
    return { url: null, check: { status: "unknown", checkedUrl: null } };
  }

  const now = opts.now ?? Date.now();
  const normalizedDevHosts = (opts.developerHosts ?? [])
    .map((h) => h.trim().toLowerCase().replace(/\.$/, ""))
    .filter((h) => h && isOwnedCompanyHost(h, rootDomain))
    .sort();
  const cacheKey = `${cleanDomain}|${normalizedDevHosts.join(",")}`;
  const cached = getCached(sdkDocsCache, cacheKey, now);
  if (cached.hit) return cached.value;

  const hosts = buildSdkDocsCandidateHosts(cleanDomain, normalizedDevHosts);
  if (hosts.length === 0) {
    return { url: null, check: { status: "unknown", checkedUrl: null } };
  }

  const budget = { used: 0 };
  const visitedUrls = new Set<string>();
  let firstAttemptedUrl: string | null = null;
  let firstCompletedUrl: string | null = null;
  let anyCompleted = false;
  let blocked: { url: string; note: string } | null = null;

  for (const host of hosts) {
    if (budget.used >= MAX_SDK_DOCS_REQUESTS) break;
    let hostAborted = false;
    for (const path of SDK_DOCS_PROBE_PATHS) {
      if (budget.used >= MAX_SDK_DOCS_REQUESTS || hostAborted) break;
      const candidateUrl = `https://${host}${path}`;
      if (!firstAttemptedUrl) firstAttemptedUrl = candidateUrl;
      const outcome = await fetchSingleSdkDocsPage(candidateUrl, rootDomain, budget, visitedUrls);
      if (outcome.kind === "found") {
        const result: SdkDocsProbeResult = {
          url: outcome.url,
          check: { status: "found", checkedUrl: outcome.url, sourceLabel: "Docs site" },
        };
        setCached(sdkDocsCache, cacheKey, result, now);
        return result;
      }
      if (outcome.kind === "not_found") {
        anyCompleted = true;
        if (!firstCompletedUrl) firstCompletedUrl = outcome.checkedUrl;
      } else if (outcome.kind === "blocked") {
        if (!blocked) blocked = { url: outcome.url, note: outcome.note };
        hostAborted = true;
      } else if (outcome.kind === "network_error") {
        hostAborted = true;
      }
    }
  }

  if (blocked) {
    return {
      url: null,
      check: {
        status: "unknown",
        checkedUrl: blocked.url,
        note: blocked.note,
      },
    };
  }

  if (!anyCompleted) {
    return {
      url: null,
      check: {
        status: "unknown",
        checkedUrl: firstAttemptedUrl,
        note: "Docs host unreachable",
      },
    };
  }

  const notFoundResult: SdkDocsProbeResult = {
    url: null,
    check: {
      status: "not_found",
      checkedUrl: firstCompletedUrl ?? firstAttemptedUrl,
    },
  };
  setCached(sdkDocsCache, cacheKey, notFoundResult, now);
  return notFoundResult;
}

export async function fetchAgenticOfficialRecords(
  domain: string,
  now = Date.now(),
  opts: { developerHosts?: readonly string[] } = {},
): Promise<AgenticOfficialRecords | null> {
  const cleanDomain = normalizeHost(domain);
  if (!cleanDomain) return null;
  const developerHosts = opts.developerHosts ?? [];

  const [apisGuruRes, mcpRes, manufactRes, llmsTxtRes] = await Promise.all([
    loadApisGuru(now).catch(() => ({ ok: false, map: new Map<string, ApiEntry>() })),
    loadMcpForDomain(cleanDomain, now).catch(() => ({
      ok: false,
      value: null as McpEntry,
      checkedUrl: `${MCP_REGISTRY_URL}?search=${encodeURIComponent(cleanDomain)}&limit=20`,
    })),
    loadManufactForDomain(cleanDomain, now).catch(() => ({
      ok: false,
      value: null as ManufactEntry,
      checkedUrl: "",
    })),
    fetchLlmsTxtForDomain(cleanDomain, { developerHosts, now }).catch((): LlmsTxtFetchResult => ({
      url: null,
      host: null,
      check: { status: "unknown", checkedUrl: `https://${cleanDomain}/llms.txt` },
    })),
  ]);

  const isAgenticDevHosts = [
    ...developerHosts,
    ...(llmsTxtRes.host && llmsTxtRes.host !== cleanDomain ? [llmsTxtRes.host] : []),
  ];
  const isAgenticRes = await loadIsAgenticForDomain(cleanDomain, now, isAgenticDevHosts).catch(
    () => ({
      ok: false,
      value: null as IsAgenticEntry,
      checkedUrl: `${IS_AGENTIC_API_URL}?url=${encodeURIComponent(`https://${cleanDomain}`)}`,
    }),
  );

  const ownedDomains = [cleanDomain, ...ownedRegistrableDomains(cleanDomain)];
  const apiEntry = ownedDomains
    .map((d) => apisGuruRes.map.get(d))
    .find((entry): entry is ApiEntry => Boolean(entry));
  const mcp = mcpRes.value;
  const manufactMcp = manufactRes.value;
  const isAgentic = isAgenticRes.value;

  // APIs.guru absence never proves a company lacks a public API; it only marks OpenAPI not_found if no other source found one.
  const checks: NonNullable<AgenticOfficialRecords["checks"]> = {
    publicApi: apiEntry
      ? { status: "found", checkedUrl: apiEntry.apiUrl, sourceLabel: "APIs.guru" }
      : {
          status: "unknown",
          checkedUrl: null,
        },
    openApi: apiEntry
      ? { status: "found", checkedUrl: apiEntry.specUrl, sourceLabel: "APIs.guru" }
      : {
          status: apisGuruRes.ok ? "not_found" : "unknown",
          checkedUrl: APIS_GURU_URL,
        },
    mcp: mcp
      ? { status: "found", checkedUrl: mcp.mcpServerUrl, sourceLabel: "MCP Registry" }
      : manufactMcp
        ? { status: "found", checkedUrl: manufactMcp.serverUrl, sourceLabel: "Manufact" }
        : {
            status: mcpRes.ok ? "not_found" : "unknown",
            checkedUrl: mcpRes.checkedUrl || manufactRes.checkedUrl || null,
          },
    llmsTxt: llmsTxtRes.check,
    ...(llmsTxtRes.sdkOrCliUrl
      ? {
          sdkOrCli: {
            status: "found" as const,
            checkedUrl: llmsTxtRes.sdkOrCliUrl,
            sourceLabel: "llms.txt",
          },
        }
      : {}),
    isAgentic: isAgentic
      ? {
          status: "found",
          checkedUrl: isAgentic.reportUrl,
          sourceLabel: "Is Agentic",
          ...(isAgentic.scannedHost && isAgentic.scannedHost !== cleanDomain
            ? { note: `Scanned ${isAgentic.scannedHost}` }
            : {}),
        }
      : {
          status: isAgenticRes.ok ? "not_found" : "unknown",
          checkedUrl: isAgenticRes.checkedUrl,
        },
  };

  const hasAnyData = Boolean(
    apiEntry || mcp || manufactMcp || isAgentic || llmsTxtRes.url || llmsTxtRes.sdkOrCliUrl,
  );
  const hasAnyCompleted = Object.values(checks).some(
    (entry) => entry && (entry.status === "found" || entry.status === "not_found"),
  );
  if (!hasAnyData && !hasAnyCompleted) return null;

  const mcpFields: Partial<AgenticOfficialRecords> = mcp
    ? { mcpServerUrl: mcp.mcpServerUrl, mcpServerName: mcp.mcpServerName }
    : manufactMcp
      ? {
          mcpServerUrl: manufactMcp.serverUrl,
          mcpServerName: manufactMcp.name,
          mcpSourceLabel: "Manufact",
        }
      : {};

  return {
    ...(apiEntry ? { publicApiUrl: apiEntry.apiUrl, openApiUrl: apiEntry.specUrl } : {}),
    ...mcpFields,
    ...(llmsTxtRes.url ? { llmsTxtUrl: llmsTxtRes.url, llmsTxtSourceLabel: "llms.txt" } : {}),
    ...(llmsTxtRes.sdkOrCliUrl
      ? { sdkOrCliUrl: llmsTxtRes.sdkOrCliUrl, sdkOrCliSourceLabel: "llms.txt" }
      : {}),
    ...(isAgentic ? { isAgentic } : {}),
    ...(manufactMcp ? { manufactMcp } : {}),
    checks,
  };
}
