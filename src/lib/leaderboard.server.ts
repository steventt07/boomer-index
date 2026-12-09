import { feedOriginLabel, isHackNewerThanLookup } from "./daily-hacks";
import { readDomainFeedHacks } from "./feeds.server";
import { isBrokenLogoUrl, resolveDisplayLogo } from "./logos";
import { readBrandLogos } from "./logos.server";
import type { BoomerResult } from "./scoring";
import { sortByScore, sortRecent, toLeaderboardRow, type LeaderboardData } from "./leaderboard";
import { ALL_INDUSTRIES, availableIndustries, groupIndustryAverages, type IndustryFilter, type IndustryScoreRow } from "./industry-stats";
import { UNCATEGORIZED_LABEL } from "./industry";

export type CachedLookupResponse =
  | { ok: true; result: BoomerResult }
  | { ok: false; code: "not_found"; message: string };

const COLUMNS = "domain, name, logo, score, incomplete, scored_at, industry";

export async function readLeaderboard(industry: IndustryFilter = ALL_INDUSTRIES): Promise<LeaderboardData> {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const completeQuery = () => {
    const query = supabaseAdmin
      .from("lookups")
      .select(COLUMNS)
      .eq("incomplete", false)
      .not("score", "is", null)
      .not("scored_at", "is", null);
    if (industry === ALL_INDUSTRIES) return query;
    return industry === UNCATEGORIZED_LABEL ? query.is("industry", null) : query.eq("industry", industry);
  };
  // Read every complete lookup in bounded pages: never silently truncate averages at 1,000.
  const readAverages = async () => {
    const rows: IndustryScoreRow[] = [];
    for (let offset = 0; ; offset += 500) {
      const page = await supabaseAdmin.from("lookups").select("industry, score, incomplete")
        .eq("incomplete", false).not("score", "is", null).not("scored_at", "is", null)
        .order("domain").range(offset, offset + 499);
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
      .limit(10),
    completeQuery()
      .order("score", { ascending: false })
      .order("scored_at", { ascending: false })
      .limit(10),
    completeQuery()
      .order("scored_at", { ascending: false })
      .limit(10),
    readAverages(),
  ]);

  if (least.error || most.error || recent.error) {
    console.error("Leaderboard query failed", least.error ?? most.error ?? recent.error);
    throw new Error("The board is unavailable right now.");
  }

  const allRows = [...(least.data ?? []), ...(most.data ?? []), ...(recent.data ?? [])];
  const brokenDomains = [...new Set(allRows.filter((row) => isBrokenLogoUrl(row.logo)).map((row) => row.domain))];
  const brandLogos = brokenDomains.length ? await readBrandLogos(brokenDomains).catch(() => new Map<string, string>()) : new Map<string, string>();
  const fixRowLogo = <T extends { domain: string; logo: string | null }>(row: T): T =>
    isBrokenLogoUrl(row.logo) ? { ...row, logo: resolveDisplayLogo(row.logo, brandLogos.get(row.domain)) } : row;

  return {
    leastCooked: sortByScore((least.data ?? []).map((r) => toLeaderboardRow(fixRowLogo(r))), "asc"),
    mostCooked: sortByScore((most.data ?? []).map((r) => toLeaderboardRow(fixRowLogo(r))), "desc"),
    recent: sortRecent((recent.data ?? []).map((r) => toLeaderboardRow(fixRowLogo(r)))),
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
    return { ok: false, code: "not_found", message: "No saved result found for that domain. Run a search above." };
  }

  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const { data, error } = await supabaseAdmin.from("lookups").select("result").eq("domain", domain).maybeSingle();
  if (error) {
    console.error("Cached lookup failed", error);
    throw new Error("The saved result is unavailable right now.");
  }
  if (!data) {
    return { ok: false, code: "not_found", message: "No saved result found for that domain. Run a search above." };
  }

  const saved = data.result as unknown as BoomerResult;
  const fallbackLogos =
    saved.company && isBrokenLogoUrl(saved.company.logo)
      ? await readBrandLogos([domain]).catch(() => new Map<string, string>())
      : new Map<string, string>();
  const normalizedCompany = saved.company
    ? { ...saved.company, logo: resolveDisplayLogo(saved.company.logo, fallbackLogos.get(domain)) }
    : saved.company;
  const hacks = await readDomainFeedHacks(domain);
  const newestPending = hacks.find((h) => isHackNewerThanLookup(h.published_on, saved.researchedAt, saved.score));
  const pendingBreachAlert = newestPending
    ? {
        headline: newestPending.headline,
        date: newestPending.published_on,
        sourceUrl: newestPending.source_url,
        sourceLabel: feedOriginLabel(newestPending.product, null, newestPending.source_url).label,
      }
    : undefined;
  return {
    ok: true,
    result: {
      ...saved,
      ...(normalizedCompany ? { company: normalizedCompany } : {}),
      industry: saved.industry ?? null,
      cached: true,
      ...(pendingBreachAlert ? { pendingBreachAlert } : {}),
    },
  };
}
