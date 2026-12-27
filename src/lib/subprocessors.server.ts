import { latestIncidents } from "./domain-pages.server";
import { KeyedTtlCache, invalidateServerCaches } from "./server-cache";
import { post } from "./boomer.server";
import { extractHibpBreachDate } from "./daily-hacks";
import { autoScoreDailyCap } from "./feeds";
import { stopAutoScoreForDay, withLease } from "./feeds.server";
import {
  extractVendorBreach,
  flagVendorFromResult,
  isAllowedSubprocessorHost,
  isNamedCompany,
  looksLikeSubprocessorUrl,
  normalizeVendor,
  parseSubprocessorHtml,
  parseSubprocessorMarkdown,
  SUBPROCESSOR_MAX_POINTS,
  summarizeSubprocessors,
  VENDOR_DOMAINS,
  type HackSeverity,
  type SubprocessorVendor,
} from "./subprocessors";
import type { BoomerResult } from "./scoring";
import { applyRankToResult, type RankPool } from "./ranking";
import { safeGetCachedRankPool } from "./ranking.server";
import type { Database } from "@/integrations/supabase/types";

type AdminClient = typeof import("@/integrations/supabase/client.server").supabaseAdmin;
type ListState = Pick<
  Database["public"]["Tables"]["subprocessor_lists"]["Row"],
  "domain" | "status" | "attempts" | "fetched_at"
>;
const DAY = 86_400_000;
const PAGE_SIZE = 1000;
const MAX_BYTES = 2 * 1024 * 1024;
const DOMAIN = /^(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/;

class SubprocessorFailure extends Error {
  constructor(
    message: string,
    readonly credits = 0,
    readonly quota = false,
  ) {
    super(message);
  }
}

async function admin(): Promise<AdminClient> {
  return (await import("@/integrations/supabase/client.server")).supabaseAdmin;
}
const object = (value: unknown): Record<string, unknown> | null =>
  value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
const quotaStatus = (status: number) => status === 402 || status === 429;

// Request-unit accounting: each attempted provider call costs one unit, except explicit quota rejections.
// Transport failures are conservatively charged a unit because the request may have reached the provider.
export async function findSubprocessorPage(
  company: { domain: string; title: string },
  key: string,
) {
  let response: Awaited<ReturnType<typeof post>>;
  try {
    response = await post(
      "/web/search",
      key,
      { query: `${company.title} sub-processors list`, numResults: 10 },
      20_000,
    );
  } catch {
    throw new SubprocessorFailure("Sub-processor search request failed.", 1);
  }
  if (quotaStatus(response.status)) return { urls: [] as string[], quota: true, credits: 0 };
  if (!response.ok)
    throw new SubprocessorFailure(`Sub-processor search returned HTTP ${response.status}.`, 1);
  const results = response.json?.["results"];
  if (!Array.isArray(results))
    throw new SubprocessorFailure("Sub-processor search returned an invalid response.", 1);
  const urls: string[] = [];
  const seenUrls = new Set<string>();
  for (const result of results) {
    const url = object(result)?.["url"];
    if (
      typeof url === "string" &&
      looksLikeSubprocessorUrl(url, company.domain) &&
      safeHttps(url, company.domain) &&
      !seenUrls.has(url)
    ) {
      seenUrls.add(url);
      urls.push(url);
    }
    if (urls.length === 2) break;
  }
  return { urls, quota: false, credits: 1 };
}

function safeHttps(url: string, domain: string): boolean {
  try {
    const parsed = new URL(url);
    return (
      parsed.protocol === "https:" &&
      (!parsed.port || parsed.port === "443") &&
      !/(?:^|\.)(?:localhost|local|internal)$/.test(parsed.hostname) &&
      isAllowedSubprocessorHost(url, domain)
    );
  } catch {
    return false;
  }
}

async function publicHtml(url: string, domain: string): Promise<string> {
  const signal = AbortSignal.timeout(15_000);
  let current = url;
  for (let redirects = 0; redirects <= 3; redirects++) {
    if (!safeHttps(current, domain))
      throw new SubprocessorFailure("Public sub-processor URL is not approved.");
    let response: Response;
    try {
      response = await fetch(current, {
        redirect: "manual",
        signal,
        headers: { "User-Agent": "BoomerIndexBot/1.0 (+https://boomerindex.com)" },
      });
    } catch {
      throw new SubprocessorFailure("Public sub-processor page request failed.");
    }
    if ([301, 302, 303, 307, 308].includes(response.status)) {
      await response.body?.cancel();
      const location = response.headers.get("location");
      if (!location || redirects === 3)
        throw new SubprocessorFailure("Public sub-processor page exceeded the redirect limit.");
      try {
        current = new URL(location, current).href;
      } catch {
        throw new SubprocessorFailure("Public sub-processor page returned an invalid redirect.");
      }
      continue;
    }
    if (!response.ok) {
      await response.body?.cancel();
      throw new SubprocessorFailure(
        `Public sub-processor page returned HTTP ${response.status}.`,
        0,
        quotaStatus(response.status),
      );
    }
    if (Number(response.headers.get("content-length")) > MAX_BYTES) {
      await response.body?.cancel();
      throw new SubprocessorFailure("Public sub-processor page exceeded 2 MB.");
    }
    if (!response.body) return "";
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let bytes = 0;
    let html = "";
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        bytes += value.byteLength;
        if (bytes > MAX_BYTES) {
          await reader.cancel();
          throw new SubprocessorFailure("Public sub-processor page exceeded 2 MB.");
        }
        html += decoder.decode(value, { stream: true });
      }
      return html + decoder.decode();
    } catch (error) {
      if (error instanceof SubprocessorFailure) throw error;
      throw new SubprocessorFailure("Public sub-processor page could not be read.");
    } finally {
      reader.releaseLock();
    }
  }
  throw new SubprocessorFailure("Public sub-processor page exceeded the redirect limit.");
}

