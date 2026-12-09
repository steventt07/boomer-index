// Pure browser-safe search autocomplete & quick-try index across loaded leaderboard + cohorts.
import { AI_LABS, YC_COMPANIES, type CohortData } from "./cohorts";
import type { PublicFeedRow } from "./feeds";
import { FORTUNE_500, type Fortune500Data } from "./fortune500";
import type { LeaderboardData } from "./leaderboard";

export type SearchCandidate = {
  domain: string;
  name: string;
  logo: string | null;
  score: number | null;
  incomplete: boolean;
  tag: string;
  meta?: string | undefined;
  rank?: number | undefined;
  hasLookup: boolean;
};

function mergeCandidate(map: Map<string, SearchCandidate>, incoming: SearchCandidate): void {
  const domain = incoming.domain.toLowerCase();
  const prev = map.get(domain);
  if (!prev) {
    map.set(domain, { ...incoming, domain });
    return;
  }

  const tags = new Set(
    [prev.tag, incoming.tag]
      .flatMap((t) => t.split(" · "))
      .map((t) => t.trim())
      .filter(Boolean),
  );
  const preferIncomingScore = incoming.hasLookup && !prev.hasLookup;
  const score = prev.score !== null ? prev.score : incoming.score !== null ? incoming.score : null;
  const hasLookup = prev.hasLookup || incoming.hasLookup;
  const incomplete =
    score !== null
      ? false
      : preferIncomingScore
        ? incoming.incomplete
        : prev.incomplete || incoming.incomplete;

  map.set(domain, {
    domain,
    name:
      hasLookup && prev.hasLookup
        ? prev.name
        : incoming.hasLookup
          ? incoming.name
          : prev.name || incoming.name,
    logo: prev.logo ?? incoming.logo ?? null,
    score,
    incomplete,
    hasLookup,
    tag: [...tags].slice(0, 2).join(" · "),
    meta: prev.meta ?? incoming.meta,
    rank:
      prev.rank !== undefined && incoming.rank !== undefined
        ? Math.min(prev.rank, incoming.rank)
        : (prev.rank ?? incoming.rank),
  });
}

export function buildSearchIndex(
  board: LeaderboardData,
  cohorts: { aiLabs: CohortData; yc: CohortData },
  fortune500: Fortune500Data,
  feedItems: readonly PublicFeedRow[] = [],
): SearchCandidate[] {
  const byDomain = new Map<string, SearchCandidate>();

  for (const row of cohorts.aiLabs.rows) {
    const hasLookup = row.status === "scored" || row.status === "incomplete";
    mergeCandidate(byDomain, {
      domain: row.domain,
      name: row.name || row.company,
      logo: row.logo,
      score: row.score,
      incomplete: row.status === "incomplete",
      tag: "AI Labs",
      meta: row.meta,
      rank: row.rank,
      hasLookup,
    });
  }

  for (const row of cohorts.yc.rows) {
    const hasLookup = row.status === "scored" || row.status === "incomplete";
    mergeCandidate(byDomain, {
      domain: row.domain,
      name: row.name || row.company,
      logo: row.logo,
      score: row.score,
      incomplete: row.status === "incomplete",
      tag: "YC",
      meta: row.meta,
      rank: row.rank,
      hasLookup,
    });
  }

  for (const row of fortune500.rows) {
    const hasLookup = row.status === "scored" || row.status === "incomplete";
    mergeCandidate(byDomain, {
      domain: row.domain,
      name: row.name || row.company,
      logo: row.logo,
      score: row.score,
      incomplete: row.status === "incomplete",
      tag: "Fortune 500",
      meta: `#${row.rank}`,
      rank: row.rank,
      hasLookup,
    });
  }

  for (const row of [...board.recent, ...board.leastCooked, ...board.mostCooked]) {
    mergeCandidate(byDomain, {
      domain: row.domain,
      name: row.name,
      logo: row.logo,
      score: row.score,
      incomplete: row.incomplete,
      tag: row.industry ?? "Scored",
      hasLookup: true,
    });
  }

  for (const item of AI_LABS) {
    mergeCandidate(byDomain, {
      domain: item.domain,
      name: item.company,
      logo: null,
      score: null,
      incomplete: false,
      tag: "AI Labs",
      meta: item.meta,
      rank: item.rank,
      hasLookup: false,
    });
  }

  for (const item of YC_COMPANIES) {
    mergeCandidate(byDomain, {
      domain: item.domain,
      name: item.company,
      logo: null,
      score: null,
      incomplete: false,
      tag: "YC",
      meta: item.meta,
      rank: item.rank,
      hasLookup: false,
    });
  }

  for (const item of FORTUNE_500) {
    mergeCandidate(byDomain, {
      domain: item.domain,
      name: item.company,
      logo: null,
      score: null,
      incomplete: false,
      tag: "Fortune 500",
      meta: `#${item.rank}`,
      rank: item.rank,
      hasLookup: false,
    });
  }

  for (const row of feedItems) {
    if (!row.domain) continue;
    const kind = row.kind ?? (row.cveId ? "cve" : "hack");
    mergeCandidate(byDomain, {
      domain: row.domain,
      name: row.companyName,
      logo: row.logo,
      score: row.score,
      incomplete: false,
      tag: kind === "hack" ? (row.sourceLabel ?? "Daily Hack") : "CISA KEV",
      hasLookup: row.score !== null,
    });
  }

  return [...byDomain.values()];
}

