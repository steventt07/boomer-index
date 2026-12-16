// Server fetchers for FIRST EPSS scores, OSV.dev fix commits/references, and GitHub Repo Security Advisories.
// Zero paid credits; bounded timeouts and caches; failures degrade neutrally.
import { daysToFix, type GithubFixReference } from "./official-records";
import type { CveOfficialRecord } from "./scoring";
import { parseEpss, parseGithubRepoAdvisories, parseOsvFixReferences } from "./vuln-enrichment";

const UA = "BoomerIndex admin@boomer-index.lovable.app";
const CACHE_6H = 6 * 3_600_000;
const MAX_CACHE_ENTRIES = 500;
const CVE_RE = /^CVE-\d{4}-\d{4,}$/i;

const repoAdvisoryCache = new Map<string, { at: number; records: CveOfficialRecord[] }>();

function setBoundedCache(key: string, records: CveOfficialRecord[], now: number) {
  for (const [k, entry] of repoAdvisoryCache) {
    if (now < entry.at || now - entry.at >= CACHE_6H) repoAdvisoryCache.delete(k);
  }
  if (repoAdvisoryCache.size >= MAX_CACHE_ENTRIES && !repoAdvisoryCache.has(key)) {
    const oldest = repoAdvisoryCache.keys().next().value;
    if (oldest !== undefined) repoAdvisoryCache.delete(oldest);
  }
  repoAdvisoryCache.set(key, { at: now, records });
}

export async function fetchEpssScores(cveIds: string[]): Promise<Map<string, number>> {
  const unique = [
    ...new Set(cveIds.map((id) => id.trim().toUpperCase()).filter((id) => CVE_RE.test(id))),
  ].slice(0, 50);
  if (!unique.length) return new Map();

  try {
    const res = await fetch(
      `https://api.first.org/data/v1/epss?cve=${encodeURIComponent(unique.join(","))}`,
      {
        headers: { "User-Agent": UA, Accept: "application/json" },
        signal: AbortSignal.timeout(4_000),
      },
    );
    if (!res.ok) {
      await res.body?.cancel();
      return new Map();
    }
    return parseEpss((await res.json()) as unknown);
  } catch {
    return new Map();
  }
}

export async function fetchOsvFixReferences(cveId: string): Promise<GithubFixReference[]> {
  const clean = cveId.trim().toUpperCase();
  if (!CVE_RE.test(clean)) return [];

  try {
    const res = await fetch(`https://api.osv.dev/v1/vulns/${encodeURIComponent(clean)}`, {
      headers: { "User-Agent": UA, Accept: "application/json" },
      signal: AbortSignal.timeout(4_000),
    });
    if (!res.ok) {
      await res.body?.cancel();
      return [];
    }
    return parseOsvFixReferences((await res.json()) as unknown);
  } catch {
    return [];
  }
}

export async function fetchGithubRepoAdvisories(
  org: string,
  repos: string[],
  now = Date.now(),
): Promise<CveOfficialRecord[]> {
  const cleanOrg = org.trim();
  if (!cleanOrg || !repos.length) return [];

  const cacheKey = cleanOrg.toLowerCase();
  const cached = repoAdvisoryCache.get(cacheKey);
  if (cached && now >= cached.at && now - cached.at < CACHE_6H) return cached.records;

  const token = process.env["GITHUB_TOKEN"];
  const headers: Record<string, string> = {
    Accept: "application/vnd.github+json",
    "X-GitHub-Api-Version": "2022-11-28",
    "User-Agent": UA,
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
  };

  const targetRepos = repos.slice(0, 2);
  const byCve = new Map<string, ReturnType<typeof parseGithubRepoAdvisories>[number]>();
  let rateLimited = false;

  for (const repo of targetRepos) {
    try {
      const res = await fetch(
        `https://api.github.com/repos/${encodeURIComponent(cleanOrg)}/${encodeURIComponent(repo)}/security-advisories?per_page=10`,
        { headers, signal: AbortSignal.timeout(6_000) },
      );
      if (
        res.status === 403 ||
        res.status === 429 ||
        res.headers.get("x-ratelimit-remaining") === "0"
      ) {
        await res.body?.cancel();
        rateLimited = true;
        break;
      }
      if (!res.ok) {
        await res.body?.cancel();
        continue;
      }
      const parsed = parseGithubRepoAdvisories((await res.json()) as unknown, now);
      for (const adv of parsed) {
        const expected = `/${cleanOrg}/${repo}/security/advisories/${adv.ghsaId}`;
        if (
          adv.fixedVersionSource &&
          new URL(adv.fixedVersionSource).pathname.toLowerCase() !== expected.toLowerCase()
        )
          delete adv.fixedVersionSource;
        const existing = byCve.get(adv.cveId);
        if (!existing || adv.publishedAt < existing.publishedAt) byCve.set(adv.cveId, adv);
      }
    } catch {
      /* ignore individual repo advisory failures */
    }
  }

  if (rateLimited && byCve.size === 0) return cached?.records ?? [];

  const advisories = [...byCve.values()].slice(0, 8);
  const records: CveOfficialRecord[] = [];
  for (let start = 0; start < advisories.length; start += 4) {
    const chunk = advisories.slice(start, start + 4);
    const resolved = await Promise.all(
      chunk.map(async (adv): Promise<CveOfficialRecord | null> => {
        try {
          const res = await fetch(
            `https://cveawg.mitre.org/api/cve/${encodeURIComponent(adv.cveId)}`,
            {
              headers: { "User-Agent": UA, Accept: "application/json" },
              signal: AbortSignal.timeout(6_000),
            },
          );
          if (!res.ok) {
            await res.body?.cancel();
            return null;
          }
          const json = (await res.json()) as {
            cveMetadata?: { datePublished?: string; cveId?: string; state?: string };
          } | null;
          const datePublished = json?.cveMetadata?.datePublished;
          if (typeof datePublished !== "string" || !Number.isFinite(Date.parse(datePublished)))
            return null;
          const published = new Date(Date.parse(datePublished)).toISOString();
          const days = daysToFix(published, adv.publishedAt);
          if (days === null) return null;
          return {
            id: adv.cveId,
            ...(adv.fixedVersionSource &&
            Date.parse(adv.publishedAt) <= now &&
            json?.cveMetadata?.cveId?.toUpperCase() === adv.cveId &&
            json.cveMetadata.state === "PUBLISHED"
              ? { fixedVersionSource: adv.fixedVersionSource }
              : {}),
            published,
            sourceUrl: `https://nvd.nist.gov/vuln/detail/${adv.cveId}`,
            kev: false,
            fixDate: adv.publishedAt,
            daysToFix: days,
            fixSource: "ghsa-advisory",
            fixSourceUrl: adv.url,
          };
        } catch {
          return null;
        }
      }),
    );
    for (const item of resolved) if (item) records.push(item);
  }

  if (!rateLimited) setBoundedCache(cacheKey, records, now);
  return records;
}