export async function fetchSubprocessorList(
  url: string,
  options: { domain?: string; key?: string } = {},
): Promise<{ vendors: SubprocessorVendor[]; method: "html" | "scrape"; credits: number }> {
  let domain: string;
  try {
    domain = options.domain ?? new URL(url).hostname;
  } catch {
    throw new SubprocessorFailure("Public sub-processor URL is invalid.");
  }
  if (!looksLikeSubprocessorUrl(url, domain) || !safeHttps(url, domain))
    throw new SubprocessorFailure("Public sub-processor URL is not approved.");
  const parsed = parseSubprocessorHtml(await publicHtml(url, domain));
  if (parsed.vendors.length >= 3) return { vendors: parsed.vendors, method: "html", credits: 0 };
  const key = options.key ?? process.env["CONTEXT_DEV_API_KEY"];
  if (!key) throw new SubprocessorFailure("Sub-processor provider is not configured.");
  let response: Awaited<ReturnType<typeof post>>;
  try {
    response = await post("/web/scrape", key, { url, formats: { markdown: true } }, 25_000);
  } catch {
    throw new SubprocessorFailure("Sub-processor scrape request failed.", 1);
  }
  if (quotaStatus(response.status))
    throw new SubprocessorFailure("Sub-processor provider quota reached.", 0, true);
  if (!response.ok)
    throw new SubprocessorFailure(`Sub-processor scrape returned HTTP ${response.status}.`, 1);
  const markdown = object(response.json?.["markdown"]);
  if (!markdown || markdown["success"] !== true || typeof markdown["data"] !== "string")
    throw new SubprocessorFailure("Sub-processor scrape returned an invalid response.", 1);
  return {
    vendors: parseSubprocessorMarkdown(markdown["data"]).vendors,
    method: "scrape",
    credits: 1,
  };
}

export type RefreshSubprocessorsResult = {
  domain: string;
  status: "found" | "not_found" | "error";
  vendors: number;
  credits: number;
  quota: boolean;
  persisted: boolean;
};

