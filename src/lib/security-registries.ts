// Pure parsers for verified public security-program registries: Disclose.io & FedRAMP Marketplace.
// Browser-safe: no network, no I/O. Conservative host/email attribution only.

export type DiscloseEntry = {
  policyUrl: string;
  offersBounty: boolean;
  safeHarbor: "full" | "partial" | null;
};

export type FedrampImpact = "High" | "Moderate" | "Low" | "LI-SaaS";
export type FedrampEntry = {
  productCount: number;
  highestImpact: FedrampImpact | null;
  sourceUrl: string;
};

const DOMAIN_RE = /^(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,}$/;

const GENERIC_OR_PLATFORM_HOSTS = new Set([
  "hackerone.com",
  "bugcrowd.com",
  "intigriti.com",
  "yeswehack.com",
  "openbugbounty.org",
  "huntr.dev",
  "immunefi.com",
  "federacy.com",
  "cobalt.io",
  "synack.com",
  "github.com",
  "gitlab.com",
  "atlassian.net",
  "zendesk.com",
  "notion.site",
  "gmail.com",
  "googlemail.com",
  "outlook.com",
  "hotmail.com",
  "yahoo.com",
  "protonmail.com",
  "proton.me",
  "icloud.com",
]);

function isPlatformOrGeneric(host: string): boolean {
  if (GENERIC_OR_PLATFORM_HOSTS.has(host)) return true;
  for (const blocked of GENERIC_OR_PLATFORM_HOSTS) {
    if (host.endsWith(`.${blocked}`)) return true;
  }
  return false;
}

export function domainKeysFromHost(rawHost: string): string[] {
  const host = rawHost
    .trim()
    .toLowerCase()
    .replace(/^www\./, "")
    .replace(/\.$/, "");
  if (!DOMAIN_RE.test(host) || isPlatformOrGeneric(host)) return [];
  const keys = [host];
  const labels = host.split(".");
  if (
    labels.length >= 3 &&
    labels[labels.length - 1]!.length >= 2 &&
    labels[labels.length - 2]!.length > 2
  ) {
    const parent = labels.slice(1).join(".");
    if (!isPlatformOrGeneric(parent)) keys.push(parent);
  }
  return keys;
}

function safeHttps(value: unknown): URL | null {
  if (typeof value !== "string" || !value.trim()) return null;
  try {
    const parsed = new URL(value.trim());
    return parsed.protocol === "https:" && !parsed.username && !parsed.password ? parsed : null;
  } catch {
    return null;
  }
}

function safeHttpOrHttps(value: unknown): URL | null {
  if (typeof value !== "string" || !value.trim()) return null;
  try {
    const parsed = new URL(value.trim());
    return (parsed.protocol === "https:" || parsed.protocol === "http:") &&
      !parsed.username &&
      !parsed.password
      ? parsed
      : null;
  } catch {
    return null;
  }
}

function emailHost(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim().toLowerCase();
  const at = trimmed.lastIndexOf("@");
  if (at <= 0 || /\s/.test(trimmed)) return null;
  return trimmed.slice(at + 1);
}

function harborRank(harbor: "full" | "partial" | null): number {
  if (harbor === "full") return 2;
  if (harbor === "partial") return 1;
  return 0;
}

