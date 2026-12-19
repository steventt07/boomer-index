// Fetches NVD and SEC records for a domain. Failures return null (no data), never a penalty.
import {
  NVD_SAMPLE,
  NVD_WINDOW_DAYS,
  acceptsGithubOrg,
  emptyGithubRecords,
  extractGithubAgenticSignals,
  githubOrgCandidates,
  makeCveOfficialRecord,
  mergeNvd,
  nvdSources,
  parseCveOrg,
  parseGithubFixDate,
  parseGithubReleaseAtom,
  parseKevForDomain,
  parseMitreCnas,
  parseNvd,
  parseSecIncidents,
  parseSecTickers,
  secCik,
  selectGithubRepos,
  selectOfficialCveCandidates,
  type GithubOrgJson,
  type OfficialCveCandidate,
  type GithubRepoJson,
} from "./official-records";
import {
  isDatedFixRecord,
  type CveOfficialRecord,
  type GithubReleaseRecords,
  type OfficialRecords,
} from "./scoring";
import type { GithubFetchOutcome } from "./evidence-snapshots";
import { loadCisaCatalog } from "./cisa.server";
import { fetchCsaf } from "./csaf.server";
import { fetchEpssScores, fetchOsvFixReferences } from "./vuln-enrichment.server";

const SEC_UA = "BoomerIndex admin@boomer-index.lovable.app";
const SEC_TICKERS_URL = "https://www.sec.gov/files/company_tickers.json";
const MITRE_CNAS_URL =
  "https://raw.githubusercontent.com/CVEProject/cve-website/main/src/assets/data/CNAsList.json";
const PUBLIC_DIRECTORY_CACHE_MS = 24 * 60 * 60 * 1000;
const GITHUB_CACHE_MS = 6 * 60 * 60 * 1000;
const MAX_GITHUB_CACHE_ENTRIES = 500;
type GithubOrgCacheEntry = { org: string | null; cachedAt: number };
type GithubReleaseCacheEntry = { records: GithubReleaseRecords; cachedAt: number };
const githubOrgCache = new Map<string, GithubOrgCacheEntry>();
const githubReleaseCache = new Map<string, GithubReleaseCacheEntry>();
let secTickersCache: { at: number; map: Map<string, number> } | null = null;
let secTickersInFlight: Promise<Map<string, number> | null> | null = null;
let mitreCnasCache: { at: number; map: Map<string, string[]> } | null = null;
let mitreCnasInFlight: Promise<Map<string, string[]> | null> | null = null;
const cacheFresh = (cachedAt: number, now: number) =>
  now >= cachedAt && now - cachedAt < GITHUB_CACHE_MS;

function setBoundedCache<T extends { cachedAt: number }>(
  map: Map<string, T>,
  key: string,
  entry: T,
  now: number,
) {
  for (const [existingKey, value] of map) {
    if (!cacheFresh(value.cachedAt, now)) map.delete(existingKey);
  }
  if (map.size >= MAX_GITHUB_CACHE_ENTRIES && !map.has(key)) {
    const oldest = map.keys().next().value;
    if (oldest !== undefined) map.delete(oldest);
  }
  map.set(key, entry);
}

async function getJson(
  url: string,
  headers: Record<string, string>,
  ms = 15_000,
): Promise<unknown | null> {
  try {
    const res = await fetch(url, { headers, signal: AbortSignal.timeout(ms) });
    if (!res.ok) {
      await res.body?.cancel();
      console.warn(`[official] ${new URL(url).hostname} returned ${res.status}`);
      return null;
    }
    return await res.json();
  } catch (e) {
    console.warn(`[official] ${new URL(url).hostname} failed`, e instanceof Error ? e.message : e);
    return null;
  }
}