export async function refreshSubprocessors(
  domain: string,
  title: string,
  options: { supabase?: AdminClient; now?: Date } = {},
): Promise<RefreshSubprocessorsResult> {
  domain = domain.trim().toLowerCase();
  const now = options.now ?? new Date();
  const outcome: RefreshSubprocessorsResult = {
    domain,
    status: "error",
    vendors: 0,
    credits: 0,
    quota: false,
    persisted: false,
  };
  try {
    const db = options.supabase ?? (await admin());
    const previous = await db
      .from("subprocessor_lists")
      .select("attempts, fetched_at")
      .eq("domain", domain)
      .maybeSingle();
    if (previous.error) return outcome;
    const expired = previous.data && Date.parse(previous.data.fetched_at) < now.getTime() - 7 * DAY;
    const attempts = expired ? 0 : (previous.data?.attempts ?? 0);
    let vendors: SubprocessorVendor[] = [];
    let sourceUrl: string | null = null;
    let method: "html" | "scrape" | null = null;
    let errorText: string | null = null;
    try {
      const key = process.env["CONTEXT_DEV_API_KEY"];
      if (!key || !DOMAIN.test(domain))
        throw new SubprocessorFailure(
          "Sub-processor provider or company domain is not configured.",
        );
      const discovery = await findSubprocessorPage({ domain, title }, key);
      outcome.credits += discovery.credits;
      if (discovery.quota)
        throw new SubprocessorFailure("Sub-processor provider quota reached.", 0, true);
      for (const url of discovery.urls) {
        const list = await fetchSubprocessorList(url, { domain, key });
        outcome.credits += list.credits;
        if (list.vendors.length >= 3) {
          vendors = list.vendors;
          sourceUrl = url;
          method = list.method;
          break;
        }
      }
      outcome.status = vendors.length >= 3 ? "found" : "not_found";
      outcome.vendors = vendors.length;
    } catch (error) {
      const failure =
        error instanceof SubprocessorFailure
          ? error
          : new SubprocessorFailure("Sub-processor refresh failed.");
      outcome.credits += failure.credits;
      outcome.quota = failure.quota;
      errorText = failure.message.slice(0, 200);
    }
    const saved = await db.from("subprocessor_lists").upsert(
      {
        domain,
        status: outcome.status,
        source_url: sourceUrl,
        vendors,
        vendor_count: vendors.length,
        method,
        credits: outcome.credits,
        attempts: outcome.status === "error" ? attempts + 1 : 0,
        error: errorText,
        fetched_at: (options.now ?? new Date()).toISOString(),
      },
      { onConflict: "domain" },
    );
    outcome.persisted = !saved.error;
    if (outcome.persisted)
      invalidateServerCaches({ scopes: ["subprocessors", "supplier-directory", "supply-chain"] });
    if (saved.error) outcome.status = "error";
    return outcome;
  } catch {
    return { ...outcome, status: "error" };
  }
}

async function pages<T>(
  read: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: unknown }>,
): Promise<T[]> {
  const rows: T[] = [];
  for (let from = 0; ; from += PAGE_SIZE) {
    const page = await read(from, from + PAGE_SIZE - 1);
    if (page.error) throw new Error("Sub-processor database read failed.");
    rows.push(...(page.data ?? []));
    if ((page.data?.length ?? 0) < PAGE_SIZE) return rows;
  }
}

export function eligibleSubprocessorList(row: ListState | null, now: number): boolean {
  if (!row) return true;
  const age = now - Date.parse(row.fetched_at);
  if (row.status === "found" || row.status === "not_found") return age > 7 * DAY;
  return row.status === "error" && (age > 7 * DAY || (age > 3_600_000 && row.attempts < 3));
}

export type SubprocessorDrainSummary = {
  processed: number;
  found: number;
  notFound: number;
  errors: number;
  credits: number;
  reason: string;
};

