import type { Report } from "./incident-watch";
import { presentLookup } from "./scoring-trial.server";
import { readDomainFeedEvidence } from "./feeds.server";
import { isBrokenLogoUrl, resolveDisplayLogo } from "./logos";
import { readBrandLogos } from "./logos.server";
import type { BoomerResult } from "./scoring";
import {
  sortByScore,
  sortRecent,
  toLeaderboardRow,
  type LeaderboardData,
  type LeaderboardRow,
  type StoredLeaderboardRow,
} from "./leaderboard";
import {
  ALL_INDUSTRIES,
  availableIndustries,
  groupIndustryAverages,
  type IndustryFilter,
  type IndustryScoreRow,
} from "./industry-stats";
import { CURRENT_METHOD_VERSION } from "./history";
import { UNCATEGORIZED_LABEL } from "./industry";
import { applyRankToResult, computeRankPool, resolveDisplayedScore } from "./ranking";
import {
  parseRankQueryRow,
  safeGetCachedRankPool,
  type RawRankQueryRow,
} from "./ranking.server";

export type CachedLookupResponse =
  { ok: true; result: BoomerResult } | { ok: false; code: "not_found"; message: string };

const COLUMNS =
  "domain, name, logo, score, incomplete, scored_at, industry, result, control_filing:result->annualControl->>filedOn";
type AdminClient = typeof import("@/integrations/supabase/client.server").supabaseAdmin;

export async function readFeedHacksByDomains(
  supabaseAdmin: AdminClient,
  domains: readonly string[],
  nowMs = Date.now(),
): Promise<{ hacksByDomain: Map<string, Report[]>; available: boolean }> {
  const uniqueDomains = [...new Set(domains.filter(Boolean))];
  const hacksByDomain = new Map<string, Report[]>();
  if (!uniqueDomains.length) return { hacksByDomain, available: true };
  try {
    const cutoff = new Date(nowMs - 5 * 365 * 86_400_000).toISOString().slice(0, 10);
    const batches: string[][] = [];
    for (let i = 0; i < uniqueDomains.length; i += 200)
      batches.push(uniqueDomains.slice(i, i + 200));
    const hackPages = await Promise.all(
      batches.map((batch) =>
        supabaseAdmin
          .from("feed_items")
          .select("domain, company_name, headline, cve_id, product, published_on, source_url")
          .in("domain", batch)
          .eq("source", "news")
          .gte("published_on", cutoff)
          .order("published_on", { ascending: false })
          .limit(batch.length * 20),
      ),
    );
    const available = hackPages.every((p) => !p.error && Array.isArray(p.data));
    for (const page of hackPages) {
      if (page.error || !Array.isArray(page.data)) continue;
      for (const row of page.data) {
        if (!row.domain || row.cve_id !== null) continue;
        const list = hacksByDomain.get(row.domain) ?? [];
        list.push({
          headline: row.headline,
          published_on: row.published_on,
          source_url: row.source_url,
          product: row.product,
        });
        hacksByDomain.set(row.domain, list);
      }
    }
    return { hacksByDomain, available };
  } catch {
    return { hacksByDomain, available: false };
  }
}

