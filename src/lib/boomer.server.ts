import { currentPaidWindow, stopAutoScoreForDay } from "./provider-pause.server";
import {
  accountingUnavailable,
  claimResearch,
  reserveVisitor,
  researchBusy,
  researchSlot,
} from "./lookup-guard.server";
import { attachTrial, presentLookup, TRIAL_STATE_ID, trialIsActive } from "./scoring-trial.server";
import { canonicalSourceUrl } from "./canonical-url";
import { fetchGithubReleases, fetchOfficialRecords } from "./official-records.server";
import { extractStockTicker } from "./official-records";
import { fetchAgenticOfficialRecords, probeSdkDocsForDomain } from "./agentic-registries.server";
import { fetchHygieneRecords } from "./hygiene.server";
import { fetchSecurityOfficialRecords } from "./security-registries.server";
import { fetchChangelogFeed, fetchStatusPageRecords } from "./status-page.server";
import { fetchSiteDiscovery } from "./site-discovery.server";
import { readCachedFoundingYear } from "./company-founding";
import { fetchCompanyFoundingYear } from "./company-founding.server";
import { applyRankToResult } from "./ranking";
import { safeGetCachedRankPool } from "./ranking.server";
import {
  MAX_VENDOR_PAGE_SCRAPES,
  mergeVendorAdvisoryFixes,
  selectAdvisoryCandidates,
  selectPatchReleaseCandidates,
  type VendorAdvisorySummary,
} from "./vendor-advisories";
import {
  fetchPatchReleaseAdvisories,
  fetchVendorAdvisories,
  isCachedEmptyVendorScrape,
} from "./vendor-advisories.server";
import { fetchGithubRepoAdvisories } from "./vuln-enrichment.server";
import { industryStorage } from "./industry";
import {
  inspectLogoSvg,
  isUsableBrandDomain,
  rankBrandLogos,
  type BrandLogoCandidate,
} from "./logos";
import { canReuseMethod, CURRENT_METHOD_VERSION } from "./history";
import { recordScoreHistoryInBackground } from "./history.server";
import {
  extractPriorOutages,
  mergeOutageEvidence,
  resolveGithubEvidence,
  type GithubFetchOutcome,
} from "./evidence-snapshots";
import { invalidateServerCaches } from "./server-cache";
import { extractHibpBreachDate, formatHibpHeadline } from "./daily-hacks";
import { findHibpBreachesForDomain } from "./daily-hacks.server";
import { readDomainFeedEvidence } from "./feeds.server";
import { readSubprocessorBreachesForScoring } from "./subprocessor-breaches.server";
import { isOfficialSdkOrCliUrl } from "./agentic-registries";
import { isOwnedCompanyHost } from "./company-aliases";
import { isForumOrCommunityUrl } from "./site-discovery";
import {
  CHANGELOG_MIN_DATES,
  buildScore,
  changelogDates,
  filterNews,
  isDatedFixRecord,
  isUrl,
  measuredCadence,
  splitIncidents,
  type AgenticOfficialRecords,
  type BoomerResult,
  type BrandSnapshot,
  type ChangelogPage,
  type CveOfficialRecord,
  type EvidenceSnapshots,
  type NewsArticle,
  type Research,
} from "./scoring";

const API = "https://api.context.dev/v1";
const CACHE_MS = 7 * 86_400_000;
export const BRAND_CACHE_MS = 30 * 86_400_000;

export type LookupResponse =
  { ok: true; result: BoomerResult } | { ok: false; code: string; message: string };

const DOMAIN_INPUT = /^(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,}$/;

