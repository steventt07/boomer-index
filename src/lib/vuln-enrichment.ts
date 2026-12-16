// Pure parsers for vulnerability enrichment sources: FIRST EPSS, OSV.dev, and GitHub Repo Security Advisories.
// Browser-safe: no network, no I/O.
import { githubFixReference, type GithubFixReference } from "./official-records";

const DAY_MS = 86_400_000;
const CVE_RE = /^CVE-\d{4}-\d{4,}$/i;
const COMMIT_SHA_RE = /^[a-f\d]{7,40}$/i;
const ADVISORY_WINDOW_DAYS = 3 * 365;

function clamp01(n: number): number {
  return Math.max(0, Math.min(1, n));
}

export function parseEpss(json: unknown): Map<string, number> {
  const scores = new Map<string, number>();
  if (!json || typeof json !== "object" || Array.isArray(json)) return scores;
  const rows = (json as Record<string, unknown>)["data"];
  if (!Array.isArray(rows)) return scores;

  for (const row of rows) {
    if (!row || typeof row !== "object" || Array.isArray(row)) continue;
    const item = row as Record<string, unknown>;
    const rawCve = typeof item["cve"] === "string" ? item["cve"].trim().toUpperCase() : "";
    if (!CVE_RE.test(rawCve)) continue;
    const parsed = typeof item["epss"] === "number" ? item["epss"] : Number(item["epss"]);
    if (!Number.isFinite(parsed)) continue;
    scores.set(rawCve, clamp01(parsed));
  }
  return scores;
}

function githubRepoPrefix(repoUrl: unknown): string | null {
  if (typeof repoUrl !== "string") return null;
  try {
    const parsed = new URL(repoUrl.trim());
    if (
      parsed.protocol !== "https:" ||
      (parsed.hostname !== "github.com" && parsed.hostname !== "www.github.com")
    )
      return null;
    const parts = parsed.pathname
      .replace(/\.git$/i, "")
      .split("/")
      .filter(Boolean);
    if (parts.length < 2) return null;
    return `https://github.com/${encodeURIComponent(parts[0]!)}/${encodeURIComponent(parts[1]!)}`;
  } catch {
    return null;
  }
}

export function parseOsvFixReferences(json: unknown): GithubFixReference[] {
  if (!json || typeof json !== "object" || Array.isArray(json)) return [];
  const root = json as Record<string, unknown>;
  const byApiUrl = new Map<string, GithubFixReference>();

  const pushRef = (url: string) => {
    if (byApiUrl.size >= 5) return;
    const ref = githubFixReference(url);
    if (ref && !byApiUrl.has(ref.apiUrl)) byApiUrl.set(ref.apiUrl, ref);
  };

  const affected = root["affected"];
  if (Array.isArray(affected)) {
    for (const item of affected) {
      if (!item || typeof item !== "object" || Array.isArray(item)) continue;
      const ranges = (item as Record<string, unknown>)["ranges"];
      if (!Array.isArray(ranges)) continue;
      for (const range of ranges) {
        if (!range || typeof range !== "object" || Array.isArray(range)) continue;
        const r = range as Record<string, unknown>;
        if (r["type"] !== "GIT") continue;
        const prefix = githubRepoPrefix(r["repo"]);
        if (!prefix || !Array.isArray(r["events"])) continue;
        for (const ev of r["events"]) {
          if (!ev || typeof ev !== "object" || Array.isArray(ev)) continue;
          const fixed = (ev as Record<string, unknown>)["fixed"];
          if (typeof fixed === "string" && COMMIT_SHA_RE.test(fixed.trim())) {
            pushRef(`${prefix}/commit/${fixed.trim()}`);
          }
        }
      }
    }
  }

  const references = root["references"];
  if (Array.isArray(references)) {
    const fixRefs: string[] = [];
    const otherRefs: string[] = [];
    for (const ref of references) {
      if (!ref || typeof ref !== "object" || Array.isArray(ref)) continue;
      const item = ref as Record<string, unknown>;
      const url = typeof item["url"] === "string" ? item["url"].trim() : "";
      if (!url) continue;
      if (item["type"] === "FIX") fixRefs.push(url);
      else if (item["type"] === "WEB" || item["type"] === "ADVISORY") otherRefs.push(url);
    }
    for (const url of [...fixRefs, ...otherRefs]) pushRef(url);
  }

  return [...byApiUrl.values()].slice(0, 5);
}

export type ParsedGithubRepoAdvisory = {
  cveId: string;
  ghsaId: string;
  fixedVersionSource?: string;
  publishedAt: string;
  url: string;
};

// Only published, versioned fixes for every listed package qualify as status evidence.
function allVersionsPatched(vulns: unknown) {
  return (
    Array.isArray(vulns) &&
    vulns.length > 0 &&
    vulns.every((v) => {
      const version = v?.patched_versions ?? v?.first_patched_version;
      return typeof version === "string" && /^v?\d+(?:\.\d+){1,4}$/.test(version.trim());
    })
  );
}

function hasPatchedVersions(vulns: unknown): boolean {
  if (!Array.isArray(vulns)) return false;
  return vulns.some((v) => {
    if (!v || typeof v !== "object" || Array.isArray(v)) return false;
    const item = v as Record<string, unknown>;
    const patched = item["patched_versions"] ?? item["first_patched_version"];
    return typeof patched === "string" && patched.trim().length > 0;
  });
}

export function parseGithubRepoAdvisories(json: unknown, now: number): ParsedGithubRepoAdvisory[] {
  if (!Array.isArray(json)) return [];
  const byCve = new Map<string, ParsedGithubRepoAdvisory>();

  for (const raw of json) {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) continue;
    const item = raw as Record<string, unknown>;
    if (item["state"] !== "published") continue;

    const cveId = typeof item["cve_id"] === "string" ? item["cve_id"].trim().toUpperCase() : "";
    const ghsaId = typeof item["ghsa_id"] === "string" ? item["ghsa_id"].trim() : "";
    const pubRaw = typeof item["published_at"] === "string" ? item["published_at"].trim() : "";
    const urlRaw = typeof item["html_url"] === "string" ? item["html_url"].trim() : "";
    if (!CVE_RE.test(cveId) || !ghsaId || !pubRaw || !urlRaw) continue;
    if (!hasPatchedVersions(item["vulnerabilities"])) continue;

    let parsedUrl: URL;
    try {
      parsedUrl = new URL(urlRaw);
    } catch {
      continue;
    }
    if (
      parsedUrl.protocol !== "https:" ||
      (parsedUrl.hostname !== "github.com" && parsedUrl.hostname !== "www.github.com")
    )
      continue;

    const ts = Date.parse(pubRaw);
    if (!Number.isFinite(ts) || ts > now + DAY_MS || now - ts > ADVISORY_WINDOW_DAYS * DAY_MS)
      continue;
    const publishedAt = new Date(ts).toISOString();

    const existing = byCve.get(cveId);
    if (!existing || publishedAt < existing.publishedAt) {
      const fixed =
        !item["withdrawn_at"] &&
        !parsedUrl.username &&
        !parsedUrl.password &&
        parsedUrl.pathname.endsWith("/security/advisories/" + ghsaId) &&
        /^GHSA-[a-z0-9]{4}-[a-z0-9]{4}-[a-z0-9]{4}$/i.test(ghsaId) &&
        allVersionsPatched(item["vulnerabilities"]);
      byCve.set(cveId, {
        cveId,
        ghsaId,
        publishedAt,
        url: parsedUrl.href,
        ...(fixed ? { fixedVersionSource: parsedUrl.href } : {}),
      });
    }
  }

  return [...byCve.values()];
}