async function loadSecTickers(): Promise<Map<string, number> | null> {
  if (secTickersCache && Date.now() - secTickersCache.at < PUBLIC_DIRECTORY_CACHE_MS)
    return secTickersCache.map;
  if (secTickersInFlight) return secTickersInFlight;
  secTickersInFlight = (async () => {
    try {
      const json = await getJson(SEC_TICKERS_URL, { "User-Agent": SEC_UA }, 10_000);
      if (!json) return secTickersCache?.map ?? null;
      const map = parseSecTickers(json);
      if (map.size > 0) secTickersCache = { at: Date.now(), map };
      return map.size > 0 ? map : (secTickersCache?.map ?? null);
    } catch {
      return secTickersCache?.map ?? null;
    } finally {
      secTickersInFlight = null;
    }
  })();
  return secTickersInFlight;
}

async function loadMitreCnas(): Promise<Map<string, string[]> | null> {
  if (mitreCnasCache && Date.now() - mitreCnasCache.at < PUBLIC_DIRECTORY_CACHE_MS)
    return mitreCnasCache.map;
  if (mitreCnasInFlight) return mitreCnasInFlight;
  mitreCnasInFlight = (async () => {
    try {
      const json = await getJson(MITRE_CNAS_URL, { "User-Agent": SEC_UA }, 10_000);
      if (!json) return mitreCnasCache?.map ?? null;
      const map = parseMitreCnas(json);
      if (map.size > 0) mitreCnasCache = { at: Date.now(), map };
      return map.size > 0 ? map : (mitreCnasCache?.map ?? null);
    } catch {
      return mitreCnasCache?.map ?? null;
    } finally {
      mitreCnasInFlight = null;
    }
  })();
  return mitreCnasInFlight;
}

async function fetchNvdWindow(
  source: string,
  startMs: number,
  endMs: number,
  headers: Record<string, string>,
) {
  const iso = (t: number) =>
    new Date(t)
      .toISOString()
      .replace("Z", "+00:00")
      .replace(/\.\d{3}/, ".000");
  const base = `https://services.nvd.nist.gov/rest/json/cves/2.0?sourceIdentifier=${encodeURIComponent(source)}&pubStartDate=${encodeURIComponent(iso(startMs))}&pubEndDate=${encodeURIComponent(iso(endMs))}`;
  // Oldest CVEs in the window first: NVD has usually finished tagging their references by then.
  const page = await getJson(`${base}&resultsPerPage=${NVD_SAMPLE}&startIndex=0`, headers, 20_000);
  return page ? parseNvd(page as Parameters<typeof parseNvd>[0]) : null;
}

async function fetchNvdSource(source: string, now: number) {
  const key = process.env["NVD_API_KEY"];
  const headers: Record<string, string> = key ? { apiKey: key } : {};
  const windowMs = NVD_WINDOW_DAYS * 86_400_000;
  const recent = await fetchNvdWindow(source, now - windowMs, now, headers);
  if (!recent) return null;
  if (recent.cves.length >= 12) return { ...recent, windowDays: NVD_WINDOW_DAYS };
  const previous = await fetchNvdWindow(source, now - 2 * windowMs, now - windowMs - 1000, headers);
  if (!previous) return { ...recent, windowDays: NVD_WINDOW_DAYS };
  const merged = mergeNvd([recent, previous]);
  return merged
    ? { total: merged.total, cves: merged.cves, windowDays: 2 * NVD_WINDOW_DAYS }
    : { ...recent, windowDays: NVD_WINDOW_DAYS };
}