export function normalizeInput(raw: string): { kind: "domain" | "name"; value: string } {
  const trimmed = raw.trim();
  const lower = trimmed.toLowerCase();
  if (!/\s/.test(lower) && lower.includes(".")) {
    const host =
      lower
        .replace(/^[a-z][a-z0-9+.-]*:\/\//, "")
        .replace(/^www\./, "")
        .split(/[/?#]/)[0]
        ?.replace(/:\d+$/, "")
        .replace(/\.+$/, "") ?? "";
    if (DOMAIN_INPUT.test(host)) return { kind: "domain", value: host };
  }
  return { kind: "name", value: trimmed };
}

const JSON_FORMAT = {
  breaches: [{ date: "", summary: "", source: "" }],
  security_program: {
    bug_bounty_or_vdp: true,
    trust_page_url: "",
    certifications: [""],
    sources: [""],
  },
  vulnerabilities: [{ id: "", summary: "", patched: true, days_to_fix: 0, source: "" }],
  reliability: { status_page_url: "", notable_outages: [{ date: "", summary: "", source: "" }] },
  deployment: { changelog_url: "", release_cadence: "", source: "" },
  agentic: {
    public_api: true,
    public_api_url: "",
    openapi_docs: true,
    openapi_url: "",
    mcp_server: true,
    mcp_server_url: "",
    sdk_or_cli: true,
    sdk_or_cli_url: "",
    notes: "",
    sources: [""],
  },
};

function parseJsonRecord(text: string): Record<string, unknown> | null {
  try {
    return JSON.parse(text) as Record<string, unknown>;
  } catch {
    return null;
  }
}

// Keep provider traffic and accounting labels at a single server boundary.
// Only the endpoint category is logged, never domains, keys or request bodies.
export async function contextRequest(url: string, init: RequestInit) {
  const parsed = new URL(url);
  if (parsed.origin !== new URL(API).origin || !parsed.pathname.startsWith("/v1/")) {
    throw new Error("Invalid provider endpoint.");
  }
  const scope = currentPaidWindow();
  if (scope) {
    if (scope.paused) return new Response(null, { status: 429 });
    if (Date.now() >= scope.deadline) throw new Error("Scheduled research window closed.");
    init = {
      ...init,
      signal: init.signal ? AbortSignal.any([init.signal, scope.signal]) : scope.signal,
    };
  }
  const response = await fetch(url, { ...init, redirect: "error" });
  if (scope && (response.status === 402 || response.status === 429) && !scope.paused) {
    await stopAutoScoreForDay(
      scope.db,
      "context.dev returned 402 or 429 (" + scope.purpose + ")",
    ).catch(() => {
      console.error("Scheduled research paused locally. Could not record provider limit.");
    });
  }
  if (process.env["RESEARCH_USAGE_LOG"] === "1") {
    const path = parsed.pathname.split("/").slice(2, 4);
    const purpose = path[0] === "monitors" ? "monitors" : path.join("/");
    console.info(
      "[research]",
      scope?.purpose ?? "interactive",
      purpose,
      init.method ?? "GET",
      response.status,
    );
  }
  return response;
}

export async function post(
  path: string,
  key: string,
  body: unknown,
  ms: number,
  signal?: AbortSignal,
) {
  const timeoutSignal = AbortSignal.timeout(ms);
  const res = await contextRequest(`${API}${path}`, {
    method: "POST",
    headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
    body: JSON.stringify(body),
    signal: signal ? AbortSignal.any([signal, timeoutSignal]) : timeoutSignal,
  });
  if (!res.ok) {
    const errorText = await res.text();
    return { status: res.status, ok: false, json: parseJsonRecord(errorText) };
  }
  const text = await res.text();
  return { status: res.status, ok: true, json: parseJsonRecord(text) };
}

function normalizeDomainHost(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/^www\./, "")
    .replace(/\.+$/, "");
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

/** Normalizes stored `brandSnapshot.industryRaw` back into an EIC array for `industryStorage`. */
export function extractBrandSnapshotEic(industryRaw: unknown): unknown {
  if (Array.isArray(industryRaw)) return industryRaw;
  if (typeof industryRaw === "string") {
    try {
      const parsed = JSON.parse(industryRaw) as unknown;
      if (Array.isArray(parsed)) return parsed;
      if (isPlainObject(parsed) && "industry" in parsed) return [parsed];
    } catch {
      return null;
    }
    return null;
  }
  if (isPlainObject(industryRaw) && "industry" in industryRaw) {
    return [industryRaw];
  }
  return null;
}

/** Validates and returns a cached 30-day brand snapshot matching `expectedDomain`. */
export function readFreshBrandSnapshot(
  result: unknown,
  expectedDomain: string,
  now = Date.now(),
): BrandSnapshot | null {
  if (!isPlainObject(result)) return null;
  const company = result["company"];
  if (!isPlainObject(company)) return null;
  const raw = company["brandSnapshot"];
  if (!isPlainObject(raw)) return null;

  const fetchedAt = typeof raw["fetchedAt"] === "string" ? raw["fetchedAt"].trim() : "";
  const fetchedMs = fetchedAt ? Date.parse(fetchedAt) : Number.NaN;
  if (!Number.isFinite(fetchedMs) || now - fetchedMs >= BRAND_CACHE_MS) return null;

  const expected = normalizeDomainHost(expectedDomain);
  const rawDomain = typeof raw["domain"] === "string" ? normalizeDomainHost(raw["domain"]) : "";
  if (!expected || !rawDomain || !DOMAIN_INPUT.test(rawDomain) || rawDomain !== expected) {
    return null;
  }

  const title = typeof raw["title"] === "string" ? raw["title"].trim() : "";
  if (!title) return null;

  const logo = typeof raw["logo"] === "string" && raw["logo"].trim() ? raw["logo"].trim() : null;
  const ticker =
    typeof raw["ticker"] === "string" && raw["ticker"].trim() ? raw["ticker"].trim() : null;

  return {
    title,
    domain: rawDomain,
    logo,
    industryRaw: (raw["industryRaw"] ?? null) as BrandSnapshot["industryRaw"],
    ticker,
    fetchedAt: raw["fetchedAt"] as string,
  };
}

export const researchTask = (title: string, domain: string) =>
  `Using only public sources about the company ${title} (${domain}), report factual public signals. Only include items about products/services made by THIS company; exclude similarly named companies. (1) publicly disclosed security breaches/incidents in the last 5 years with dates; (2) whether it has a vulnerability disclosure or bug bounty program, a trust/security page, and certifications like SOC 2 / ISO 27001; (3) public CVEs in its own products from the last 3 years and whether they were patched, with days to fix if known; (4) whether it has a public status page and notable outages in the last 2 years; (5) public engineering release cadence (changelog/release notes frequency); (6) agentic readiness (including developer/docs subdomains such as developers., docs., platform., api.): public API, OpenAPI docs, MCP server, and official SDKs or CLIs published by the company, with specific URLs (public_api_url, openapi_url, mcp_server_url, sdk_or_cli_url) when found. Use null when unknown. Every signal must cite a source URL.`;

export const answersBody = (task: string) => ({
  mode: "fast",
  timeoutOpts: { milliseconds: 60000, behavior: "return-partial" },
  task,
  json_format: JSON_FORMAT,
});

const DEEP_JSON_FORMAT = {
  ...JSON_FORMAT,
  deep_notes: {
    compliance_scope: "",
    subprocessor_page_url: "",
    architecture_notes: "",
    extra_sources: [""],
  },
};

export type UltraResearchData = Research & {
  deep_notes?: {
    compliance_scope?: string | null;
    subprocessor_page_url?: string | null;
    architecture_notes?: string | null;
    extra_sources?: Array<string | null> | null;
  } | null;
};

export async function runUltraResearch(title: string, domain: string, key: string) {
  const task = `${researchTask(title, domain)} Additionally, verify scope of compliance certifications, locate any official sub-processor list URL, and cite primary engineering/trust sources for deep due diligence.`;
  return post(
    "/web/answers",
    key,
    {
      mode: "ultra",
      timeoutOpts: { milliseconds: 180_000, behavior: "return-partial" },
      task,
      json_format: DEEP_JSON_FORMAT,
    },
    195_000,
  );
}

export async function runDeepNewsSearch(
  title: string,
  now: number,
  key: string,
): Promise<{ status: number; articles: NewsArticle[] }> {
  try {
    const response = await post(
      "/news/search",
      key,
      {
        searchBy: {
          type: "natural_language",
          query: `${title} security breach vulnerability outage`,
        },
        filterBy: { date: { from: now - 5 * 365 * 86_400_000, to: now } },
        limit: 25,
      },
      45_000,
    );
    const articles = response.ok ? ((response.json?.["data"] ?? []) as NewsArticle[]) : [];
    return { status: response.status, articles: Array.isArray(articles) ? articles : [] };
  } catch {
    return { status: 0, articles: [] };
  }
}

type Brand = {
  domain?: string;
  title?: string;
  logos?: BrandLogoCandidate[];
  stock?: unknown;
  industries?: { eic?: unknown } | null;
};

async function inspectRemoteSvgLogo(url: string): Promise<{ ok: boolean; whiteOnly?: boolean }> {
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(4_000) });
    if (!res.ok) return { ok: true };
    const ct = (res.headers.get("content-type") ?? "").toLowerCase();
    const body = await res.text();
    if (!ct.includes("svg") && !/^\s*(?:<\?xml\b|<svg\b)/i.test(body)) return { ok: true };
    return inspectLogoSvg(body);
  } catch {
    return { ok: true };
  }
}

export async function pickBrandLogo(
  logos: readonly BrandLogoCandidate[] | null | undefined,
  excludeUrls?: ReadonlySet<string>,
): Promise<string | null> {
  const candidates = rankBrandLogos(logos, excludeUrls)
    .slice(0, 4)
    .filter((candidate): candidate is BrandLogoCandidate & { url: string } =>
      Boolean(candidate.url),
    );
  const checks = await Promise.all(
    candidates.map((candidate) =>
      /\.svg(?:$|\?)/i.test(candidate.url)
        ? inspectRemoteSvgLogo(candidate.url)
        : Promise.resolve({ ok: true as const }),
    ),
  );
  let whiteFallback: string | null = null;
  for (let i = 0; i < candidates.length; i++) {
    const url = candidates[i]!.url;
    const check = checks[i]!;
    if (!check.ok) continue;
    if ("whiteOnly" in check && check.whiteOnly) {
      if (!whiteFallback) whiteFallback = url;
      continue;
    }
    return url;
  }
  return whiteFallback;
}

export async function retrieveBrand(body: unknown, timeout = 20_000) {
  const key = process.env["CONTEXT_DEV_API_KEY"];
  if (!key) return { status: 503, ok: false, brand: null };
  const response = await post("/brand/retrieve", key, body, timeout);
  return {
    status: response.status,
    ok: response.ok,
    brand: (response.json?.["brand"] ?? null) as Brand | null,
  };
}