export async function drainSubprocessors(
  limit = 6,
  deadline = Infinity,
): Promise<SubprocessorDrainSummary> {
  const summary: SubprocessorDrainSummary = {
    processed: 0,
    found: 0,
    notFound: 0,
    errors: 0,
    credits: 0,
    reason: "no_candidates",
  };
  if (!process.env["CONTEXT_DEV_API_KEY"]) return { ...summary, reason: "missing_api_key" };
  const bounded = Number.isFinite(limit) ? Math.max(0, Math.min(100, Math.floor(limit))) : 0;
  if (!bounded) return { ...summary, reason: "empty_limit" };
  try {
    const work = await withLease(
      "subprocessor_drain",
      Math.max(900, bounded * 120 + 60),
      async (db) => {
        const cap = autoScoreDailyCap(process.env["AUTO_SCORE_DAILY_CAP"]);
        const budget = async () => {
          if (Date.now() + 50_000 > deadline) return "time_budget";
          const day = new Date().toISOString().slice(0, 10);
          const [state, count] = await Promise.all([
            db.from("auto_score_daily").select("stopped_at").eq("day", day).maybeSingle(),
            db
              .from("subprocessor_lists")
              .select("domain", { count: "exact", head: true })
              .gte("fetched_at", `${day}T00:00:00.000Z`),
          ]);
          if (state.error || count.error || count.count === null)
            throw new Error("Sub-processor budget unavailable.");
          return state.data?.stopped_at
            ? "provider_pause"
            : count.count >= cap
              ? "daily_cap"
              : null;
        };
        const initialStop = await budget();
        if (initialStop) return { ...summary, reason: initialStop };
        const [companies, stored] = await Promise.all([
          pages((from, to) =>
            db.from("lookups").select("domain, name").order("domain").range(from, to),
          ),
          pages((from, to) =>
            db
              .from("subprocessor_lists")
              .select("domain, status, attempts, fetched_at")
              .order("domain")
              .range(from, to),
          ),
        ]);
        const byDomain = new Map(stored.map((row) => [row.domain, row]));
        const now = Date.now();
        const candidates = companies
          .map((company) => ({ company, row: byDomain.get(company.domain) ?? null }))
          .filter(({ row }) => eligibleSubprocessorList(row, now))
          .sort(
            (a, b) =>
              Number(a.row !== null) - Number(b.row !== null) ||
              (a.row && b.row ? Date.parse(a.row.fetched_at) - Date.parse(b.row.fetched_at) : 0) ||
              a.company.domain.localeCompare(b.company.domain),
          )
          .slice(0, bounded);
        for (const { company } of candidates) {
          const stop = await budget();
          if (stop) {
            summary.reason = stop;
            break;
          }
          const result = await refreshSubprocessors(
            company.domain,
            company.name ?? company.domain,
            { supabase: db },
          );
          summary.processed++;
          summary.credits += result.credits;
          if (result.status === "found") summary.found++;
          else if (result.status === "not_found") summary.notFound++;
          else summary.errors++;
          console.info(
            `[subprocessors] ${result.domain} ${result.status} ${result.vendors} ${result.credits}`,
          );
          summary.reason = "drained";
          if (result.quota) {
            await stopAutoScoreForDay(db, "provider_quota (sub-processors)");
            summary.reason = "provider_quota";
            break;
          }
          if (!result.persisted) {
            summary.reason = "write_failed";
            break;
          }
        }
        return summary;
      },
    );
    return work ?? { ...summary, reason: "lease_busy" };
  } catch {
    return { ...summary, reason: "backend_error" };
  }
}

function storedVendors(value: unknown): SubprocessorVendor[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((entry) => {
    const row = object(entry);
    const name = row?.["name"];
    if (typeof name !== "string" || !isNamedCompany(name)) return [];
    const key = normalizeVendor(typeof row?.["key"] === "string" ? row["key"] : name);
    if (!key) return [];
    const purpose = row?.["purpose"];
    const location = row?.["location"];
    return [
      {
        name,
        key,
        ...(typeof purpose === "string" && purpose ? { purpose } : {}),
        ...(typeof location === "string" && location ? { location } : {}),
      },
    ];
  });
}

