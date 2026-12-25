import { companyDirectory, supplierDirectory, latestIncidents } from "./domain-pages.server";
import { canStartPaidBatch, stopAutoScoreForDay, withPaidWindow } from "./provider-pause.server";
export { stopAutoScoreForDay };
import { resolveDisplayLogo } from "./logos";
import { readBrandLogos } from "./logos.server";
import { runLookup, searchPublicNews } from "./boomer.server";
import { resolveDisplayedScore } from "./ranking";
import { parseRankQueryRow, safeGetCachedRankPool } from "./ranking.server";
import { classifyIncident } from "./incidents";
import { isUrl } from "./scoring";
import {
  autoScoreConfig,
  STALE_RUNNING_MS,
  dedupeFeedItems,
  estimateNextLookupMs,
  MAX_ATTEMPTS,
  maxAttemptsReached,
  resolveNewsCompany,
  resolveVendor,
  SCORE_DRAIN_BUDGET_MAX_MS,
  SCORE_DRAIN_BUDGET_MIN_MS,
  SCORE_DRAIN_MIN_ESTIMATE_MS,
  SCORE_DRAIN_WORKERS_MAX,
  SCORE_DRAIN_WORKERS_MIN,
  scoreDrainBudgetMs,
  scoreDrainWorkers,
  type PublicFeedData,
  type PublicFeedRow,
  type StoredFeedItem,
} from "./feeds";
import {
  buildCompanyDirectory,
  feedOriginLabel,
  isHackNewerThanLookup,
  resolveDailyHackCompany,
  type CompanyDirectory,
} from "./daily-hacks";
import { fetchDailyHackFeeds } from "./daily-hacks.server";
import { fetchExternalCveFeeds } from "./threat-intel.server";
import { queueFortune500 } from "./fortune500.server";
import { queueCohorts } from "./cohorts.server";
import { loadCisaCatalog } from "./cisa.server";
import {
  ALL_INDUSTRIES,
  availableIndustries,
  feedIndustry,
  matchesIndustry,
  type IndustryFilter,
} from "./industry-stats";
import { UNCATEGORIZED_LABEL } from "./industry";
import { invalidateServerCaches } from "./server-cache";
import { matchSubprocessorDependents } from "./subprocessors";
import { isMissingPriorityColumnError, tierLabelForPriority } from "./backfill";
import { upsertScoreQueueWithPriorityFallback } from "./backfill.server";
import { canReuseMethod, CURRENT_METHOD_VERSION } from "./history";
const DAY_MS = 86_400_000;
const CACHE_MS = 7 * DAY_MS;
const MAINTAIN_COOLDOWN_MS = 5 * 60_000;
const FEED_STATE_ID = "public_feeds";
const AUTO_SCORE_ACTOR = "auto-score-queue";
const MAX_NEW_EXTERNAL_HACKS_PER_INGEST = 25;
const MAX_SUBPROCESSOR_CASCADE_PER_INGEST = 25;
const DB_BATCH_SIZE = 200;
const DRAIN_LEASE_SECONDS = 180;
const DRAIN_MAX_ITEMS_PER_TICK = 25;
const MAX_CONSECUTIVE_LOST_RACES = 20;
const MAINTENANCE_LEASE_NAME = "score-maintenance";
const MAINTENANCE_LEASE_SECONDS = 180;
const MAINTENANCE_MIN_REMAINING_MS = 20_000;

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

type IngestSummary = {
  items: number;
  companies: number;
  skipped: number;
  newsItems: number;
  hackItems: number;
};
type DrainSummary = { drained: number; reason: string };

function chunkList<T>(items: readonly T[], size = DB_BATCH_SIZE): T[][] {
  const chunks: T[][] = [];
  for (let i = 0; i < items.length; i += size) chunks.push(items.slice(i, i + size));
  return chunks;
}

async function readKnownLookupCompanies(
  supabase: AdminClient,
): Promise<Array<{ domain: string; name: string | null }>> {
  try {
    return await companyDirectory(supabase);
  } catch {
    return [];
  }
}

export async function readDomainFeedHacks(
  domain: string,
  now = Date.now(),
): Promise<StoredFeedItem[]> {
  return (await readDomainFeedEvidence(domain, now)) ?? [];
}

// Distinguish a failed read from a successful check with no reports.
export async function readDomainFeedEvidence(
  domain: string,
  now = Date.now(),
): Promise<StoredFeedItem[] | null> {
  try {
    const supabase = await admin();
    return await latestIncidents(supabase, [domain], now);
  } catch {
    return null;
  }
}

let adminClientPromise: Promise<AdminClient> | null = null;

async function admin(): Promise<AdminClient> {
  if (!adminClientPromise) {
    adminClientPromise = import("@/integrations/supabase/client.server")
      .then((mod) => mod.supabaseAdmin)
      .catch((error) => {
        adminClientPromise = null;
        throw error;
      });
  }
  return adminClientPromise;
}

export async function withLease<T>(
  name: string,
  seconds: number,
  work: (supabase: AdminClient) => Promise<T>,
): Promise<T | null> {
  const supabase = await admin();
  const owner = crypto.randomUUID();
  const { data: acquired, error } = await supabase.rpc("acquire_job_lease", {
    p_name: name,
    p_owner: owner,
    p_seconds: seconds,
  });
  if (error) throw error;
  if (!acquired) return null;
  try {
    return await work(supabase);
  } finally {
    const { error: releaseError } = await supabase.rpc("release_job_lease", {
      p_name: name,
      p_owner: owner,
    });
    if (releaseError) console.error(`Could not release ${name} lease`, releaseError);
  }
}

