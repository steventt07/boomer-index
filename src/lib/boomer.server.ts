import { attachTrial, presentLookup, TRIAL_STATE_ID, trialIsActive } from "./scoring-trial.server";
import { fetchGithubReleases, fetchOfficialRecords } from "./official-records.server";
import { extractStockTicker } from "./official-records";
import { fetchAgenticOfficialRecords } from "./agentic-registries.server";
import { fetchHygieneRecords } from "./hygiene.server";
import { fetchSecurityOfficialRecords } from "./security-registries.server";
import { isSafePublicHttpsUrl } from "./status-page";
import { fetchChangelogFeed, fetchStatusPageRecords } from "./status-page.server";
import { fetchSiteDiscovery } from "./site-discovery.server";
import { mergeVendorAdvisoryFixes, selectAdvisoryCandidates } from "./vendor-advisories";
import { fetchVendorAdvisories } from "./vendor-advisories.server";
import { fetchGithubRepoAdvisories } from "./vuln-enrichment.server";
import { industryStorage } from "./industry";
import {
  inspectLogoSvg,
  isUsableBrandDomain,
  rankBrandLogos,
  type BrandLogoCandidate,
} from "./logos";
import { canReuseMethod, CURRENT_METHOD_VERSION, BASELINE_METHOD_VERSION } from "./history";
import { recordScoreHistoryInBackground } from "./history.server";
import { invalidateServerCaches } from "./server-cache";
import { extractHibpBreachDate, formatHibpHeadline } from "./daily-hacks";
import { findHibpBreachesForDomain } from "./daily-hacks.server";
import { readDomainFeedEvidence } from "./feeds.server";
import { readSubprocessorBreachesForScoring } from "./subprocessor-breaches.server";
import {
  CHANGELOG_MIN_DATES,
  buildScore,
  filterNews,
  isUrl,
  type AgenticOfficialRecords,
  type BoomerResult,
  type BrandSnapshot,
  type ChangelogPage,
  type NewsArticle,
  type Research,
} from "./scoring";

const API = "https://api.context.dev/v1";
const CACHE_MS = 7 * 86_400_000;
export const BRAND_CACHE_MS = 30 * 86_400_000;
const PER_IP_HOUR = 5;
const GLOBAL_DAY = 200;
export const MAX_ANSWER_SOURCES = 20;
export const AUTHORITATIVE_ANSWER_SOURCES = [
  "nvd.nist.gov",
  "github.com/advisories",
  "sec.gov",
  "cisa.gov",
  "status.io",
  "statuspage.io",
  "cve.org",
  "cveawg.mitre.org",
] as const;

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