const foundLists = (db: AdminClient) =>
  pages((from, to) =>
    db
      .from("subprocessor_lists")
      .select("domain, vendors")
      .eq("status", "found")
      .order("domain")
      .range(from, to),
  );

export async function queueMajorVendors(db: AdminClient): Promise<{ queued: number }> {
  const counts = new Map<string, { domains: Set<string>; name: string }>();
  for (const list of await foundLists(db))
    for (const vendor of storedVendors(list.vendors)) {
      if (!VENDOR_DOMAINS[vendor.key]) continue;
      const count = counts.get(vendor.key) ?? { domains: new Set<string>(), name: vendor.name };
      count.domains.add(list.domain);
      counts.set(vendor.key, count);
    }
  const candidates = new Map<string, string>();
  for (const [key, count] of [...counts].sort(
    (a, b) => b[1].domains.size - a[1].domains.size || a[0].localeCompare(b[0]),
  )) {
    const domain = VENDOR_DOMAINS[key];
    if (domain && count.domains.size >= 3 && !candidates.has(domain))
      candidates.set(domain, count.name);
  }
  const domains = [...candidates.keys()];
  if (!domains.length) return { queued: 0 };
  const [cached, queued] = await Promise.all([
    db
      .from("lookups")
      .select("domain")
      .in("domain", domains)
      .gte("created_at", new Date(Date.now() - 7 * DAY).toISOString())
      .eq("incomplete", false)
      .not("score", "is", null)
      .order("domain")
      .limit(domains.length),
    db
      .from("score_queue")
      .select("domain")
      .in("domain", domains)
      .order("domain")
      .limit(domains.length),
  ]);
  if (cached.error || queued.error) throw new Error("Major vendor queue read failed.");
  const excluded = new Set(
    [...(cached.data ?? []), ...(queued.data ?? [])].map((row) => row.domain),
  );
  const inserts = domains
    .filter((domain) => !excluded.has(domain))
    .slice(0, 10)
    .map((domain) => ({
      domain,
      company_name: candidates.get(domain) ?? domain,
      status: "queued",
    }));
  if (!inserts.length) return { queued: 0 };
  const written = await db
    .from("score_queue")
    .upsert(inserts, { onConflict: "domain", ignoreDuplicates: true })
    .select("domain");
  if (written.error) throw new Error("Major vendor queue write failed.");
  return { queued: written.data?.length ?? 0 };
}

export type PublicSubprocessors = {
  status: "found" | "not_found" | "pending";
  sourceUrl: string | null;
  fetchedAt: string | null;
  summary: string | null;
  usedByCount: number;
  totalPenaltyPoints?: number;
  vendors: Array<{
    name: string;
    purpose?: string;
    location?: string;
    linked: null | {
      domain: string;
      name: string;
      logo?: string;
      score: number | null;
      incomplete: boolean;
    };
    recentBreach: boolean;
    kev: boolean;
    hackSeverity?: HackSeverity;
    hackSeverityReason?: string;
    hackPoints?: number;
    hackDate?: string;
    hackSourceUrl?: string;
  }>;
};
export const pendingSubprocessors = (): PublicSubprocessors => ({
  status: "pending",
  sourceUrl: null,
  fetchedAt: null,
  summary: null,
  usedByCount: 0,
  vendors: [],
});

function savedResult(value: unknown): BoomerResult | null {
  const row = object(value);
  if (
    !row ||
    typeof row["incomplete"] !== "boolean" ||
    !Array.isArray(row["metrics"]) ||
    !row["metrics"].every((value) => {
      const metric = object(value);
      return (
        metric &&
        Array.isArray(metric["signals"]) &&
        metric["signals"].every((signal) => typeof object(signal)?.["text"] === "string")
      );
    })
  )
    return null;
  return value as BoomerResult;
}

// Linked scores and vendor flags only use ranking fields and metric signals.
// Never transfer an entire report or its private archive for each supplier.
const VENDOR_COLUMNS =
  "domain,name,logo,incomplete,saved_company:result->company,saved_incomplete:result->incomplete,saved_score:result->score,saved_raw:result->rawScore,saved_method:result->>methodVersion,metrics:result->metrics";

