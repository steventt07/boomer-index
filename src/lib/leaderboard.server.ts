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
import { UNCATEGORIZED_LABEL } from "./industry";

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
  const completeQuery = () => {
    const query = supabaseAdmin
      .from("lookups")
      .select(COLUMNS)
      .eq("incomplete", false)
      .not("score", "is", null)
      .not("scored_at", "is", null);
    if (industry === ALL_INDUSTRIES) return query;
    return industry === UNCATEGORIZED_LABEL
      ? query.is("industry", null)
      : query.eq("industry", industry);
  };
  // Read every complete lookup in bounded pages: never silently truncate averages at 1,000.
  const readAverages = async () => {
    const rows: IndustryScoreRow[] = [];
    for (let offset = 0; ; offset += 500) {
      const page = await supabaseAdmin
        .from("lookups")
        .select("industry, score, incomplete")
        .eq("incomplete", false)
        .not("score", "is", null)
        .not("scored_at", "is", null)
        .order("domain")
        .range(offset, offset + 499);
      if (page.error) throw new Error("Industry averages are unavailable right now.");
      rows.push(...(page.data ?? []));
      if ((page.data?.length ?? 0) < 500) break;
    }
    return groupIndustryAverages(rows);
  };
  const [least, most, recent, industryAverages] = await Promise.all([
    completeQuery()
      .order("score", { ascending: true })
      .order("scored_at", { ascending: false })
      .limit(40),
    completeQuery()
      .order("score", { ascending: false })
      .order("scored_at", { ascending: false })
      .limit(10),
    completeQuery().order("scored_at", { ascending: false }).limit(10),
    readAverages(),
  ]);

  if (least.error || most.error || recent.error) {
    console.error("Leaderboard query failed", least.error ?? most.error ?? recent.error);
    throw new Error("The board is unavailable right now.");
  }

  const leastData = (least.data ?? []) as unknown as StoredLeaderboardRow[];
  const mostData = (most.data ?? []) as unknown as StoredLeaderboardRow[];
  const recentData = (recent.data ?? []) as unknown as StoredLeaderboardRow[];
  const allRows = [...leastData, ...mostData, ...recentData];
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
  const mapRow = (row: StoredLeaderboardRow): LeaderboardRow => {
    const fixedLogoRow = isBrokenLogoUrl(row.logo)
      ? { ...row, logo: resolveDisplayLogo(row.logo, brandLogos.get(row.domain)) }
      : row;
    const saved = row.result as unknown as BoomerResult | null;
    const presented =
      saved && typeof saved === "object" && Array.isArray(saved.metrics)
        ? presentLookup(
            saved,
            feedMeta.hacksByDomain.get(row.domain) ?? [],
            nowMs,
            feedMeta.available,
          )
        : undefined;
    return toLeaderboardRow(fixedLogoRow, presented, nowMs);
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
  const [fallbackLogos, hacks] = await Promise.all([
    needsFallbackLogo
      ? readBrandLogos([domain]).catch(() => new Map<string, string>())
      : Promise.resolve(new Map<string, string>()),
    readDomainFeedEvidence(domain),
  ]);
  const normalizedCompany = saved.company
    ? { ...saved.company, logo: resolveDisplayLogo(saved.company.logo, fallbackLogos.get(domain)) }
    : saved.company;
  return {
    ok: true,
    result: {
      ...presentLookup(saved, hacks ?? [], Date.now(), hacks !== null),
      ...(normalizedCompany ? { company: normalizedCompany } : {}),
      industry: saved.industry ?? null,
      cached: true,
    },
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

  const [brandLogos, hackPages] = await Promise.all([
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
    out.set(domain, {
      ...presentLookup(
        saved,
        hacks,
        Date.now(),
        hackPages.every((p) => !p.error && Array.isArray(p.data)),
      ),
      ...(normalizedCompany ? { company: normalizedCompany } : {}),
      industry: saved.industry ?? null,
      cached: true,
    });
  }

  return out;
}
