// Pure stale-while-error snapshot helpers for GitHub releases/agentic signals and 2-year outages.
// Browser-safe, zero network/I/O, never invents dates or URLs.
import { canonicalSourceUrl, dedupeSourceUrls } from "./canonical-url";
import { githubOrgCandidates } from "./official-records";
import {
  CHANGELOG_WINDOW_DAYS,
  isUrl,
  type BoomerResult,
  type EvidenceSnapshots,
  type GithubEvidenceSnapshot,
  type GithubReleaseRecords,
  type GithubReleaseRepo,
  type OutageEvidenceSnapshot,
  type Research,
  type StatusPageOutage,
} from "./scoring";
import { parseStrictDay, strictDayToUtcMs } from "./strict-date";

const DAY_MS = 86_400_000;
export const GITHUB_SNAPSHOT_MAX_AGE_MS = 30 * DAY_MS;
export const OUTAGE_WINDOW_DAYS = 730;
export const MAX_OUTAGE_SNAPSHOTS = 50;

export type GithubFetchOutcome =
  | "ok"
  | "cache_hit"
  | "stale_cache"
  | "rate_limited"
  | "non_200"
  | "timeout"
  | "exception"
  | "no_org_accepted";

const GITHUB_ORG_LOGIN_RE = /^[a-z0-9](?:[a-z0-9-]{0,37}[a-z0-9])?$/i;

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function normalizeHost(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/^www\./, "")
    .replace(/\.+$/, "");
}

function isGithubUrl(rawUrl: unknown): rawUrl is string {
  if (!isUrl(rawUrl)) return false;
  try {
    const parsed = new URL(rawUrl.trim());
    const host = parsed.hostname.toLowerCase();
    return parsed.protocol === "https:" && (host === "github.com" || host === "www.github.com");
  } catch {
    return false;
  }
}

/** Builds a compact persistent GitHub evidence snapshot from a live `GithubReleaseRecords` read. */
export function buildGithubEvidenceSnapshot(
  records: GithubReleaseRecords,
  now: number,
  opts?: { reused?: boolean },
): GithubEvidenceSnapshot {
  const activeRepos = records.activeRepos
    ? [...records.activeRepos]
    : records.repos.map((repo) => repo.name);
  const repos: GithubReleaseRepo[] = records.repos.map((repo) => ({
    name: repo.name,
    url: repo.url,
    releaseCount: repo.releaseCount,
    latest: repo.latest,
    ...(Array.isArray(repo.dates) ? { dates: [...repo.dates] } : {}),
  }));
  const agentic =
    records.agentic?.openApiUrl || records.agentic?.mcpServerUrl || records.agentic?.sdkOrCliUrl
      ? {
          ...(records.agentic.openApiUrl ? { openApiUrl: records.agentic.openApiUrl } : {}),
          ...(records.agentic.mcpServerUrl ? { mcpServerUrl: records.agentic.mcpServerUrl } : {}),
          ...(records.agentic.sdkOrCliUrl ? { sdkOrCliUrl: records.agentic.sdkOrCliUrl } : {}),
        }
      : undefined;

  return {
    org: records.org,
    activeRepos,
    repos,
    dates: [...records.dates],
    ...(agentic ? { agentic } : {}),
    fetchedAt: new Date(now).toISOString(),
    ...(opts?.reused ? { reused: true } : {}),
  };
}

function sanitizeSnapshotRepos(rawRepos: unknown): GithubReleaseRepo[] {
  if (!Array.isArray(rawRepos)) return [];
  const out: GithubReleaseRepo[] = [];
  for (const item of rawRepos) {
    if (!isPlainObject(item)) continue;
    const name = typeof item["name"] === "string" ? item["name"].trim() : "";
    const url = typeof item["url"] === "string" ? item["url"].trim() : "";
    const releaseCount = item["releaseCount"];
    const latest = typeof item["latest"] === "string" ? item["latest"].trim() : "";
    if (
      !name ||
      !isGithubUrl(url) ||
      typeof releaseCount !== "number" ||
      !Number.isInteger(releaseCount) ||
      releaseCount <= 0 ||
      !latest ||
      !Number.isFinite(Date.parse(latest))
    ) {
      continue;
    }
    const rawDates = item["dates"];
    const dates = Array.isArray(rawDates)
      ? rawDates.filter((d): d is string => typeof d === "string" && Number.isFinite(Date.parse(d)))
      : undefined;
    out.push({
      name,
      url,
      releaseCount,
      latest,
      ...(dates ? { dates } : {}),
    });
  }
  return out;
}

/**
 * Validates and reconstructs a prior stored GitHub snapshot if it is strictly younger than 30 days,
 * belongs to the same domain, matches an accepted candidate org for `domain`, and carries real evidence.
 * Preserves the original `fetchedAt` so repeated fallbacks never extend the 30-day window.
 */