async function readChangelog(url: string, key: string): Promise<ChangelogPage | null> {
  try {
    const res = await post("/web/scrape", key, { url, formats: { markdown: true } }, 25_000);
    const md =
      (res.json?.["markdown"] as { success?: boolean; data?: unknown } | undefined) ?? null;
    if (!res.ok || !md?.success || typeof md.data !== "string") return null;
    return { url, markdown: md.data.slice(0, 400_000) };
  } catch {
    return null;
  }
}

async function resolveChangelog(
  url: string,
  key: string,
  now: number,
): Promise<ChangelogPage | null> {
  const feed = await fetchChangelogFeed(url, now).catch(() => null);
  if (feed && feed.dates.length >= CHANGELOG_MIN_DATES) {
    return { url: feed.url, feedUrl: feed.feedUrl, feedDates: feed.dates, markdown: "" };
  }
  return readChangelog(url, key);
}

function hasMeasuredChangelog(page: ChangelogPage | null, now: number): boolean {
  if (!page || !isUrl(page.url)) return false;
  if (Array.isArray(page.feedDates) && page.feedDates.length >= CHANGELOG_MIN_DATES) return true;
  return measuredCadence(changelogDates(page.markdown, now)) !== null;
}

function countDatedFixRecords(
  cves: readonly CveOfficialRecord[] | null | undefined,
  now: number,
): number {
  if (!cves?.length) return 0;
  const ids = new Set<string>();
  for (const cve of cves) {
    if (isDatedFixRecord(cve, { now })) {
      ids.add(cve.id.trim().toUpperCase());
    }
  }
  return ids.size;
}

type LookupOptions = {
  forceFresh?: boolean;
  queueJob?: boolean;
  refreshStale?: boolean;
  refreshBrand?: boolean;
};
const visitorLookups = new Map<string, Promise<LookupResponse>>();

export async function runLookup(
  rawInput: string,
  ip: string,
  options: LookupOptions = {},
): Promise<LookupResponse> {
  const input = normalizeInput(rawInput);
  const slot = input.kind + ":" + input.value.toLowerCase() + ":" + !!options.refreshStale;
  const share = !options.queueJob && !options.forceFresh && !options.refreshBrand;
  const active = share && visitorLookups.get(slot);
  if (active) return active;
  const held: Array<() => Promise<void>> = [];
  const work = lookupOnce(rawInput, ip, options, held)
    .catch(() => accountingUnavailable)
    .finally(async () => {
      await Promise.all(held.map((release) => release()));
      if (share) visitorLookups.delete(slot);
    });
  if (share) visitorLookups.set(slot, work);
  return work;
}