export function filterSearchSuggestions(
  index: readonly SearchCandidate[],
  query: string,
  limit = 7,
): SearchCandidate[] {
  const q = query.trim().toLowerCase();
  if (!q) return [];
  const rankQuery = q.startsWith("#") && /^\d+$/.test(q.slice(1)) ? Number(q.slice(1)) : null;

  const scored = index
    .map((item) => {
      const nameLower = item.name.toLowerCase();
      const domainLower = item.domain.toLowerCase();
      const metaLower = (item.meta ?? "").toLowerCase();
      const tagLower = item.tag.toLowerCase();

      const exact =
        domainLower === q || nameLower === q || (rankQuery !== null && item.rank === rankQuery);
      const prefix = domainLower.startsWith(q) || nameLower.startsWith(q);
      const nameDomainSub = domainLower.includes(q) || nameLower.includes(q);
      const metaSub = metaLower.includes(q) || tagLower.includes(q);

      if (!exact && !prefix && !nameDomainSub && !metaSub) return null;

      let matchTier = 3;
      if (exact) matchTier = 0;
      else if (prefix) matchTier = 1;
      else if (nameDomainSub) matchTier = 2;

      const lookupTier =
        item.hasLookup && !item.incomplete && item.score !== null ? 0 : item.hasLookup ? 1 : 2;

      return { item, matchTier, lookupTier };
    })
    .filter(
      (entry): entry is { item: SearchCandidate; matchTier: number; lookupTier: number } =>
        entry !== null,
    );

  scored.sort((a, b) => {
    if (a.matchTier !== b.matchTier) return a.matchTier - b.matchTier;
    if (a.lookupTier !== b.lookupTier) return a.lookupTier - b.lookupTier;
    const rankA = a.item.rank ?? Number.MAX_SAFE_INTEGER;
    const rankB = b.item.rank ?? Number.MAX_SAFE_INTEGER;
    if (rankA !== rankB) return rankA - rankB;
    return a.item.name.localeCompare(b.item.name);
  });

  return scored.slice(0, Math.max(0, limit)).map((entry) => entry.item);
}

const QUICK_TRY_PREFERRED_DOMAINS = [
  "openai.com",
  "anthropic.com",
  "stripe.com",
  "apple.com",
  "amazon.com",
  "microsoft.com",
] as const;

export function pickQuickTryCompanies(
  index: readonly SearchCandidate[],
  limit = 4,
): SearchCandidate[] {
  const byDomain = new Map(index.map((item) => [item.domain, item]));
  const picked: SearchCandidate[] = [];
  const used = new Set<string>();

  // 1. Prefer recognizable showcase companies that already have complete scores (instant open).
  for (const domain of QUICK_TRY_PREFERRED_DOMAINS) {
    const candidate = byDomain.get(domain);
    if (candidate && candidate.hasLookup && !candidate.incomplete && candidate.score !== null) {
      used.add(candidate.domain);
      picked.push(candidate);
      if (picked.length >= limit) return picked;
    }
  }

  // 2. Otherwise include other complete scored companies from the index (lowest ranks first).
  const otherScored = index
    .filter((c) => !used.has(c.domain) && c.hasLookup && !c.incomplete && c.score !== null)
    .sort((a, b) => (a.rank ?? 9999) - (b.rank ?? 9999) || a.name.localeCompare(b.name));
  for (const candidate of otherScored) {
    used.add(candidate.domain);
    picked.push(candidate);
    if (picked.length >= limit) return picked;
  }

  // 3. Fill any remaining slots with recognizable default catalog entries.
  for (const domain of QUICK_TRY_PREFERRED_DOMAINS) {
    if (used.has(domain)) continue;
    const candidate = byDomain.get(domain);
    if (candidate) {
      used.add(candidate.domain);
      picked.push(candidate);
      if (picked.length >= limit) return picked;
    }
  }

  return picked;
}
