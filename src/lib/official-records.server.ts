// Fetches NVD and SEC records for a domain. Failures return null (no data), never a penalty.
import {
  NVD_SAMPLE,
  NVD_WINDOW_DAYS,
  acceptsGithubOrg,
  emptyGithubRecords,
  githubOrgCandidates,
  makeCveOfficialRecord,
  mergeNvd,
  nvdSources,
  parseCveOrg,
  parseGithubFixDate,
  parseGithubReleaseAtom,
  parseKevForDomain,
  parseNvd,
  parseSecIncidents,
  secCik,
  selectGithubRepos,
  selectOfficialCveCandidates,
  type GithubOrgJson,
  type OfficialCveCandidate,
  type GithubRepoJson,
} from "./official-records";
import type { CveOfficialRecord, GithubReleaseRecords, OfficialRecords } from "./scoring";
import { loadCisaCatalog } from "./cisa.server";
import { fetchCsaf } from "./csaf.server";

const SEC_UA = "BoomerIndex admin@boomer-index.lovable.app";
const GITHUB_CACHE_MS = 6 * 60 * 60 * 1000;
type GithubOrgCacheEntry = { org: string | null; cachedAt: number };
type GithubReleaseCacheEntry = { records: GithubReleaseRecords; cachedAt: number };
const githubOrgCache = new Map<string, GithubOrgCacheEntry>();
const githubReleaseCache = new Map<string, GithubReleaseCacheEntry>();
const cacheFresh = (cachedAt: number, now: number) => now >= cachedAt && now - cachedAt < GITHUB_CACHE_MS;

async function getJson(url: string, headers: Record<string, string>, ms = 15_000): Promise<unknown | null> {
  try {
    const res = await fetch(url, { headers, signal: AbortSignal.timeout(ms) });
    if (!res.ok) {
      console.warn(`[official] ${new URL(url).hostname} returned ${res.status}`);
      return null;
    }
    return await res.json();
  } catch (e) {
    console.warn(`[official] ${new URL(url).hostname} failed`, e instanceof Error ? e.message : e);
    return null;
  }
}

async function fetchNvdSource(source: string, now: number) {
  const key = process.env["NVD_API_KEY"];
  const headers: Record<string, string> = key ? { apiKey: key } : {};
  const iso = (t: number) => new Date(t).toISOString().replace("Z", "+00:00").replace(/\.\d{3}/, ".000");
  const base = `https://services.nvd.nist.gov/rest/json/cves/2.0?sourceIdentifier=${encodeURIComponent(source)}&pubStartDate=${encodeURIComponent(iso(now - NVD_WINDOW_DAYS * 86_400_000))}&pubEndDate=${encodeURIComponent(iso(now))}`;
  // Oldest CVEs in the window first: NVD has usually finished tagging their references by then.
  const page = await getJson(`${base}&resultsPerPage=${NVD_SAMPLE}&startIndex=0`, headers, 20_000);
  return page ? parseNvd(page as Parameters<typeof parseNvd>[0]) : null;
}

async function fetchCveOfficialRecord(
  candidate: OfficialCveCandidate,
  githubHeaders: Record<string, string>,
  githubBudget: { calls: number },
): Promise<CveOfficialRecord | null> {
  const json = await getJson(`https://cveawg.mitre.org/api/cve/${encodeURIComponent(candidate.id)}`, {}, 6_000);
  if (!json) return null;
  const parsed = parseCveOrg(json as Parameters<typeof parseCveOrg>[0], candidate.id, candidate.published);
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
  if (!fix) fix = parsed.advisoryFix;
  return makeCveOfficialRecord(parsed, fix, candidate.kev);
}

export async function fetchOfficialRecords(domain: string, now: number): Promise<OfficialRecords> {
  const csafPromise = fetchCsaf(domain, now).catch(() => null);
  const sources = nvdSources(domain);
  const cik = secCik(domain);
  const [nvdParts, secJson, cisaItems] = await Promise.all([
    Promise.all(sources.map((s) => fetchNvdSource(s, now))),
    cik ? getJson(`https://data.sec.gov/submissions/CIK${String(cik).padStart(10, "0")}.json`, { "User-Agent": SEC_UA }) : Promise.resolve(null),
    loadCisaCatalog(),
  ]);
  const ok = nvdParts.filter((p): p is NonNullable<typeof p> => p !== null);
  const nvd = sources.length && ok.length === sources.length ? mergeNvd(ok) : null;
  const kev = cisaItems ? parseKevForDomain(cisaItems, domain, now) : null;
  const candidates = selectOfficialCveCandidates(kev, nvd);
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
      candidates.slice(start, start + 4).map((candidate) => fetchCveOfficialRecord(candidate, githubHeaders, githubBudget)),
    );
    for (const record of records) if (record) cves.push(record);
  }
  const csaf = await csafPromise;
  if (csaf) {
    const datedIds = new Set(cves.filter((record) => record.fixDate !== null).map((record) => record.id));
    for (const fix of csaf.fixes) {
      if (!datedIds.has(fix.id)) cves.push(fix);
    }
  }
  return {
    nvd,
    sec: cik && secJson ? parseSecIncidents(secJson as Parameters<typeof parseSecIncidents>[0], cik, now) : null,
    kev,
    cves,
    ...(csaf ? { csaf: csaf.summary } : {}),
  };
}