type LookupRow = Pick<
  Database["public"]["Tables"]["lookups"]["Row"],
  "domain" | "name" | "logo" | "incomplete"
> & { result: BoomerResult | null };
type ListSummaryRow = {
  domain: string;
  status: string;
  source_url: string | null;
  vendors: unknown;
  fetched_at: string;
};
type FeedHackEntry = {
  headline: string;
  published_on: string;
  source_url: string;
  product?: string | null;
};

type VendorIndex = Map<string, Set<string>>;

function addDomain(index: VendorIndex, key: string, domain: string) {
  const domains = index.get(key) ?? new Set<string>();
  domains.add(domain);
  index.set(key, domains);
}

function countUsedBy(domain: string, keys: Map<string, string>, users: VendorIndex): number {
  const ownKeys = Object.keys(VENDOR_DOMAINS).filter((key) => VENDOR_DOMAINS[key] === domain);
  const ownName = keys.get(domain);
  if (ownName !== undefined) ownKeys.push(ownName);
  const customers = new Set<string>();
  for (const key of ownKeys) {
    for (const user of users.get(key) ?? []) {
      if (user !== domain) customers.add(user);
    }
  }
  return customers.size;
}

function resolveVendor(key: string, byName: VendorIndex) {
  const exact = byName.get(key);
  return VENDOR_DOMAINS[key] ?? (exact?.size === 1 ? ([...exact][0] ?? null) : null);
}

function assemblePublicSubprocessors(
  domain: string,
  listData: ListSummaryRow | null,
  usedByCount: number,
  byName: Map<string, Set<string>>,
  lookups: Map<string, LookupRow>,
  kevDomains: Set<string>,
  feedHacksByDomain: Map<string, FeedHackEntry[]>,
  now: number,
  rankPool: RankPool | null = null,
): PublicSubprocessors {
  if (!listData || listData.status === "error") return { ...pendingSubprocessors(), usedByCount };
  if (listData.status !== "found") {
    return {
      ...pendingSubprocessors(),
      status: "not_found",
      fetchedAt: listData.fetched_at,
      usedByCount,
    };
  }
  const vendors = storedVendors(listData.vendors);
  const resolutions = vendors.map((vendor) => resolveVendor(vendor.key, byName));
  const seenPenaltyDomains = new Set<string>();
  let rawPenaltySum = 0;
  const publicVendors = vendors
    .map((vendor, index) => {
      const resolved = resolutions[index] ?? null;
      const row = resolved ? lookups.get(resolved) : null;
      const rawResult = row?.result;
      const result = rawResult ? applyRankToResult(rawResult, rankPool) : null;
      const flags = flagVendorFromResult(result, now);
      const breach =
        resolved && resolved !== domain
          ? extractVendorBreach(
              { name: vendor.name, domain: resolved, purpose: vendor.purpose },
              result,
              feedHacksByDomain.get(resolved) ?? [],
              now,
            )
          : null;
      const hasRecentFeedHack = (feedHacksByDomain.get(resolved ?? "") ?? []).some((h) => {
        const ts = Date.parse(`${h.published_on.slice(0, 10)}T00:00:00Z`);
        return Number.isFinite(ts) && ts <= now && now - ts <= 730 * DAY;
      });
      const incomplete = !result || result.incomplete || row?.incomplete === true;
      if (breach && resolved && !seenPenaltyDomains.has(resolved)) {
        seenPenaltyDomains.add(resolved);
        rawPenaltySum += breach.points;
      }
      return {
        name: vendor.name,
        ...(vendor.purpose ? { purpose: vendor.purpose } : {}),
        ...(vendor.location ? { location: vendor.location } : {}),
        linked: row
          ? {
              domain: row.domain,
              name: row.name ?? vendor.name,
              ...(row.logo ? { logo: row.logo } : {}),
              score: incomplete ? null : flags.score,
              incomplete,
            }
          : null,
        recentBreach: flags.recentBreach || hasRecentFeedHack,
        kev: resolved ? kevDomains.has(resolved) : false,
        ...(breach
          ? {
              hackSeverity: breach.severity,
              hackSeverityReason: breach.severityReason,
              hackPoints: breach.points,
              hackDate: breach.incidentDate,
              hackSourceUrl: breach.sourceUrl,
            }
          : {}),
      };
    })
    .sort(
      (a, b) =>
        (b.hackPoints ?? 0) - (a.hackPoints ?? 0) ||
        Number(Boolean(b.linked || b.recentBreach || b.kev)) -
          Number(Boolean(a.linked || a.recentBreach || a.kev)) ||
        a.name.localeCompare(b.name),
    );
  const totalPenaltyPoints = Math.min(SUBPROCESSOR_MAX_POINTS, rawPenaltySum);
  return {
    status: "found",
    sourceUrl: listData.source_url,
    fetchedAt: listData.fetched_at,
    usedByCount,
    totalPenaltyPoints,
    summary: summarizeSubprocessors(
      publicVendors.map((vendor) => ({
        name: vendor.name,
        score: vendor.linked?.score ?? null,
        recentBreach: vendor.recentBreach,
        kev: vendor.kev,
        hackPoints: vendor.hackPoints,
      })),
    ),
    vendors: publicVendors,
  };
}