async function fetchCveOfficialRecord(
  candidate: OfficialCveCandidate,
  githubHeaders: Record<string, string>,
  githubBudget: { calls: number },
): Promise<CveOfficialRecord | null> {
  const json = await getJson(
    `https://cveawg.mitre.org/api/cve/${encodeURIComponent(candidate.id)}`,
    {},
    6_000,
  );
  if (!json) return null;
  const parsed = parseCveOrg(
    json as Parameters<typeof parseCveOrg>[0],
    candidate.id,
    candidate.published,
  );
  if (!parsed) return null;
  let fix = parsed.timelineFix;
  if (!fix) {
    for (const reference of parsed.githubReferences) {
      if (githubBudget.calls >= 5) break;
      githubBudget.calls += 1;
      const githubJson = await getJson(reference.apiUrl, githubHeaders, 6_000);
      const date = githubJson ? parseGithubFixDate(reference.kind, githubJson) : null;
      if (date) {
        fix = { date, source: reference.kind, sourceUrl: reference.url };
        break;
      }
    }
  }
  if (!fix && githubBudget.calls < 5) {
    const osvRefs = await fetchOsvFixReferences(candidate.id).catch(() => []);
    for (const reference of osvRefs) {
      if (githubBudget.calls >= 5) break;
      githubBudget.calls += 1;
      const githubJson = await getJson(reference.apiUrl, githubHeaders, 6_000);
      const date = githubJson ? parseGithubFixDate(reference.kind, githubJson) : null;
      if (date) {
        fix = { date, source: "osv-fix", sourceUrl: reference.url };
        break;
      }
    }
  }
  if (!fix) fix = parsed.advisoryFix;
  return makeCveOfficialRecord(parsed, fix, candidate.kev, candidate.epss);
}

export async function fetchOfficialRecords(
  domain: string,
  now: number,
  options: { ticker?: string | null } = {},
): Promise<OfficialRecords> {
  const cleanDomain = domain
    .trim()
    .toLowerCase()
    .replace(/^www\./, "");
  const csafPromise = fetchCsaf(domain, now).catch(() => null);
  const staticSources = nvdSources(cleanDomain);
  const staticCik = secCik(cleanDomain);
  const [nvdResult, secResult, cisaItems] = await Promise.all([
    (staticSources.length
      ? Promise.resolve(staticSources)
      : loadMitreCnas().then((map) => map?.get(cleanDomain) ?? [])
    ).then(async (sources) => ({
      sources,
      parts: await Promise.all(sources.map((s) => fetchNvdSource(s, now))),
    })),
    (staticCik
      ? Promise.resolve(staticCik)
      : options.ticker
        ? loadSecTickers().then((map) => map?.get(options.ticker!.toUpperCase()) ?? null)
        : Promise.resolve(null)
    ).then(async (resolvedCik) => ({
      cik: resolvedCik,
      json: resolvedCik
        ? await getJson(
            `https://data.sec.gov/submissions/CIK${String(resolvedCik).padStart(10, "0")}.json`,
            { "User-Agent": SEC_UA },
          )
        : null,
    })),
    loadCisaCatalog(),
  ]);
  const ok = nvdResult.parts.filter((p): p is NonNullable<typeof p> => p !== null);
  const nvd =
    nvdResult.sources.length && ok.length === nvdResult.sources.length ? mergeNvd(ok) : null;
  if (nvd && ok.length > 0) {
    nvd.windowDays = Math.max(...ok.map((p) => p.windowDays));
  }
  const kev = cisaItems ? parseKevForDomain(cisaItems, domain, now) : null;
  const epssPool = [
    ...new Set([...(kev?.cves ?? []).map((c) => c.id), ...(nvd?.cves ?? []).map((c) => c.id)]),
  ].slice(0, 50);
  const epssMap = epssPool.length
    ? await fetchEpssScores(epssPool).catch(() => new Map<string, number>())
    : new Map<string, number>();
  const candidates =
    epssMap.size > 0
      ? selectOfficialCveCandidates(kev, nvd, epssMap)
      : selectOfficialCveCandidates(kev, nvd);
  const token = process.env["GITHUB_TOKEN"];
  const githubHeaders: Record<string, string> = {
    Accept: "application/vnd.github+json",
    "X-GitHub-Api-Version": "2022-11-28",
    "User-Agent": SEC_UA,
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
  };
  const githubBudget = { calls: 0 };
  const cves: CveOfficialRecord[] = [];
  for (let start = 0; start < candidates.length; start += 4) {
    const records = await Promise.all(
      candidates
        .slice(start, start + 4)
        .map((candidate) => fetchCveOfficialRecord(candidate, githubHeaders, githubBudget)),
    );
    for (const record of records) if (record) cves.push(record);
  }
  const csaf = await csafPromise;
  if (csaf) {
    const datedIds = new Set(
      cves.filter((record) => isDatedFixRecord(record, { now })).map((record) => record.id),
    );
    for (const fix of csaf.fixes) {
      if (!datedIds.has(fix.id)) cves.push(fix);
    }
  }
  return {
    nvd,
    sec:
      secResult.cik && secResult.json
        ? parseSecIncidents(
            secResult.json as Parameters<typeof parseSecIncidents>[0],
            secResult.cik,
            now,
          )
        : null,
    kev,
    cves,
    ...(csaf ? { csaf: csaf.summary } : {}),
  };
}