export async function readLeaderboard(
  industry: IndustryFilter = ALL_INDUSTRIES,
): Promise<LeaderboardData> {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  type CompleteScanRow = RawRankQueryRow & {
    industry?: string | null;
    scored_at?: string | null;
  };
  // Scan every complete lookup once so global industry averages and v10.10 percentile ranks
  // never truncate at 1,000 rows or sort by raw DB score instead of displayed rank score.
  const scanRows: CompleteScanRow[] = [];
  for (let offset = 0; ; offset += 500) {
    const page = await supabaseAdmin
      .from("lookups")
      .select(
        "domain, industry, score, incomplete, scored_at, method_version:result->>methodVersion, raw_score:result->>rawScore",
      )
      .eq("incomplete", false)
      .not("score", "is", null)
      .not("scored_at", "is", null)
      .order("domain")
      .range(offset, offset + 499);
    if (page.error) throw new Error("The board is unavailable right now.");
    const batch = (page.data ?? []) as unknown as CompleteScanRow[];
    scanRows.push(...batch);
    if (batch.length < 500) break;
  }

  const rankPool = computeRankPool(
    scanRows
      .map((row) => parseRankQueryRow(row))
      .filter((row): row is NonNullable<typeof row> => row !== null),
    CURRENT_METHOD_VERSION,
  );

  const rankedEntries = scanRows.map((row) => {
    const parsed = parseRankQueryRow(row);
    const resolved = parsed ? resolveDisplayedScore(parsed, rankPool) : null;
    const displayScore = resolved ? resolved.score : (row.score ?? null);
    return {
      domain: row.domain ?? "",
      industry: row.industry ?? null,
      scoredAt: row.scored_at ?? "",
      incomplete: Boolean(row.incomplete),
      score: displayScore,
      rawScore: resolved?.rawScore ?? null,
      methodVersion: typeof row.method_version === "string" ? row.method_version : null,
    };
  });

  const industryAverages = groupIndustryAverages(
    rankedEntries.map(
      (entry): IndustryScoreRow => ({
        industry: entry.industry,
        score: entry.score,
        incomplete: entry.incomplete,
      }),
    ),
  );

  const matchingEntries = rankedEntries.filter((entry) => {
    if (!entry.domain || entry.score === null) return false;
    if (industry === ALL_INDUSTRIES) return true;
    return industry === UNCATEGORIZED_LABEL
      ? entry.industry === null
      : entry.industry === industry;
  });

  const byDateDesc = (a: (typeof matchingEntries)[number], b: (typeof matchingEntries)[number]) =>
    Date.parse(b.scoredAt) - Date.parse(a.scoredAt) || a.domain.localeCompare(b.domain);

  const leastCandidates = [...matchingEntries]
    .sort((a, b) => (a.score ?? 0) - (b.score ?? 0) || byDateDesc(a, b))
    .slice(0, 40);
  const mostCandidates = [...matchingEntries]
    .sort((a, b) => (b.score ?? 0) - (a.score ?? 0) || byDateDesc(a, b))
    .slice(0, 10);
  const recentCandidates = [...matchingEntries].sort(byDateDesc).slice(0, 10);

  const candidateDomains = [
    ...new Set([
      ...leastCandidates.map((e) => e.domain),
      ...mostCandidates.map((e) => e.domain),
      ...recentCandidates.map((e) => e.domain),
    ]),
  ];

  const rowsByDomain = new Map<string, StoredLeaderboardRow>();
  if (candidateDomains.length) {
    const fullRes = await supabaseAdmin
      .from("lookups")
      .select(COLUMNS)
      .in("domain", candidateDomains);
    if (fullRes.error) {
      console.error("Leaderboard query failed", fullRes.error);
      throw new Error("The board is unavailable right now.");
    }
    for (const row of (fullRes.data ?? []) as unknown as StoredLeaderboardRow[]) {
      rowsByDomain.set(row.domain, row);
    }
  }

  const pickRows = (entries: typeof matchingEntries) =>
    entries
      .map((e) => rowsByDomain.get(e.domain))
      .filter((row): row is StoredLeaderboardRow => Boolean(row));

  const leastData = pickRows(leastCandidates);
  const mostData = pickRows(mostCandidates);
  const recentData = pickRows(recentCandidates);
  const allRows = [...rowsByDomain.values()];
  const brokenDomains = [
    ...new Set(allRows.filter((row) => isBrokenLogoUrl(row.logo)).map((row) => row.domain)),
  ];
  const resultDomains = [
    ...new Set(
      allRows
        .filter((row) => row.result && typeof row.result === "object")
        .map((row) => row.domain),
    ),
  ];
  const nowMs = Date.now();
  const [brandLogos, feedMeta] = await Promise.all([
    brokenDomains.length
      ? readBrandLogos(brokenDomains).catch(() => new Map<string, string>())
      : Promise.resolve(new Map<string, string>()),
    resultDomains.length
      ? readFeedHacksByDomains(supabaseAdmin, resultDomains, nowMs)
      : Promise.resolve({ hacksByDomain: new Map<string, Report[]>(), available: true }),
  ]);
  const displayScoreByDomain = new Map(rankedEntries.map((entry) => [entry.domain, entry.score]));
  const mapRow = (row: StoredLeaderboardRow): LeaderboardRow => {
    const fixedLogoRow = isBrokenLogoUrl(row.logo)
      ? { ...row, logo: resolveDisplayLogo(row.logo, brandLogos.get(row.domain)) }
      : row;
    const saved = row.result as unknown as BoomerResult | null;
    const presented =
      saved && typeof saved === "object" && Array.isArray(saved.metrics)
        ? applyRankToResult(
            presentLookup(
              saved,
              feedMeta.hacksByDomain.get(row.domain) ?? [],
              nowMs,
              feedMeta.available,
            ),
            rankPool,
          )
        : undefined;
    const fallbackScore = displayScoreByDomain.get(row.domain);
    const rankedRow =
      presented && typeof presented.score === "number"
        ? { ...fixedLogoRow, score: presented.score }
        : typeof fallbackScore === "number"
          ? { ...fixedLogoRow, score: fallbackScore }
          : fixedLogoRow;
    return toLeaderboardRow(rankedRow, presented, nowMs);
  };

  return {
    leastCooked: sortByScore(
      leastData.map(mapRow).filter((r) => !r.reviewPending),
      "asc",
    ).slice(0, 10),
    mostCooked: sortByScore(mostData.map(mapRow), "desc"),
    recent: sortRecent(recentData.map(mapRow)),
    industryAverages,
    industries: availableIndustries(industryAverages.map((group) => group.industry)),
  };
}