async function fetchVendorEvidence(db: AdminClient, domains: readonly string[], now: number) {
  const lookupRows: LookupRow[] = [];
  const kevDomains = new Set<string>();
  const feedHacksByDomain = new Map<string, FeedHackEntry[]>();
  const today = new Date(now).toISOString().slice(0, 10);
  const cutoff = new Date(now - 90 * DAY).toISOString().slice(0, 10);
  for (let offset = 0; offset < domains.length; offset += 200) {
    const batch = domains.slice(offset, offset + 200);
    const [lookups, kev, feedHacks] = await Promise.all([
      db
        .from("lookups")
        .select(VENDOR_COLUMNS)
        .in("domain", batch)
        .order("domain")
        .limit(batch.length),
      pages((from, to) =>
        db
          .from("feed_items")
          .select("id, domain")
          .in("domain", batch)
          .eq("source", "cisa")
          .not("cve_id", "is", null)
          .gte("published_on", cutoff)
          .lte("published_on", today)
          .order("id")
          .range(from, to),
      ),
      latestIncidents(db, batch, now, 5),
    ]);
    if (lookups.error) throw new Error("Sub-processor vendor data unavailable.");
    for (const row of lookups.data ?? []) {
      lookupRows.push({
        domain: row.domain,
        name: row.name,
        logo: row.logo,
        incomplete: row.incomplete,
        result: savedResult({
          company: row.saved_company,
          score: row.saved_score,
          rawScore: row.saved_raw,
          incomplete: row.saved_incomplete,
          methodVersion: row.saved_method,
          metrics: row.metrics,
        }),
      });
    }
    for (const row of kev) if (row.domain) kevDomains.add(row.domain);
    {
      for (const row of feedHacks) {
        if (!row.domain || row.cve_id !== null) continue;
        const bucket = feedHacksByDomain.get(row.domain) ?? [];
        bucket.push({
          headline: row.headline,
          published_on: extractHibpBreachDate(row.headline) ?? row.published_on,
          source_url: row.source_url,
          product: row.product ?? null,
        });
        feedHacksByDomain.set(row.domain, bucket);
      }
    }
  }
  return {
    lookups: new Map(lookupRows.map((row) => [row.domain, row])),
    kevDomains,
    feedHacksByDomain,
  };
}

// Name resolution and dependency counts use independent data. Share each
// index for the same 60 seconds and invalidate both on the same writes.
const directoryOptions = {
  scope: "supplier-directory",
  ttlMs: 60_000,
  staleTtlMs: 60_000,
  maxEntries: 1,
} as const;
const namesCache = new KeyedTtlCache<{ keys: Map<string, string>; byName: VendorIndex }>(
  directoryOptions,
);
const usersCache = new KeyedTtlCache<VendorIndex>(directoryOptions);

