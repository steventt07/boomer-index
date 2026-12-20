// Pure parser and domain matcher for context.dev company search founding year lookups.
// Browser-safe: no network, no filesystem, no server secrets.
import { ownedRegistrableDomains } from "./company-aliases";
import { registrableDomain } from "./site-discovery";
import { isSafePublicHttpsUrl } from "./status-page";

export const CONTEXT_DEV_COMPANY_SEARCH_URL = "https://api.context.dev/v1/company/search";
export const CONTEXT_DEV_SITE_URL = "https://www.context.dev";

export type FoundingYearRecord = {
  year: number | null;
  matchedDomain: string | null;
  sourceUrl: string;
  checkedAt: string;
  source: "context.dev";
};

function asPlainObject(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

export function normalizeCompanyHost(raw: string | null | undefined): string | null {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim().toLowerCase();
  if (!trimmed) return null;
  let host = trimmed;
  if (trimmed.includes("://")) {
    try {
      host = new URL(trimmed).hostname.toLowerCase();
    } catch {
      return null;
    }
  } else {
    host = host.split(/[/?#]/)[0] ?? "";
    host = host.replace(/:\d+$/, "");
  }
  host = host.replace(/^www\./, "").replace(/\.$/, "");
  if (!host || !host.includes(".") || /\s/.test(host)) return null;
  return host;
}

export function companyDomainMatches(
  candidateDomain: string | null | undefined,
  lookupDomain: string,
  extraAliases?: readonly string[],
): boolean {
  const target = normalizeCompanyHost(lookupDomain);
  const candidate = normalizeCompanyHost(candidateDomain);
  if (!target || !candidate) return false;

  const allowed = new Set<string>([target]);
  const targetReg = registrableDomain(target);
  if (targetReg) allowed.add(targetReg);

  for (const owned of ownedRegistrableDomains(target)) {
    const clean = normalizeCompanyHost(owned);
    if (clean) allowed.add(clean);
  }
  for (const alias of extraAliases ?? []) {
    const clean = normalizeCompanyHost(alias);
    if (!clean) continue;
    allowed.add(clean);
    const aliasReg = registrableDomain(clean);
    if (aliasReg) allowed.add(aliasReg);
  }

  if (candidate === target || allowed.has(candidate)) return true;
  const candidateReg = registrableDomain(candidate);
  return Boolean(candidateReg && allowed.has(candidateReg));
}

export function parseFoundedYearValue(raw: unknown, now = Date.now()): number | null {
  const maxYear = new Date(now).getUTCFullYear();
  let year: number | null = null;
  if (typeof raw === "number") {
    if (Number.isInteger(raw) && Number.isFinite(raw)) year = raw;
  } else if (typeof raw === "string") {
    const trimmed = raw.trim();
    if (/^\d{4}$/.test(trimmed)) {
      year = Number.parseInt(trimmed, 10);
    }
  }
  if (year === null || year < 1600 || year > maxYear) return null;
  return year;
}

export function extractCompanyProfileUrl(
  item: Record<string, unknown>,
  lookupDomain: string,
): string {
  const targetHost = normalizeCompanyHost(lookupDomain);
  const socials = asPlainObject(item["socials"]);
  const candidates: unknown[] = [
    item["profile_url"],
    item["context_url"],
    item["url"],
    socials?.["crunchbase"],
    socials?.["linkedin"],
  ];

  for (const raw of candidates) {
    if (typeof raw !== "string") continue;
    const trimmed = raw.trim();
    if (!trimmed || !isSafePublicHttpsUrl(trimmed)) continue;
    // Skip raw company homepage URLs so the source cites a public profile or context.dev.
    if (raw === item["url"] && targetHost) {
      const host = normalizeCompanyHost(trimmed);
      if (host && companyDomainMatches(host, targetHost)) continue;
    }
    return trimmed;
  }

  return CONTEXT_DEV_SITE_URL;
}

export function parseCompanySearchFoundingYear(
  payload: unknown,
  lookupDomain: string,
  now = Date.now(),
  extraAliases?: readonly string[],
): FoundingYearRecord | null {
  const root = asPlainObject(payload);
  if (!root) return null;
  const items = Array.isArray(root["results"])
    ? root["results"]
    : Array.isArray(root["data"])
      ? root["data"]
      : null;
  if (!items) return null;

  for (const entry of items) {
    const item = asPlainObject(entry);
    if (!item) continue;
    const rawDomain =
      typeof item["domain"] === "string" && item["domain"].trim()
        ? item["domain"]
        : typeof item["website"] === "string"
          ? item["website"]
          : null;
    if (!companyDomainMatches(rawDomain, lookupDomain, extraAliases)) continue;

    const year = parseFoundedYearValue(item["founded_year"], now);
    if (year === null) return null;

    return {
      year,
      matchedDomain: normalizeCompanyHost(rawDomain),
      sourceUrl: extractCompanyProfileUrl(item, lookupDomain),
      checkedAt: new Date(now).toISOString(),
      source: "context.dev",
    };
  }

  return null;
}

export function readCachedFoundingYear(
  prior: { foundingYear?: FoundingYearRecord | null } | null | undefined,
  lookupDomain: string,
  now = Date.now(),
): FoundingYearRecord | null {
  const rec = prior?.foundingYear;
  if (!rec || rec.source !== "context.dev") return null;
  const year = parseFoundedYearValue(rec.year, now);
  if (year === null) return null;
  if (!companyDomainMatches(rec.matchedDomain ?? lookupDomain, lookupDomain)) return null;
  if (!isSafePublicHttpsUrl(rec.sourceUrl)) return null;
  return { ...rec, year };
}