async function getGithubJson(url: string, headers: Record<string, string>, signal: AbortSignal): Promise<{ status: number; json: unknown | null }> {
  const response = await fetch(url, { headers, signal, redirect: "manual" });
  if (response.headers.get("x-ratelimit-remaining") === "0") return { status: 429, json: null };
  if (!response.ok) return { status: response.status, json: null };
  try {
    return { status: response.status, json: await response.json() };
  } catch {
    return { status: response.status, json: null };
  }
}

async function getGithubAtom(org: string, repo: string, signal: AbortSignal): Promise<string | null> {
  const response = await fetch(`https://github.com/${encodeURIComponent(org)}/${encodeURIComponent(repo)}/releases.atom`, {
    headers: { Accept: "application/atom+xml", "User-Agent": SEC_UA },
    signal,
    redirect: "manual",
  });
  if (response.status !== 200) return null;
  try {
    return await response.text();
  } catch {
    return null;
  }
}

// Public GitHub metadata only. One 8-second budget covers org, repo, and Atom requests.
export async function fetchGithubReleases(domain: string, name: string, now: number): Promise<GithubReleaseRecords | null> {
  const token = process.env["GITHUB_TOKEN"];
  const headers: Record<string, string> = {
    Accept: "application/vnd.github+json",
    "X-GitHub-Api-Version": "2022-11-28",
    "User-Agent": SEC_UA,
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
  };
  const domainKey = domain.trim().toLowerCase().replace(/\.$/, "");
  const cachedAcceptance = githubOrgCache.get(domainKey);
  const knownOrg = cachedAcceptance?.org ?? null;
  const knownRecords = knownOrg ? githubReleaseCache.get(knownOrg.toLowerCase()) : undefined;
  if (knownRecords && cacheFresh(knownRecords.cachedAt, now)) return knownRecords.records;
  if (cachedAcceptance && cacheFresh(cachedAcceptance.cachedAt, now) && !cachedAcceptance.org) return null;

  const signal = AbortSignal.timeout(8_000);
  try {
    let org = cachedAcceptance && cacheFresh(cachedAcceptance.cachedAt, now) ? cachedAcceptance.org : null;
    if (!org) {
      for (const slug of githubOrgCandidates(domain, name)) {
        const response = await getGithubJson(`https://api.github.com/orgs/${encodeURIComponent(slug)}`, headers, signal);
        if (response.status === 404) continue;
        if (response.status === 403 || response.status === 429) return knownRecords?.records ?? null;
        if (response.status !== 200 || !response.json) return null;
        const candidate = response.json as GithubOrgJson;
        if (candidate.login && acceptsGithubOrg(candidate, domain)) {
          org = candidate.login;
          githubOrgCache.set(domainKey, { org, cachedAt: now });
          break;
        }
      }
      if (!org) {
        githubOrgCache.set(domainKey, { org: null, cachedAt: now });
        return null;
      }
    }

    const cachedRecords = githubReleaseCache.get(org.toLowerCase());
    if (cachedRecords && cacheFresh(cachedRecords.cachedAt, now)) return cachedRecords.records;
    const repoResponse = await getGithubJson(`https://api.github.com/orgs/${encodeURIComponent(org)}/repos?type=public&sort=pushed&per_page=30`, headers, signal);
    if (repoResponse.status === 403 || repoResponse.status === 429) return cachedRecords?.records ?? knownRecords?.records ?? null;
    if (repoResponse.status !== 200 || !Array.isArray(repoResponse.json)) return null;
    const repoNames = selectGithubRepos(repoResponse.json as GithubRepoJson[], now);
    const result = emptyGithubRecords(org);

    // Atom is a web endpoint, not part of GitHub's REST allowance. Read five repos, three at a time.
    for (let start = 0; start < repoNames.length; start += 3) {
      const chunk = repoNames.slice(start, start + 3);
      const feeds = await Promise.all(chunk.map((repo) => getGithubAtom(org, repo, signal)));
      for (let i = 0; i < chunk.length; i += 1) {
        const xml = feeds[i];
        if (!xml) continue; // Missing, redirected, malformed, and failed feeds contribute no data.
        const releases = parseGithubReleaseAtom(xml, now);
        if (!releases.length) continue;
        const repo = chunk[i]!;
        result.repos.push({
          name: repo,
          url: `https://github.com/${encodeURIComponent(org)}/${encodeURIComponent(repo)}/releases`,
          releaseCount: releases.length,
          latest: releases[releases.length - 1]!.publishedAt,
        });
        result.dates.push(...releases.map((release) => release.publishedAt));
      }
    }
    result.dates.sort((a, b) => a.localeCompare(b));
    githubReleaseCache.set(org.toLowerCase(), { records: result, cachedAt: now });
    return result;
  } catch {
    return null;
  }
}