async function withDrainSlotLease<T>(
  workers: number,
  seconds: number,
  work: (supabase: AdminClient, slot: number) => Promise<T>,
): Promise<T | null> {
  const supabase = await admin();
  // Mutual exclusion note: industry-backfill ("industry-backfill"), drainSubprocessors
  // ("subprocessor_drain"), and runDailyHistorySnapshot ("history_snapshot") never reference
  // the legacy "score-drain" lease directly. Instead, they execute via afterDrain inside a
  // worker holding score-drain-${slot} and are additionally gated by the dedicated
  // "score-maintenance" lease (55s cooldown) plus each job's own lease.
  for (let slot = 0; slot < workers; slot += 1) {
    const leaseName = `score-drain-${slot}`;
    const owner = crypto.randomUUID();
    const { data: acquired, error } = await supabase.rpc("acquire_job_lease", {
      p_name: leaseName,
      p_owner: owner,
      p_seconds: seconds,
    });
    if (error) throw error;
    if (!acquired) continue;
    try {
      return await work(supabase, slot);
    } finally {
      const { error: releaseError } = await supabase.rpc("release_job_lease", {
        p_name: leaseName,
        p_owner: owner,
      });
      if (releaseError) console.error(`Could not release ${leaseName} lease`, releaseError);
    }
  }
  return null;
}

type QueuedScoreRow = {
  domain: string;
  company_name: string;
  attempts: number;
  updated_at: string;
  priority?: number | null;
};

async function restoreClaimedRow(
  supabase: AdminClient,
  item: Pick<QueuedScoreRow, "domain" | "attempts" | "updated_at">,
  claimedAttempts: number,
): Promise<void> {
  try {
    const { error } = await supabase
      .from("score_queue")
      .update({
        status: "queued",
        attempts: item.attempts,
        updated_at: item.updated_at || new Date().toISOString(),
      })
      .eq("domain", item.domain)
      .eq("status", "running")
      .eq("attempts", claimedAttempts);
    if (error) {
      console.error(`Could not restore claimed score_queue row for ${item.domain}`, error);
    }
  } catch (error) {
    console.error(`Could not restore claimed score_queue row for ${item.domain}`, error);
  }
}

