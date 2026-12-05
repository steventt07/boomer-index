import type { BoomerResult } from "./scoring";
import { sortByScore, sortRecent, toLeaderboardRow, type LeaderboardData } from "./leaderboard";

export type CachedLookupResponse =
  | { ok: true; result: BoomerResult }
  | { ok: false; code: "not_found"; message: string };

const COLUMNS = "domain, name, logo, score, incomplete, scored_at";

export async function readLeaderboard(): Promise<LeaderboardData> {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const [least, most, recent] = await Promise.all([
    supabaseAdmin
      .from("lookups")
      .select(COLUMNS)
      .eq("incomplete", false)
      .not("score", "is", null)
      .not("scored_at", "is", null)
      .order("score", { ascending: true })
      .order("scored_at", { ascending: false })
      .limit(10),
    supabaseAdmin
      .from("lookups")
      .select(COLUMNS)
      .eq("incomplete", false)
      .not("score", "is", null)
      .not("scored_at", "is", null)
      .order("score", { ascending: false })
      .order("scored_at", { ascending: false })
      .limit(10),
    supabaseAdmin
      .from("lookups")
      .select(COLUMNS)
      .not("name", "is", null)
      .not("scored_at", "is", null)
      .order("scored_at", { ascending: false })
      .limit(10),
  ]);

  if (least.error || most.error || recent.error) {
    console.error("Leaderboard query failed", least.error ?? most.error ?? recent.error);
    throw new Error("The board is unavailable right now.");
  }

  return {
    leastCooked: sortByScore((least.data ?? []).map(toLeaderboardRow), "asc"),
    mostCooked: sortByScore((most.data ?? []).map(toLeaderboardRow), "desc"),
    recent: sortRecent((recent.data ?? []).map(toLeaderboardRow)),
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
  return { ok: true, result: { ...saved, industry: saved.industry ?? null, cached: true } };
}