export async function readCachedLookup(rawDomain: string): Promise<CachedLookupResponse> {
  const domain = rawDomain
    .trim()
    .toLowerCase()
    .replace(/^[a-z]+:\/\//, "")
    .replace(/^www\./, "")
    .split(/[/?#]/)[0];
  if (!domain || !domain.includes(".")) {
    return {
      ok: false,
      code: "not_found",
      message: "No saved result found for that domain. Run a search above.",
    };
  }

  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const { data, error } = await supabaseAdmin
    .from("lookups")
    .select("result")
    .eq("domain", domain)
    .maybeSingle();
  if (error) {
    console.error("Cached lookup failed", error);
    throw new Error("The saved result is unavailable right now.");
  }
  if (!data) {
    return {
      ok: false,
      code: "not_found",
      message: "No saved result found for that domain. Run a search above.",
    };
  }

  const saved = data.result as unknown as BoomerResult;
  const needsFallbackLogo = Boolean(saved.company && isBrokenLogoUrl(saved.company.logo));
  const [fallbackLogos, hacks, rankPool] = await Promise.all([
    needsFallbackLogo
      ? readBrandLogos([domain]).catch(() => new Map<string, string>())
      : Promise.resolve(new Map<string, string>()),
    readDomainFeedEvidence(domain),
    safeGetCachedRankPool(),
  ]);
  const normalizedCompany = saved.company
    ? { ...saved.company, logo: resolveDisplayLogo(saved.company.logo, fallbackLogos.get(domain)) }
    : saved.company;
  const presented = {
    ...presentLookup(saved, hacks ?? [], Date.now(), hacks !== null),
    ...(normalizedCompany ? { company: normalizedCompany } : {}),
    industry: saved.industry ?? null,
    cached: true,
  };
  return {
    ok: true,
    result: applyRankToResult(presented, rankPool),
  };
}

export async function readCachedLookupsBatch(
  rawDomains: readonly string[],
): Promise<Map<string, BoomerResult>> {
  const uniqueDomains = [
    ...new Set(
      rawDomains
        .map(
          (raw) =>
            raw
              .trim()
              .toLowerCase()
              .replace(/^[a-z]+:\/\//, "")
              .replace(/^www\./, "")
              .split(/[/?#]/)[0] ?? "",
        )
        .filter((d) => d.includes(".")),
    ),
  ];
  const out = new Map<string, BoomerResult>();
  if (!uniqueDomains.length) return out;

  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const batches: string[][] = [];
  for (let i = 0; i < uniqueDomains.length; i += 200) batches.push(uniqueDomains.slice(i, i + 200));

  const savedByDomain = new Map<string, BoomerResult>();
  const brokenLogoDomains: string[] = [];
  const lookupPages = await Promise.all(
    batches.map((batch) =>
      supabaseAdmin.from("lookups").select("domain, result").in("domain", batch),
    ),
  );
  for (const page of lookupPages) {
    if (page.error) {
      console.error("Batch lookup failed", page.error);
      throw new Error("Cached lookups are unavailable right now.");
    }
    for (const row of page.data ?? []) {
      const saved = row.result as unknown as BoomerResult | null;
      if (!saved) continue;
      savedByDomain.set(row.domain, saved);
      if (saved.company && isBrokenLogoUrl(saved.company.logo)) {
        brokenLogoDomains.push(row.domain);
      }
    }
  }

  const foundDomains = [...savedByDomain.keys()];
  if (!foundDomains.length) return out;

  const cutoff = new Date(Date.now() - 5 * 365 * 86_400_000).toISOString().slice(0, 10);
  const foundBatches: string[][] = [];
  for (let i = 0; i < foundDomains.length; i += 200)
    foundBatches.push(foundDomains.slice(i, i + 200));

  const [brandLogos, hackPages, rankPool] = await Promise.all([
    brokenLogoDomains.length
      ? readBrandLogos(brokenLogoDomains).catch(() => new Map<string, string>())
      : Promise.resolve(new Map<string, string>()),
    Promise.all(
      foundBatches.map((batch) =>
        supabaseAdmin
          .from("feed_items")
          .select("domain, company_name, headline, cve_id, product, published_on, source_url")
          .in("domain", batch)
          .eq("source", "news")
          .gte("published_on", cutoff)
          .order("published_on", { ascending: false })
          .limit(batch.length * 20),
      ),
    ),
    safeGetCachedRankPool(),
  ]);

  const hacksByDomain = new Map<
    string,
    Array<{ headline: string; published_on: string; source_url: string; product: string | null }>
  >();
  for (const page of hackPages) {
    if (page.error || !Array.isArray(page.data)) continue;
    for (const row of page.data) {
      if (!row.domain || row.cve_id !== null) continue;
      const list = hacksByDomain.get(row.domain) ?? [];
      list.push({
        headline: row.headline,
        published_on: row.published_on,
        source_url: row.source_url,
        product: row.product,
      });
      hacksByDomain.set(row.domain, list);
    }
  }

  for (const [domain, saved] of savedByDomain) {
    const normalizedCompany = saved.company
      ? { ...saved.company, logo: resolveDisplayLogo(saved.company.logo, brandLogos.get(domain)) }
      : saved.company;
    const hacks = hacksByDomain.get(domain) ?? [];
    const presented = {
      ...presentLookup(
        saved,
        hacks,
        Date.now(),
        hackPages.every((p) => !p.error && Array.isArray(p.data)),
      ),
      ...(normalizedCompany ? { company: normalizedCompany } : {}),
      industry: saved.industry ?? null,
      cached: true,
    };
    out.set(domain, applyRankToResult(presented, rankPool));
  }

  return out;
}
