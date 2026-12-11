import { isIncidentSubject } from "./incidents";
export type PublicFeedRow = {
  companyName: string;
  domain: string | null;
  logo: string | null;
  headline: string;
  cveId: string | null;
  date: string;
  sourceUrl: string;
  moreCount: number;
  score: number | null;
  industry: string | null;
  kind?: "hack" | "cve";
  sourceLabel?: string;
  rescorePending?: boolean;
};

export type PublicFeedData = {
  items: PublicFeedRow[];
  industries: string[];
  lastUpdatedAt?: string | null;
  stats?: { hacksLast7d: number; hacksLast90d: number; cvesLast90d: number };
};

export type StoredFeedItem = {
  company_name: string;
  domain: string | null;
  headline: string;
  cve_id: string | null;
  product?: string | null;
  source?: string;
  published_on: string;
  source_url: string;
};

export type VendorResolution = {
  companyName: string;
  domain: string | null;
  skipped: boolean;
};

const SKIPPED_VENDORS = new Set(
  [
    "Linux",
    "Apache",
    "PHP Group",
    "WordPress",
    "Drupal",
    "OSGeo",
    "ISC",
    "OpenBSD",
    "ProFTPD",
    "UnrealIRCd",
    "Project MONAI",
    "TYPO3",
    "Idunno",
    "GPUStack",
  ].map((name) => name.toLowerCase()),
);

// Exact vendor names only: an unknown name is never guessed into a domain.
export const VENDOR_DOMAINS: Record<string, string> = {
  acronis: "acronis.com",
  adobe: "adobe.com",
  ahsay: "ahsay.com",
  apple: "apple.com",
  arista: "arista.com",
  atlassian: "atlassian.com",
  "barracuda networks": "barracuda.com",
  berriai: "berri.ai",
  beyondtrust: "beyondtrust.com",
  broadcom: "broadcom.com",
  "check point": "checkpoint.com",
  cisco: "cisco.com",
  citrix: "citrix.com",
  collabora: "collabora.com",
  connectwise: "connectwise.com",
  danfoss: "danfoss.com",
  f5: "f5.com",
  fortinet: "fortinet.com",
  gitlab: "gitlab.com",
  google: "google.com",
  "hewlett packard enterprise (hpe)": "hpe.com",
  ibm: "ibm.com",
  ivanti: "ivanti.com",
  jetbrains: "jetbrains.com",
  jfrog: "jfrog.com",
  microsoft: "microsoft.com",
  mikrotik: "mikrotik.com",
  mitel: "mitel.com",
  "n-able": "n-able.com",
  onlyoffice: "onlyoffice.com",
  optimizely: "optimizely.com",
  "palo alto networks": "paloaltonetworks.com",
  perforce: "perforce.com",
  plex: "plex.tv",
  sap: "sap.com",
  siemens: "siemens.com",
  signalwire: "signalwire.com",
  sonicwall: "sonicwall.com",
  synology: "synology.com",
  vates: "vates.fr",
  wso2: "wso2.com",
  "zammad gmbh": "zammad.com",
  zyxel: "zyxel.com",
};

export const NEWS_ALIASES: Record<string, string> = {
  hpe: "Hewlett Packard Enterprise (HPE)",
  barracuda: "Barracuda Networks",
  zammad: "Zammad GmbH",
};

const SECURITY_NEWS_WORDS =
  /\b(breach(?:ed|es)?|hack(?:ed|ing|s)?|leak(?:ed|s)?|ransomware|compromis(?:e|ed|es)|stolen|exposed|cyberattack(?:s)?|vulnerabilit(?:y|ies))\b/i;

