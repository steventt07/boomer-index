import { fillMissingLogos, readBrandLogos } from "./logos.server";
import { runLookup, searchPublicNews } from "./boomer.server";
import { isUrl } from "./scoring";
import {
  autoScoreDailyCap,
  dedupeFeedItems,
  MAX_ATTEMPTS,
  maxAttemptsReached,
  resolveNewsCompany,
  resolveVendor,
  type PublicFeedRow,
  type StoredFeedItem,
} from "./feeds";
import { queueFortune500 } from "./fortune500.server";
import { queueCohorts } from "./cohorts.server";
import { loadCisaCatalog } from "./cisa.server";
import { ALL_INDUSTRIES, availableIndustries, feedIndustry, matchesIndustry, type IndustryFilter } from "./industry-stats";
import { UNCATEGORIZED_LABEL } from "./industry";
import type { PublicFeedData } from "./feeds";
import { drainSubprocessors, queueMajorVendors } from "./subprocessors.server";
const DAY_MS = 86_400_000;
const CACHE_MS = 7 * DAY_MS;
const FEED_STATE_ID = "public_feeds";
const AUTO_SCORE_ACTOR = "auto-score-queue";

type AdminClient = typeof import("@/integrations/supabase/client.server").supabaseAdmin;
type FeedInsert = {
  source: string;
  company_name: string;
  domain: string | null;
  headline: string;
  cve_id: string | null;
  product: string | null;
  published_on: string;
  source_url: string;
  updated_at: string;
};

type IngestSummary = { items: number; companies: number; skipped: number; newsItems: number };
type DrainSummary = { drained: number; reason: string };

async function admin(): Promise<AdminClient> {
  return (await import("@/integrations/supabase/client.server")).supabaseAdmin;
}

export async function withLease<T>(name: string, seconds: number, work: (supabase: AdminClient) => Promise<T>): Promise<T | null> {
  const supabase = await admin();
  const owner = crypto.randomUUID();
  const { data: acquired, error } = await supabase.rpc("acquire_job_lease", { p_name: name, p_owner: owner, p_seconds: seconds });
  if (error) throw error;
  if (!acquired) return null;
  try {
    return await work(supabase);
  } finally {
    const { error: releaseError } = await supabase.rpc("release_job_lease", { p_name: name, p_owner: owner });
    if (releaseError) console.error(`Could not release ${name} lease`, releaseError);
  }
}