function text(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

function utcDay(date = new Date()): string {
  return date.toISOString().slice(0, 10);
}

async function ingestCisa(
  supabase: AdminClient,
  now: Date,
): Promise<{ rows: FeedInsert[]; skipped: number; vendors: string[] }> {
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
    if (
      !cveId ||
      !vendor ||
      !vulnerabilityName ||
      !dateAdded ||
      dateAdded < cutoff ||
      dateAdded > today
    )
      continue;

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

async function ingestDailyHacks(
  supabase: AdminClient,
  now: Date,
  directory: CompanyDirectory,
): Promise<{ rows: FeedInsert[]; counts: { hibp: number; sec8k: number; rss: number } }> {
  const { items, counts } = await fetchDailyHackFeeds(now.getTime(), directory);
  const rows: FeedInsert[] = items.map((item) => ({
    // Keep feed_items.source within ("cisa" | "news"); product stores the granular source origin.
    source: "news",
    company_name: item.companyName,
    domain: item.domain,
    headline: item.headline,
    cve_id: null,
    product: item.origin,
    published_on: item.publishedOn,
    source_url: item.sourceUrl,
    updated_at: now.toISOString(),
  }));

  for (const batch of chunkList(rows)) {
    const { error } = await supabase.from("feed_items").upsert(batch, { onConflict: "source_url" });
    if (error) throw error;
  }
  console.info(
    `[feed] Daily hacks ingested ${rows.length} items (hibp=${counts.hibp}, sec8k=${counts.sec8k}, rss=${counts.rss})`,
  );
  return { rows, counts };
}

async function ingestExternalCves(
  supabase: AdminClient,
  now: Date,
  directory: CompanyDirectory,
  existingCveIds: ReadonlySet<string>,
): Promise<{ rows: FeedInsert[]; counts: { zeroWire: number; cveNow: number } }> {
  try {
    const { items, counts } = await fetchExternalCveFeeds(now.getTime(), directory);
    const rows: FeedInsert[] = items
      .filter((item) => !existingCveIds.has(item.cveId))
      .map((item) => ({
        // Keep feed_items.source within ("cisa" | "news"); Zero Wire and cve.now populate cve_id.
        source: "cisa",
        company_name: item.companyName,
        domain: item.domain,
        headline: item.headline,
        cve_id: item.cveId,
        product: item.product,
        published_on: item.publishedOn,
        source_url: item.sourceUrl,
        updated_at: now.toISOString(),
      }));

    for (const batch of chunkList(rows)) {
      const { error } = await supabase.from("feed_items").upsert(batch, { onConflict: "cve_id" });
      if (error) throw error;
    }
    console.info(
      `[feed] External CVEs ingested ${rows.length} items (zeroWire=${counts.zeroWire}, cveNow=${counts.cveNow})`,
    );
    return { rows, counts };
  } catch (error) {
    console.error("[feed] External CVE ingest failed", error);
    return { rows: [], counts: { zeroWire: 0, cveNow: 0 } };
  }
}

async function ingestNews(
  supabase: AdminClient,
  now: Date,
  recentVendors: string[],
  directory: CompanyDirectory,
): Promise<{ rows: FeedInsert[]; quotaStopped: boolean }> {
  if (!process.env["CONTEXT_DEV_API_KEY"]) return { rows: [], quotaStopped: false };
  if (!(await canStartPaidBatch(supabase, now.getTime() + 155_000, 40_000)))
    return { rows: [], quotaStopped: false };
  const from = now.getTime() - 30 * DAY_MS;
  const responses = await Promise.all([
    searchPublicNews("data breach disclosed", from, now.getTime(), 10),
    searchPublicNews("ransomware attack", from, now.getTime(), 10),
  ]);
  const quotaStopped = responses.some(
    (response) => response.status === 402 || response.status === 429,
  );
  const rowsByUrl = new Map<string, FeedInsert>();

  for (const response of responses) {
    for (const article of response.articles) {
      if (
        !article ||
        !isUrl(article.url) ||
        typeof article.title !== "string" ||
        !article.published_at
      )
        continue;
      const timestamp = Date.parse(article.published_at);
      if (!Number.isFinite(timestamp) || timestamp < from || timestamp > now.getTime()) continue;
      if (classifyIncident(article.title) === "availability") continue;
      const resolution =
        resolveDailyHackCompany(article.title, directory) ??
        resolveNewsCompany(article.title, recentVendors);
      if (!resolution) continue;
      rowsByUrl.set(article.url, {
        source: "news",
        company_name: resolution.companyName,
        domain: resolution.domain,
        headline: article.title.trim(),
        cve_id: null,
        product: "news",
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

async function queueFeedCompanies(
  supabase: AdminClient,
  rows: FeedInsert[],
  now: Date,
  directory: CompanyDirectory,
): Promise<void> {
  const companies = new Map<string, string>();
  const latestHackDay = new Map<string, string>();
  const evidence = new Map<string, FeedInsert[]>();
  const latestCisaDay = new Map<string, string>();

  for (const row of rows) {
    if (!row.domain) continue;
    companies.set(row.domain, directory.byDomain.get(row.domain) ?? row.company_name);
    if (row.cve_id === null) {
      const reports = evidence.get(row.domain) ?? [];
      reports.push(row);
      evidence.set(row.domain, reports);
      const prev = latestHackDay.get(row.domain);
      if (!prev || row.published_on > prev) latestHackDay.set(row.domain, row.published_on);
    } else {
      const prev = latestCisaDay.get(row.domain);
      if (!prev || row.published_on > prev) latestCisaDay.set(row.domain, row.published_on);
    }
  }

  const allDomains = [...companies.keys()];
  const cascadeHackDay = new Map<string, string>();
  if (latestHackDay.size > 0) {
    try {
      const [listsRes, lookupNames] = await Promise.all([
        supplierDirectory(supabase),
        readKnownLookupCompanies(supabase),
      ]);
      if (listsRes.length) {
        const lookupNameByDomain = new Map(lookupNames.map((r) => [r.domain, r.name]));
        const hackedSet = new Set(latestHackDay.keys());
        const deps = matchSubprocessorDependents(listsRes, hackedSet, lookupNames);
        const candidates: Array<{ customer: string; day: string }> = [];
        for (const [customer, vendors] of deps) {
          if (latestHackDay.has(customer)) continue;
          let maxDay = "";
          for (const v of vendors) {
            const d = latestHackDay.get(v) ?? "";
            if (d > maxDay) maxDay = d;
          }
          if (maxDay) candidates.push({ customer, day: maxDay });
        }
        for (const { customer, day } of candidates
          .sort((a, b) => b.day.localeCompare(a.day) || a.customer.localeCompare(b.customer))
          .slice(0, MAX_SUBPROCESSOR_CASCADE_PER_INGEST)) {
          cascadeHackDay.set(customer, day);
          if (!companies.has(customer)) {
            companies.set(
              customer,
              directory.byDomain.get(customer) ?? lookupNameByDomain.get(customer) ?? customer,
            );
          }
        }
      }
    } catch {
      /* subprocessor cascade lookup is best-effort */
    }
  }

  if (!allDomains.length && cascadeHackDay.size === 0) return;

  // Keep all monitored/directory domains, plus up to 25 newest brand-new external HIBP breach domains, plus cascade dependents.
  const directoryDomains = allDomains.filter((d) => directory.byDomain.has(d));
  const externalHackDomains = allDomains
    .filter((d) => !directory.byDomain.has(d) && latestHackDay.has(d))
    .sort((a, b) => (latestHackDay.get(b) ?? "").localeCompare(latestHackDay.get(a) ?? ""))
    .slice(0, MAX_NEW_EXTERNAL_HACKS_PER_INGEST);
  const domains = [
    ...new Set([...directoryDomains, ...externalHackDomains, ...cascadeHackDay.keys()]),
  ];
  if (!domains.length) return;

  const freshSince = new Date(now.getTime() - CACHE_MS).toISOString();
  const batches = chunkList(domains);
  const lookupRows: Array<{
    domain: string;
    scored_at: string | null;
    report_revisions?: unknown;
  }> = [];
  const queueRows: Array<{ domain: string; status: string }> = [];

  for (const batch of batches) {
    const [cached, queued] = await Promise.all([
      supabase
        .from("lookups")
        .select("domain, scored_at, report_revisions:result->reportRevisions")
        .in("domain", batch)
        .gte("created_at", freshSince)
        .eq("incomplete", false)
        .not("score", "is", null),
      supabase.from("score_queue").select("domain, status").in("domain", batch),
    ]);
    if (cached.error) throw cached.error;
    if (queued.error) throw queued.error;
    lookupRows.push(
      ...((cached.data ?? []) as Array<{
        domain: string;
        scored_at: string | null;
        report_revisions?: unknown;
      }>),
    );
    queueRows.push(...((queued.data ?? []) as Array<{ domain: string; status: string }>));
  }

  // Match direct reports by content. Supplier and vulnerability queues use the most recent feed day.
  const complete = new Set(
    lookupRows
      .filter((row) => {
        if (typeof row.scored_at !== "string") return false;
        const scoredDay = row.scored_at.slice(0, 10);
        const revisions = Array.isArray(row.report_revisions) ? row.report_revisions : null;
        if (
          evidence.get(row.domain)?.some((h) => isHackNewerThanLookup(h, row.scored_at, revisions))
        )
          return false;
        const subHackDay = cascadeHackDay.get(row.domain);
        if (subHackDay && scoredDay < subHackDay) return false;
        const cisaDay = latestCisaDay.get(row.domain);
        if (cisaDay && scoredDay < cisaDay) return false;
        return true;
      })
      .map((row) => row.domain),
  );
  // Failed rows stay failed on later ingests; only an explicit manual retry should reset them.
  const preserved = new Set(
    queueRows
      .filter(
        (row) => row.status === "running" || row.status === "failed" || row.status === "queued",
      )
      .map((row) => row.domain),
  );

  const toQueue = domains.filter((domain) => !complete.has(domain) && !preserved.has(domain));
  const urgentHacks = toQueue
    .filter((d) => latestHackDay.has(d))
    .sort((a, b) => (latestHackDay.get(b) ?? "").localeCompare(latestHackDay.get(a) ?? ""));
  const cisaOnly = toQueue.filter((d) => !latestHackDay.has(d));

  const nowIso = now.toISOString();
  const upserts = [
    ...urgentHacks.map((domain) => ({
      domain,
      company_name: companies.get(domain)!,
      status: "queued",
      attempts: 0,
      last_error: null,
      priority: 0,
      updated_at: nowIso,
    })),
    ...cisaOnly.map((domain) => ({
      domain,
      company_name: companies.get(domain)!,
      status: "queued",
      // PostgREST unifies keys across a bulk upsert. Never send a null attempt count
      // when a batch contains both urgent and regular jobs.
      attempts: 0,
      last_error: null,
      priority: 100,
      updated_at: nowIso,
    })),
  ];

  const batchResults = await Promise.all(
    chunkList(upserts).map((batch) =>
      upsertScoreQueueWithPriorityFallback(supabase, batch, { onConflict: "domain" }),
    ),
  );
  for (const { error } of batchResults) {
    if (error) throw error;
  }
  console.info(
    `[feed] Queued ${upserts.length} companies (${urgentHacks.length} urgent hacks); ${complete.size} already had fresh complete scores`,
  );
}

export async function ingestPublicFeeds(
  options: { includePaidNews?: boolean } = {},
): Promise<IngestSummary | null> {
  const includePaidNews = options.includePaidNews ?? true;
  return withLease("feed-ingest", 180, async (supabase) => {
    const now = new Date();
    const { error: startError } = await supabase
      .from("feed_state")
      .upsert(
        { id: FEED_STATE_ID, last_ingest_at: now.toISOString(), updated_at: now.toISOString() },
        { onConflict: "id" },
      );
    if (startError) throw startError;

    try {
      const [cisa, knownLookups] = await Promise.all([
        ingestCisa(supabase, now),
        readKnownLookupCompanies(supabase),
      ]);
      const directory = buildCompanyDirectory(knownLookups, cisa.vendors);
      const existingCveIds = new Set(
        cisa.rows.map((row) => row.cve_id).filter((id): id is string => Boolean(id)),
      );
      const [hacks, news, externalCves] = await Promise.all([
        ingestDailyHacks(supabase, now, directory),
        includePaidNews
          ? withPaidWindow(supabase, now.getTime() + 155_000, "ingest", () =>
              ingestNews(supabase, now, cisa.vendors, directory),
            )
          : Promise.resolve({ rows: [] as FeedInsert[], quotaStopped: false }),
        ingestExternalCves(supabase, now, directory, existingCveIds),
      ]);
      if (news.quotaStopped)
        await stopAutoScoreForDay(supabase, "context.dev returned 402 or 429 during news ingest");
      const allRows = [...cisa.rows, ...externalCves.rows, ...hacks.rows, ...news.rows];
      for (const domain of new Set([...hacks.rows, ...news.rows].map((row) => row.domain))) {
        if (domain) invalidateServerCaches({ scopes: ["report-flag"], key: domain });
      }
      invalidateServerCaches({ scopes: ["report-flags", "lookup", "leaderboard"] });
      await queueFeedCompanies(supabase, allRows, now, directory);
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
      const companies = new Set(allRows.map((row) => row.domain ?? row.company_name.toLowerCase()))
        .size;
      const summary = {
        items: allRows.length,
        companies,
        skipped: cisa.skipped,
        newsItems: news.rows.length,
        hackItems: hacks.rows.length,
      };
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
      invalidateServerCaches({
        scopes: [
          "leaderboard",
          "report-flags",
          "scored-companies",
          "feed",
          "fortune500",
          "cohorts",
          "lookup",
          "subprocessors",
          "supply-chain",
        ],
      });
      return summary;
    } catch (error) {
      console.error("Public feed ingest failed", error);
      await supabase.from("feed_state").upsert(
        {
          id: FEED_STATE_ID,
          last_error: "Public feed ingest failed",
          updated_at: new Date().toISOString(),
        },
        { onConflict: "id" },
      );
      throw error;
    }
  });
}

export type DrainScoreQueueOptions = {
  deadline?: number;
  budgetMs?: number;
  maxItems?: number;
  workers?: number;
  afterDrain?: () => Promise<void>;
};

export async function drainScoreQueue(
  optionsOrLimit?: DrainScoreQueueOptions | number,
  afterDrainArg?: () => Promise<void>,
): Promise<DrainSummary> {
  if (!process.env["CONTEXT_DEV_API_KEY"]) return { drained: 0, reason: "missing_api_key" };

  const startedAt = Date.now();
  let maxItems = DRAIN_MAX_ITEMS_PER_TICK;
  let budgetMs = scoreDrainBudgetMs(process.env["SCORE_DRAIN_BUDGET_MS"]);
  let workers = scoreDrainWorkers(process.env["SCORE_DRAIN_WORKERS"]);
  let afterDrain = afterDrainArg;
  let deadline = startedAt + 140_000;

  if (typeof optionsOrLimit === "number") {
    maxItems = Number.isFinite(optionsOrLimit)
      ? Math.max(0, Math.min(DRAIN_MAX_ITEMS_PER_TICK, Math.floor(optionsOrLimit)))
      : DRAIN_MAX_ITEMS_PER_TICK;
  } else {
    const opts = optionsOrLimit ?? {};
    if (opts.deadline !== undefined && Number.isFinite(opts.deadline))
      deadline = Math.min(deadline, opts.deadline);
    if (opts.maxItems !== undefined && Number.isFinite(opts.maxItems)) {
      maxItems = Math.max(0, Math.min(DRAIN_MAX_ITEMS_PER_TICK, Math.floor(opts.maxItems)));
    }
    if (opts.budgetMs !== undefined && Number.isFinite(opts.budgetMs)) {
      budgetMs = Math.max(
        SCORE_DRAIN_BUDGET_MIN_MS,
        Math.min(SCORE_DRAIN_BUDGET_MAX_MS, Math.floor(opts.budgetMs)),
      );
    }
    if (opts.workers !== undefined && Number.isFinite(opts.workers)) {
      workers = Math.max(
        SCORE_DRAIN_WORKERS_MIN,
        Math.min(SCORE_DRAIN_WORKERS_MAX, Math.floor(opts.workers)),
      );
    }
    afterDrain = opts.afterDrain ?? afterDrainArg;
  }

  if (maxItems === 0) return { drained: 0, reason: "empty_limit" };

  const { cap, source } = autoScoreConfig(process.env["AUTO_SCORE_DAILY_CAP"]);
  if (source === "invalid")
    console.warn("[feed] Invalid AUTO_SCORE_DAILY_CAP. Automatic scoring is paused.");
  console.info("[feed] Score job limit", { cap, source, workers, budgetMs });
  const result = await withDrainSlotLease(workers, DRAIN_LEASE_SECONDS, (supabase, slot) =>
    withPaidWindow(supabase, deadline, "drain", async () => {
      const staleRunning = new Date(Date.now() - STALE_RUNNING_MS).toISOString();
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
        // Keep the claim time. If the previous worker saved its score but lost
        // the acknowledgement, the fresh cache entry can complete this job.
        .update({ status: "queued" })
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
      let attemptedLookups = 0;
      let longestLookupMs = 0;
      let reason = "queue_empty";
      let hasPriorityColumn = true;
      let consecutiveLostRaces = 0;
      let totalLoopSteps = 0;
      const maxLoopSteps = Math.max(50, maxItems * 4);
      const attemptedDomains = new Set<string>();

      const selectCandidates = async (fetchLimit: number): Promise<QueuedScoreRow[]> => {
        const boundedFetchLimit = Math.max(1, Math.min(DRAIN_MAX_ITEMS_PER_TICK, fetchLimit));
        if (hasPriorityColumn) {
          const res = await supabase
            .from("score_queue")
            .select("domain, company_name, attempts, updated_at, priority" as never)
            .eq("status", "queued")
            .lt("attempts", MAX_ATTEMPTS)
            .order("priority" as never, { ascending: true })
            .order("created_at", { ascending: true })
            .limit(boundedFetchLimit);
          if (!res.error) {
            return (res.data ?? []) as unknown as QueuedScoreRow[];
          }
          if (!isMissingPriorityColumnError(res.error)) throw res.error;
          hasPriorityColumn = false;
        }

        const fallbackRes = await supabase
          .from("score_queue")
          .select("domain, company_name, attempts, updated_at")
          .eq("status", "queued")
          .lt("attempts", MAX_ATTEMPTS)
          .order("created_at", { ascending: true })
          .limit(boundedFetchLimit);
        if (fallbackRes.error) throw fallbackRes.error;
        return (fallbackRes.data ?? []) as unknown as QueuedScoreRow[];
      };

      const countRemainingQueued = async (): Promise<number> => {
        try {
          const remRes = await supabase
            .from("score_queue")
            .select("domain", { count: "exact", head: true })
            .eq("status", "queued")
            .lt("attempts", MAX_ATTEMPTS);
          if (typeof remRes.count === "number") return remRes.count;
          return Array.isArray(remRes.data) ? remRes.data.length : 0;
        } catch {
          return 0;
        }
      };

      const canStartLookup = (): boolean => {
        const elapsed = Date.now() - startedAt;
        const estimate = estimateNextLookupMs(longestLookupMs);
        if (Date.now() + estimate >= deadline) return false;
        if (elapsed + estimate < budgetMs) return true;
        // When configured at the 30s minimum clamp, still permit the first lookup if barely any time has elapsed.
        if (attemptedLookups === 0 && budgetMs <= SCORE_DRAIN_MIN_ESTIMATE_MS && elapsed < 5_000) {
          return true;
        }
        return false;
      };

      while (attemptedLookups < maxItems && totalLoopSteps < maxLoopSteps) {
        totalLoopSteps += 1;
        if (!canStartLookup()) {
          reason = "time_budget";
          break;
        }

        const rawCandidates = await selectCandidates(workers + attemptedDomains.size);
        const candidates = rawCandidates.filter((row) => !attemptedDomains.has(row.domain));
        if (candidates.length === 0) break;

        // Spread startup burst and collision retries across top candidates by slot to avoid hot-spotting,
        // while keeping slot 0 (and steady-state subsequent iterations) on the highest-priority row.
        const pickIndex =
          attemptedLookups === 0 || consecutiveLostRaces > 0 ? slot % candidates.length : 0;
        const item = candidates[pickIndex]!;

        const freshSince = new Date(Date.now() - CACHE_MS).toISOString();
        const { data: cached, error: cachedError } = await supabase
          .from("lookups")
          .select("domain, created_at, method_version:result->>methodVersion")
          .eq("domain", item.domain)
          .gte("created_at", freshSince)
          .eq("incomplete", false)
          .not("score", "is", null)
          .maybeSingle();
        if (cachedError) throw cachedError;
        const cachedRow = cached as {
          domain?: string;
          created_at?: string | null;
          method_version?: string | null;
          result?: { methodVersion?: string | null } | null;
        } | null;
        const cachedMethod = cachedRow?.method_version ?? cachedRow?.result?.methodVersion ?? null;
        if (
          cachedRow &&
          canReuseMethod(cachedMethod, CURRENT_METHOD_VERSION) &&
          (!item.updated_at ||
            (cachedRow.created_at &&
              Date.parse(cachedRow.created_at) >= Date.parse(item.updated_at)))
        ) {
          const completion = await supabase
            .from("score_queue")
            .update({ status: "done", last_error: null, updated_at: new Date().toISOString() })
            .eq("domain", item.domain)
            .eq("status", "queued")
            .eq("attempts", item.attempts)
            .select("domain");
          if (completion.error || completion.data?.length !== 1) {
            reason = "completion_unconfirmed";
            break;
          }
          consecutiveLostRaces = 0;
          continue;
        }

        // Atomically claim the queue row BEFORE claiming a daily auto-score slot so a lost race
        // never burns daily quota and a denied daily slot always rolls back the row cleanly.
        if (cap === 0) {
          reason = "daily_cap_or_provider_pause";
          break;
        }
        if (!canStartLookup()) {
          reason = "time_budget";
          break;
        }
        const nextAttempts = item.attempts + 1;
        const { data: claimedRows, error: claimRowError } = await supabase
          .from("score_queue")
          .update({
            status: "running",
            attempts: nextAttempts,
            updated_at: new Date().toISOString(),
          })
          .eq("domain", item.domain)
          .eq("status", "queued")
          .eq("attempts", item.attempts)
          .select("domain");
        if (claimRowError) throw claimRowError;
        if (!claimedRows || claimedRows.length === 0) {
          // Lost race to another worker: do not consume a daily cap slot; re-select immediately.
          consecutiveLostRaces += 1;
          if (consecutiveLostRaces >= MAX_CONSECUTIVE_LOST_RACES) {
            if (drained === 0) reason = "claim_contention";
            break;
          }
          continue;
        }
        consecutiveLostRaces = 0;

        if (!canStartLookup()) {
          await restoreClaimedRow(supabase, item, nextAttempts);
          reason = "time_budget";
          break;
        }
        let capClaimed = false;
        try {
          const { data, error: claimError } = await supabase.rpc("claim_auto_score_slot", {
            p_day: utcDay(),
            p_cap: cap,
          });
          if (claimError) throw claimError;
          capClaimed = Boolean(data);
        } catch (error) {
          await restoreClaimedRow(supabase, item, nextAttempts);
          throw error;
        }
        if (!capClaimed) {
          await restoreClaimedRow(supabase, item, nextAttempts);
          reason = "daily_cap_or_provider_pause";
          break;
        }

        attemptedLookups += 1;
        attemptedDomains.add(item.domain);
        const lookupStartedAt = Date.now();
        const result = await runLookup(item.domain, AUTO_SCORE_ACTOR, {
          forceFresh: true,
          queueJob: true,
        });
        const lookupDurationMs = Math.max(0, Date.now() - lookupStartedAt);
        if (lookupDurationMs > longestLookupMs) longestLookupMs = lookupDurationMs;
        const tier = tierLabelForPriority(hasPriorityColumn ? item.priority : null);

        if (result.ok) {
          const completion = await supabase
            .from("score_queue")
            .update({ status: "done", last_error: null, updated_at: new Date().toISOString() })
            .eq("domain", item.domain)
            .eq("status", "running")
            .eq("attempts", nextAttempts)
            .select("domain");
          if (completion.error || completion.data?.length !== 1) {
            reason = "completion_unconfirmed";
            console.error("Score saved but queue completion was not confirmed.");
            break;
          }
          drained += 1;
          reason = "drained";
          const remaining = await countRemainingQueued();
          const outcome =
            result.result.incomplete || result.result.score === null ? "incomplete" : "ok";
          console.info(
            `[backfill] domain=${item.domain} tier=${tier} result=${outcome} remaining=${remaining}`,
          );
          continue;
        }

        const retryable =
          result.code === "provider_quota" ||
          result.code === "rate_limited" ||
          result.code === "research_failed" ||
          result.code === "upstream_error" ||
          result.code === "incomplete_rescore" ||
          result.code === "lookup_busy";
        const stoppedForAttempts = retryable && maxAttemptsReached(nextAttempts);
        const finalError = stoppedForAttempts
          ? result.code === "incomplete_rescore"
            ? "incomplete_rescore"
            : "max_attempts"
          : result.code;
        const failureUpdate = await supabase
          .from("score_queue")
          .update({
            status: retryable && !stoppedForAttempts ? "queued" : "failed",
            last_error: finalError,
            updated_at: new Date().toISOString(),
          })
          .eq("domain", item.domain)
          .eq("status", "running")
          .eq("attempts", nextAttempts)
          .select("domain");
        if (failureUpdate.error || failureUpdate.data?.length !== 1) {
          if (result.code === "provider_quota")
            await stopAutoScoreForDay(supabase, "provider_quota");
          reason = "failure_unconfirmed";
          break;
        }
        reason = stoppedForAttempts ? finalError : result.code;
        const remaining = await countRemainingQueued();
        const outcome = result.code === "incomplete_rescore" ? "incomplete" : "failed";
        console.info(
          `[backfill] domain=${item.domain} tier=${tier} result=${outcome} remaining=${remaining}`,
        );
        if (result.code === "provider_quota") {
          await stopAutoScoreForDay(
            supabase,
            "context.dev returned 402 or 429 during automatic scoring",
          );
          break;
        }
        if (result.code === "rate_limited") {
          break;
        }
      }

      console.info(
        `[feed] Auto-score drain slot=${slot} completed ${drained} fresh lookups; stop reason: ${reason}; daily cap: ${cap}; elapsedMs: ${Date.now() - startedAt}`,
      );

      if (afterDrain) {
        const remainingBudgetMs = Math.min(
          deadline - Date.now(),
          budgetMs - (Date.now() - startedAt),
        );
        if (remainingBudgetMs >= MAINTENANCE_MIN_REMAINING_MS) {
          const maintenanceOwner = crypto.randomUUID();
          const { data: maintenanceAcquired, error: maintenanceError } = await supabase.rpc(
            "acquire_job_lease",
            {
              p_name: MAINTENANCE_LEASE_NAME,
              p_owner: maintenanceOwner,
              p_seconds: MAINTENANCE_LEASE_SECONDS,
            },
          );
          if (maintenanceError) {
            console.error("Could not acquire score-maintenance lease", maintenanceError);
          } else if (maintenanceAcquired) {
            // Outlast the full 140s maintenance budget, including the last in-flight batch.
            try {
              await afterDrain();
            } catch (error) {
              const { error: releaseError } = await supabase.rpc("release_job_lease", {
                p_name: MAINTENANCE_LEASE_NAME,
                p_owner: maintenanceOwner,
              });
              if (releaseError) {
                console.error(`Could not release ${MAINTENANCE_LEASE_NAME} lease`, releaseError);
              }
              throw error;
            }
          }
        }
      }

      return { drained, reason };
    }),
  );

  return result ?? { drained: 0, reason: "all_workers_busy" };
}

let lastMaintainAt = 0;
let maintainInFlight: Promise<{ ok: boolean; ingested: boolean; drained: number }> | null = null;

export function clearMaintainThrottleForTest(): void {
  lastMaintainAt = 0;
  maintainInFlight = null;
}

export async function maintainPublicFeeds(
  now = Date.now(),
): Promise<{ ok: boolean; ingested: boolean; drained: number }> {
  if (lastMaintainAt > 0 && now - lastMaintainAt < MAINTAIN_COOLDOWN_MS) {
    return { ok: true, ingested: false, drained: 0 };
  }
  if (maintainInFlight) return maintainInFlight;

  maintainInFlight = (async () => {
    try {
      const supabase = await admin();
      const { data: state, error } = await supabase
        .from("feed_state")
        .select("last_ingest_at")
        .eq("id", FEED_STATE_ID)
        .maybeSingle();
      if (error) throw error;
      const lastIngest = state?.last_ingest_at ? Date.parse(state.last_ingest_at) : 0;
      let ingested = false;
      if (Date.now() - lastIngest >= 3_600_000) {
        const summary = await ingestPublicFeeds({ includePaidNews: false });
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
      lastMaintainAt = Date.now();
      // Paid work (score drain, sub-processors, logos) runs only in the cron-authenticated scheduled job.
      return { ok: true, ingested, drained: 0 };
    } catch (error) {
      console.error("On-visit feed maintenance failed", error);
      return { ok: false, ingested: false, drained: 0 };
    } finally {
      maintainInFlight = null;
    }
  })();
  return maintainInFlight;
}

export async function readVulnerabilityFeed(
  industry: IndustryFilter = ALL_INDUSTRIES,
): Promise<PublicFeedData> {
  const supabase = await admin();
  const cutoff = utcDay(new Date(Date.now() - 90 * DAY_MS));
  const sevenDaysAgo = utcDay(new Date(Date.now() - 7 * DAY_MS));
  const [itemsRes, stateRes] = await Promise.all([
    supabase
      .from("feed_items")
      .select("company_name, domain, headline, cve_id, product, published_on, source_url")
      .gte("published_on", cutoff)
      .order("published_on", { ascending: false })
      .limit(500),
    (async () => {
      try {
        return await supabase
          .from("feed_state")
          .select("last_success_at")
          .eq("id", FEED_STATE_ID)
          .maybeSingle();
      } catch {
        return { data: null, error: null };
      }
    })(),
  ]);
  if (itemsRes.error) throw itemsRes.error;

  const lastUpdatedAt = !stateRes.error ? (stateRes.data?.last_success_at ?? null) : null;
  const items = dedupeFeedItems((itemsRes.data ?? []) as StoredFeedItem[]);
  const domains = [
    ...new Set(
      items.map((item) => item.domain).filter((domain): domain is string => domain !== null),
    ),
  ];
  const cachedByDomain = new Map<
    string,
    {
      logo: string | null;
      score: number | null;
      incomplete: boolean | null;
      industry: string | null;
      scored_at: string | null;
      report_revisions?: unknown;
    }
  >();
  const [cachedPages, brandLogos, rankPool] = await Promise.all([
    Promise.all(
      chunkList(domains).map((batch) =>
        supabase
          .from("lookups")
          .select(
            "domain, logo, score, incomplete, industry, scored_at, report_revisions:result->reportRevisions, method_version:result->>methodVersion, raw_score:result->>rawScore",
          )
          .in("domain", batch),
      ),
    ),
    domains.length
      ? readBrandLogos(domains).catch(() => new Map<string, string>())
      : Promise.resolve(new Map<string, string>()),
    safeGetCachedRankPool(),
  ]);
  for (const page of cachedPages) {
    if (page.error) throw page.error;
    for (const row of page.data ?? []) cachedByDomain.set(row.domain, row);
  }
  const rows: PublicFeedRow[] = items.map((item) => {
    const cached = item.domain ? cachedByDomain.get(item.domain) : undefined;
    const complete = cached?.incomplete === false && typeof cached.score === "number";
    const { label: sourceLabel, kind } = feedOriginLabel(
      item.product,
      item.cve_id,
      item.source_url,
    );
    const pendingRescore =
      kind === "hack" &&
      item.domain !== null &&
      complete &&
      isHackNewerThanLookup(
        item,
        cached?.scored_at,
        Array.isArray(cached?.report_revisions) ? cached.report_revisions : null,
      );

    const parsedForRank =
      complete && item.domain
        ? parseRankQueryRow({
            domain: item.domain,
            score: cached.score,
            incomplete: cached.incomplete,
            method_version: (cached as { method_version?: string | null }).method_version,
            raw_score: (cached as { raw_score?: string | number | null }).raw_score,
          })
        : null;
    const resolved = parsedForRank ? resolveDisplayedScore(parsedForRank, rankPool) : null;
    const displayScore = resolved?.ranked ? resolved.score : null;
    return {
      companyName: item.company_name,
      domain: item.domain,
      logo: resolveDisplayLogo(cached?.logo, item.domain ? brandLogos.get(item.domain) : undefined),
      headline: item.headline,
      cveId: item.cve_id,
      date: item.published_on,
      sourceUrl: item.source_url,
      moreCount: item.moreCount,
      score: displayScore,
      industry: feedIndustry(cached),
      kind,
      sourceLabel,
      ...(pendingRescore ? { rescorePending: true } : {}),
    };
  });
  const filteredRows = rows.filter((row) => matchesIndustry(row.industry, industry));
  return {
    items: filteredRows,
    industries: availableIndustries(rows.map((row) => row.industry ?? UNCATEGORIZED_LABEL)),
    lastUpdatedAt,
    stats: {
      hacksLast7d: filteredRows.filter((row) => row.kind === "hack" && row.date >= sevenDaysAgo)
        .length,
      hacksLast90d: filteredRows.filter((row) => row.kind === "hack").length,
      cvesLast90d: filteredRows.filter((row) => row.kind === "cve").length,
    },
  };
}