export function readReusableGithubSnapshot(
  priorResult: Partial<BoomerResult> | null | undefined,
  domain: string,
  companyName: string,
  now: number,
): { records: GithubReleaseRecords; snapshot: GithubEvidenceSnapshot } | null {
  if (!isPlainObject(priorResult)) return null;
  const expectedDomain = normalizeHost(domain);
  if (!expectedDomain) return null;

  const priorDomain =
    typeof priorResult.company?.domain === "string"
      ? normalizeHost(priorResult.company.domain)
      : "";
  if (priorDomain && priorDomain !== expectedDomain) return null;

  const raw = priorResult.evidenceSnapshots?.github;
  if (!isPlainObject(raw)) return null;

  const fetchedAt = typeof raw["fetchedAt"] === "string" ? raw["fetchedAt"].trim() : "";
  const fetchedMs = fetchedAt ? Date.parse(fetchedAt) : Number.NaN;
  if (
    !Number.isFinite(fetchedMs) ||
    fetchedMs > now ||
    now - fetchedMs >= GITHUB_SNAPSHOT_MAX_AGE_MS
  ) {
    return null;
  }
  const asOfDate = parseStrictDay(fetchedAt, now);
  if (!asOfDate) return null;

  const org = typeof raw["org"] === "string" ? raw["org"].trim() : "";
  if (!org || !GITHUB_ORG_LOGIN_RE.test(org)) return null;
  const allowedOrgs = githubOrgCandidates(expectedDomain, companyName).map((slug) =>
    slug.toLowerCase(),
  );
  if (!allowedOrgs.includes(org.toLowerCase())) return null;

  const activeRepos = Array.isArray(raw["activeRepos"])
    ? raw["activeRepos"]
        .filter((repo): repo is string => typeof repo === "string" && repo.trim().length > 0)
        .map((repo) => repo.trim())
    : [];
  const repos = sanitizeSnapshotRepos(raw["repos"]);
  const dates = Array.isArray(raw["dates"])
    ? raw["dates"]
        .filter((d): d is string => typeof d === "string" && Number.isFinite(Date.parse(d)))
        .sort((a, b) => a.localeCompare(b))
    : [];

  const rawAgentic = isPlainObject(raw["agentic"]) ? raw["agentic"] : null;
  const openApiUrl =
    rawAgentic && isUrl(rawAgentic["openApiUrl"]) ? rawAgentic["openApiUrl"].trim() : undefined;
  const mcpServerUrl =
    rawAgentic && isUrl(rawAgentic["mcpServerUrl"]) ? rawAgentic["mcpServerUrl"].trim() : undefined;
  const sdkOrCliUrl =
    rawAgentic && isGithubUrl(rawAgentic["sdkOrCliUrl"])
      ? rawAgentic["sdkOrCliUrl"].trim()
      : undefined;
  const agentic =
    openApiUrl || mcpServerUrl || sdkOrCliUrl
      ? {
          ...(openApiUrl ? { openApiUrl } : {}),
          ...(mcpServerUrl ? { mcpServerUrl } : {}),
          ...(sdkOrCliUrl ? { sdkOrCliUrl } : {}),
        }
      : undefined;

  if (repos.length === 0 && dates.length === 0 && !agentic) {
    return null;
  }

  const records: GithubReleaseRecords = {
    org,
    orgUrl: `https://github.com/${encodeURIComponent(org)}`,
    repos,
    dates,
    windowDays: CHANGELOG_WINDOW_DAYS,
    ...(activeRepos.length ? { activeRepos } : {}),
    ...(agentic ? { agentic } : {}),
    asOfDate,
  };
  const snapshot: GithubEvidenceSnapshot = {
    org,
    activeRepos,
    repos,
    dates,
    ...(agentic ? { agentic } : {}),
    fetchedAt,
    reused: true,
  };
  return { records, snapshot };
}

/**
 * Combines the live GitHub fetch result with any valid <30-day stored snapshot.
 * Live reads (including empty live results) and explicit `no_org_accepted` override prior snapshots.
 */
export function resolveGithubEvidence(args: {
  liveGithub: GithubReleaseRecords | null;
  outcome: GithubFetchOutcome | null;
  priorResult: Partial<BoomerResult> | null | undefined;
  domain: string;
  companyName: string;
  now: number;
}): { records: GithubReleaseRecords | null; snapshot?: GithubEvidenceSnapshot } {
  const { liveGithub, outcome, priorResult, domain, companyName, now } = args;

  if (liveGithub !== null && outcome !== "stale_cache") {
    return {
      records: liveGithub,
      snapshot: buildGithubEvidenceSnapshot(liveGithub, now),
    };
  }

  if (liveGithub !== null && outcome === "stale_cache") {
    const reusable = readReusableGithubSnapshot(priorResult, domain, companyName, now);
    if (reusable && reusable.records.org.toLowerCase() === liveGithub.org.toLowerCase()) {
      return reusable;
    }
    const asOfDate =
      parseStrictDay(new Date(now).toISOString(), now) ?? new Date(now).toISOString().slice(0, 10);
    return {
      records: { ...liveGithub, asOfDate },
      snapshot: buildGithubEvidenceSnapshot(liveGithub, now, { reused: true }),
    };
  }

  if (outcome === "no_org_accepted") {
    return { records: null };
  }

  return readReusableGithubSnapshot(priorResult, domain, companyName, now) ?? { records: null };
}