export async function post(
  path: string,
  key: string,
  body: unknown,
  ms: number,
  signal?: AbortSignal,
) {
  const timeoutSignal = AbortSignal.timeout(ms);
  const res = await fetch(`${API}${path}`, {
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

function extractOffDomainStatusHost(
  statusPageUrl: string | null | undefined,
  companyDomain: string,
): string | null {
  if (typeof statusPageUrl !== "string" || !isSafePublicHttpsUrl(statusPageUrl)) return null;
  try {
    const parsed = new URL(statusPageUrl.trim());
    const host = normalizeDomainHost(parsed.hostname);
    if (!host || !DOMAIN_INPUT.test(host)) return null;
    const cleanDomain = normalizeDomainHost(companyDomain);
    if (cleanDomain && (host === cleanDomain || host.endsWith(`.${cleanDomain}`))) return null;
    return host;
  } catch {
    return null;
  }
}

/** Builds deduplicated authoritative URL prefixes (`<= 20`) for `/web/answers` `controls.sources`. */
export function buildAnswersSources(
  companyDomain: string,
  statusPageUrl?: string | null,
): string[] {
  const sources: string[] = [];
  const seen = new Set<string>();
  const addSource = (value: string | null | undefined) => {
    if (!value) return;
    const normalized = normalizeDomainHost(value);
    if (!normalized || seen.has(normalized) || sources.length >= MAX_ANSWER_SOURCES) return;
    seen.add(normalized);
    sources.push(normalized);
  };

  const cleanDomain = normalizeDomainHost(companyDomain);
  if (cleanDomain && DOMAIN_INPUT.test(cleanDomain)) {
    addSource(cleanDomain);
  }
  addSource(extractOffDomainStatusHost(statusPageUrl, cleanDomain));
  for (const officialSource of AUTHORITATIVE_ANSWER_SOURCES) {
    addSource(officialSource);
  }
  return sources.slice(0, MAX_ANSWER_SOURCES);
}

export const researchTask = (title: string, domain: string, sources?: readonly string[]) => {
  const base = `Using only public sources about the company ${title} (${domain}), report factual public signals. Only include items about products/services made by THIS company; exclude similarly named companies. (1) publicly disclosed security breaches/incidents in the last 5 years with dates; (2) whether it has a vulnerability disclosure or bug bounty program, a trust/security page, and certifications like SOC 2 / ISO 27001; (3) public CVEs in its own products from the last 3 years and whether they were patched, with days to fix if known; (4) whether it has a public status page and notable outages in the last 2 years; (5) public engineering release cadence (changelog/release notes frequency); (6) agentic readiness: public API, OpenAPI docs, MCP server, with specific URLs (public_api_url, openapi_url, mcp_server_url) when found. Use null when unknown. Every signal must cite a source URL.`;
  if (sources?.length) {
    return `${base} Use only the listed authoritative sources (${sources.join(", ")}).`;
  }
  return `${base} Use only the company's own site, its status page, and official registries (NVD, GitHub advisories, SEC, CISA, CVE, status pages).`;
};

export function answersBody(task: string, sources?: readonly string[]) {
  const capped = sources ? [...sources].slice(0, MAX_ANSWER_SOURCES) : [];
  return {
    mode: "fast",
    timeoutOpts: { milliseconds: 60000, behavior: "return-partial" },
    task,
    json_format: JSON_FORMAT,
    ...(capped.length ? { controls: { sources: capped } } : {}),
  };
}

type AnswersBody = Record<string, unknown> & {
  controls?: {
    sources?: string[];
  };
};

/** Posts to `/web/answers` and retries once without `controls` only on HTTP 400. */
export async function postAnswers(key: string, body: AnswersBody, timeoutMs: number) {
  const first = await post("/web/answers", key, body, timeoutMs);
  if (first.ok || first.status !== 400 || !body.controls) {
    return first;
  }
  const count = Array.isArray(body.controls.sources) ? body.controls.sources.length : 0;
  console.warn(
    `[web/answers] HTTP 400 with controls.sources (${count} entries); retrying once without controls`,
  );
  const { controls: _omitted, ...fallbackBody } = body;
  return post("/web/answers", key, fallbackBody, timeoutMs);
}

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

export async function runUltraResearch(
  title: string,
  domain: string,
  key: string,
  options: { statusPageUrl?: string | null } = {},
) {
  const sources = buildAnswersSources(domain, options.statusPageUrl);
  const task = `${researchTask(title, domain, sources)} Additionally, verify scope of compliance certifications, locate any official sub-processor list URL, and cite primary engineering/trust sources for deep due diligence.`;
  return postAnswers(
    key,
    {
      mode: "ultra",
      timeoutOpts: { milliseconds: 180_000, behavior: "return-partial" },
      task,
      json_format: DEEP_JSON_FORMAT,
      ...(sources.length ? { controls: { sources } } : {}),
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

export async function runLookup(
  rawInput: string,
  ip: string,
  options: {
    forceFresh?: boolean;
    queueJob?: boolean;
    refreshStale?: boolean;
    refreshBrand?: boolean;
  } = {},
): Promise<LookupResponse> {
  const key = process.env["CONTEXT_DEV_API_KEY"];
  if (!key) return { ok: false, code: "missing_api_key", message: "Backend not configured yet." };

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
    const reports = targetDomain ? await readDomainFeedEvidence(targetDomain) : [];
    const result = presentLookup(saved, reports ?? [], Date.now(), reports !== null);
    if (options.refreshStale && result.pendingBreachAlert) return null;
    return {
      ok: true as const,
      result: { ...result, industry: result.industry ?? null, cached: true },
    };
  };

  // Cache: exact input alias → domain → result
  let cachedDomain: string | null = input.kind === "domain" ? input.value : null;
  if (!cachedDomain) {
    const { data } = await supabaseAdmin
      .from("lookup_aliases")
      .select("domain")
      .eq("input", aliasKey)
      .maybeSingle();
    cachedDomain = data?.domain ? normalizeDomainHost(data.domain) : null;
  }
  const skipLookupCache = Boolean(options.forceFresh || options.refreshBrand);
  if (!skipLookupCache && !cachedDomain && input.kind === "name") {
    const { data } = await supabaseAdmin
      .from("lookups")
      .select("result")
      .ilike("name", input.value.replace(/[%_\\]/g, ""))
      .gte("created_at", freshSince)
      .limit(1)
      .maybeSingle();
    if (data) {
      const saved = data.result as unknown as BoomerResult;
      const cached = await cachedResponse(saved, saved.company?.domain);
      if (cached) return cached;
    }
  }
  if (!skipLookupCache && cachedDomain) {
    const { data } = await supabaseAdmin
      .from("lookups")
      .select("result, created_at")
      .eq("domain", cachedDomain)
      .gte("created_at", freshSince)
      .maybeSingle();
    if (data) {
      const saved = data.result as unknown as BoomerResult;
      const cached = await cachedResponse(saved, cachedDomain);
      if (cached) return cached;
    }
  }

  // Rate limits (fresh visitor lookups only; queue jobs have their own daily cap)
  if (!options.queueJob) {
    const hourAgo = new Date(Date.now() - 3_600_000).toISOString();
    const dayAgo = new Date(Date.now() - 86_400_000).toISOString();
    const [ipCount, dayCount] = await Promise.all([
      supabaseAdmin
        .from("lookup_log")
        .select("id", { count: "exact", head: true })
        .eq("ip", ip)
        .gte("created_at", hourAgo),
      supabaseAdmin
        .from("lookup_log")
        .select("id", { count: "exact", head: true })
        .gte("created_at", dayAgo),
    ]);
    if ((ipCount.count ?? 0) >= PER_IP_HOUR)
      return {
        ok: false,
        code: "rate_limited",
        message: "Easy, chef — 5 fresh lookups per hour. Cached companies still load instantly.",
      };
    if ((dayCount.count ?? 0) >= GLOBAL_DAY)
      return {
        ok: false,
        code: "rate_limited",
        message:
          "We've hit today's research budget. Try again tomorrow — cached results still work.",
      };
    await supabaseAdmin.from("lookup_log").insert({ ip });
  }

  try {
    // 1. Resolve company before launching paid research so canonical name, stock ticker, and cache hits avoid wasted credits.
    let priorLookupResult: Partial<BoomerResult> | null = null;
    let cachedBrand: BrandSnapshot | null = null;
    if (cachedDomain) {
      const { data: existingForBrand } = await supabaseAdmin
        .from("lookups")
        .select("result")
        .eq("domain", cachedDomain)
        .maybeSingle();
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
        const { data: hit } = await supabaseAdmin
          .from("lookups")
          .select("result")
          .eq("domain", domain)
          .gte("created_at", freshSince)
          .maybeSingle();
        if (hit) {
          const rawHit = hit.result as unknown as BoomerResult;
          const cached = await cachedResponse(rawHit, domain);
          if (cached) {
            const saved = {
              ...rawHit,
              industry,
              ...(rawHit.company ? { company: { ...rawHit.company, brandSnapshot } } : {}),
            };
            await supabaseAdmin
              .from("lookups")
              .update({
                result: saved as never,
                ...industryFields,
              })
              .eq("domain", domain);
            return { ok: true, result: { ...cached.result, industry } };
          }
        }
      }
    }

    // 2 + 3 + public official registries + daily hack feeds in parallel
    const now = Date.now();
    const officialPromise = fetchOfficialRecords(domain, now, { ticker });
    const githubPromise = fetchGithubReleases(domain, title, now);
    const agenticPromise = fetchAgenticOfficialRecords(domain, now).catch(() => null);
    const securityOfficialPromise = fetchSecurityOfficialRecords(domain, now).catch(() => null);
    const hibpPromise = findHibpBreachesForDomain(domain, now).catch(() => []);
    const feedHacksPromise = readDomainFeedEvidence(domain, now).catch(() => null);
    const subprocessorBreachesPromise = readSubprocessorBreachesForScoring(domain, now).catch(
      () => [],
    );
    const hygienePromise = fetchHygieneRecords(domain, new Date(now), {
      includeExternalAudits: true,
    }).catch(() => null);
    const discoveryRes = await fetchSiteDiscovery(domain, key, now).catch(() => null);
    if (discoveryRes?.quota) {
      return {
        ok: false,
        code: "provider_quota",
        message: "Our research provider is at its limit. Please try again tomorrow.",
      };
    }
    const discovery = discoveryRes?.discovery ?? null;
    const priorDiscoveryStatusPageUrl =
      typeof priorLookupResult?.discovery?.statusPageUrl === "string"
        ? priorLookupResult.discovery.statusPageUrl
        : null;
    const discoveredStatusPageUrl = discovery?.statusPageUrl ?? priorDiscoveryStatusPageUrl;
    const answersSources = buildAnswersSources(domain, discoveredStatusPageUrl);

    const [answers, news] = await Promise.allSettled([
      postAnswers(
        key,
        answersBody(researchTask(title, domain, answersSources), answersSources),
        85_000,
      ),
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
    ]);
    const providerQuota = [answers, news].some(
      (response) =>
        response.status === "fulfilled" &&
        (response.value.status === 402 || response.value.status === 429),
    );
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
        answers.status === "fulfilled" ? answers.value.status : answers.reason,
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
      /^https?:\/\//i.test(research.deployment.changelog_url)
        ? research.deployment.changelog_url
        : null;
    const changelogUrl = researchChangelogUrl ?? discovery?.changelogUrl ?? null;
    const researchStatusPageUrl =
      typeof research.reliability?.status_page_url === "string" &&
      isUrl(research.reliability.status_page_url)
        ? research.reliability.status_page_url
        : null;
    const statusPageUrl = researchStatusPageUrl ?? discovery?.statusPageUrl ?? null;
    const [
      official,
      changelog,
      github,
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

    const feedHacks = feedRead ?? [];
    const existingDated = (official.cves ?? []).filter(
      (cve) => cve.fixDate && typeof cve.daysToFix === "number",
    ).length;
    const ghAdvisories =
      github?.org && existingDated < 3
        ? await fetchGithubRepoAdvisories(
            github.org,
            (github.activeRepos ?? github.repos.map((repo) => repo.name)).slice(0, 2),
            now,
          ).catch(() => [])
        : [];
    if (ghAdvisories.length) {
      const knownCves = new Set((official.cves ?? []).map((cve) => cve.id));
      official.cves = [
        ...(official.cves ?? []),
        ...ghAdvisories.filter((adv) => !knownCves.has(adv.id)),
      ];
    }

    const datedAfterGh = (official.cves ?? []).filter(
      (cve) => cve.fixDate && typeof cve.daysToFix === "number",
    ).length;
    const advisoryCandidate =
      selectAdvisoryCandidates(
        discovery?.advisoryPageUrls,
        research.security_program?.trust_page_url,
        domain,
      )[0] ?? null;
    const vendorAdv =
      datedAfterGh < 3 && advisoryCandidate
        ? await fetchVendorAdvisories(advisoryCandidate, domain, key, now, {
            existingCves: official.cves ?? [],
            kev: official.kev ?? null,
          })
        : null;
    if (vendorAdv?.quota) {
      return {
        ok: false,
        code: "provider_quota",
        message: "Our research provider is at its limit. Please try again tomorrow.",
      };
    }
    if (vendorAdv?.fixes.length) {
      official.cves = mergeVendorAdvisoryFixes(official.cves ?? [], vendorAdv.fixes);
    }
    const vendorAdvisorySummary = vendorAdv?.summary ?? null;
    if (vendorAdvisorySummary) {
      official.vendorAdvisories = vendorAdvisorySummary;
    }

    const agenticSources = (research.agentic?.sources ?? []).filter(isUrl);
    const hasResearchAgenticUrl = (
      value: boolean | null | undefined,
      explicitUrl: string | null | undefined,
      keywords: string[],
    ) =>
      value === true &&
      (isUrl(explicitUrl) ||
        agenticSources.some((u) => keywords.some((kw) => u.toLowerCase().includes(kw))));
    const researchHasPublicApi = hasResearchAgenticUrl(
      research.agentic?.public_api,
      research.agentic?.public_api_url,
      ["api", "developer", "docs", "graphql", "reference", "sdk"],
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

    const mergedAgentic: AgenticOfficialRecords | null =
      agenticOfficial ||
      github?.agentic ||
      discoveryPublicApiUrl ||
      discoveryOpenApiUrl ||
      discoveryMcpUrl
        ? {
            ...(agenticOfficial ?? {}),
            ...(github?.agentic?.openApiUrl && !agenticOfficial?.openApiUrl
              ? { openApiUrl: github.agentic.openApiUrl, openApiSourceLabel: "GitHub org" }
              : {}),
            ...(github?.agentic?.mcpServerUrl && !agenticOfficial?.mcpServerUrl
              ? { mcpServerUrl: github.agentic.mcpServerUrl, mcpSourceLabel: "GitHub org" }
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
          }
        : null;

    official.changelog = changelog;
    official.github = github;
    official.statusPage = statusPage;
    official.agentic = mergedAgentic;
    official.security = securityOfficial;
    official.subprocessorBreaches = subprocessorBreaches;
    official.hygiene = hygieneOfficial;

    // Merge verified HIBP catalog breaches and stored daily hacks (SEC 8-K / RSS / news) into scoring inputs.
    const existingBreaches = [...(research.breaches ?? [])];
    const seenBreachUrls = new Set(
      existingBreaches
        .map((b) => b?.source)
        .filter((url): url is string => typeof url === "string"),
    );
    for (const h of hibpBreaches) {
      if (seenBreachUrls.has(h.sourceUrl)) continue;
      seenBreachUrls.add(h.sourceUrl);
      existingBreaches.push({
        date: h.breachDate,
        summary: formatHibpHeadline(h),
        source: h.sourceUrl,
      });
    }
    for (const h of feedHacks) {
      if (h.product === "hibp" && !seenBreachUrls.has(h.source_url)) {
        seenBreachUrls.add(h.source_url);
        existingBreaches.push({
          date: extractHibpBreachDate(h.headline) ?? h.published_on,
          summary: h.headline,
          source: h.source_url,
        });
      }
    }
    const mergedResearch: Research = existingBreaches.length
      ? { ...research, breaches: existingBreaches }
      : research;

    const secFromFeed = feedHacks.filter((h) => h.product === "sec_8k");
    if (secFromFeed.length) {
      const existingSec = [...(official.sec ?? [])];
      const seenSecUrls = new Set(existingSec.map((f) => f.sourceUrl));
      for (const h of secFromFeed) {
        if (seenSecUrls.has(h.source_url)) continue;
        seenSecUrls.add(h.source_url);
        existingSec.push({ form: "8-K", filedAt: h.published_on, sourceUrl: h.source_url });
      }
      official.sec = existingSec;
    }

    const mergedArticles = filterNews(Array.isArray(articles) ? articles : [], title);
    const seenNewsUrls = new Set(mergedArticles.map((a) => a.url));
    for (const h of feedHacks) {
      if (h.product === "hibp" || h.product === "sec_8k") continue;
      if (!isUrl(h.source_url) || seenNewsUrls.has(h.source_url)) continue;
      seenNewsUrls.add(h.source_url);
      mergedArticles.push({ title: h.headline, url: h.source_url, published_at: h.published_on });
    }

    const scored = buildScore(mergedResearch, mergedArticles, now, official, title, domain);
    const baseline: BoomerResult = {
      company: { name: title, domain, logo, brandSnapshot },
      industry,
      ...scored,
      researchedAt: new Date(now).toISOString(),
      cached: false,
      methodVersion: BASELINE_METHOD_VERSION,
      ...(discoveryRes?.summary ? { discovery: discoveryRes.summary } : {}),
      ...(vendorAdvisorySummary ? { vendorAdvisories: vendorAdvisorySummary } : {}),
    };

    const { data: existingLookup } = await supabaseAdmin
      .from("lookups")
      .select("score, incomplete, result")
      .eq("domain", domain)
      .maybeSingle();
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
    try {
      const state = await supabaseAdmin
        .from("feed_state")
        .select("last_ingest_at")
        .eq("id", TRIAL_STATE_ID)
        .maybeSingle();
      if (!state.error) recording = trialIsActive(state.data?.last_ingest_at, now);
    } catch {
      console.warn("Scoring trial clock unavailable. Public scoring unaffected.");
    }
    const stored = attachTrial(
      baseline,
      {
        domain,
        now,
        official,
        research: mergedResearch,
        news: mergedArticles,
        verified: hibpBreaches,
        reports: feedHacks,
      },
      prevResult,
      recording,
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

    const savedLookup = await supabaseAdmin.from("lookups").upsert({
      domain,
      result: stored as never,
      created_at: stored.researchedAt,
      name: title,
      logo,
      score: stored.score,
      incomplete: stored.incomplete,
      scored_at: stored.researchedAt,
      ...industryFields,
    });
    if (!savedLookup.error) {
      const restated = Boolean(existingRow && prevMethodVersion !== CURRENT_METHOD_VERSION);
      recordScoreHistoryInBackground(stored, { restated });
      invalidateServerCaches({
        scopes: ["leaderboard", "feed", "fortune500", "cohorts", "supply-chain"],
      });
      invalidateServerCaches({ scopes: ["lookup", "subprocessors"], key: domain });
    }
    return { ok: true, result: presentLookup(stored, feedHacks, now, feedRead !== null) };
  } catch (e) {
    console.error("lookup failed", e);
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