export function parseDiscloseIo(json: unknown): Map<string, DiscloseEntry> {
  const ranked = new Map<string, { exact: boolean; entry: DiscloseEntry }>();
  if (!Array.isArray(json)) return new Map();

  for (const raw of json) {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) continue;
    const row = raw as Record<string, unknown>;
    if (
      String(row["policy_url_status"] ?? "")
        .trim()
        .toLowerCase() === "dead"
    )
      continue;

    const policyUrlObj = safeHttps(row["policy_url"]);
    if (!policyUrlObj) continue;

    const candidateHosts: string[] = [policyUrlObj.hostname];
    const secTxtObj = safeHttps(row["securitytxt_url"]);
    if (secTxtObj) candidateHosts.push(secTxtObj.hostname);
    const contactDomain = emailHost(row["contact_email"]);
    if (contactDomain) candidateHosts.push(contactDomain);

    const offersBounty =
      String(row["offers_bounty"] ?? "")
        .trim()
        .toLowerCase() === "yes";
    const harborRaw = String(row["safe_harbor"] ?? "")
      .trim()
      .toLowerCase();
    const safeHarbor: DiscloseEntry["safeHarbor"] =
      harborRaw === "full" ? "full" : harborRaw === "partial" ? "partial" : null;
    const entry: DiscloseEntry = { policyUrl: policyUrlObj.href, offersBounty, safeHarbor };

    for (const rawHost of candidateHosts) {
      const keys = domainKeysFromHost(rawHost);
      for (let i = 0; i < keys.length; i += 1) {
        const key = keys[i]!;
        const exact = i === 0;
        const current = ranked.get(key);
        if (!current) {
          ranked.set(key, { exact, entry });
          continue;
        }
        const betterMatch =
          (exact && !current.exact) ||
          (exact === current.exact &&
            ((entry.offersBounty && !current.entry.offersBounty) ||
              (entry.offersBounty === current.entry.offersBounty &&
                harborRank(entry.safeHarbor) > harborRank(current.entry.safeHarbor))));
        if (betterMatch) ranked.set(key, { exact, entry });
      }
    }
  }

  const out = new Map<string, DiscloseEntry>();
  for (const [key, { entry }] of ranked) out.set(key, entry);
  return out;
}

const IMPACT_RANK: Record<FedrampImpact, number> = {
  High: 4,
  Moderate: 3,
  Low: 2,
  "LI-SaaS": 1,
};

function parseImpact(value: unknown): FedrampImpact | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (trimmed === "High" || trimmed === "Moderate" || trimmed === "Low" || trimmed === "LI-SaaS")
    return trimmed;
  return null;
}

export function parseFedrampMarketplace(json: unknown): Map<string, FedrampEntry> {
  const agg = new Map<
    string,
    { ids: Set<string>; bestRank: number; highestImpact: FedrampImpact | null; bestId: string }
  >();
  if (!json || typeof json !== "object" || Array.isArray(json)) return new Map();
  const data = (json as Record<string, unknown>)["data"];
  if (!data || typeof data !== "object" || Array.isArray(data)) return new Map();
  const products = (data as Record<string, unknown>)["Products"];
  if (!Array.isArray(products)) return new Map();

  for (const raw of products) {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) continue;
    const row = raw as Record<string, unknown>;
    if (row["status"] !== "FedRAMP Authorized") continue;
    const id = typeof row["id"] === "string" ? row["id"].trim() : "";
    if (!id) continue;

    const rawHosts: string[] = [];
    const website = safeHttpOrHttps(row["website"]);
    if (website) rawHosts.push(website.hostname);
    const secDomain = emailHost(row["security_email"]);
    if (secDomain) rawHosts.push(secDomain);

    const keys = new Set<string>();
    for (const h of rawHosts) {
      for (const k of domainKeysFromHost(h)) keys.add(k);
    }
    if (!keys.size) continue;

    const impact = parseImpact(row["impact_level"]);
    const rank = impact ? IMPACT_RANK[impact] : 0;

    for (const key of keys) {
      const existing = agg.get(key);
      if (!existing) {
        agg.set(key, { ids: new Set([id]), bestRank: rank, highestImpact: impact, bestId: id });
        continue;
      }
      existing.ids.add(id);
      if (rank > existing.bestRank) {
        existing.bestRank = rank;
        existing.highestImpact = impact;
        existing.bestId = id;
      }
    }
  }

  const out = new Map<string, FedrampEntry>();
  for (const [key, item] of agg) {
    out.set(key, {
      productCount: item.ids.size,
      highestImpact: item.highestImpact,
      sourceUrl: `https://marketplace.fedramp.gov/products/${encodeURIComponent(item.bestId)}`,
    });
  }
  return out;
}