export type { GithubFetchOutcome };

const GITHUB_REQUEST_TIMEOUT_MS = 8_000;
const GITHUB_RETRY_DELAY_MS = 400;

export function clearGithubCachesForTest(): void {
  githubOrgCache.clear();
  githubReleaseCache.clear();
}

type GithubJsonOutcome =
  | { kind: "ok"; status: number; json: unknown; rateLimitRemaining: string | null }
  | { kind: "rate_limit"; status: number; rateLimitRemaining: string | null }
  | { kind: "non_200"; status: number; rateLimitRemaining: string | null }
  | { kind: "timeout"; rateLimitRemaining: string | null }
  | { kind: "exception"; errorName: string; rateLimitRemaining: string | null };

function errorNameOf(err: unknown): string {
  if (typeof err === "object" && err !== null && "name" in err) {
    const name = (err as { name?: unknown }).name;
    if (typeof name === "string" && name) return name;
  }
  return "Error";
}

function isAbortOrTimeoutError(err: unknown): boolean {
  const name = errorNameOf(err);
  return name === "AbortError" || name === "TimeoutError";
}

function sleep(ms: number): Promise<void> {
  return ms > 0 ? new Promise((resolve) => setTimeout(resolve, ms)) : Promise.resolve();
}

function warnGithubNull(
  domain: string,
  path: string,
  details: { status?: number; rateLimitRemaining?: string | null; errorName?: string } = {},
): void {
  const parts = [`[github] ${domain} returned null (${path})`];
  if (typeof details.status === "number" && details.status > 0)
    parts.push(`status=${details.status}`);
  if (
    details.rateLimitRemaining !== null &&
    details.rateLimitRemaining !== undefined &&
    details.rateLimitRemaining !== ""
  ) {
    parts.push(`x-ratelimit-remaining=${details.rateLimitRemaining}`);
  }
  if (details.errorName) parts.push(`error=${details.errorName}`);
  console.warn(parts.join(" "));
}

async function fetchGithubJsonOnce(
  url: string,
  headers: Record<string, string>,
): Promise<GithubJsonOutcome> {
  const signal = AbortSignal.timeout(GITHUB_REQUEST_TIMEOUT_MS);
  try {
    const response = await fetch(url, { headers, signal, redirect: "manual" });
    const remaining = response.headers.get("x-ratelimit-remaining");
    if (remaining === "0" || response.status === 403 || response.status === 429) {
      await response.body?.cancel();
      return {
        kind: "rate_limit",
        status: remaining === "0" && response.ok ? 429 : response.status,
        rateLimitRemaining: remaining,
      };
    }
    if (!response.ok) {
      await response.body?.cancel();
      return { kind: "non_200", status: response.status, rateLimitRemaining: remaining };
    }
    try {
      return {
        kind: "ok",
        status: response.status,
        json: await response.json(),
        rateLimitRemaining: remaining,
      };
    } catch (err) {
      if (isAbortOrTimeoutError(err)) return { kind: "timeout", rateLimitRemaining: remaining };
      return { kind: "non_200", status: response.status, rateLimitRemaining: remaining };
    }
  } catch (err) {
    if (isAbortOrTimeoutError(err)) return { kind: "timeout", rateLimitRemaining: null };
    return {
      kind: "exception",
      errorName: errorNameOf(err),
      rateLimitRemaining: null,
    };
  }
}