async function lookupOnce(
  rawInput: string,
  ip: string,
  options: LookupOptions,
  held: Array<() => Promise<void>>,
): Promise<LookupResponse> {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const input = normalizeInput(rawInput);
  if (input.kind === "name" && (input.value.length < 3 || input.value.length > 30))
    return {
      ok: false,
      code: "bad_input",
      message: "Company names need 3–30 characters. Or try a domain like okta.com.",
    };

  const freshSince = new Date(Date.now() - CACHE_MS).toISOString();
  const aliasKey = `${input.kind}:${input.value.toLowerCase()}`;
  const isCacheReusable = (saved: BoomerResult) =>
    !options.refreshStale || canReuseMethod(saved.methodVersion, CURRENT_METHOD_VERSION);
  const cachedResponse = async (saved: BoomerResult, targetDomain?: string) => {
    if (!isCacheReusable(saved)) return null;
    const [reports, rankPool] = await Promise.all([
      targetDomain ? readDomainFeedEvidence(targetDomain) : Promise.resolve([]),
      safeGetCachedRankPool(),
    ]);
    const result = presentLookup(saved, reports ?? [], Date.now(), reports !== null);
    if (options.refreshStale && result.pendingBreachAlert) return null;
    const ranked = applyRankToResult(
      { ...result, industry: result.industry ?? null, cached: true },
      rankPool,
    );
    return {
      ok: true as const,
      result: ranked,
    };
  };

  // Direct saved domains take precedence over an old alias. Resolve stored
  // aliases before using a provider key, including redirects between domains.
  let cachedDomain: string | null = input.kind === "domain" ? input.value : null;
  const skipLookupCache = Boolean(options.forceFresh || options.refreshBrand);
  async function readCache() {
    async function readDomain(domain: string) {
      const { data, error } = await supabaseAdmin
        .from("lookups")
        .select("result, created_at")
        .eq("domain", domain)
        .gte("created_at", freshSince)
        .maybeSingle();
      if (error) return accountingUnavailable;
      if (!data) return null;
      return cachedResponse(data.result as unknown as BoomerResult, domain);
    }
    if (input.kind === "domain" && !skipLookupCache) {
      const direct = await readDomain(input.value);
      if (direct) return direct;
    }
    if (input.kind === "name" || !skipLookupCache) {
      const { data, error } = await supabaseAdmin
        .from("lookup_aliases")
        .select("domain")
        .eq("input", aliasKey)
        .maybeSingle();
      if (error) return accountingUnavailable;
      if (data?.domain) {
        cachedDomain = normalizeDomainHost(data.domain);
        if (!skipLookupCache && (input.kind === "name" || cachedDomain !== input.value))
          return readDomain(cachedDomain);
      }
    }
    if (!skipLookupCache && !cachedDomain && input.kind === "name") {
      const { data, error } = await supabaseAdmin
        .from("lookups")
        .select("result")
        .ilike("name", input.value.replace(/[%_\\]/g, ""))
        .gte("created_at", freshSince)
        .limit(1)
        .maybeSingle();
      if (error) return accountingUnavailable;
      if (data) {
        const saved = data.result as unknown as BoomerResult;
        return cachedResponse(saved, saved.company?.domain);
      }
    }
    return null;
  }
  const cached = await readCache();
  if (cached) return cached;

  const key = process.env["CONTEXT_DEV_API_KEY"];
  if (!key) return { ok: false, code: "missing_api_key", message: "Backend not configured yet." };

  const initialSlot = researchSlot(cachedDomain ? "domain:" + cachedDomain : aliasKey);
  const release = await claimResearch(supabaseAdmin, initialSlot);
  if (!release) return researchBusy;
  held.push(release);
  if (!skipLookupCache) {
    // A different worker could have finished between the first read and
    // acquiring this lease. Recheck before reserving a visitor slot.
    const completed = await readCache();
    if (completed) return completed;
    if (cachedDomain && researchSlot("domain:" + cachedDomain) !== initialSlot) {
      return researchBusy;
    }
  }
  const started = Date.now();
  if (!options.queueJob) {
    const denied = await reserveVisitor(supabaseAdmin, ip);
    if (denied) return denied;
  }
  try {
    // 1. Resolve company before launching paid research so canonical name, stock ticker, and cache hits avoid wasted credits.
    let priorLookupResult: Partial<BoomerResult> | null = null;
    let cachedBrand: BrandSnapshot | null = null;
    if (cachedDomain) {
      const { data: existingForBrand, error: brandReadError } = await supabaseAdmin
        .from("lookups")
        .select("result")
        .eq("domain", cachedDomain)
        .maybeSingle();
      if (brandReadError) return accountingUnavailable;
      priorLookupResult =
        (existingForBrand?.result as unknown as Partial<BoomerResult> | null) ?? null;
      if (!options.refreshBrand) {
        cachedBrand = readFreshBrandSnapshot(priorLookupResult, cachedDomain, Date.now());
      }
    }

    let domain: string;
    let title: string;
    let logo: string | null;
    let industryFields: ReturnType<typeof industryStorage>;
    let industry: string | null;
    let ticker: string | null;
    let brandSnapshot: BrandSnapshot;

    if (cachedBrand) {
      domain = cachedBrand.domain;
      title = cachedBrand.title;
      logo = cachedBrand.logo;
      industryFields = industryStorage(extractBrandSnapshotEic(cachedBrand.industryRaw));
      industry = industryFields.industry;
      ticker = cachedBrand.ticker;
      brandSnapshot = cachedBrand;
    } else {
      const brandBody =
        input.kind === "domain"
          ? { type: "by_domain", domain: input.value, maxSpeed: true }
          : { type: "by_name", name: input.value, maxSpeed: true };
      const brandRes = await retrieveBrand(brandBody);
      const brand = brandRes.brand;
      if (brandRes.status === 402 || brandRes.status === 429) {
        return {
          ok: false,
          code: "provider_quota",
          message: "Our research provider is at its limit. Please try again tomorrow.",
        };
      }
      if (!brandRes.ok || !brand?.domain) {
        return {
          ok: false,
          code: "not_found",
          message: "Couldn't find that company. Try its domain, like okta.com.",
        };
      }
      domain = normalizeDomainHost(brand.domain);
      const canonicalSlot = researchSlot("domain:" + domain);
      if (canonicalSlot !== initialSlot) {
        const releaseDomain = await claimResearch(supabaseAdmin, canonicalSlot);
        if (!releaseDomain) return researchBusy;
        held.push(releaseDomain);
      }
      title = brand.title?.trim() || domain;
      logo = await pickBrandLogo(brand.logos);
      industryFields = industryStorage(brand.industries?.eic);
      industry = industryFields.industry;
      ticker = extractStockTicker(brand.stock);
      brandSnapshot = {
        title,
        domain,
        logo,
        industryRaw: Array.isArray(brand.industries?.eic)
          ? (brand.industries.eic as BrandSnapshot["industryRaw"])
          : null,
        ticker,
        fetchedAt: new Date().toISOString(),
      };
      await supabaseAdmin
        .from("lookup_aliases")
        .upsert({ input: aliasKey, domain, created_at: new Date().toISOString() });

      // Cache may exist under the resolved domain
      if (!skipLookupCache) {
        const { data: hit, error: hitError } = await supabaseAdmin
          .from("lookups")
          .select("result, created_at")
          .eq("domain", domain)
          .gte("created_at", freshSince)
          .maybeSingle();
        if (hitError) return accountingUnavailable;
        if (hit) {
          const rawHit = hit.result as unknown as BoomerResult;
          const cached = await cachedResponse(rawHit, domain);
          if (cached) {
            const saved = {
              ...rawHit,
              industry,
              ...(rawHit.company ? { company: { ...rawHit.company, brandSnapshot } } : {}),
            };
            // A metadata refresh must never overwrite a newer score.
            if (hit.created_at)
              await supabaseAdmin
                .from("lookups")
                .update({
                  result: saved as never,
                  ...industryFields,
                })
                .eq("domain", domain)
                .eq("created_at", hit.created_at);
            return { ok: true, result: { ...cached.result, industry } };
          }
        }
      }
      if (cachedDomain !== domain) {
        priorLookupResult = null;
      }
      if (!priorLookupResult) {
        const { data: existingByDomain, error: canonicalError } = await supabaseAdmin
          .from("lookups")
          .select("result")
          .eq("domain", domain)
          .maybeSingle();
        if (canonicalError) return accountingUnavailable;
        priorLookupResult =
          (existingByDomain?.result as unknown as Partial<BoomerResult> | null) ?? null;
      }
    }

    // 2 + 3 + public official registries + daily hack feeds in parallel
    const now = Date.now();
    let githubOutcome: GithubFetchOutcome | null = null;
    const officialPromise = fetchOfficialRecords(domain, now, { ticker });
    const githubPromise = fetchGithubReleases(domain, title, now, {
      onOutcome: (outcome) => {
        githubOutcome = outcome;
      },
    });
    const securityOfficialPromise = fetchSecurityOfficialRecords(domain, now).catch(() => null);
    const hibpPromise = findHibpBreachesForDomain(domain, now).catch(() => []);
    const feedHacksPromise = readDomainFeedEvidence(domain, now).catch(() => null);
    const subprocessorBreachesPromise = readSubprocessorBreachesForScoring(domain, now).catch(
      () => [],
    );
    const hygienePromise = fetchHygieneRecords(domain, new Date(now), {
      includeExternalAudits: true,
    }).catch(() => null);

    const cachedFoundingYear = !options.refreshBrand
      ? readCachedFoundingYear(priorLookupResult, domain, now)
      : null;
    const foundingPromise = cachedFoundingYear
      ? Promise.resolve({
          ok: true,
          quota: false,
          status: 200,
          record: cachedFoundingYear,
        })
      : fetchCompanyFoundingYear(title, domain, key, now);

    const [answers, news, siteDiscovery, foundingSearch] = await Promise.allSettled([
      post("/web/answers", key, answersBody(researchTask(title, domain)), 85_000),
      post(
        "/news/search",
        key,
        {
          searchBy: { type: "natural_language", query: `${title} data breach security incident` },
          filterBy: { date: { from: now - 5 * 365 * 86_400_000, to: now } },
          limit: 10,
        },
        40_000,
      ),
      fetchSiteDiscovery(domain, key, now),
      foundingPromise,
    ]);
    const discoveryRes = siteDiscovery.status === "fulfilled" ? siteDiscovery.value : null;
    const discovery = discoveryRes?.discovery ?? null;
    const foundingRes = foundingSearch.status === "fulfilled" ? foundingSearch.value : null;
    const foundingYear = foundingRes?.record ?? null;
    const providerQuota =
      [answers, news].some(
        (response) =>
          response.status === "fulfilled" &&
          (response.value.status === 402 || response.value.status === 429),
      ) ||
      Boolean(discoveryRes?.quota) ||
      Boolean(foundingRes?.quota);
    if (providerQuota)
      return {
        ok: false,
        code: "provider_quota",
        message: "Our research provider is at its limit. Please try again tomorrow.",
      };
    const research = (
      answers.status === "fulfilled" && answers.value.ok
        ? (answers.value.json?.["json_content"] ?? {})
        : {}
    ) as Research;
    const articles = (
      news.status === "fulfilled" && news.value.ok ? (news.value.json?.["data"] ?? []) : []
    ) as NewsArticle[];
    if (answers.status === "rejected" || (answers.status === "fulfilled" && !answers.value.ok)) {
      console.error(
        "web/answers failed",
        answers.status === "fulfilled" ? answers.value.status : "request failed",
      );
      if (articles.length === 0)
        return {
          ok: false,
          code: "research_failed",
          message: "Research didn't come back in time. Please try again in a minute.",
        };
    }

    // Read the changelog page (declared RSS/Atom feed first, falling back to 1 credit scrape) and status feed in parallel.
    const researchChangelogUrl =
      typeof research.deployment?.changelog_url === "string" &&
      isUrl(research.deployment.changelog_url)
        ? research.deployment.changelog_url
        : null;
    const changelogUrl = researchChangelogUrl ?? discovery?.changelogUrl ?? null;
    const researchStatusPageUrl =
      typeof research.reliability?.status_page_url === "string" &&
      isUrl(research.reliability.status_page_url)
        ? research.reliability.status_page_url
        : null;
    const statusPageUrl = researchStatusPageUrl ?? discovery?.statusPageUrl ?? null;
    const agenticDevHostSet = new Set<string>(discovery?.developerHosts ?? []);
    for (const candidateUrl of [
      research.agentic?.public_api_url,
      research.agentic?.openapi_url,
      research.agentic?.mcp_server_url,
      research.agentic?.sdk_or_cli_url,
      ...(research.agentic?.sources ?? []),
    ]) {
      if (typeof candidateUrl !== "string" || !isUrl(candidateUrl)) continue;
      if (isForumOrCommunityUrl(candidateUrl, domain)) continue;
      try {
        const host = new URL(candidateUrl).hostname
          .toLowerCase()
          .replace(/^www\./, "")
          .replace(/\.$/, "");
        if (
          host &&
          host !== domain &&
          isOwnedCompanyHost(host, domain) &&
          /^(?:developers?|dev|docs?|platform|api|reference|sdk|mcp)\./i.test(host)
        ) {
          agenticDevHostSet.add(host);
        }
      } catch {
        /* ignore invalid URL */
      }
    }
    const agenticDeveloperHosts = [...agenticDevHostSet];
    const agenticPromise = (
      agenticDeveloperHosts.length > 0
        ? fetchAgenticOfficialRecords(domain, now, { developerHosts: agenticDeveloperHosts })
        : fetchAgenticOfficialRecords(domain, now)
    ).catch(() => null);
    const [
      official,
      changelog,
      rawGithub,
      statusPage,
      agenticOfficial,
      securityOfficial,
      hibpBreaches,
      feedRead,
      subprocessorBreaches,
      hygieneOfficial,
    ] = await Promise.all([
      officialPromise,
      changelogUrl ? resolveChangelog(changelogUrl, key, now) : Promise.resolve(null),
      githubPromise,
      statusPageUrl
        ? fetchStatusPageRecords(statusPageUrl, now).catch(() => null)
        : Promise.resolve(null),
      agenticPromise,
      securityOfficialPromise,
      hibpPromise,
      feedHacksPromise,
      subprocessorBreachesPromise,
      hygienePromise,
    ]);

    // Retain the inputs available before enrichment for the private historical
    // trial. No repeat provider calls or reuse of prior-release score totals.
    const trialOfficial = {
      ...official,
      changelog: researchChangelogUrl ? changelog : null,
      statusPage: researchStatusPageUrl ? statusPage : null,
      github: rawGithub,
      agentic:
        agenticOfficial || rawGithub?.agentic
          ? {
              ...(agenticOfficial ?? {}),
              ...(rawGithub?.agentic?.openApiUrl && !agenticOfficial?.openApiUrl
                ? { openApiUrl: rawGithub.agentic.openApiUrl, openApiSourceLabel: "GitHub org" }
                : {}),
              ...(rawGithub?.agentic?.mcpServerUrl && !agenticOfficial?.mcpServerUrl
                ? { mcpServerUrl: rawGithub.agentic.mcpServerUrl, mcpSourceLabel: "GitHub org" }
                : {}),
            }
          : null,
      security: securityOfficial,
      subprocessorBreaches,
      hygiene: hygieneOfficial,
    };

    const resolvedGithub = resolveGithubEvidence({
      liveGithub: rawGithub,
      outcome: githubOutcome,
      priorResult: priorLookupResult,
      domain,
      companyName: title,
      now,
    });
    const github = resolvedGithub.records;
    const githubSnapshot = resolvedGithub.snapshot;

    let finalChangelog = changelog;
    if (
      !hasMeasuredChangelog(finalChangelog, now) &&
      !(researchChangelogUrl && research.deployment?.release_cadence)
    ) {
      const currentChangelogKey = changelogUrl ? canonicalSourceUrl(changelogUrl) : "";
      const altChangelogUrl = (discoveryRes?.changelogUrls ?? []).find(
        (u) => canonicalSourceUrl(u) !== currentChangelogKey,
      );
      if (altChangelogUrl) {
        const fallbackChangelog = await resolveChangelog(altChangelogUrl, key, now);
        if (
          hasMeasuredChangelog(fallbackChangelog, now) ||
          (!finalChangelog && fallbackChangelog)
        ) {
          finalChangelog = fallbackChangelog;
        }
      }
    }

    const feedHacks = feedRead ?? [];
    const existingDated = countDatedFixRecords(official.cves, now);
    const ghAdvisories =
      github?.org && !github.asOfDate && existingDated < 3
        ? await fetchGithubRepoAdvisories(
            github.org,
            (github.activeRepos ?? github.repos.map((repo) => repo.name)).slice(0, 2),
            now,
          ).catch(() => [])
        : [];
    if (ghAdvisories.length) {
      const existing = trialOfficial.cves ?? [];
      if (
        rawGithub?.org &&
        existing.filter((c) => c.fixDate && typeof c.daysToFix === "number").length < 3
      ) {
        const ids = new Set(existing.map((c) => c.id));
        trialOfficial.cves = [...existing, ...ghAdvisories.filter((c) => !ids.has(c.id))];
      }
      official.cves = mergeVendorAdvisoryFixes(official.cves ?? [], ghAdvisories, now);
    }

    const vulnSourceUrls = (research.vulnerabilities ?? [])
      .map((v) => v?.source)
      .filter((u): u is string => typeof u === "string");
    const indexCandidates = selectAdvisoryCandidates(
      discovery?.advisoryPageUrls,
      research.security_program?.trust_page_url,
      domain,
      vulnSourceUrls,
    ).filter((url) => !isCachedEmptyVendorScrape(url, domain, "index", now));

    let scrapesUsed = 0;
    const scrapedUrls: string[] = [];
    const advisorySummaries: VendorAdvisorySummary[] = [];

    const firstIndexCandidate = indexCandidates[0];
    if (
      countDatedFixRecords(official.cves, now) < 3 &&
      scrapesUsed < MAX_VENDOR_PAGE_SCRAPES &&
      firstIndexCandidate
    ) {
      const res = await fetchVendorAdvisories(firstIndexCandidate, domain, key, now, {
        existingCves: official.cves ?? [],
        kev: official.kev ?? null,
      });
      if (res.quota) {
        return {
          ok: false,
          code: "provider_quota",
          message: "Our research provider is at its limit. Please try again tomorrow.",
        };
      }
      scrapesUsed += 1;
      scrapedUrls.push(firstIndexCandidate);
      if (res.fixes.length) {
        official.cves = mergeVendorAdvisoryFixes(official.cves ?? [], res.fixes, now);
      }
      if (res.summary) advisorySummaries.push(res.summary);
    }

    if (countDatedFixRecords(official.cves, now) < 3 && scrapesUsed < MAX_VENDOR_PAGE_SCRAPES) {
      const patchCandidates = selectPatchReleaseCandidates(
        research.vulnerabilities,
        official.cves ?? [],
        domain,
        now,
        scrapedUrls,
      ).filter((url) => !isCachedEmptyVendorScrape(url, domain, "patch", now));

      if (patchCandidates.length) {
        for (const candidate of patchCandidates) {
          if (
            countDatedFixRecords(official.cves, now) >= 3 ||
            scrapesUsed >= MAX_VENDOR_PAGE_SCRAPES
          ) {
            break;
          }
          const res = await fetchPatchReleaseAdvisories(candidate, domain, key, now, {
            existingCves: official.cves ?? [],
            kev: official.kev ?? null,
          });
          if (res.quota) {
            return {
              ok: false,
              code: "provider_quota",
              message: "Our research provider is at its limit. Please try again tomorrow.",
            };
          }
          scrapesUsed += 1;
          scrapedUrls.push(candidate);
          if (res.fixes.length) {
            official.cves = mergeVendorAdvisoryFixes(official.cves ?? [], res.fixes, now);
          }
          if (res.summary) advisorySummaries.push(res.summary);
        }
      } else {
        const secondIndexCandidate = indexCandidates[1];
        if (secondIndexCandidate) {
          const res = await fetchVendorAdvisories(secondIndexCandidate, domain, key, now, {
            existingCves: official.cves ?? [],
            kev: official.kev ?? null,
          });
          if (res.quota) {
            return {
              ok: false,
              code: "provider_quota",
              message: "Our research provider is at its limit. Please try again tomorrow.",
            };
          }
          scrapesUsed += 1;
          scrapedUrls.push(secondIndexCandidate);
          if (res.fixes.length) {
            official.cves = mergeVendorAdvisoryFixes(official.cves ?? [], res.fixes, now);
          }
          if (res.summary) advisorySummaries.push(res.summary);
        }
      }
    }

    const vendorAdvisorySummary: VendorAdvisorySummary | null = advisorySummaries.length
      ? {
          pageUrl:
            advisorySummaries.find((s) => s.datedFixes > 0)?.pageUrl ??
            advisorySummaries[0]!.pageUrl,
          advisoriesRead: advisorySummaries.reduce((sum, s) => sum + s.advisoriesRead, 0),
          datedFixes: advisorySummaries.reduce((sum, s) => sum + s.datedFixes, 0),
        }
      : null;
    if (vendorAdvisorySummary) {
      official.vendorAdvisories = vendorAdvisorySummary;
    }

    const agenticSources = (research.agentic?.sources ?? [])
      .filter(isUrl)
      .filter((u) => !isForumOrCommunityUrl(u, domain));
    const hasResearchAgenticUrl = (
      value: boolean | null | undefined,
      explicitUrl: string | null | undefined,
      keywords: string[],
    ) =>
      value === true &&
      ((isUrl(explicitUrl) && !isForumOrCommunityUrl(explicitUrl, domain)) ||
        agenticSources.some((u) => keywords.some((kw) => u.toLowerCase().includes(kw))));
    const researchHasPublicApi = hasResearchAgenticUrl(
      research.agentic?.public_api,
      research.agentic?.public_api_url,
      ["api", "developer", "docs", "graphql", "reference", "platform"],
    );
    const researchHasOpenApi = hasResearchAgenticUrl(
      research.agentic?.openapi_docs,
      research.agentic?.openapi_url,
      ["openapi", "swagger", "api-catalog", "spec", "schema"],
    );
    const researchHasMcp = hasResearchAgenticUrl(
      research.agentic?.mcp_server,
      research.agentic?.mcp_server_url,
      ["mcp", "modelcontextprotocol", "model-context-protocol"],
    );
    const sdkValidationOpts = { domain, githubOrg: github?.org ?? null };
    const researchHasSdkOrCli =
      research.agentic?.sdk_or_cli === true &&
      ((isUrl(research.agentic?.sdk_or_cli_url) &&
        isOfficialSdkOrCliUrl(research.agentic.sdk_or_cli_url, sdkValidationOpts)) ||
        agenticSources.some(
          (u) =>
            ["sdk", "cli", "client", "pypi.org", "npmjs.com", "pkg.go.dev"].some((kw) =>
              u.toLowerCase().includes(kw),
            ) && isOfficialSdkOrCliUrl(u, sdkValidationOpts),
        ));
    const discoveryPublicApiUrl =
      !agenticOfficial?.publicApiUrl && !researchHasPublicApi
        ? (discovery?.developerDocsUrl ?? null)
        : null;
    const discoveryOpenApiUrl =
      !agenticOfficial?.openApiUrl && !github?.agentic?.openApiUrl && !researchHasOpenApi
        ? (discovery?.openApiUrl ?? null)
        : null;
    const discoveryMcpUrl =
      !agenticOfficial?.mcpServerUrl &&
      !agenticOfficial?.manufactMcp?.serverUrl &&
      !github?.agentic?.mcpServerUrl &&
      !researchHasMcp
        ? (discovery?.mcpUrl ?? null)
        : null;
    const discoverySdkDocsUrl =
      !agenticOfficial?.sdkOrCliUrl && !github?.agentic?.sdkOrCliUrl && !researchHasSdkOrCli
        ? (discovery?.sdkDocsUrl ?? null)
        : null;

    const githubAgenticLabel = github?.asOfDate ? `GitHub, as of ${github.asOfDate}` : "GitHub org";
    const githubSdkLabel = github?.asOfDate ? `GitHub, as of ${github.asOfDate}` : "GitHub";
    const hasKnownSdkOrCli = Boolean(
      agenticOfficial?.sdkOrCliUrl ||
      github?.agentic?.sdkOrCliUrl ||
      discoverySdkDocsUrl ||
      researchHasSdkOrCli,
    );
    const sdkDocsProbeHostsSet = new Set<string>(agenticDeveloperHosts);
    if (agenticOfficial?.llmsTxtUrl && isUrl(agenticOfficial.llmsTxtUrl)) {
      try {
        const llmsHost = new URL(agenticOfficial.llmsTxtUrl).hostname
          .toLowerCase()
          .replace(/^www\./, "")
          .replace(/\.$/, "");
        if (llmsHost && llmsHost !== domain && isOwnedCompanyHost(llmsHost, domain)) {
          sdkDocsProbeHostsSet.add(llmsHost);
        }
      } catch {
        /* ignore invalid URL */
      }
    }
    const sdkDocsProbe = !hasKnownSdkOrCli
      ? await probeSdkDocsForDomain(domain, {
          developerHosts: [...sdkDocsProbeHostsSet],
          now,
        }).catch(() => null)
      : null;
    const probedSdkDocsUrl = !hasKnownSdkOrCli ? (sdkDocsProbe?.url ?? null) : null;
    const mergedChecks: NonNullable<AgenticOfficialRecords["checks"]> = {
      ...(agenticOfficial?.checks ?? {}),
    };
    if (probedSdkDocsUrl && sdkDocsProbe) {
      mergedChecks.sdkOrCli = sdkDocsProbe.check;
    } else if (!hasKnownSdkOrCli) {
      if (github !== null || sdkDocsProbe?.check.status === "not_found") {
        mergedChecks.sdkOrCli = {
          status: "not_found",
          checkedUrl: github?.orgUrl ?? sdkDocsProbe?.check.checkedUrl ?? null,
        };
      } else {
        mergedChecks.sdkOrCli = sdkDocsProbe?.check ?? {
          status: "unknown",
          checkedUrl: null,
        };
      }
    }
    if (
      discoveryRes?.ok &&
      research.agentic?.public_api === false &&
      !agenticOfficial?.publicApiUrl &&
      !discoveryPublicApiUrl
    ) {
      mergedChecks.publicApi = {
        status: "not_found",
        checkedUrl: `https://${domain}`,
      };
    }
    if (
      discoveryRes?.ok &&
      research.agentic?.openapi_docs === false &&
      !agenticOfficial?.openApiUrl &&
      !github?.agentic?.openApiUrl &&
      !discoveryOpenApiUrl &&
      !researchHasOpenApi
    ) {
      mergedChecks.openApi = {
        status: "not_found",
        checkedUrl: `https://${domain}`,
      };
    }
    const hasMergedChecks = Object.keys(mergedChecks).length > 0;
    const mergedAgentic: AgenticOfficialRecords | null =
      agenticOfficial ||
      github?.agentic ||
      discoveryPublicApiUrl ||
      discoveryOpenApiUrl ||
      discoveryMcpUrl ||
      discoverySdkDocsUrl ||
      probedSdkDocsUrl ||
      hasMergedChecks
        ? {
            ...(agenticOfficial ?? {}),
            ...(github?.agentic?.openApiUrl && !agenticOfficial?.openApiUrl
              ? { openApiUrl: github.agentic.openApiUrl, openApiSourceLabel: githubAgenticLabel }
              : {}),
            ...(github?.agentic?.mcpServerUrl && !agenticOfficial?.mcpServerUrl
              ? { mcpServerUrl: github.agentic.mcpServerUrl, mcpSourceLabel: githubAgenticLabel }
              : {}),
            ...(github?.agentic?.sdkOrCliUrl && !agenticOfficial?.sdkOrCliUrl
              ? { sdkOrCliUrl: github.agentic.sdkOrCliUrl, sdkOrCliSourceLabel: githubSdkLabel }
              : {}),
            ...(discoveryPublicApiUrl
              ? {
                  publicApiUrl: discoveryPublicApiUrl,
                  publicApiSourceLabel: "Site map (context.dev)",
                }
              : {}),
            ...(discoveryOpenApiUrl
              ? {
                  openApiUrl: discoveryOpenApiUrl,
                  openApiSourceLabel: "Site map (context.dev)",
                }
              : {}),
            ...(discoveryMcpUrl
              ? {
                  mcpServerUrl: discoveryMcpUrl,
                  mcpSourceLabel: "Site map (context.dev)",
                }
              : {}),
            ...(discoverySdkDocsUrl
              ? {
                  sdkOrCliUrl: discoverySdkDocsUrl,
                  sdkOrCliSourceLabel: "SDK/CLI",
                }
              : {}),
            ...(probedSdkDocsUrl
              ? {
                  sdkOrCliUrl: probedSdkDocsUrl,
                  sdkOrCliSourceLabel: "Docs site",
                }
              : {}),
            ...(hasMergedChecks ? { checks: mergedChecks } : {}),
          }
        : null;

    official.changelog = finalChangelog;
    official.github = github;
    official.statusPage = statusPage;
    official.agentic = mergedAgentic;
    official.security = securityOfficial;
    official.subprocessorBreaches = subprocessorBreaches;
    official.hygiene = hygieneOfficial;
    official.foundingYear = foundingYear;

    // Merge verified HIBP catalog breaches and stored daily hacks (SEC 8-K / RSS / news) into scoring inputs.
    const existingBreaches = [...(research.breaches ?? [])];
    const seenBreachUrls = new Set(
      existingBreaches
        .map((b) => b?.source)
        .filter((url): url is string => typeof url === "string")
        .map(canonicalSourceUrl),
    );
    for (const h of hibpBreaches) {
      const keyUrl = canonicalSourceUrl(h.sourceUrl);
      if (seenBreachUrls.has(keyUrl)) continue;
      seenBreachUrls.add(keyUrl);
      existingBreaches.push({
        date: h.breachDate,
        summary: formatHibpHeadline(h),
        source: h.sourceUrl,
      });
    }
    for (const h of feedHacks) {
      const keyUrl = canonicalSourceUrl(h.source_url);
      if (h.product === "hibp" && !seenBreachUrls.has(keyUrl)) {
        seenBreachUrls.add(keyUrl);
        existingBreaches.push({
          date: extractHibpBreachDate(h.headline) ?? h.published_on,
          summary: h.headline,
          source: h.source_url,
        });
      }
    }
    const discoveredReliability =
      !researchStatusPageUrl && discovery?.statusPageUrl
        ? {
            reliability: {
              ...(research.reliability ?? {}),
              status_page_url: discovery.statusPageUrl,
            },
          }
        : {};
    const discoveredDeployment =
      !researchChangelogUrl && discovery?.changelogUrl
        ? {
            deployment: {
              ...(research.deployment ?? {}),
              changelog_url: discovery.changelogUrl,
            },
          }
        : {};
    const mergedResearch: Research =
      existingBreaches.length ||
      (!researchStatusPageUrl && discovery?.statusPageUrl) ||
      (!researchChangelogUrl && discovery?.changelogUrl)
        ? {
            ...research,
            ...(existingBreaches.length ? { breaches: existingBreaches } : {}),
            ...discoveredReliability,
            ...discoveredDeployment,
          }
        : research;

    const secFromFeed = feedHacks.filter((h) => h.product === "sec_8k");
    if (secFromFeed.length) {
      const existingSec = [...(official.sec ?? [])];
      const seenSecUrls = new Set(existingSec.map((f) => canonicalSourceUrl(f.sourceUrl)));
      for (const h of secFromFeed) {
        const keyUrl = canonicalSourceUrl(h.source_url);
        if (seenSecUrls.has(keyUrl)) continue;
        seenSecUrls.add(keyUrl);
        existingSec.push({ form: "8-K", filedAt: h.published_on, sourceUrl: h.source_url });
      }
      official.sec = existingSec;
    }

    const mergedArticles = filterNews(Array.isArray(articles) ? articles : [], title);
    const seenNewsUrls = new Set(mergedArticles.map((a) => canonicalSourceUrl(a.url)));
    for (const h of feedHacks) {
      if (h.product === "hibp" || h.product === "sec_8k") continue;
      const keyUrl = canonicalSourceUrl(h.source_url);
      if (!isUrl(h.source_url) || seenNewsUrls.has(keyUrl)) continue;
      seenNewsUrls.add(keyUrl);
      mergedArticles.push({ title: h.headline, url: h.source_url, published_at: h.published_on });
    }

    const splitForOutages = splitIncidents(mergedResearch, mergedArticles);
    const priorOutages = extractPriorOutages(priorLookupResult, now, domain);
    const mergedOutages = mergeOutageEvidence({
      statusOutages: statusPage?.outages,
      researchOutages: splitForOutages.research.reliability?.notable_outages,
      priorOutages,
      now,
    });
    const researchForScoring: Research = mergedOutages.length
      ? {
          ...splitForOutages.research,
          reliability: {
            ...(splitForOutages.research.reliability ?? {}),
            notable_outages: mergedOutages,
          },
        }
      : splitForOutages.research;
    const articlesForScoring = splitForOutages.news;
    const evidenceSnapshots: EvidenceSnapshots = {
      ...(githubSnapshot ? { github: githubSnapshot } : {}),
      outages: mergedOutages,
    };

    const scored = buildScore(researchForScoring, articlesForScoring, now, official, title, domain);
    const current: BoomerResult = {
      company: { name: title, domain, logo, brandSnapshot },
      industry,
      ...scored,
      rawScore: scored.incomplete ? null : scored.score,
      ...(foundingYear ? { foundingYear } : {}),
      researchedAt: new Date(now).toISOString(),
      cached: false,
      methodVersion: CURRENT_METHOD_VERSION,
      evidenceSnapshots,
      ...(discoveryRes?.summary ? { discovery: discoveryRes.summary } : {}),
      ...(vendorAdvisorySummary ? { vendorAdvisories: vendorAdvisorySummary } : {}),
    };

    const { data: existingLookup, error: existingError } = await supabaseAdmin
      .from("lookups")
      .select("score, incomplete, result")
      .eq("domain", domain)
      .maybeSingle();
    if (existingError) return accountingUnavailable;
    const existingRow = existingLookup as {
      score?: number | null;
      incomplete?: boolean | null;
      result?: Partial<BoomerResult> | null;
    } | null;
    const prevResult = existingRow?.result ?? null;
    const prevScore =
      typeof existingRow?.score === "number"
        ? existingRow.score
        : typeof prevResult?.score === "number"
          ? prevResult.score
          : null;
    const prevIncomplete =
      typeof existingRow?.incomplete === "boolean"
        ? existingRow.incomplete
        : Boolean(prevResult?.incomplete);
    const prevHasRealScore = !prevIncomplete && prevScore !== null;
    const prevMethodVersion =
      typeof prevResult?.methodVersion === "string" ? prevResult.methodVersion : null;

    // Only fresh lookups record a pair. A missing trial clock never blocks public scoring.
    let recording = false;
    let windowStart: string | null = null;
    try {
      const state = await supabaseAdmin
        .from("feed_state")
        .select("last_ingest_at")
        .eq("id", TRIAL_STATE_ID)
        .maybeSingle();
      if (!state.error) {
        windowStart = state.data?.last_ingest_at ?? null;
        recording = trialIsActive(windowStart, now);
      }
    } catch {
      console.warn("Scoring trial clock unavailable. Public scoring unaffected.");
    }
    const window = currentPaidWindow();
    if (window?.paused)
      return {
        ok: false,
        code: "provider_quota",
        message: "The provider paused scheduled research.",
      };
    if (window && Date.now() >= window.deadline)
      return { ok: false, code: "research_failed", message: "Scheduled research time expired." };
    const stored = attachTrial(
      current,
      {
        domain,
        now,
        official,
        research: researchForScoring,
        news: articlesForScoring,
        verified: hibpBreaches,
        reports: feedHacks,
      },
      prevResult,
      recording,
      {
        domain,
        now,
        research,
        news: Array.isArray(articles) ? articles : [],
        official: trialOfficial,
        verified: hibpBreaches,
        reports: feedHacks,
      },
      windowStart,
    );
    if (prevHasRealScore && (stored.incomplete || stored.score === null)) {
      console.warn(
        `[rescore] preserved existing score for domain=${domain} (new lookup was incomplete: security data missing)`,
      );
      return {
        ok: false,
        code: "incomplete_rescore",
        message: "Security signals were unavailable during rescore; kept existing score.",
      };
    }

    const storedRawScore = stored.incomplete ? null : (stored.rawScore ?? stored.score);
    // Retry the same payload while the domain lease is held. A write failure
    // must never cause this job to purchase the research a second time.
    const payload = {
      domain,
      result: { ...stored, score: storedRawScore, rawScore: storedRawScore } as never,
      created_at: stored.researchedAt,
      name: title,
      logo,
      score: storedRawScore,
      incomplete: stored.incomplete,
      scored_at: stored.researchedAt,
      ...industryFields,
    };
    let persisted = false;
    for (let attempt = 0; attempt < 3 && Date.now() - started < 270_000; attempt++) {
      try {
        const { error } = await supabaseAdmin.from("lookups").upsert(payload);
        if (!error) {
          persisted = true;
          break;
        }
      } catch {
        // Transient transport errors can occur after a successful commit.
      }
    }
    if (!persisted)
      return {
        ok: false,
        code: "save_failed",
        message: "Research finished but the report could not be saved.",
      };
    {
      const restated = Boolean(existingRow && prevMethodVersion !== CURRENT_METHOD_VERSION);
      recordScoreHistoryInBackground(stored, { restated });
      invalidateServerCaches({
        scopes: [
          "leaderboard",
          "feed",
          "fortune500",
          "cohorts",
          "supply-chain",
          "supplier-directory",
          "rank-pool",
          "scored-companies",
          "report-flags",
          "lookup",
        ],
      });
      invalidateServerCaches({ scopes: ["subprocessors", "report-flag"], key: domain });
    }
    const rankPool = await safeGetCachedRankPool();
    return {
      ok: true,
      result: applyRankToResult(presentLookup(stored, feedHacks, now, feedRead !== null), rankPool),
    };
  } catch {
    console.error("Lookup failed.");
    return {
      ok: false,
      code: "upstream_error",
      message: "Our research source had a hiccup. Please try again.",
    };
  }
}