/**
 * Extracts valid, strict-dated outages still within the 2-year window from a prior stored lookup's
 * `evidenceSnapshots.outages` or its `reliability` metric signals.
 */
export function extractPriorOutages(
  priorResult: Partial<BoomerResult> | null | undefined,
  now: number,
  expectedDomain?: string,
): OutageEvidenceSnapshot[] {
  if (!isPlainObject(priorResult)) return [];
  if (expectedDomain) {
    const cleanExpected = normalizeHost(expectedDomain);
    const priorDomain =
      typeof priorResult.company?.domain === "string"
        ? normalizeHost(priorResult.company.domain)
        : "";
    if (cleanExpected && priorDomain && priorDomain !== cleanExpected) {
      return [];
    }
  }

  const deduped = new Map<string, OutageEvidenceSnapshot>();
  const addEntry = (rawDate: unknown, rawSummary: unknown, rawSource: unknown) => {
    if (typeof rawSummary !== "string" || !isUrl(rawSource)) return;
    const summary = rawSummary.trim();
    if (!summary) return;
    const date = parseStrictDay(rawDate, now);
    const t = strictDayToUtcMs(date);
    if (!date || t === null || now - t > OUTAGE_WINDOW_DAYS * DAY_MS) return;
    const source = rawSource.trim();
    const key = `${date}|${canonicalSourceUrl(source)}`;
    if (!deduped.has(key)) {
      deduped.set(key, { date, summary, source });
    }
  };

  const snapOutages = priorResult.evidenceSnapshots?.outages;
  if (Array.isArray(snapOutages)) {
    for (const item of snapOutages) {
      if (!isPlainObject(item)) continue;
      addEntry(item["date"], item["summary"], item["source"]);
    }
  }

  const reliability = Array.isArray(priorResult.metrics)
    ? priorResult.metrics.find((metric) => metric?.key === "reliability")
    : undefined;
  for (const sig of reliability?.signals ?? []) {
    if (!sig || typeof sig.text !== "string" || !isUrl(sig.sourceUrl)) continue;
    const match = /^Outage \(([^)]+)\):\s*(.+)$/.exec(sig.text);
    if (!match) continue;
    const rawDate = match[1]?.trim() ?? "";
    const summary = (match[2] ?? "").replace(/\s*·\s*\d+\s+sources?$/i, "").trim();
    addEntry(rawDate, summary, sig.sourceUrl);
  }

  return [...deduped.values()];
}

/**
 * Merges status-feed outages (preferred), current research outages, and prior in-window outages,
 * deduplicated by `(date, canonical source)` and dropping any entry outside the 2-year window.
 */
export function mergeOutageEvidence(args: {
  statusOutages?: readonly StatusPageOutage[] | null | undefined;
  researchOutages?: NonNullable<Research["reliability"]>["notable_outages"];
  priorOutages?: readonly OutageEvidenceSnapshot[] | null | undefined;
  now: number;
}): OutageEvidenceSnapshot[] {
  const byKey = new Map<string, { tier: 0 | 1 | 2; item: OutageEvidenceSnapshot }>();

  const add = (
    tier: 0 | 1 | 2,
    rawDate: unknown,
    rawSummary: unknown,
    rawSource: unknown,
    fallbackSummary: string,
  ) => {
    if (!isUrl(rawSource)) return;
    const date = parseStrictDay(rawDate, args.now);
    const t = strictDayToUtcMs(date);
    if (!date || t === null || args.now - t > OUTAGE_WINDOW_DAYS * DAY_MS) return;
    const summary =
      typeof rawSummary === "string" && rawSummary.trim() ? rawSummary.trim() : fallbackSummary;
    const source = rawSource.trim();
    const key = `${date}|${canonicalSourceUrl(source)}`;
    const prev = byKey.get(key);
    if (prev) {
      if (prev.tier < tier) return;
      if (
        prev.tier === tier &&
        dedupeSourceUrls([prev.item.source, source])[0] === prev.item.source
      ) {
        return;
      }
    }
    byKey.set(key, { tier, item: { date, summary, source } });
  };

  for (const o of args.statusOutages ?? []) {
    if (o) add(0, o.date, o.summary, o.sourceUrl, "status outage");
  }
  for (const o of args.researchOutages ?? []) {
    if (o) add(1, o.date, o.summary, o.source, "notable outage");
  }
  for (const o of args.priorOutages ?? []) {
    if (o) add(2, o.date, o.summary, o.source, "notable outage");
  }

  return [...byKey.values()]
    .map((entry) => entry.item)
    .sort((a, b) => b.date.localeCompare(a.date) || a.source.localeCompare(b.source))
    .slice(0, MAX_OUTAGE_SNAPSHOTS);
}

export type { EvidenceSnapshots };