function text(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

function utcDay(date = new Date()): string {
  return date.toISOString().slice(0, 10);
}

export async function stopAutoScoreForDay(supabase: AdminClient, reason: string): Promise<void> {
  const now = new Date().toISOString();
  const { error } = await supabase.from("auto_score_daily").upsert(
    { day: utcDay(), stopped_at: now, stop_reason: reason, updated_at: now },
    { onConflict: "day" },
  );
  if (error) console.error("Could not pause automatic scoring", error);
}

async function ingestCisa(supabase: AdminClient, now: Date): Promise<{ rows: FeedInsert[]; skipped: number; vendors: string[] }> {
  const payload = await loadCisaCatalog();
  if (!payload) throw new Error("CISA catalog was unavailable");

  const cutoff = utcDay(new Date(now.getTime() - 90 * DAY_MS));
  const today = utcDay(now);
  const rows: FeedInsert[] = [];
  const vendors = new Set<string>();
  const skippedVendors = new Set<string>();
  let skipped = 0;

  for (const value of payload) {
    const cveId = text(value.cveID);
    const vendor = text(value.vendorProject);
    const product = text(value.product);
    const vulnerabilityName = text(value.vulnerabilityName);
    const dateAdded = text(value.dateAdded);
    if (!cveId || !vendor || !vulnerabilityName || !dateAdded || dateAdded < cutoff || dateAdded > today) continue;

    vendors.add(vendor);
    const resolution = resolveVendor(vendor);
    if (resolution.skipped) {
      skipped += 1;
      skippedVendors.add(vendor);
      continue;
    }
    rows.push({
      source: "cisa",
      company_name: resolution.companyName,
      domain: resolution.domain,
      headline: vulnerabilityName,
      cve_id: cveId,
      product,
      published_on: dateAdded,
      source_url: `https://nvd.nist.gov/vuln/detail/${encodeURIComponent(cveId)}`,
      updated_at: now.toISOString(),
    });
  }

  if (rows.length) {
    const { error } = await supabase.from("feed_items").upsert(rows, { onConflict: "cve_id" });
    if (error) throw error;
  }
  const companies = new Set(rows.map((row) => row.domain ?? row.company_name.toLowerCase())).size;
  console.info(
    `[feed] CISA ingested ${rows.length} items across ${companies} companies; skipped ${skipped} items across ${skippedVendors.size} vendors`,
  );
  return { rows, skipped, vendors: [...vendors] };
}

async function ingestNews(
  supabase: AdminClient,
  now: Date,
  recentVendors: string[],
): Promise<{ rows: FeedInsert[]; quotaStopped: boolean }> {
  if (!process.env["CONTEXT_DEV_API_KEY"]) return { rows: [], quotaStopped: false };
  const from = now.getTime() - 90 * DAY_MS;
  const responses = await Promise.all([
    searchPublicNews("data breach disclosed", from, now.getTime(), 10),
    searchPublicNews("ransomware attack", from, now.getTime(), 10),
  ]);
  const quotaStopped = responses.some((response) => response.status === 402 || response.status === 429);
  const rowsByUrl = new Map<string, FeedInsert>();

  for (const response of responses) {
    for (const article of response.articles) {
      if (!article || !isUrl(article.url) || typeof article.title !== "string" || !article.published_at) continue;
      const timestamp = Date.parse(article.published_at);
      if (!Number.isFinite(timestamp) || timestamp < from || timestamp > now.getTime()) continue;
      const resolution = resolveNewsCompany(article.title, recentVendors);
      if (!resolution) continue;
      rowsByUrl.set(article.url, {
        source: "news",
        company_name: resolution.companyName,
        domain: resolution.domain,
        headline: article.title.trim(),
        cve_id: null,
        product: null,
        published_on: new Date(timestamp).toISOString().slice(0, 10),
        source_url: article.url,
        updated_at: now.toISOString(),
      });
    }
  }

  const rows = [...rowsByUrl.values()];
  if (rows.length) {
    const { error } = await supabase.from("feed_items").upsert(rows, { onConflict: "source_url" });
    if (error) throw error;
  }
  console.info(`[feed] News ingested ${rows.length} sourced items from at most 2 searches`);
  return { rows, quotaStopped };
}

async function queueFeedCompanies(supabase: AdminClient, rows: FeedInsert[], now: Date): Promise<void> {
  const companies = new Map<string, string>();
  const latestDateByDomain = new Map<string, string>();
  for (const row of rows) {
    if (!row.domain) continue;
    companies.set(row.domain, row.company_name);
    const prevDate = latestDateByDomain.get(row.domain);
    if (!prevDate || row.published_on > prevDate) latestDateByDomain.set(row.domain, row.published_on);
  }
  const domains = [...companies.keys()];
  if (!domains.length) return;

  const freshSince = new Date(now.getTime() - CACHE_MS).toISOString();
  const [cached, queued] = await Promise.all([
    supabase
      .from("lookups")
      .select("domain, scored_at")
      .in("domain", domains)
      .gte("created_at", freshSince)
      .eq("incomplete", false)
      .not("score", "is", null),
    supabase.from("score_queue").select("domain, status").in("domain", domains),
  ]);
  if (cached.error) throw cached.error;
  if (queued.error) throw queued.error;

  // Treat a cached lookup as up-to-date only if it ran on or after the latest feed signal for that domain.
  const complete = new Set(
    (cached.data ?? [])
      .filter((row) => {
        const latestFeedDay = latestDateByDomain.get(row.domain) ?? "";
        return typeof row.scored_at === "string" && row.scored_at.slice(0, 10) >= latestFeedDay;
      })
      .map((row) => row.domain),
  );
  // Failed rows stay failed on later ingests; only an explicit manual retry should reset them.
  const preserved = new Set((queued.data ?? []).filter((row) => row.status === "running" || row.status === "failed").map((row) => row.domain));
  const upserts = domains
    .filter((domain) => !complete.has(domain) && !preserved.has(domain))
    .map((domain) => ({
      domain,
      company_name: companies.get(domain)!,
      status: "queued",
      last_error: null,
      updated_at: now.toISOString(),
    }));
  if (upserts.length) {
    const { error } = await supabase.from("score_queue").upsert(upserts, { onConflict: "domain" });
    if (error) throw error;
  }
  console.info(`[feed] Queued ${upserts.length} companies; ${complete.size} already had fresh complete scores`);
}

export async function ingestPublicFeeds(): Promise<IngestSummary | null> {
  return withLease("feed-ingest", 180, async (supabase) => {
    const now = new Date();
    const { error: startError } = await supabase.from("feed_state").upsert(
      { id: FEED_STATE_ID, last_ingest_at: now.toISOString(), updated_at: now.toISOString() },
      { onConflict: "id" },
    );
    if (startError) throw startError;

    try {
      const cisa = await ingestCisa(supabase, now);
      const news = await ingestNews(supabase, now, cisa.vendors);
      if (news.quotaStopped) await stopAutoScoreForDay(supabase, "context.dev returned 402 or 429 during news ingest");
      const allRows = [...cisa.rows, ...news.rows];
      await queueFeedCompanies(supabase, allRows, now);
      try {
        await queueCohorts();
      } catch (error) {
        console.error("Cohort queueing failed", error);
      }
      try {
        await queueFortune500();
      } catch (error) {
        console.error("Fortune 500 queueing failed", error);
      }
      const companies = new Set(allRows.map((row) => row.domain ?? row.company_name.toLowerCase())).size;
      const summary = { items: allRows.length, companies, skipped: cisa.skipped, newsItems: news.rows.length };
      const { error: stateError } = await supabase.from("feed_state").upsert(
        {
          id: FEED_STATE_ID,
          last_ingest_at: now.toISOString(),
          last_success_at: new Date().toISOString(),
          last_item_count: summary.items,
          last_company_count: companies,
          last_skipped_count: cisa.skipped,
          last_error: null,
          updated_at: new Date().toISOString(),
        },
        { onConflict: "id" },
      );
      if (stateError) throw stateError;
      return summary;
    } catch (error) {
      console.error("Public feed ingest failed", error);
      await supabase.from("feed_state").upsert(
        { id: FEED_STATE_ID, last_error: "Public feed ingest failed", updated_at: new Date().toISOString() },
        { onConflict: "id" },
      );
      throw error;
    }
  });
}

export async function drainScoreQueue(limit = 2, afterDrain?: () => Promise<void>): Promise<DrainSummary | null> {
  if (!process.env["CONTEXT_DEV_API_KEY"]) return { drained: 0, reason: "missing_api_key" };
  const boundedLimit = Math.max(0, Math.min(5, Math.floor(limit)));
  if (boundedLimit === 0) return { drained: 0, reason: "empty_limit" };

  return withLease("score-drain", afterDrain ? 900 : 300, async (supabase) => {
    const cap = autoScoreDailyCap(process.env["AUTO_SCORE_DAILY_CAP"]);
    const staleRunning = new Date(Date.now() - 15 * 60_000).toISOString();
    const recoveredAt = new Date().toISOString();
    const { error: exhaustedRecoveryError } = await supabase
      .from("score_queue")
      .update({ status: "failed", last_error: "max_attempts", updated_at: recoveredAt })
      .eq("status", "running")
      .lt("updated_at", staleRunning)
      .gte("attempts", MAX_ATTEMPTS);
    if (exhaustedRecoveryError) throw exhaustedRecoveryError;
    const { error: recoveryError } = await supabase
      .from("score_queue")
      .update({ status: "queued", updated_at: recoveredAt })
      .eq("status", "running")
      .lt("updated_at", staleRunning)
      .lt("attempts", MAX_ATTEMPTS);
    if (recoveryError) throw recoveryError;

    // Exhaust existing queued rows before selection so they never claim another daily slot.
    const { error: exhaustedQueuedError } = await supabase
      .from("score_queue")
      .update({ status: "failed", last_error: "max_attempts", updated_at: recoveredAt })
      .eq("status", "queued")
      .gte("attempts", MAX_ATTEMPTS);
    if (exhaustedQueuedError) throw exhaustedQueuedError;

    let drained = 0;
    let reason = "queue_empty";
    for (let index = 0; index < boundedLimit; index += 1) {
      const { data: item, error } = await supabase
        .from("score_queue")
        .select("domain, company_name, attempts, updated_at")
        .eq("status", "queued")
        .lt("attempts", MAX_ATTEMPTS)
        .order("created_at", { ascending: true })
        .limit(1)
        .maybeSingle();
      if (error) throw error;
      if (!item) break;

      const freshSince = new Date(Date.now() - CACHE_MS).toISOString();
      const { data: cached, error: cachedError } = await supabase
        .from("lookups")
        .select("domain, created_at")
        .eq("domain", item.domain)
        .gte("created_at", freshSince)
        .eq("incomplete", false)
        .not("score", "is", null)
        .maybeSingle();
      if (cachedError) throw cachedError;
      if (cached && (!item.updated_at || (cached.created_at && cached.created_at >= item.updated_at))) {
        await supabase.from("score_queue").update({ status: "done", last_error: null, updated_at: new Date().toISOString() }).eq("domain", item.domain);
        continue;
      }

      const { data: claimed, error: claimError } = await supabase.rpc("claim_auto_score_slot", { p_day: utcDay(), p_cap: cap });
      if (claimError) throw claimError;
      if (!claimed) {
        reason = "daily_cap_or_provider_pause";
        break;
      }

      const attempts = item.attempts + 1;
      const { error: runningError } = await supabase
        .from("score_queue")
        .update({ status: "running", attempts, updated_at: new Date().toISOString() })
        .eq("domain", item.domain);
      if (runningError) throw runningError;

      const result = await runLookup(item.domain, AUTO_SCORE_ACTOR, { forceFresh: true, queueJob: true });
      if (result.ok) {
        drained += 1;
        reason = "drained";
        await supabase.from("score_queue").update({ status: "done", last_error: null, updated_at: new Date().toISOString() }).eq("domain", item.domain);
        continue;
      }

      const retryable = result.code === "provider_quota" || result.code === "rate_limited" || result.code === "research_failed" || result.code === "upstream_error";
      const stoppedForAttempts = retryable && maxAttemptsReached(attempts);
      await supabase
        .from("score_queue")
        .update({
          status: retryable && !stoppedForAttempts ? "queued" : "failed",
          last_error: stoppedForAttempts ? "max_attempts" : result.code,
          updated_at: new Date().toISOString(),
        })
        .eq("domain", item.domain);
      reason = stoppedForAttempts ? "max_attempts" : result.code;
      if (result.code === "provider_quota") await stopAutoScoreForDay(supabase, "context.dev returned 402 or 429 during automatic scoring");
      break;
    }
    console.info(`[feed] Auto-score drain completed ${drained} fresh lookups; stop reason: ${reason}; daily cap: ${cap}`);
    if (afterDrain) await afterDrain();
    return { drained, reason };
  });
}

export async function maintainPublicFeeds(): Promise<{ ok: boolean; ingested: boolean; drained: number }> {
  try {
    const supabase = await admin();
    const { data: state, error } = await supabase.from("feed_state").select("last_ingest_at").eq("id", FEED_STATE_ID).maybeSingle();
    if (error) throw error;
    const lastIngest = state?.last_ingest_at ? Date.parse(state.last_ingest_at) : 0;
    let ingested = false;
    if (Date.now() - lastIngest >= 6 * 3_600_000) {
      const summary = await ingestPublicFeeds();
      ingested = summary !== null;
    }
    try {
      await queueCohorts();
    } catch (error) {
      console.error("Cohort queueing failed", error);
    }
    try {
      await queueFortune500();
    } catch (error) {
      console.error("Fortune 500 queueing failed", error);
    }
    const drained = await drainScoreQueue(1);
    try {
      await drainSubprocessors();
      await queueMajorVendors(supabase);
    } catch {
      console.error("Sub-processor maintenance failed.");
    }
    try {
      await fillMissingLogos(10);
    } catch (error) {
      console.error("Logo fill failed", error);
    }
    return { ok: true, ingested, drained: drained?.drained ?? 0 };
  } catch (error) {
    console.error("On-visit feed maintenance failed", error);
    return { ok: false, ingested: false, drained: 0 };
  }
}

export async function readVulnerabilityFeed(industry: IndustryFilter = ALL_INDUSTRIES): Promise<PublicFeedData> {
  const supabase = await admin();
  const cutoff = utcDay(new Date(Date.now() - 90 * DAY_MS));
  const { data, error } = await supabase
    .from("feed_items")
    .select("company_name, domain, headline, cve_id, published_on, source_url")
    .gte("published_on", cutoff)
    .order("published_on", { ascending: false })
    .limit(500);
  if (error) throw error;

  const items = dedupeFeedItems((data ?? []) as StoredFeedItem[]);
  const domains = [...new Set(items.map((item) => item.domain).filter((domain): domain is string => domain !== null))];
  const cachedByDomain = new Map<string, { logo: string | null; score: number | null; incomplete: boolean | null; industry: string | null }>();
  if (domains.length) {
    const { data: cached, error: cachedError } = await supabase
      .from("lookups")
      .select("domain, logo, score, incomplete, industry")
      .in("domain", domains);
    if (cachedError) throw cachedError;
    for (const row of cached ?? []) cachedByDomain.set(row.domain, row);
  }

  const brandLogos = await readBrandLogos(domains);
  const rows: PublicFeedRow[] = items.map((item) => {
    const cached = item.domain ? cachedByDomain.get(item.domain) : undefined;
    const complete = cached?.incomplete === false && typeof cached.score === "number";
    return {
      companyName: item.company_name,
      domain: item.domain,
      logo: cached?.logo ?? (item.domain ? brandLogos.get(item.domain) : undefined) ?? null,
      headline: item.headline,
      cveId: item.cve_id,
      date: item.published_on,
      sourceUrl: item.source_url,
      moreCount: item.moreCount,
      score: complete ? cached.score : null,
      industry: feedIndustry(cached),
    };
  });
  return {
    items: rows.filter((row) => matchesIndustry(row.industry, industry)),
    industries: availableIndustries(rows.map((row) => row.industry ?? UNCATEGORIZED_LABEL)),
  };
}
