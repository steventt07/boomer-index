// Explicit, verified company alias map (alternate owned domains, GitHub orgs, package scopes).
// Pure and browser-safe: no network, no I/O.
import { registrableDomain } from "./site-discovery";

export type CompanyAlias = {
  alternateDomains?: readonly string[];
  githubOrgs?: readonly string[];
  packageScopes?: readonly string[];
};

export const COMPANY_ALIASES: Readonly<Record<string, CompanyAlias>> = {
  "anthropic.com": {
    alternateDomains: ["claude.com", "claude.ai"],
    githubOrgs: ["anthropics"],
    packageScopes: ["anthropic-ai"],
  },
  "slack.com": {
    alternateDomains: ["slack.dev"],
    githubOrgs: ["slackapi"],
    packageScopes: ["slack"],
  },
  "x.ai": {
    alternateDomains: ["grok.com"],
    githubOrgs: ["xai-org"],
    packageScopes: ["xai-sdk"],
  },
  "cohere.com": {
    githubOrgs: ["cohere-ai"],
    packageScopes: ["cohere-ai"],
  },
  "deepseek.com": {
    githubOrgs: ["deepseek-ai"],
  },
  "deepmind.google": {
    alternateDomains: ["deepmind.com"],
    githubOrgs: ["google-deepmind"],
  },
  "segment.com": {
    githubOrgs: ["segmentio"],
  },
  "abc.xyz": {
    githubOrgs: ["google"],
  },
  "datadoghq.com": {
    githubOrgs: ["DataDog"],
  },
  "thekrogerco.com": {
    githubOrgs: ["kroger"],
  },
  "delltechnologies.com": {
    githubOrgs: ["dell"],
  },
  "thewaltdisneycompany.com": {
    githubOrgs: ["disney"],
  },
};

function normalizeHost(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/^www\./, "")
    .replace(/\.$/, "");
}

/** Returns verified alias entry for a company domain, checking exact domain then registrable domain. */
export function getCompanyAlias(domain: string): CompanyAlias | null {
  const normalized = normalizeHost(domain);
  if (!normalized) return null;
  if (Object.hasOwn(COMPANY_ALIASES, normalized)) {
    return COMPANY_ALIASES[normalized] ?? null;
  }
  const root = registrableDomain(normalized);
  if (root && Object.hasOwn(COMPANY_ALIASES, root)) {
    return COMPANY_ALIASES[root] ?? null;
  }
  return null;
}

/** Returns deduplicated lowercase owned registrable domains: primary domain followed by verified alternates. */
export function ownedRegistrableDomains(companyDomain: string): string[] {
  const normalized = normalizeHost(companyDomain);
  const root = registrableDomain(normalized);
  if (!root) return [];
  const alias = getCompanyAlias(normalized);
  const out: string[] = [root];
  const seen = new Set<string>(out);
  for (const alt of alias?.alternateDomains ?? []) {
    const cleanAlt = registrableDomain(normalizeHost(alt));
    if (!cleanAlt || seen.has(cleanAlt)) continue;
    seen.add(cleanAlt);
    out.push(cleanAlt);
  }
  return out;
}

/** True iff `hostOrDomain` equals an owned registrable domain or is a subdomain of one. */
export function isOwnedCompanyHost(hostOrDomain: string, companyDomain: string): boolean {
  const host = normalizeHost(hostOrDomain);
  if (!host) return false;
  return ownedRegistrableDomains(companyDomain).some(
    (owned) => host === owned || host.endsWith(`.${owned}`),
  );
}

/** Returns verified GitHub org slugs for a company domain. */
export function companyGithubOrgs(companyDomain: string): string[] {
  const alias = getCompanyAlias(companyDomain);
  return alias?.githubOrgs ? [...alias.githubOrgs] : [];
}

/** Returns lowercase verified npm scopes / unscoped package names for a company domain. */
export function companyPackageScopes(companyDomain: string): string[] {
  const alias = getCompanyAlias(companyDomain);
  return (alias?.packageScopes ?? []).map((s) => s.trim().toLowerCase()).filter(Boolean);
}