async function fetchGithubJsonWithRetry(
  url: string,
  headers: Record<string, string>,
  retryDelayMs = GITHUB_RETRY_DELAY_MS,
): Promise<GithubJsonOutcome> {
  const first = await fetchGithubJsonOnce(url, headers);
  const shouldRetry =
    first.kind === "timeout" ||
    (first.kind === "non_200" && first.status >= 500 && first.status < 600);
  if (!shouldRetry) return first;
  await sleep(retryDelayMs);
  return fetchGithubJsonOnce(url, headers);
}

async function getGithubAtom(
  org: string,
  repo: string,
  signal: AbortSignal,
): Promise<string | null> {
  try {
    const response = await fetch(
      `https://github.com/${encodeURIComponent(org)}/${encodeURIComponent(repo)}/releases.atom`,
      {
        headers: { Accept: "application/atom+xml", "User-Agent": SEC_UA },
        signal,
        redirect: "manual",
      },
    );
    if (response.status !== 200) {
      await response.body?.cancel();
      return null;
    }
    return await response.text();
  } catch {
    return null;
  }
}

// Public GitHub metadata only. Org lookup, repo list, and Atom feeds each use isolated 8-second AbortSignals.
export async function fetchGithubReleases(
  domain: string,
  name: string,
  now: number,
  options?: { onOutcome?: (outcome: GithubFetchOutcome) => void; retryDelayMs?: number },
): Promise<GithubReleaseRecords | null> {
  const token = process.env["GITHUB_TOKEN"];
  const headers: Record<string, string> = {
    Accept: "application/vnd.github+json",
    "X-GitHub-Api-Version": "2022-11-28",
    "User-Agent": SEC_UA,
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
  };
  const domainKey = domain.trim().toLowerCase().replace(/\.$/, "");
  const retryDelayMs = options?.retryDelayMs ?? GITHUB_RETRY_DELAY_MS;
  const cachedAcceptance = githubOrgCache.get(domainKey);
  const knownOrg = cachedAcceptance?.org ?? null;
  const knownRecords = knownOrg ? githubReleaseCache.get(knownOrg.toLowerCase()) : undefined;
  if (knownRecords && cacheFresh(knownRecords.cachedAt, now)) {
    options?.onOutcome?.("cache_hit");
    return knownRecords.records;
  }
  if (cachedAcceptance && cacheFresh(cachedAcceptance.cachedAt, now) && !cachedAcceptance.org) {
    options?.onOutcome?.("no_org_accepted");
    warnGithubNull(domainKey, "no org accepted (cached)");
    return null;
  }

  let warned = false;
  const failNull = (
    outcome: Exclude<GithubFetchOutcome, "ok" | "cache_hit" | "stale_cache">,
    path: string,
    details?: { status?: number; rateLimitRemaining?: string | null; errorName?: string },
  ): null => {
    options?.onOutcome?.(outcome);
    if (!warned) {
      warned = true;
      warnGithubNull(domainKey, path, details);
    }
    return null;
  };

  try {
    let org =
      cachedAcceptance && cacheFresh(cachedAcceptance.cachedAt, now) ? cachedAcceptance.org : null;
    let lastRateLimitRemaining: string | null = null;
    if (!org) {
      for (const slug of githubOrgCandidates(domain, name)) {
        const response = await fetchGithubJsonWithRetry(
          `https://api.github.com/orgs/${encodeURIComponent(slug)}`,
          headers,
          retryDelayMs,
        );
        if (response.rateLimitRemaining !== null) {
          lastRateLimitRemaining = response.rateLimitRemaining;
        }
        if (response.kind === "rate_limit") {
          if (knownRecords?.records) {
            options?.onOutcome?.("stale_cache");
            return knownRecords.records;
          }
          return failNull("rate_limited", "403/429 rate limit", {
            status: response.status,
            rateLimitRemaining: response.rateLimitRemaining,
          });
        }
        if (response.kind === "timeout") {
          return failNull("timeout", "abort timeout");
        }
        if (response.kind === "exception") {
          return failNull("exception", "exception", { errorName: response.errorName });
        }
        if (response.kind === "non_200") {
          if (response.status === 404) continue;
          return failNull("non_200", "non-200", {
            status: response.status,
            rateLimitRemaining: response.rateLimitRemaining,
          });
        }
        const candidate = response.json as GithubOrgJson | null;
        if (candidate?.login && acceptsGithubOrg(candidate, domain)) {
          org = candidate.login;
          setBoundedCache(githubOrgCache, domainKey, { org, cachedAt: now }, now);
          break;
        }
      }
      if (!org) {
        setBoundedCache(githubOrgCache, domainKey, { org: null, cachedAt: now }, now);
        return failNull("no_org_accepted", "no org accepted", {
          rateLimitRemaining: lastRateLimitRemaining,
        });
      }
    }

    const cachedRecords = githubReleaseCache.get(org.toLowerCase());
    if (cachedRecords && cacheFresh(cachedRecords.cachedAt, now)) {
      options?.onOutcome?.("cache_hit");
      return cachedRecords.records;
    }
    const repoResponse = await fetchGithubJsonWithRetry(
      `https://api.github.com/orgs/${encodeURIComponent(org)}/repos?type=public&sort=pushed&per_page=30`,
      headers,
      retryDelayMs,
    );
    if (repoResponse.kind === "rate_limit") {
      const stale = cachedRecords?.records ?? knownRecords?.records ?? null;
      if (stale) {
        options?.onOutcome?.("stale_cache");
        return stale;
      }
      return failNull("rate_limited", "403/429 rate limit", {
        status: repoResponse.status,
        rateLimitRemaining: repoResponse.rateLimitRemaining,
      });
    }
    if (repoResponse.kind === "timeout") {
      return failNull("timeout", "abort timeout");
    }
    if (repoResponse.kind === "exception") {
      return failNull("exception", "exception", { errorName: repoResponse.errorName });
    }
    if (repoResponse.kind === "non_200" || !Array.isArray(repoResponse.json)) {
      return failNull("non_200", "non-200", {
        status: repoResponse.status,
        rateLimitRemaining: repoResponse.rateLimitRemaining,
      });
    }
    const repoList = repoResponse.json as GithubRepoJson[];
    const repoNames = selectGithubRepos(repoList, now);
    const agentic = extractGithubAgenticSignals(org, repoList);
    const result: GithubReleaseRecords = {
      ...emptyGithubRecords(org),
      ...(repoNames.length ? { activeRepos: repoNames } : {}),
      ...(agentic.mcpServerUrl || agentic.openApiUrl || agentic.sdkOrCliUrl ? { agentic } : {}),
    };

    // Atom is a web endpoint, not part of GitHub's REST allowance. Read five repos, three at a time.
    const atomSignal = AbortSignal.timeout(GITHUB_REQUEST_TIMEOUT_MS);
    for (let start = 0; start < repoNames.length; start += 3) {
      const chunk = repoNames.slice(start, start + 3);
      const feeds = await Promise.all(chunk.map((repo) => getGithubAtom(org, repo, atomSignal)));
      for (let i = 0; i < chunk.length; i += 1) {
        const xml = feeds[i];
        if (!xml) continue; // Missing, redirected, malformed, and failed feeds contribute no data.
        const releases = parseGithubReleaseAtom(xml, now);
        if (!releases.length) continue;
        const repo = chunk[i]!;
        const repoDates = releases.map((release) => release.publishedAt);
        result.repos.push({
          name: repo,
          url: `https://github.com/${encodeURIComponent(org)}/${encodeURIComponent(repo)}/releases`,
          releaseCount: releases.length,
          latest: releases[releases.length - 1]!.publishedAt,
          dates: repoDates,
        });
        result.dates.push(...repoDates);
      }
    }
    result.dates.sort((a, b) => a.localeCompare(b));
    setBoundedCache(githubReleaseCache, org.toLowerCase(), { records: result, cachedAt: now }, now);
    options?.onOutcome?.("ok");
    return result;
  } catch (err) {
    if (isAbortOrTimeoutError(err)) {
      return failNull("timeout", "abort timeout");
    }
    return failNull("exception", "exception", {
      errorName: errorNameOf(err),
    });
  }
}