export async function searchPublicNews(
  query: string,
  from: number,
  to: number,
  limit = 10,
): Promise<{ status: number; articles: NewsArticle[] }> {
  const key = process.env["CONTEXT_DEV_API_KEY"];
  if (!key) return { status: 0, articles: [] };
  try {
    const response = await post(
      "/news/search",
      key,
      { searchBy: { type: "natural_language", query }, filterBy: { date: { from, to } }, limit },
      40_000,
    );
    const articles = response.ok ? ((response.json?.["data"] ?? []) as NewsArticle[]) : [];
    return { status: response.status, articles: Array.isArray(articles) ? articles : [] };
  } catch (error) {
    console.error("public news search failed", error);
    return { status: 0, articles: [] };
  }
}

// Logo-only brand lookup by exact domain (one context.dev credit). Never scores anything.
export async function fetchBrandLogo(
  domain: string,
  options?: { excludeUrls?: ReadonlySet<string> | undefined },
): Promise<{ status: number; logo: string | null }> {
  const key = process.env["CONTEXT_DEV_API_KEY"];
  if (!key) return { status: 503, logo: null };
  try {
    const res = await post(
      "/brand/retrieve",
      key,
      { type: "by_domain", domain, maxSpeed: true },
      15_000,
    );
    const brand = (res.json?.["brand"] ?? null) as {
      domain?: string;
      logos?: BrandLogoCandidate[];
    } | null;
    if (brand?.domain && !isUsableBrandDomain(brand.domain)) {
      return { status: res.status, logo: null };
    }
    const logo = await pickBrandLogo(brand?.logos, options?.excludeUrls);
    return { status: res.status, logo };
  } catch {
    return { status: 0, logo: null };
  }
}