export function resolveVendor(vendor: string): VendorResolution {
  const companyName = vendor.trim();
  const key = companyName.toLowerCase();
  const skipped =
    SKIPPED_VENDORS.has(key) || /\bfoundation\b|\bkernel\b|^project\s/i.test(companyName);
  return { companyName, domain: skipped ? null : (VENDOR_DOMAINS[key] ?? null), skipped };
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function titleNames(title: string, name: string): boolean {
  return new RegExp(`(^|[^a-z0-9])${escapeRegExp(name)}($|[^a-z0-9])`, "i").test(title);
}

export function resolveNewsCompany(
  title: string,
  recentVendors: string[],
): VendorResolution | null {
  if (!SECURITY_NEWS_WORDS.test(title)) return null;
  const candidates = new Map<string, string>();
  for (const vendor of recentVendors) candidates.set(vendor.toLowerCase(), vendor);
  for (const key of Object.keys(VENDOR_DOMAINS)) candidates.set(key, key);
  for (const [alias, vendor] of Object.entries(NEWS_ALIASES)) candidates.set(alias, vendor);

  const match = [...candidates.entries()]
    .sort((a, b) => b[0].length - a[0].length)
    .find(([alias]) => titleNames(title, alias) && isIncidentSubject(title, alias));
  if (!match) return null;
  const resolution = resolveVendor(match[1]);
  return resolution.skipped ? null : resolution;
}

export const AUTO_SCORE_MAX = 1000;

export function autoScoreDailyCap(raw: string | undefined): number {
  // Hard max: the env value can only lower the cap, never raise it above 1000.
  if (raw === undefined || raw.trim() === "") return AUTO_SCORE_MAX;
  const value = Number(raw);
  return Number.isInteger(value) && value >= 0 ? Math.min(AUTO_SCORE_MAX, value) : AUTO_SCORE_MAX;
}

export const SCORE_DRAIN_WORKERS_DEFAULT = 4;
export const SCORE_DRAIN_WORKERS_MIN = 1;
export const SCORE_DRAIN_WORKERS_MAX = 8;

export function scoreDrainWorkers(raw: string | undefined): number {
  if (raw === undefined || raw.trim() === "") return SCORE_DRAIN_WORKERS_DEFAULT;
  const value = Number(raw.trim());
  if (!Number.isInteger(value)) return SCORE_DRAIN_WORKERS_DEFAULT;
  return Math.max(SCORE_DRAIN_WORKERS_MIN, Math.min(SCORE_DRAIN_WORKERS_MAX, value));
}

export const SCORE_DRAIN_BUDGET_DEFAULT_MS = 120_000;
export const SCORE_DRAIN_BUDGET_MIN_MS = 30_000;
export const SCORE_DRAIN_BUDGET_MAX_MS = 130_000;

export function scoreDrainBudgetMs(raw: string | undefined): number {
  if (raw === undefined || raw.trim() === "") return SCORE_DRAIN_BUDGET_DEFAULT_MS;
  const value = Number(raw.trim());
  if (!Number.isInteger(value)) return SCORE_DRAIN_BUDGET_DEFAULT_MS;
  return Math.max(SCORE_DRAIN_BUDGET_MIN_MS, Math.min(SCORE_DRAIN_BUDGET_MAX_MS, value));
}

export const SCORE_DRAIN_MIN_ESTIMATE_MS = 30_000;
export const SCORE_DRAIN_ESTIMATE_MULTIPLIER = 1.25;

export function estimateNextLookupMs(longestObservedMs: number): number {
  const observed =
    Number.isFinite(longestObservedMs) && longestObservedMs > 0 ? longestObservedMs : 0;
  return Math.max(SCORE_DRAIN_MIN_ESTIMATE_MS, observed * SCORE_DRAIN_ESTIMATE_MULTIPLIER);
}

export const MAX_ATTEMPTS = 3;

export function maxAttemptsReached(attempts: number): boolean {
  return attempts >= MAX_ATTEMPTS;
}

export function dedupeFeedItems<T extends StoredFeedItem>(
  items: T[],
): Array<T & { moreCount: number }> {
  const groups = new Map<string, T[]>();
  for (const item of items) {
    const key = item.domain ?? `name:${item.company_name.trim().toLowerCase()}`;
    const group = groups.get(key) ?? [];
    group.push(item);
    groups.set(key, group);
  }
  return [...groups.values()]
    .map((group) => {
      const sorted = [...group].sort((a, b) => b.published_on.localeCompare(a.published_on));
      return { ...sorted[0]!, moreCount: sorted.length - 1 };
    })
    .sort((a, b) => b.published_on.localeCompare(a.published_on));
}