async function readNames(db: AdminClient) {
  const rows = await pages((from, to) =>
    db.from("lookups").select("domain, name").order("domain").range(from, to),
  );
  const keys = new Map<string, string>();
  const byName: VendorIndex = new Map();
  for (const row of rows) {
    if (!row.name) continue;
    const key = normalizeVendor(row.name);
    keys.set(row.domain, key);
    addDomain(byName, key, row.domain);
  }
  return { keys, byName };
}

async function readUsers(db: AdminClient) {
  const users: VendorIndex = new Map();
  for (const row of await foundLists(db)) {
    for (const vendor of storedVendors(row.vendors)) addDomain(users, vendor.key, row.domain);
  }
  return users;
}

async function readVendorDetails(
  db: AdminClient,
  uniqueDomains: string[],
  maintenancePool?: RankPool,
) {
  const batches: string[][] = [];
  for (let i = 0; i < uniqueDomains.length; i += 200) batches.push(uniqueDomains.slice(i, i + 200));

  const [listPages, { keys, byName }] = await Promise.all([
    Promise.all(
      batches.map((batch) =>
        db
          .from("subprocessor_lists")
          .select("domain, status, source_url, vendors, fetched_at")
          .in("domain", batch),
      ),
    ),
    maintenancePool
      ? readNames(db)
      : namesCache.getOrLoad("all", () => readNames(db), { allowStale: false }),
  ]);

  const listByDomain = new Map<string, ListSummaryRow>();
  for (const page of listPages) {
    if (page.error) throw new Error("Sub-processor data unavailable.");
    for (const row of page.data ?? []) {
      listByDomain.set(row.domain, row as ListSummaryRow);
    }
  }

  const vendorDomainsSet = new Set<string>();
  for (const domain of uniqueDomains) {
    const listRow = listByDomain.get(domain);
    if (!listRow || listRow.status !== "found") continue;
    for (const vendor of storedVendors(listRow.vendors)) {
      const resolved = resolveVendor(vendor.key, byName);
      if (resolved) vendorDomainsSet.add(resolved);
    }
  }

  const now = Date.now();
  const [evidence, rankPool] = await Promise.all([
    fetchVendorEvidence(db, [...vendorDomainsSet], now),
    maintenancePool ?? (vendorDomainsSet.size ? safeGetCachedRankPool() : null),
  ]);
  return { listByDomain, keys, byName, evidence, rankPool, now };
}

export async function readSubprocessors(domain: string): Promise<PublicSubprocessors> {
  const key = domain.trim().toLowerCase();
  const results = await readSubprocessorsBatch([key]);
  return results.get(key) ?? pendingSubprocessors();
}

export async function readSubprocessorsBatch(
  rawDomains: readonly string[],
  maintenancePool?: RankPool,
): Promise<Map<string, PublicSubprocessors>> {
  const uniqueDomains = [...new Set(rawDomains.map((d) => d.trim().toLowerCase()).filter(Boolean))];
  const out = new Map<string, PublicSubprocessors>();
  if (!uniqueDomains.length) return out;

  const db = await admin();
  // Do not let a full scan of customer lists block the vendor evidence reads.
  // Both branches must succeed before any data can be returned or cached.
  const [{ listByDomain, keys, byName, evidence, rankPool, now }, users] = await Promise.all([
    readVendorDetails(db, uniqueDomains, maintenancePool),
    maintenancePool
      ? readUsers(db)
      : usersCache.getOrLoad("all", () => readUsers(db), { allowStale: false }),
  ]);
  for (const domain of uniqueDomains) {
    const usedByCount = countUsedBy(domain, keys, users);
    out.set(
      domain,
      assemblePublicSubprocessors(
        domain,
        listByDomain.get(domain) ?? null,
        usedByCount,
        byName,
        evidence.lookups,
        evidence.kevDomains,
        evidence.feedHacksByDomain,
        now,
        rankPool,
      ),
    );
  }
  return out;
}
