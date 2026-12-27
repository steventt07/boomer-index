// Deterministic Boomer Index scoring. Pure: no network, no I/O.
import { isOfficialSdkOrCliUrl } from "./agentic-registries";
import {
  classifyIncident,
  groupIncidents,
  isIncidentSubject,
  type IncidentItem,
} from "./incidents";
import { canonicalSourceUrl, dedupeSourceUrls } from "./canonical-url";
import type { FoundingYearRecord } from "./company-founding";
export type { FoundingYearRecord };
import { csafSummaryText, type CsafSummary } from "./csaf";
import type { PendingBreachAlert } from "./daily-hacks";
import type { HygieneOfficialRecords } from "./hygiene";
import { isForumOrCommunityUrl, type SiteDiscoverySummary } from "./site-discovery";
import { parseStrictDay, strictDayToUtcMs } from "./strict-date";
import { safePublicUrl } from "./plain-url";
import {
  isAcceptedVulnSourceUrl,
  isCveRegistryUrl,
  isVendorAdvisoryHost,
  isVendorAdvisoryLabel,
} from "./signal-tags";
export { isAcceptedVulnSourceUrl };
import {
  isNamedCompany,
  SUBPROCESSOR_MAX_POINTS,
  type SubprocessorBreachSignal,
} from "./subprocessors";
import type { VendorAdvisorySummary } from "./vendor-advisories";
export type Signal = {
  aiEvidence?: "model" | "product" | "deployment";
  text: string;
  sourceUrl: string;
  sourceLabel?: string;
  evidenceUrl?: string;
  evidenceLabel?: string;
  moreSources?: string[];
};
export type MetricKey =
  | "aiNative"
  | "toolTiers"
  | "security"
  | "rateOfChange"
  | "hygiene"
  | "agentic"
  | "deployment"
  | "vulnerabilities"
  | "reliability";
export type AgenticCheckKey =
  "publicApi" | "openApi" | "mcp" | "llmsTxt" | "sdkOrCli" | "isAgentic";
export type AgenticCheckStatus = "found" | "not_found" | "unknown";
export type AgenticCheckRecord = {
  status: AgenticCheckStatus;
  checkedUrl: string | null;
  sourceLabel?: string;
  note?: string;
};
export type AgenticChecks = Record<AgenticCheckKey, AgenticCheckRecord>;
export type MetricBreakdownItem = {
  label: string;
  points: number;
  maxPoints: number;
  summary: string;
  status?: AgenticCheckStatus;
  sourceUrl?: string;
};
export type KevSummary = {
  total: number;
  recent: number;
  overdue: number;
  overdueDated: number;
  overdueUndated: number;
  dated: number;
  undated: number;
  remediatedBeforeDue: number;
  vendor?: string;
};
export type RemediationEvidence = {
  mode: "limited-lag" | "status-only" | "insufficient";
  sample: number;
  dated: number;
  open: number;
  fixedWithoutDate: number;
  medianDays: number | null;
  // Absolute share of the total. Sparse samples never inherit missing metric weights.
  limitedWeight?: number;
};
export type AiNativeEvidence = {
  domain: string;
  reviewedOn: string;
  neutral?: { reason: string; sources: string[] };
  model?: {
    name: string;
    developer: string;
    date: string;
    below: number;
    tied: number;
    total: number;
    source: string;
  };
  product?: {
    role: string;
    work: number;
    technology: number;
    outcome: number;
    note: string;
    sources: string[];
  };
  deployment?: { name: string; check: (string | null)[]; note: string; sources: string[] };
};

export type Metric = {
  // Separate from scoring signals so a neutral review cannot raise confidence.
  neutralAiReview?: { reviewedOn: string; sources: string[] };
  aiNative?: {
    reviewedOn: string;
    modelCredit: number | null;
    productCredit: number | null;
    deploymentChecks: number;
    credit: number;
  };
  key: MetricKey;
  name: string;
  baseWeight: number;
  usedWeight: number;
  score: number | null;
  noData: boolean;
  explanation: string;
  signals: Signal[];
  breakdown?: MetricBreakdownItem[];
  breachFloor?: boolean;
  rawScore?: number;
  kevSummary?: KevSummary;
  remediation?: RemediationEvidence;
  agenticChecks?: AgenticChecks;
};
export type BrandSnapshotJson =
  | string
  | number
  | boolean
  | null
  | { [key: string]: BrandSnapshotJson | undefined }
  | BrandSnapshotJson[];
export type BrandSnapshot = {
  title: string;
  domain: string;
  logo: string | null;
  industryRaw: BrandSnapshotJson;
  ticker: string | null;
  fetchedAt: string;
};
export type GithubEvidenceSnapshot = {
  org: string;
  activeRepos: string[];
  repos: GithubReleaseRepo[];
  dates: string[];
  agentic?: { openApiUrl?: string; mcpServerUrl?: string; sdkOrCliUrl?: string };
  fetchedAt: string;
  reused?: boolean;
};
export type OutageEvidenceSnapshot = {
  date: string;
  summary: string;
  source: string;
};
export type EvidenceSnapshots = {
  github?: GithubEvidenceSnapshot;
  outages?: OutageEvidenceSnapshot[];
};
export type BoomerResult = {
  company: {
    name: string;
    domain: string;
    logo: string | null;
    brandSnapshot?: BrandSnapshot;
  };
  industry: string | null;
  score: number | null;
  rawScore?: number | null;
  // Presentation metadata. Saved raw scores never change when a read fails.
  scoreBasis?: "percentile" | "legacy" | "singleton" | "unavailable" | "incomplete";
  feedUnavailable?: boolean;
  rankPool?: {
    asOf?: string;
    size: number;
    methodVersion: string;
    /** Global place among distinct displayed percentiles, available only for ranked reports. */
    rank?: number;
    companiesAtRank?: number;
    totalRanks?: number;
  };
  foundingYear?: FoundingYearRecord | null;
  incomplete: boolean;
  metrics: Metric[];
  missingMetrics: string[];
  researchedAt: string;
  /** A methodology-only replay leaves the operational research clock untouched. */
  rescoredAt?: string;
  cached: boolean;
  methodVersion?: string;
  /** Kept only for callers that explicitly request the legacy five-year policy. */
  legacyIncidentFlag?: boolean;
  annualControl?: {
    issuer: string;
    cik: number;
    filedOn: string;
    reviewedOn: string;
    url: string;
    control: string;
  };
  confirmedIncident?: boolean;
  autoCookedReason?: string;
  pendingBreachAlert?: PendingBreachAlert;
  /** Content revisions are persisted for queue decisions and stripped on public reads. */
  reportRevisions?: string[];
  incidentWatch?: import("./incident-watch").Watch;
  discovery?: SiteDiscoverySummary;
  vendorAdvisories?: VendorAdvisorySummary;
  evidenceSnapshots?: EvidenceSnapshots;
};

type Nullable<T> = T | null | undefined;
export type Research = {
  breaches?: Nullable<
    Array<{ date?: Nullable<string>; summary?: Nullable<string>; source?: Nullable<string> }>
  >;
  security_program?: Nullable<{
    bug_bounty_or_vdp?: Nullable<boolean>;
    trust_page_url?: Nullable<string>;
    certifications?: Nullable<Array<Nullable<string>>>;
    sources?: Nullable<Array<Nullable<string>>>;
  }>;
  vulnerabilities?: Nullable<
    Array<{
      id?: Nullable<string>;
      summary?: Nullable<string>;
      patched?: Nullable<boolean>;
      days_to_fix?: Nullable<number>;
      source?: Nullable<string>;
    }>
  >;
  reliability?: Nullable<{
    status_page_url?: Nullable<string>;
    notable_outages?: Nullable<
      Array<{ date?: Nullable<string>; summary?: Nullable<string>; source?: Nullable<string> }>
    >;
  }>;
  deployment?: Nullable<{
    changelog_url?: Nullable<string>;
    release_cadence?: Nullable<string>;
    source?: Nullable<string>;
  }>;
  agentic?: Nullable<{
    public_api?: Nullable<boolean>;
    public_api_url?: Nullable<string>;
    openapi_docs?: Nullable<boolean>;
    openapi_url?: Nullable<string>;
    mcp_server?: Nullable<boolean>;
    mcp_server_url?: Nullable<string>;
    sdk_or_cli?: Nullable<boolean>;
    sdk_or_cli_url?: Nullable<string>;
    notes?: Nullable<string>;
    sources?: Nullable<Array<Nullable<string>>>;
  }>;
};
export type NvdCve = { id: string; published: string; patchListed: boolean; sourceUrl: string };
export type NvdRecords = { total: number; cves: NvdCve[]; windowDays: number };
export type KevCve = { id: string; dateAdded: string; dueDate?: string };
export type KevRecords = {
  vendor: string;
  total: number;
  recent: number;
  overdue?: number;
  cves: KevCve[];
  windowDays: number;
};
export type CveFixSource =
  | "timeline"
  | "github-commit"
  | "github-pr"
  | "github-release"
  | "advisory-date"
  | "csaf-advisory"
  | "vendor-advisory"
  | "osv-fix"
  | "ghsa-advisory";
export type CveOfficialRecord = {
  id: string;
  published: string;
  sourceUrl: string;
  kev: boolean;
  // v10 requires explicit vendor-release evidence independently of the v9 proxy date.
  releaseOn?: string;
  openOn?: string;
  // An explicit fixed version in the CNA record or verified repository advisory.
  // Never use the publication date of that record as a release date.
  fixedVersionSource?: string;
  fixDate: string | null;
  daysToFix: number | null;
  fixSource: CveFixSource | null;
  fixSourceUrl: string | null;
  epss?: number;
};
export type SecIncidentFiling = { form: string; filedAt: string; sourceUrl: string };
export type SecurityOfficialRecords = {
  vdp?: { policyUrl: string; offersBounty: boolean; safeHarbor: "full" | "partial" | null } | null;
  fedramp?: { productCount: number; highestImpact: string | null; sourceUrl: string } | null;
};
// Official records: null/undefined = not checked or unavailable (never treated as evidence).
export type ChangelogPage = {
  url: string;
  markdown: string;
  feedUrl?: string;
  feedDates?: string[];
};
export type GithubReleaseRepo = {
  name: string;
  url: string;
  releaseCount: number;
  latest: string;
  dates?: string[];
};
export type GithubReleaseRecords = {
  org: string;
  orgUrl: string;
  repos: GithubReleaseRepo[];
  dates: string[];
  windowDays: number;
  activeRepos?: string[];
  agentic?: { mcpServerUrl?: string; openApiUrl?: string; sdkOrCliUrl?: string };
  asOfDate?: string;
};
export type StatusPageOutage = {
  date: string;
  summary: string;
  sourceUrl: string;
  severity?: "major" | "minor";
};
export type StatusPageRecords = {
  statusPageUrl: string;
  feedUrl: string;
  outages: StatusPageOutage[];
};
export type AgenticOfficialRecords = {
  publicApiUrl?: string;
  publicApiSourceLabel?: string;
  openApiUrl?: string;
  openApiSourceLabel?: string;
  mcpServerUrl?: string;
  mcpServerName?: string;
  mcpSourceLabel?: string;
  llmsTxtUrl?: string;
  llmsTxtSourceLabel?: string;
  sdkOrCliUrl?: string;
  sdkOrCliSourceLabel?: string;
  isAgentic?: {
    score: number;
    scoreLabel: string;
    reportUrl: string;
    scannedAt: string | null;
    scannedHost?: string;
  };
  manufactMcp?: {
    name: string;
    slug: string;
    serverUrl: string;
    catalogUrl: string;
    score: number | null;
    curated: boolean;
  };
  checks?: Partial<AgenticChecks>;
};
export type OfficialRecords = {
  nvd?: NvdRecords | null;
  sec?: SecIncidentFiling[] | null;
  security?: SecurityOfficialRecords | null;
  changelog?: ChangelogPage | null;
  github?: GithubReleaseRecords | null;
  kev?: KevRecords | null;
  cves?: CveOfficialRecord[] | null;
  csaf?: CsafSummary | null;
  vendorAdvisories?: VendorAdvisorySummary | null;
  statusPage?: StatusPageRecords | null;
  agentic?: AgenticOfficialRecords | null;
  subprocessorBreaches?: SubprocessorBreachSignal[] | null;
  hygiene?: HygieneOfficialRecords | null;
  aiNative?: AiNativeEvidence | undefined;
  foundingYear?: FoundingYearRecord | null;
};
export type NewsArticle = {
  title: string;
  url: string;
  published_at?: Nullable<string>;
  source?: Nullable<{ domain?: Nullable<string> }>;
};

// The operating subtotal has a fixed denominator. Only the observed share
// of each metric is credited. Unknown portions stay at the neutral midpoint.
export const OPERATING_WEIGHTS = {
  security: 40,
  hygiene: 15,
  vulnerabilities: 10,
  deployment: 10,
  reliability: 10,
  agentic: 10,
  rateOfChange: 5,
} as const;
// Apply the split once, after rounding the operating subtotal. The same split
// drives the weights reported on scorecards and in the evidence breakdown.
export const AI_NATIVE_WEIGHT = 60;
export const OPERATIONS_WEIGHT = 100 - AI_NATIVE_WEIGHT;
export const WEIGHTS = {
  ...(Object.fromEntries(
    Object.entries(OPERATING_WEIGHTS).map(([key, weight]) => [
      key,
      (weight * OPERATIONS_WEIGHT) / 100,
    ]),
  ) as Record<keyof typeof OPERATING_WEIGHTS, number>),
  aiNative: AI_NATIVE_WEIGHT,
};
// Preserve the pre-v11 absolute caps in the operating subtotal for sparse samples.
export const LIMITED_FIX_BASIS = 5.6;
export const AGENTIC_CHECKLIST_POINTS = {
  publicApi: 25,
  openApi: 15,
  mcp: 35,
  llmsTxt: 10,
  sdkOrCli: 15,
} as const;
const NAMES: Record<MetricKey, string> = {
  toolTiers: "Tool tiers",
  aiNative: "AI-native work",
  security: "Security posture",
  rateOfChange: "Rate of change",
  hygiene: "Email & web hygiene",
  agentic: "Agentic readiness",
  deployment: "Time to deployment",
  vulnerabilities: "Vulnerabilities fixed",
  reliability: "Reliability",
};
const BREACH_WORDS = [
  "breach",
  "hack",
  "hacked",
  "leak",
  "ransomware",
  "compromise",
  "stolen",
  "exposed",
  "cyberattack",
];
const NON_BREACH_SUMMARY =
  /^\s*(?:no\s+(?:publicly\s+)?(?:disclosed|known|reported|confirmed|major|significant|recorded|recent|notable|verified|evidence\s+of(?:\s+any)?)\s+(?:security\s+|data\s+|cyber(?:security)?\s+)?(?:breach(?:es)?|incident(?:s)?|hack(?:s)?|cyberattack(?:s)?|compromise(?:s)?|leak(?:s)?)|none(?:\s+(?:found|reported|disclosed|known))?\.?$|n\/a\.?$)/i;
const DAY = 86_400_000;

export const FULLY_COOKED_FLOOR = 81;
export const BREACH_AUTO_COOKED_REASON =
  "Confirmed security breach or hack in the last 5 years — automatically scored Fully cooked (81–100).";

export const isUrl = (s: unknown): s is string =>
  typeof s === "string" && /^https?:\/\/[^\s]+\.[^\s]+/i.test(s.trim());
const clamp = (n: number) => Math.max(0, Math.min(100, n));
export function applyBreachFloor(rawScore: number): number {
  return FULLY_COOKED_FLOOR + Math.round((clamp(rawScore) / 100) * (100 - FULLY_COOKED_FLOOR));
}
const str = (s: unknown) => (typeof s === "string" && s.trim() ? s.trim() : null);
const firstUrl = (arr: Nullable<Array<Nullable<string>>>) => (arr ?? []).find(isUrl) ?? null;

export function filterNews(articles: NewsArticle[], companyName: string): NewsArticle[] {
  const indexByKey = new Map<string, number>();
  const kept: NewsArticle[] = [];
  for (const a of articles) {
    if (!a || !isUrl(a.url) || typeof a.title !== "string") continue;
    const t = a.title.toLowerCase();
    if (!BREACH_WORDS.some((w) => t.includes(w)) || !isIncidentSubject(a.title, companyName)) {
      continue;
    }
    const key = canonicalSourceUrl(a.url);
    const prevIndex = indexByKey.get(key);
    if (prevIndex === undefined) {
      indexByKey.set(key, kept.length);
      kept.push(a);
    } else {
      const prev = kept[prevIndex]!;
      const preferred = dedupeSourceUrls([prev.url, a.url])[0];
      if (preferred === a.url.trim()) kept[prevIndex] = a;
    }
  }
  return kept;
}

const words = (t: string) =>
  new Set(
    t
      .toLowerCase()
      .replace(/[^a-z0-9 ]/g, " ")
      .split(/\s+/)
      .filter((w) => w.length > 2),
  );
export function groupStories(articles: NewsArticle[]): NewsArticle[][] {
  const groups: { w: Set<string>; items: NewsArticle[] }[] = [];
  for (const a of articles) {
    const w = words(a.title);
    const g = groups.find((g) => {
      const inter = [...w].filter((x) => g.w.has(x)).length;
      const union = new Set([...w, ...g.w]).size || 1;
      return inter / union >= 0.5;
    });
    if (g) g.items.push(a);
    else groups.push({ w, items: [a] });
  }
  return groups.map((g) => g.items);
}

function metric(
  key: MetricKey,
  score: number | null,
  explanation: string,
  signals: Signal[],
  breakdown?: MetricBreakdownItem[],
  extras?: {
    breachFloor?: boolean;
    rawScore?: number;
    kevSummary?: KevSummary;
    agenticChecks?: AgenticChecks;
  },
): Metric {
  return {
    key,
    name: NAMES[key],
    baseWeight: key === "toolTiers" ? 0 : WEIGHTS[key],
    usedWeight: 0,
    score:
      score === null
        ? null
        : key === "rateOfChange" || key === "aiNative"
          ? clamp(score)
          : Math.round(clamp(score)),
    noData: score === null,
    explanation,
    signals,
    ...(breakdown?.length ? { breakdown } : {}),
    ...(extras?.breachFloor ? { breachFloor: true } : {}),
    ...(typeof extras?.rawScore === "number"
      ? { rawScore: Math.round(clamp(extras.rawScore)) }
      : {}),
    ...(extras?.kevSummary ? { kevSummary: extras.kevSummary } : {}),
    ...(extras?.agenticChecks ? { agenticChecks: extras.agenticChecks } : {}),
  };
}

export function scoreSecurity(
  r: Research,
  news: NewsArticle[],
  now: number,
  sec: SecIncidentFiling[] = [],
  companyName = "",
  officialSecurity: SecurityOfficialRecords | null = null,
  subprocessorBreaches: SubprocessorBreachSignal[] = [],
): Metric {
  const split = splitIncidents(r, news);
  r = split.research;
  news = split.news;
  const rawBreaches = (r.breaches ?? []).filter((b) => {
    if (!b || !isUrl(b.source)) return false;
    if (typeof b.summary === "string" && NON_BREACH_SUMMARY.test(b.summary)) return false;
    const t = strictDayToUtcMs(parseStrictDay(b.date, now));
    return t === null || now - t <= 5 * 365 * DAY;
  });
  const breachesByKey = new Map<string, (typeof rawBreaches)[number]>();
  for (const b of rawBreaches) {
    const key = canonicalSourceUrl(b.source!);
    const prev = breachesByKey.get(key);
    if (!prev || dedupeSourceUrls([prev.source, b.source])[0] === b.source!.trim()) {
      breachesByKey.set(key, b);
    }
  }
  const breaches = [...breachesByKey.values()];

  const rawNews = news.filter((a) => {
    if (!a || !isUrl(a.url)) return false;
    const t = strictDayToUtcMs(parseStrictDay(a.published_at, now));
    return t === null || now - t <= 5 * 365 * DAY;
  });
  const newsByKey = new Map<string, NewsArticle>();
  for (const a of rawNews) {
    const key = canonicalSourceUrl(a.url);
    const prev = newsByKey.get(key);
    if (!prev || dedupeSourceUrls([prev.url, a.url])[0] === a.url.trim()) {
      newsByKey.set(key, a);
    }
  }
  news = [...newsByKey.values()];
  const items: IncidentItem[] = [];
  for (const b of breaches) {
    if (isUrl(b.source))
      items.push({
        kind: "breach",
        date: parseStrictDay(b.date, now),
        title: str(b.summary) ?? "security incident",
        url: b.source,
      });
  }
  for (const a of news)
    items.push({
      kind: "news",
      date: parseStrictDay(a.published_at, now),
      title: a.title,
      url: a.url,
    });
  const incidents = groupIncidents(items, companyName);
  const sp = r.security_program ?? {};
  const spSource = firstUrl(sp.sources);
  const trust = isUrl(sp.trust_page_url) ? sp.trust_page_url : null;
  const bounty =
    typeof sp.bug_bounty_or_vdp === "boolean" && spSource ? sp.bug_bounty_or_vdp : null;
  const certs = spSource ? (sp.certifications ?? []).map(str).filter((c): c is string => !!c) : [];
  const vdp =
    officialSecurity?.vdp && isUrl(officialSecurity.vdp.policyUrl) ? officialSecurity.vdp : null;
  const fedramp =
    officialSecurity?.fedramp && isUrl(officialSecurity.fedramp.sourceUrl)
      ? officialSecurity.fedramp
      : null;
  const hasOfficialVdp = vdp !== null;
  const hasOfficialFedramp = fedramp !== null;
  const hasProgram =
    trust !== null || bounty !== null || certs.length > 0 || hasOfficialVdp || hasOfficialFedramp;
  const secInWindow = sec.filter((f) => {
    const t = strictDayToUtcMs(parseStrictDay(f.filedAt, now));
    return t === null || now - t <= 5 * 365 * DAY;
  });
  const signals: Signal[] = [];
  for (const group of incidents) {
    const first = group[0];
    if (!first) continue;
    const firstKey = canonicalSourceUrl(first.url);
    const sourceUrl =
      dedupeSourceUrls(
        group.filter((item) => canonicalSourceUrl(item.url) === firstKey).map((item) => item.url),
      )[0] ?? first.url;
    const text =
      first.kind === "breach"
        ? `Disclosed incident (${first.date ?? "date unknown"}): ${first.title}`
        : `News: ${first.title} (${first.date ?? "date unknown"})`;
    const moreSources = dedupeSourceUrls(
      group.map((item) => item.url),
      [sourceUrl],
    );
    signals.push({
      text: `${text}${moreSources.length > 0 && group.length > 1 ? ` · ${group.length} sources` : ""}`,
      sourceUrl,
      ...(moreSources.length ? { moreSources } : {}),
    });
  }
  for (const f of secInWindow) {
    const strictFiled = parseStrictDay(f.filedAt, now);
    signals.push({
      text: `SEC filing ${f.form} (${strictFiled ?? "date unknown"}): Item 1.05 material cybersecurity incident${f.form === "8-K/A" ? " · amendment" : ""}`,
      sourceUrl: f.sourceUrl,
    });
  }
  if (hasOfficialVdp) {
    const safeHarborText = vdp.safeHarbor ? ` (${vdp.safeHarbor} safe harbor)` : "";
    signals.push({
      text: `Verified ${vdp.offersBounty ? "bug bounty" : "vulnerability disclosure"} program${safeHarborText} (Disclose.io)`,
      sourceUrl: vdp.policyUrl,
    });
  } else if (bounty !== null) {
    signals.push({
      text: bounty
        ? "Has a bug bounty or vulnerability disclosure program"
        : "No public bug bounty or disclosure program found",
      sourceUrl: spSource!,
    });
  }
  if (trust) signals.push({ text: "Public trust / security page", sourceUrl: trust });
  if (certs.length)
    signals.push({ text: `Certifications: ${certs.join(", ")}`, sourceUrl: spSource! });
  if (hasOfficialFedramp) {
    const details = [
      fedramp.highestImpact,
      fedramp.productCount > 1 ? `${fedramp.productCount} offerings` : null,
    ]
      .filter(Boolean)
      .join(" · ");
    signals.push({
      text: details ? `FedRAMP Authorized (${details})` : "FedRAMP Authorized",
      sourceUrl: fedramp.sourceUrl,
    });
  }

  // SEC: each original 8-K with Item 1.05 is one disclosed incident; amendments add no count.
  const secIncidents = secInWindow.filter((f) => f.form === "8-K");
  if (!breaches.length && !incidents.length && !hasProgram && !secInWindow.length)
    return metric("security", null, "No sourced public security signals found.", []);

  const subByVendor = new Map<string, SubprocessorBreachSignal>();
  for (const b of subprocessorBreaches) {
    if (
      !b ||
      !isNamedCompany(b.vendorName) ||
      !isUrl(b.sourceUrl) ||
      !Number.isFinite(b.points) ||
      b.points <= 0
    )
      continue;
    const key = b.vendorDomain.trim().toLowerCase();
    if (!key) continue;
    const prev = subByVendor.get(key);
    if (
      !prev ||
      b.points > prev.points ||
      (b.points === prev.points && b.incidentDate > prev.incidentDate)
    ) {
      subByVendor.set(key, b);
    }
  }
  const validSubBreaches = [...subByVendor.values()].sort(
    (a, b) =>
      b.points - a.points ||
      b.incidentDate.localeCompare(a.incidentDate) ||
      a.vendorDomain.localeCompare(b.vendorDomain),
  );
  for (const b of validSubBreaches) {
    signals.push({
      text: `Sub-processor hack (${b.severity}, +${b.points} pts): ${b.vendorName} (${b.incidentDate}) — ${b.incidentSummary}`,
      sourceUrl: b.sourceUrl,
    });
  }

  const incidentWeight = (t: number | null): number => {
    if (t === null) return 15;
    const age = Math.max(0, now - t);
    if (age <= 365 * DAY) return 22;
    if (age <= 1095 * DAY) return 15;
    if (age <= 1825 * DAY) return 8;
    return 0;
  };
  const groupPenalty = (groups: IncidentItem[][]): number => {
    let total = 0;
    for (const group of groups) {
      const dates = group
        .map((item) => strictDayToUtcMs(parseStrictDay(item.date, now)))
        .filter((t): t is number => t !== null);
      total += incidentWeight(dates.length ? Math.min(...dates) : null);
    }
    return Math.min(65, total);
  };

  const breachGroups = incidents.filter((group) => group.some((item) => item.kind === "breach"));
  const newsGroups = incidents.filter((group) => group.some((item) => item.kind === "news"));
  const secPenalty = Math.min(
    65,
    secIncidents.reduce(
      (sum, f) => sum + incidentWeight(strictDayToUtcMs(parseStrictDay(f.filedAt, now))),
      0,
    ),
  );
  const rawIncidentPenalty = Math.max(
    groupPenalty(breachGroups),
    groupPenalty(newsGroups),
    secPenalty,
  );
  const secMaterialityBump = secIncidents.length > 0 ? 5 : 0;
  const incidentPoints = Math.min(65, rawIncidentPenalty + secMaterialityBump);
  const count = Math.max(breachGroups.length, newsGroups.length, secIncidents.length);
  const recent = [
    ...breaches.map((b) => strictDayToUtcMs(parseStrictDay(b.date, now))),
    ...news.map((a) => strictDayToUtcMs(parseStrictDay(a.published_at, now))),
    ...secIncidents.map((f) => strictDayToUtcMs(parseStrictDay(f.filedAt, now))),
  ].some((t) => t !== null && now - t <= 730 * DAY);

  const hasStrongBounty = hasOfficialVdp && (vdp.offersBounty || vdp.safeHarbor === "full");
  const hasBasicVdp = bounty === true || hasOfficialVdp;
  const disclosurePoints = hasStrongBounty ? 0 : hasBasicVdp ? 4 : 13;

  const hasSoc2 = certs.some((c) => /soc\s*-?\s*2/i.test(c));
  const hasIso27001 = certs.some((c) => /iso\s*\/?\s*(iec\s*)?27001/i.test(c));
  const hasFedramp = hasOfficialFedramp || certs.some((c) => /fedramp/i.test(c));
  const certCredit = Math.min(14, (hasSoc2 ? 5 : 0) + (hasIso27001 ? 4 : 0) + (hasFedramp ? 8 : 0));
  const certPoints = 14 - certCredit;

  const trustPoints = trust !== null ? 0 : 8;
  const subprocessorPoints = Math.min(
    SUBPROCESSOR_MAX_POINTS,
    validSubBreaches.reduce((sum, b) => sum + Math.min(14, Math.max(0, Math.round(b.points))), 0),
  );
  const rawSec = Math.min(
    100,
    incidentPoints + disclosurePoints + certPoints + trustPoints + subprocessorPoints,
  );
  const breachFloor = count >= 1;
  const finalScore = breachFloor ? applyBreachFloor(rawSec) : rawSec;

  const disclosureSummary = hasStrongBounty
    ? vdp.offersBounty && vdp.safeHarbor === "full"
      ? "Paid bug bounty · full safe harbor"
      : vdp.offersBounty
        ? "Verified paid bug bounty"
        : "Verified VDP · full safe harbor"
    : hasBasicVdp
      ? "Public VDP / bug bounty"
      : "No public VDP or bounty verified";
  const certNames = [
    hasSoc2 ? "SOC 2" : null,
    hasIso27001 ? "ISO 27001" : null,
    hasFedramp ? "FedRAMP Authorized" : null,
  ].filter(Boolean);
  const breakdown: MetricBreakdownItem[] = [
    {
      label: "Incident history",
      points: incidentPoints,
      maxPoints: 65,
      summary:
        count === 0
          ? "0 disclosed incidents in 5 years"
          : `${count} incident${count === 1 ? "" : "s"} in 5 years${secIncidents.length ? ` · ${secIncidents.length} SEC 8-K` : ""}`,
    },
    {
      label: "Disclosure & bounty",
      points: disclosurePoints,
      maxPoints: 13,
      summary: disclosureSummary,
    },
    {
      label: "Certifications & audits",
      points: certPoints,
      maxPoints: 14,
      summary: certNames.join(", ") || "No SOC 2, ISO 27001, or FedRAMP found",
    },
    {
      label: "Trust transparency",
      points: trustPoints,
      maxPoints: 8,
      summary: trust ? "Public trust / security center" : "No public trust page found",
    },
    ...(validSubBreaches.length > 0 && subprocessorPoints > 0
      ? [
          {
            label: "Sub-processor hacks",
            points: subprocessorPoints,
            maxPoints: SUBPROCESSOR_MAX_POINTS,
            summary: `${validSubBreaches.length} breached vendor${validSubBreaches.length === 1 ? "" : "s"} (${validSubBreaches
              .slice(0, 3)
              .map((b) => `${b.vendorName}: ${b.severity}`)
              .join(
                ", ",
              )}${validSubBreaches.length > 3 ? ` +${validSubBreaches.length - 3} more` : ""})`,
          },
        ]
      : []),
  ];

  const baseExp = `${count} disclosed incident${count === 1 ? "" : "s"} in 5 years${recent ? ", recency-weighted (within 24 months)" : ""}${secIncidents.length ? ` (${secIncidents.length} reported to the SEC)` : ""}. Scored across incident history (0–65), disclosure/bounty (0–13), certifications (0–14), and trust transparency (0–8).${validSubBreaches.length > 0 && subprocessorPoints > 0 ? ` ${validSubBreaches.length} breached sub-processor${validSubBreaches.length === 1 ? "" : "s"} added +${subprocessorPoints} pts (capped at ${SUBPROCESSOR_MAX_POINTS}).` : ""}`;
  const exp = breachFloor
    ? `${baseExp} Confirmed breach/hack triggers the automatic Fully cooked floor (${FULLY_COOKED_FLOOR}–100).`
    : baseExp;
  return metric(
    "security",
    finalScore,
    exp,
    signals,
    breakdown,
    breachFloor ? { breachFloor: true, rawScore: rawSec } : undefined,
  );
}

function medianNumber(values: number[]): number | null {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
}

export function fixSpeedPenalty(medianDays: number): number {
  if (medianDays <= 7) return 0;
  if (medianDays <= 30) return 10;
  if (medianDays <= 60) return 25;
  if (medianDays <= 90) return 40;
  return 60;
}

export function kevVulnerabilityPenalty(kev: KevRecords | null): number {
  if (!kev || kev.total <= 0) return 0;
  const overdue = Math.max(0, kev.overdue ?? 0);
  const recent = Math.max(0, kev.recent);
  if (overdue === 0 && recent === 0) return 0;
  return Math.min(35, overdue * 15 + recent * 7);
}

function validCalendarDay(raw: unknown): string | null {
  if (typeof raw !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(raw)) return null;
  const ts = Date.parse(`${raw}T00:00:00Z`);
  if (!Number.isFinite(ts)) return null;
  return new Date(ts).toISOString().slice(0, 10) === raw ? raw : null;
}

/**
 * Computes consistent CISA KEV counts once: total N, recent, overdue O, overdue with dated vendor
 * fix R, overdue without dated vendor fix (O - R), dated, undated, and remediated-before-due Z.
 */
export function summarizeKevCounts(
  kev: KevRecords | null | undefined,
  datedFixDayById: ReadonlyMap<string, string>,
  now: number,
  extraKevIds?: ReadonlySet<string>,
): KevSummary | null {
  const today = new Date(now).toISOString().slice(0, 10);
  const kevRows = new Map<string, { dueDate: string | null; overdue: boolean }>();

  for (const c of kev?.cves ?? []) {
    if (!c.id || !/^CVE-\d{4}-\d+$/i.test(c.id)) continue;
    if (parseStrictDay(c.dateAdded, now) === null) continue;
    const id = c.id.trim().toUpperCase();
    const dueDate = validCalendarDay(c.dueDate);
    const overdue = dueDate !== null && dueDate < today;
    const prev = kevRows.get(id);
    if (!prev) {
      kevRows.set(id, { dueDate, overdue });
    } else {
      const mergedDue =
        dueDate && (!prev.dueDate || dueDate < prev.dueDate) ? dueDate : prev.dueDate;
      kevRows.set(id, { dueDate: mergedDue, overdue: prev.overdue || overdue });
    }
  }

  for (const rawId of extraKevIds ?? []) {
    const id = rawId.trim().toUpperCase();
    if (!/^CVE-\d{4}-\d+$/i.test(id) || kevRows.has(id)) continue;
    kevRows.set(id, { dueDate: null, overdue: false });
  }

  const total = Math.max(kevRows.size, Math.max(0, kev?.total ?? 0));
  if (total <= 0) return null;

  const recent = Math.min(total, Math.max(0, kev?.recent ?? 0));
  let rowDated = 0;
  let rowOverdueTotal = 0;
  let rowOverdueDated = 0;
  let rowOverdueUndated = 0;
  let remediatedBeforeDue = 0;

  for (const [id, row] of kevRows) {
    const fixDay = validCalendarDay(datedFixDayById.get(id));
    if (fixDay !== null) rowDated += 1;
    if (row.overdue) {
      rowOverdueTotal += 1;
      if (fixDay !== null) rowOverdueDated += 1;
      else rowOverdueUndated += 1;
    }
    if (fixDay !== null && row.dueDate !== null && fixDay <= row.dueDate) {
      remediatedBeforeDue += 1;
    }
  }

  const dated = Math.min(total, rowDated);
  const undated = Math.max(0, total - dated);
  const rawKevOverdue = Math.max(0, kev?.overdue ?? 0);
  const overdue = Math.min(total, Math.max(rowOverdueTotal, rawKevOverdue));

  let overdueDated: number;
  let overdueUndated: number;
  if (rowOverdueTotal >= rawKevOverdue) {
    overdueDated = rowOverdueDated;
    overdueUndated = rowOverdueUndated;
  } else {
    overdueUndated = Math.min(undated, Math.max(0, overdue - dated));
    overdueDated = Math.max(0, overdue - overdueUndated);
  }

  return {
    total,
    recent,
    overdue,
    overdueDated,
    overdueUndated,
    dated,
    undated,
    remediatedBeforeDue,
    ...(kev?.vendor ? { vendor: kev.vendor } : {}),
  };
}

export function formatKevSummarySignal(summary: KevSummary): string | null {
  if (summary.overdue > 0) {
    const o = summary.overdue;
    const r = summary.overdueDated;
    const u = summary.overdueUndated;
    return `CISA KEV: ${o} ${o === 1 ? "CVE" : "CVEs"} past CISA due date; ${r} ${r === 1 ? "has" : "have"} a dated vendor fix, ${u} ${u === 1 ? "does" : "do"} not`;
  }
  if (summary.undated > 0) {
    const n = summary.total;
    const d = summary.dated;
    const u = summary.undated;
    return `CISA KEV: ${n} ${n === 1 ? "CVE" : "CVEs"} in catalog; ${d} ${d === 1 ? "has" : "have"} a dated vendor fix, ${u} ${u === 1 ? "does" : "do"} not`;
  }
  return null;
}

export function formatKevListingSignal(summary: KevSummary): string {
  const vendorPart = summary.vendor ? ` ${summary.vendor}` : "";
  const overdueNote = summary.overdue > 0 ? `; ${summary.overdue} past CISA due date` : "";
  return `CISA KEV lists ${summary.total}${vendorPart} ${summary.total === 1 ? "CVE" : "CVEs"} added in the last 3 years (${summary.recent} in the last 12 months${overdueNote})`;
}

const COUNTING_FIX_SOURCES = new Set<CveFixSource>([
  "vendor-advisory",
  "csaf-advisory",
  "github-release",
  "timeline",
  "github-commit",
  "github-pr",
  "osv-fix",
  "ghsa-advisory",
]);

export function isDatedFixRecord(cve: CveOfficialRecord, opts?: { now?: number }): boolean {
  const refNow =
    opts && typeof opts === "object" && typeof opts.now === "number" && Number.isFinite(opts.now)
      ? opts.now
      : Date.now();
  return Boolean(
    cve.fixSource &&
    COUNTING_FIX_SOURCES.has(cve.fixSource) &&
    parseStrictDay(cve.fixDate, refNow) !== null &&
    isUrl(cve.fixSourceUrl) &&
    typeof cve.daysToFix === "number" &&
    Number.isFinite(cve.daysToFix),
  );
}

export function scoreVulnerabilities(
  r: Research,
  now: number,
  nvd: NvdRecords | null = null,
  officialCves: CveOfficialRecord[] = [],
  kev: KevRecords | null = null,
  csaf: CsafSummary | null = null,
  domain = "",
  githubOrg: string | null = null,
): Metric {
  const minYear = new Date(now).getUTCFullYear() - 3;
  const rawVulns = (r.vulnerabilities ?? []).filter((v) => {
    if (!v || !isUrl(v.source)) return false;
    if (!isAcceptedVulnSourceUrl(v.source, { domain, githubOrg })) return false;
    const m = /CVE-(\d{4})-/i.exec(v.id ?? "");
    const y = m ? Number(m[1]) : null;
    return y !== null && y >= minYear;
  });

  type DedupedVuln = {
    id: string;
    patched: boolean | null | undefined;
    days_to_fix: number | null | undefined;
    source: string;
    extraSources: string[];
  };
  const vulnsById = new Map<string, DedupedVuln>();
  for (const v of rawVulns) {
    const id = (v.id ?? "").trim().toUpperCase();
    const source = v.source!.trim();
    const existing = vulnsById.get(id);
    if (!existing) {
      vulnsById.set(id, {
        id,
        patched: v.patched,
        days_to_fix: v.days_to_fix,
        source,
        extraSources: [],
      });
      continue;
    }
    if (typeof existing.patched !== "boolean" && typeof v.patched === "boolean") {
      const prevSource = existing.source;
      existing.patched = v.patched;
      existing.days_to_fix = v.days_to_fix;
      existing.source = source;
      existing.extraSources = dedupeSourceUrls([prevSource, ...existing.extraSources], [source]);
    } else {
      if (typeof existing.days_to_fix !== "number" && typeof v.days_to_fix === "number") {
        existing.days_to_fix = v.days_to_fix;
      }
      existing.extraSources = dedupeSourceUrls(
        [...existing.extraSources, source],
        [existing.source],
      );
    }
  }
  const vulns = [...vulnsById.values()];

  type Known = { patched: boolean; days_to_fix?: number | null | undefined };
  const known: Known[] = vulns.filter((v) => typeof v.patched === "boolean") as Known[];
  const webIds = new Set(vulns.filter((v) => typeof v.patched === "boolean").map((v) => v.id));

  const datedById = new Map<string, CveOfficialRecord>();
  for (const cve of officialCves) {
    if (!isDatedFixRecord(cve, { now })) continue;
    const id = cve.id.trim().toUpperCase();
    if (!datedById.has(id)) datedById.set(id, cve);
  }
  const dated = [...datedById.values()];

  const officialUndatedById = new Map<string, CveOfficialRecord>();
  for (const record of officialCves) {
    const id = record.id.trim().toUpperCase();
    if (datedById.has(id)) continue;
    const prev = officialUndatedById.get(id);
    if (!prev || (prev.fixSource !== "advisory-date" && record.fixSource === "advisory-date")) {
      officialUndatedById.set(id, record);
    }
  }

  const signals: Signal[] = [];
  const researchSourcesForDated = new Map<string, string[]>();
  const mergedOfficialIds = new Set<string>();

  for (const v of vulns) {
    if (datedById.has(v.id)) {
      const prev = researchSourcesForDated.get(v.id) ?? [];
      researchSourcesForDated.set(
        v.id,
        dedupeSourceUrls([...prev, v.source, ...v.extraSources].filter(isUrl)),
      );
      continue;
    }

    const official = officialUndatedById.get(v.id);
    if (official) {
      mergedOfficialIds.add(v.id);
      const officialUrls =
        official.fixSource === "advisory-date"
          ? [official.sourceUrl, official.fixSourceUrl]
          : [`https://cveawg.mitre.org/api/cve/${official.id}`, official.sourceUrl];
      const moreSources = dedupeSourceUrls([...v.extraSources, ...officialUrls].filter(isUrl), [
        v.source,
      ]);
      if (v.patched === true) {
        signals.push({
          text: `${v.id}: reported patched, no dated fix`,
          sourceUrl: v.source,
          ...(moreSources.length ? { moreSources } : {}),
        });
      } else if (v.patched === false) {
        signals.push({
          text: `${v.id}: not patched${typeof v.days_to_fix === "number" ? ` · ${v.days_to_fix} days to fix` : ""}`,
          sourceUrl: v.source,
          ...(moreSources.length ? { moreSources } : {}),
        });
      } else {
        signals.push({
          text:
            official.fixSource === "advisory-date"
              ? `${v.id}: fix date not published`
              : `${v.id}: no dated fix record found`,
          sourceUrl: v.source,
          ...(moreSources.length ? { moreSources } : {}),
        });
      }
      continue;
    }

    const extraSources = dedupeSourceUrls(v.extraSources, [v.source]);
    signals.push({
      text: `${v.id}: ${v.patched === true ? "patched" : v.patched === false ? "not patched" : "patch status unknown"}${typeof v.days_to_fix === "number" ? ` · ${v.days_to_fix} days to fix` : ""}`,
      sourceUrl: v.source,
      ...(extraSources.length ? { moreSources: extraSources } : {}),
    });
  }

  const datedFixDayById = new Map<string, string>();
  for (const [id, cve] of datedById) {
    const fixDay = parseStrictDay(cve.fixDate, now);
    if (fixDay) datedFixDayById.set(id, fixDay);
  }
  const extraKevIds = new Set(
    officialCves.filter((c) => c.kev).map((c) => c.id.trim().toUpperCase()),
  );
  const kevSummary = summarizeKevCounts(kev, datedFixDayById, now, extraKevIds);

  if (kev && kevSummary) {
    signals.push({
      text: formatKevListingSignal(kevSummary),
      sourceUrl: "https://www.cisa.gov/known-exploited-vulnerabilities-catalog",
    });
  }
  if (nvd) {
    signals.push({
      text: `NVD sample: ${nvd.cves.length} vendor-issued CVEs from the last ${nvd.windowDays} days (API date-range cap; ${nvd.total} total)`,
      sourceUrl: "https://nvd.nist.gov/vuln/search",
    });
  }
  if (csaf && dated.some((cve) => cve.fixSource === "csaf-advisory")) {
    const csafMore = dedupeSourceUrls(csaf.advisoryUrls, [csaf.providerUrl]);
    signals.push({
      text: csafSummaryText(csaf, officialCves),
      sourceUrl: csaf.providerUrl,
      ...(csafMore.length ? { moreSources: csafMore } : {}),
    });
  }

  const officialForScore = dated.filter((cve) => !webIds.has(cve.id.trim().toUpperCase()));
  // Official-only scoring needs three dated fixes; a Patch tag or advisory-date without a vendor fix date never counts.
  if (officialForScore.length >= 3) {
    for (const cve of officialForScore) known.push({ patched: true, days_to_fix: cve.daysToFix });
  }

  const sourceLabels: Record<Exclude<CveFixSource, never>, string> = {
    timeline: "CVE.org timeline",
    "github-commit": "GitHub commit",
    "github-pr": "GitHub pull request",
    "github-release": "GitHub release",
    "advisory-date": "advisory date",
    "csaf-advisory": "vendor CSAF advisory",
    "vendor-advisory": "Vendor advisory",
    "osv-fix": "OSV / GitHub fix",
    "ghsa-advisory": "GitHub security advisory",
  };
  const datedToDisplay = [
    ...dated.slice(0, 5),
    ...dated.slice(5).filter((cve) => researchSourcesForDated.has(cve.id.trim().toUpperCase())),
  ];
  for (const cve of datedToDisplay) {
    const id = cve.id.trim().toUpperCase();
    const label = sourceLabels[cve.fixSource!];
    const epssNote =
      typeof cve.epss === "number" && cve.epss >= 0.1
        ? ` · EPSS ${Math.round(cve.epss * 100)}%`
        : "";
    const extraResearch = researchSourcesForDated.get(id) ?? [];
    if (cve.fixSource === "vendor-advisory") {
      const fixDay = parseStrictDay(cve.fixDate, now) ?? cve.fixDate!.slice(0, 10);
      const moreSources = dedupeSourceUrls(extraResearch, [cve.fixSourceUrl!, cve.sourceUrl]);
      const fixIsVendor = isVendorAdvisoryHost(cve.fixSourceUrl!, domain);
      const sourceLabel = fixIsVendor
        ? "Vendor advisory"
        : isCveRegistryUrl(cve.fixSourceUrl!)
          ? "CVE record"
          : undefined;
      const evLabel = isCveRegistryUrl(cve.sourceUrl)
        ? "CVE record"
        : isVendorAdvisoryHost(cve.sourceUrl, domain)
          ? "Vendor advisory"
          : undefined;
      signals.push({
        text: `${cve.id} fixed ${fixDay}${fixIsVendor ? " (vendor advisory)" : ""}${epssNote}`,
        sourceUrl: cve.fixSourceUrl!,
        ...(sourceLabel ? { sourceLabel } : {}),
        evidenceUrl: cve.sourceUrl,
        ...(evLabel ? { evidenceLabel: evLabel } : {}),
        ...(moreSources.length ? { moreSources } : {}),
      });
    } else {
      const moreSources = dedupeSourceUrls(extraResearch, [cve.sourceUrl, cve.fixSourceUrl!]);
      const evLabel = isCveRegistryUrl(cve.fixSourceUrl!) ? "CVE record" : label;
      signals.push({
        text: `${cve.id}: fixed in ${cve.daysToFix} days (fix date from ${label})${epssNote}`,
        sourceUrl: cve.sourceUrl,
        evidenceUrl: cve.fixSourceUrl!,
        evidenceLabel: evLabel,
        ...(moreSources.length ? { moreSources } : {}),
      });
    }
  }
  for (const cve of [...officialUndatedById.values()]
    .filter((record) => !mergedOfficialIds.has(record.id.trim().toUpperCase()))
    .slice(0, 12)) {
    if (cve.fixSource === "advisory-date") {
      const moreSources = dedupeSourceUrls(isUrl(cve.fixSourceUrl) ? [cve.fixSourceUrl] : [], [
        cve.sourceUrl,
      ]);
      signals.push({
        text: `${cve.id}: fix date not published`,
        sourceUrl: cve.sourceUrl,
        ...(moreSources.length ? { moreSources } : {}),
      });
    } else {
      signals.push({
        text: `${cve.id}: no dated fix record found`,
        sourceUrl: `https://cveawg.mitre.org/api/cve/${cve.id}`,
      });
    }
  }

  const officialDays = officialForScore.map((cve) => cve.daysToFix!).sort((a, b) => a - b);
  const within30 = officialDays.filter((days) => days <= 30).length;
  const median = medianNumber(officialDays);
  const officialNote = officialCves.length
    ? ` Official dated fixes: fixed within 30 days: ${within30} of ${officialDays.length}${median !== null ? `; median ${median} days` : ""}.`
    : "";
  const kevPenalty = kevVulnerabilityPenalty(kev);

  const kevExtras = kevSummary ? { kevSummary } : undefined;

  if (!known.length) {
    if (kevPenalty > 0) {
      const baseUnverifiedKev = 25;
      const s = clamp(baseUnverifiedKev + kevPenalty);
      return metric(
        "vulnerabilities",
        s,
        `Active CISA KEV exposure (+${kevPenalty} pts above ${baseUnverifiedKev}-pt baseline without 3 dated fixes).${officialNote}`,
        signals,
        undefined,
        kevExtras,
      );
    }
    return metric(
      "vulnerabilities",
      null,
      `No dated fix record found with enough evidence to score. Official-only scoring needs at least 3 dated fixes; found ${officialForScore.length}.${officialNote}`,
      signals,
      undefined,
      kevExtras,
    );
  }
  const unpatched = known.filter((v) => v.patched === false).length;
  const unpatchedShare = (100 * unpatched) / known.length;
  const days = known
    .map((v) => v.days_to_fix)
    .filter((d): d is number => typeof d === "number" && Number.isFinite(d) && d >= 0);
  const medianFixDays = medianNumber(days);
  const speedPart =
    medianFixDays !== null ? fixSpeedPenalty(medianFixDays) * (1 - unpatched / known.length) : 0;
  const s = clamp(unpatchedShare + speedPart + kevPenalty);
  const kevNote = kevPenalty > 0 ? `; CISA KEV active exploitation penalty +${kevPenalty} pts` : "";
  return metric(
    "vulnerabilities",
    s,
    `${unpatched} of ${known.length} recent CVEs unpatched${medianFixDays !== null ? `, median ${Math.round(medianFixDays)} days to fix` : ""}${kevNote}.${officialNote}`,
    signals,
    undefined,
    kevExtras,
  );
}

// Availability items (outages, delays, availability reports) leave Security and become
// Reliability outage signals; an outage already listed (same source URL) is not duplicated.
export function splitIncidents(
  r: Research,
  news: NewsArticle[],
): { research: Research; news: NewsArticle[] } {
  const isAvail = (t: Nullable<string>) => !!t && classifyIncident(t) === "availability";
  const moved = (r.breaches ?? []).filter((b) => b && isUrl(b.source) && isAvail(b.summary));
  const movedNews = news.filter((a) => a && isUrl(a.url) && isAvail(a.title));
  if (!moved.length && !movedNews.length) return { research: r, news };
  const existing = (r.reliability?.notable_outages ?? []).filter(Boolean);
  const seen = new Set(
    existing
      .map((o) => o!.source)
      .filter((u): u is string => typeof u === "string")
      .map(canonicalSourceUrl),
  );
  const extra: Array<{
    date?: Nullable<string>;
    summary?: Nullable<string>;
    source?: Nullable<string>;
  }> = [];
  for (const o of [
    ...moved.map((b) => ({ date: b!.date, summary: b!.summary, source: b!.source })),
    ...movedNews.map((a) => ({ date: a.published_at, summary: a.title, source: a.url })),
  ]) {
    const key = typeof o.source === "string" ? canonicalSourceUrl(o.source) : "";
    if (!key || seen.has(key)) continue;
    seen.add(key);
    extra.push(o);
  }
  const movedSet = new Set(moved);
  const movedNewsSet = new Set(movedNews);
  return {
    research: {
      ...r,
      breaches: (r.breaches ?? []).filter((b) => !movedSet.has(b)),
      reliability: { ...(r.reliability ?? {}), notable_outages: [...existing, ...extra] },
    },
    news: news.filter((a) => !movedNewsSet.has(a)),
  };
}

export function scoreReliability(
  r: Research,
  now: number,
  statusPage: StatusPageRecords | null = null,
  companyName = "",
): Metric {
  const rel = r.reliability ?? {};
  const status = isUrl(rel.status_page_url)
    ? rel.status_page_url
    : statusPage && isUrl(statusPage.statusPageUrl)
      ? statusPage.statusPageUrl
      : null;

  const byKey = new Map<string, IncidentItem & { tier: "status" | "research" }>();
  const addOutage = (
    tier: "status" | "research",
    kind: "breach" | "news",
    date: Nullable<string>,
    summary: Nullable<string>,
    url: Nullable<string>,
    fallbackTitle: string,
  ) => {
    if (!isUrl(url)) return;
    const strictDate = parseStrictDay(date, now);
    const t = strictDayToUtcMs(strictDate);
    if (t === null || now - t > 730 * DAY) return;
    const cleanUrl = url.trim();
    const key = `${strictDate}|${canonicalSourceUrl(cleanUrl)}`;
    const prev = byKey.get(key);
    if (prev) {
      if (prev.tier === "status" && tier !== "status") return;
      if (prev.tier === tier && dedupeSourceUrls([prev.url, cleanUrl])[0] === prev.url) return;
    }
    byKey.set(key, {
      tier,
      kind,
      date: strictDate,
      title: str(summary) ?? fallbackTitle,
      url: cleanUrl,
    });
  };

  for (const o of statusPage?.outages ?? []) {
    addOutage("status", "news", o.date, o.summary, o.sourceUrl, "status outage");
  }
  for (const o of rel.notable_outages ?? []) {
    if (o) addOutage("research", "breach", o.date, o.summary, o.source, "notable outage");
  }

  const outageGroups = groupIncidents(
    [...byKey.values()].map(({ tier: _tier, ...item }) => item),
    companyName,
  );
  const signals: Signal[] = [];
  if (status) {
    const statusMore = statusPage?.feedUrl ? dedupeSourceUrls([statusPage.feedUrl], [status]) : [];
    signals.push({
      text: statusPage?.feedUrl
        ? "Public status page (official feed checked)"
        : "Public status page",
      sourceUrl: status,
      ...(statusMore.length ? { moreSources: statusMore } : {}),
    });
  }
  for (const group of outageGroups) {
    const first = group[0];
    if (!first) continue;
    const firstKey = canonicalSourceUrl(first.url);
    const sourceUrl =
      dedupeSourceUrls(
        group.filter((item) => canonicalSourceUrl(item.url) === firstKey).map((item) => item.url),
      )[0] ?? first.url;
    const moreSources = dedupeSourceUrls(
      group.map((item) => item.url),
      [sourceUrl],
    );
    signals.push({
      text: `Outage (${first.date ?? "date unknown"}): ${first.title}${moreSources.length > 0 && group.length > 1 ? ` · ${group.length} sources` : ""}`,
      sourceUrl,
      ...(moreSources.length ? { moreSources } : {}),
    });
  }
  if (!status && !outageGroups.length)
    return metric("reliability", null, "No status page or sourced outages found.", []);
  const s = 30 + Math.min(60, 15 * outageGroups.length) - (status ? 15 : 0);
  return metric(
    "reliability",
    s,
    `${outageGroups.length} notable outage${outageGroups.length === 1 ? "" : "s"} in 2 years${status ? "; publishes a status page" : ""}.`,
    signals,
  );
}

export function cadenceScore(c: string): number | null {
  const t = c.toLowerCase();
  if (
    /daily|continuous|multiple (times )?(per|a) week|several times (per|a) week|many times a week/.test(
      t,
    )
  )
    return 10;
  if (/bi-?weekly|every (two|2) weeks|fortnight/.test(t)) return 30;
  if (/weekly/.test(t)) return 20;
  if (/monthly/.test(t)) return 40;
  if (/quarter/.test(t)) return 65;
  if (/annual|yearly|rare|infrequent/.test(t)) return 85;
  return null;
}

const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
export const CHANGELOG_WINDOW_DAYS = 180;
export const CHANGELOG_MIN_DATES = 3;
const BOILERPLATE_CHANGELOG_LINE =
  /\b(?:copyright|all rights reserved|cookie|privacy policy|terms of service|last modified)\b|©/i;
const CHANGELOG_ENTRY_LINE = /^\s*(?:#{1,6}\s|[-*+]\s|\*\*|v?\d+\.\d+)/i;

// Pulls distinct release dates (UTC days) out of a changelog page's text, skipping boilerplate footer lines.
export function changelogDates(text: string, now: number): number[] {
  const extract = (lines: string[]): number[] => {
    const found = new Set<number>();
    const add = (y: number, m: number, d: number) => {
      if (m < 0 || m > 11 || d < 1 || d > 31 || y < 2000) return;
      const t = Date.UTC(y, m, d);
      if (new Date(t).getUTCDate() !== d) return;
      if (t > now + DAY || now - t > CHANGELOG_WINDOW_DAYS * DAY) return;
      found.add(t);
    };
    const mon = "(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\\.?";
    const mdyRe = new RegExp(`\\b${mon}\\s+(\\d{1,2})(?:st|nd|rd|th)?,?\\s+(20\\d{2})\\b`, "gi");
    const dmyRe = new RegExp(`\\b(\\d{1,2})(?:st|nd|rd|th)?\\s+${mon},?\\s+(20\\d{2})\\b`, "gi");
    for (const line of lines) {
      for (const m of line.matchAll(/\b(20\d{2})-(\d{2})-(\d{2})\b/g))
        add(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
      for (const m of line.matchAll(mdyRe))
        add(Number(m[3]), MONTHS.indexOf(m[1]!.toLowerCase()), Number(m[2]));
      for (const m of line.matchAll(dmyRe))
        add(Number(m[3]), MONTHS.indexOf(m[2]!.toLowerCase()), Number(m[1]));
    }
    return [...found].sort((a, b) => a - b);
  };

  const nonBoilerplate = text
    .split(/\r?\n/)
    .filter((line) => !BOILERPLATE_CHANGELOG_LINE.test(line));
  const entryLines = nonBoilerplate.filter((line) => CHANGELOG_ENTRY_LINE.test(line));
  const entryDates = extract(entryLines);
  return entryDates.length >= CHANGELOG_MIN_DATES ? entryDates : extract(nonBoilerplate);
}

function cadenceBucket(medianGap: number): { score: number; label: string; medianGap: number } {
  if (medianGap <= 3) return { score: 10, label: "multiple times a week", medianGap };
  if (medianGap <= 10) return { score: 20, label: "about weekly", medianGap };
  if (medianGap <= 21) return { score: 30, label: "about every two weeks", medianGap };
  if (medianGap <= 45) return { score: 40, label: "about monthly", medianGap };
  if (medianGap <= 120) return { score: 65, label: "about quarterly", medianGap };
  return { score: 85, label: "rarely", medianGap };
}

// Median days between consecutive dated entries → same buckets as the cadence text rule.
export function measuredCadence(
  dates: number[],
): { score: number; label: string; medianGap: number } | null {
  if (dates.length < CHANGELOG_MIN_DATES) return null;
  const gaps = dates
    .slice(1)
    .map((t, i) => (t - dates[i]!) / DAY)
    .sort((a, b) => a - b);
  const medianGap = medianNumber(gaps);
  return medianGap === null ? null : cadenceBucket(medianGap);
}

export function scoreDeployment(
  r: Research,
  page: ChangelogPage | null = null,
  now = Date.now(),
  github: GithubReleaseRecords | null = null,
): Metric {
  const d = r.deployment ?? {};
  const changelog = isUrl(d.changelog_url) ? d.changelog_url : null;
  const src = isUrl(d.source) ? d.source : changelog;
  const cadence = str(d.release_cadence);
  const signals: Signal[] = [];
  if (changelog) signals.push({ text: "Public changelog / release notes", sourceUrl: changelog });

  const inWindow = (arr: string[]) =>
    arr
      .map((date) => Date.parse(date))
      .filter(
        (date) => Number.isFinite(date) && date <= now && now - date <= CHANGELOG_WINDOW_DAYS * DAY,
      )
      .sort((a, b) => a - b);

  const feedDates =
    page && isUrl(page.url) && Array.isArray(page.feedDates) && page.feedDates.length
      ? inWindow(page.feedDates)
      : [];
  const markdownDates =
    !feedDates.length && page && isUrl(page.url) ? changelogDates(page.markdown, now) : [];
  const changelogDatesFound = feedDates.length ? feedDates : markdownDates;
  const changelogMeasured = measuredCadence(changelogDatesFound);
  if (page && isUrl(page.url) && changelogMeasured) {
    const prefix = feedDates.length ? "Changelog feed" : "Changelog";
    const feedMore =
      feedDates.length && page.feedUrl && isUrl(page.feedUrl)
        ? dedupeSourceUrls([page.feedUrl], [page.url])
        : [];
    signals.push({
      text: `${prefix}: ${changelogDatesFound.length} dated releases in the last ${CHANGELOG_WINDOW_DAYS} days, median ${Math.round(changelogMeasured.medianGap)} days apart (latest ${new Date(changelogDatesFound[changelogDatesFound.length - 1]!).toISOString().slice(0, 10)})`,
      sourceUrl: page.url,
      ...(feedMore.length ? { moreSources: feedMore } : {}),
    });
  }

  const githubDates = inWindow(github?.dates ?? []);
  const githubAsOf = github?.asOfDate ? ` (GitHub, as of ${github.asOfDate})` : "";
  if (github && githubDates.length) {
    const latest = new Date(Math.max(...githubDates)).toISOString().slice(0, 10);
    const atLeast = github.repos.some((repo) => repo.releaseCount === 10) ? "at least " : "";
    signals.push({
      text: `GitHub org ${github.org}: ${atLeast}${githubDates.length} releases across ${github.repos.length} repos in the last ${github.windowDays} days (latest ${latest})${githubAsOf}`,
      sourceUrl: github.orgUrl,
    });
    for (const repo of github.repos.slice(0, 3)) {
      const count = repo.releaseCount === 10 ? "10+" : String(repo.releaseCount);
      signals.push({
        text: `${repo.name}: ${count} releases, latest ${repo.latest.slice(0, 10)}${githubAsOf}`,
        sourceUrl: repo.url,
      });
    }
  }

  const hasPerRepoDates = (github?.repos ?? []).some((repo) => Array.isArray(repo.dates));
  let githubMeasured: ReturnType<typeof measuredCadence> = null;
  if (github && hasPerRepoDates) {
    const repoCadences = github.repos
      .map((repo) => (repo.dates ? measuredCadence(inWindow(repo.dates)) : null))
      .filter((c): c is NonNullable<ReturnType<typeof measuredCadence>> => c !== null);
    const medianRepoGap = medianNumber(repoCadences.map((c) => c.medianGap));
    if (medianRepoGap !== null) githubMeasured = cadenceBucket(medianRepoGap);
  } else if (github) {
    githubMeasured = measuredCadence(githubDates);
  }

  if (changelogMeasured && githubMeasured) {
    const chosen =
      changelogMeasured.medianGap <= githubMeasured.medianGap ? changelogMeasured : githubMeasured;
    return metric(
      "deployment",
      chosen.score,
      `Measured from the public changelog and GitHub releases: ships ${chosen.label}. Faster shipping = fresher.`,
      signals,
    );
  }
  if (changelogMeasured) {
    return metric(
      "deployment",
      changelogMeasured.score,
      `Measured from the public changelog: ships ${changelogMeasured.label}. Faster shipping = fresher.`,
      signals,
    );
  }
  if (githubMeasured) {
    return metric(
      "deployment",
      githubMeasured.score,
      `Measured from public GitHub releases: ships ${githubMeasured.label}. Faster shipping = fresher.`,
      signals,
    );
  }

  // Only combine streams when neither alone reached the minimum release threshold.
  const combinedMeasured = measuredCadence(
    [...changelogDatesFound, ...githubDates].sort((a, b) => a - b),
  );
  if (combinedMeasured) {
    const sources =
      changelogDatesFound.length && githubDates.length
        ? "the public changelog and GitHub releases"
        : githubDates.length
          ? "public GitHub releases"
          : "the public changelog";
    return metric(
      "deployment",
      combinedMeasured.score,
      `Measured from ${sources}: ships ${combinedMeasured.label}. Faster shipping = fresher.`,
      signals,
    );
  }

  if (cadence && src) signals.push({ text: `Release cadence: ${cadence}`, sourceUrl: src });
  const s = cadence && src ? cadenceScore(cadence) : null;
  if (s === null)
    return metric(
      "deployment",
      null,
      cadence
        ? src
          ? `Release cadence "${cadence}" couldn't be mapped to a score.`
          : `Release cadence "${cadence}" was reported without a source, so it isn't scored.`
        : "No public release cadence found.",
      signals,
    );
  return metric(
    "deployment",
    s,
    `Ships ${(cadence ?? "").toLowerCase()}. Faster shipping = fresher.`,
    signals,
  );
}

function safeHostOf(url: string): string | null {
  try {
    return (
      new URL(url).hostname
        .toLowerCase()
        .replace(/^www\./, "")
        .replace(/\.$/, "") || null
    );
  } catch {
    return null;
  }
}

export function scoreAgentic(
  r: Research,
  officialAgentic: AgenticOfficialRecords | null = null,
  opts: { domain?: string; githubOrg?: string | null } = {},
): Metric {
  const a = r.agentic ?? {};
  const cleanDomain = (opts.domain ?? "")
    .trim()
    .toLowerCase()
    .replace(/^www\./, "")
    .replace(/\.$/, "");
  const sdkOpts = { domain: cleanDomain || null, githubOrg: opts.githubOrg ?? null };
  const sources = (a.sources ?? []).filter(isUrl);
  const hasResearchSources =
    sources.length > 0 ||
    isUrl(a.public_api_url) ||
    isUrl(a.openapi_url) ||
    isUrl(a.mcp_server_url) ||
    isUrl(a.sdk_or_cli_url);

  const officialMcpUrl = officialAgentic?.mcpServerUrl ?? officialAgentic?.manufactMcp?.serverUrl;
  const officialMcpTag =
    officialAgentic?.mcpSourceLabel ?? (officialAgentic?.manufactMcp ? "Manufact" : "MCP Registry");
  const officialLlmsUrl =
    officialAgentic?.llmsTxtUrl && isUrl(officialAgentic.llmsTxtUrl)
      ? officialAgentic.llmsTxtUrl
      : null;
  const rawOfficialSdkUrl =
    officialAgentic?.sdkOrCliUrl && isUrl(officialAgentic.sdkOrCliUrl)
      ? officialAgentic.sdkOrCliUrl
      : null;
  const officialSdkUrl =
    rawOfficialSdkUrl && isOfficialSdkOrCliUrl(rawOfficialSdkUrl, sdkOpts)
      ? rawOfficialSdkUrl
      : null;
  const explicitSdkUrl =
    isUrl(a.sdk_or_cli_url) && isOfficialSdkOrCliUrl(a.sdk_or_cli_url, sdkOpts)
      ? a.sdk_or_cli_url
      : null;

  type ChecklistDef = {
    key: Exclude<AgenticCheckKey, "isAgentic">;
    label: string;
    shortLabel: string;
    value: boolean | null;
    explicitUrl: string | null;
    officialUrl: string | null;
    officialTag: string | null;
    keywords: string[];
    penalty: number;
    validateUrl?: (url: string) => boolean;
    researchAllowed?: boolean;
  };

  const nonForumUrl = (url: string) => !isForumOrCommunityUrl(url, cleanDomain || undefined);
  const defs: ChecklistDef[] = [
    {
      key: "publicApi",
      label: "Public API",
      shortLabel: "API",
      value: a.public_api ?? null,
      explicitUrl:
        isUrl(a.public_api_url) && nonForumUrl(a.public_api_url) ? a.public_api_url : null,
      officialUrl:
        officialAgentic?.publicApiUrl &&
        isUrl(officialAgentic.publicApiUrl) &&
        nonForumUrl(officialAgentic.publicApiUrl)
          ? officialAgentic.publicApiUrl
          : null,
      officialTag:
        officialAgentic?.publicApiSourceLabel ??
        (officialAgentic?.openApiUrl ? (officialAgentic.openApiSourceLabel ?? "APIs.guru") : null),
      keywords: ["api", "developer", "docs", "graphql", "reference", "platform"],
      penalty: AGENTIC_CHECKLIST_POINTS.publicApi,
      validateUrl: nonForumUrl,
      researchAllowed: true,
    },
    {
      key: "openApi",
      label: "OpenAPI docs",
      shortLabel: "OpenAPI",
      value: a.openapi_docs ?? null,
      explicitUrl: isUrl(a.openapi_url) && nonForumUrl(a.openapi_url) ? a.openapi_url : null,
      officialUrl:
        officialAgentic?.openApiUrl &&
        isUrl(officialAgentic.openApiUrl) &&
        nonForumUrl(officialAgentic.openApiUrl)
          ? officialAgentic.openApiUrl
          : null,
      officialTag: officialAgentic?.openApiSourceLabel ?? "APIs.guru",
      keywords: ["openapi", "swagger", "api-catalog", "spec", "schema"],
      penalty: AGENTIC_CHECKLIST_POINTS.openApi,
      validateUrl: nonForumUrl,
      researchAllowed: true,
    },
    {
      key: "mcp",
      label: "MCP server",
      shortLabel: "MCP",
      value: a.mcp_server ?? null,
      explicitUrl:
        isUrl(a.mcp_server_url) && nonForumUrl(a.mcp_server_url) ? a.mcp_server_url : null,
      officialUrl:
        officialMcpUrl && isUrl(officialMcpUrl) && nonForumUrl(officialMcpUrl)
          ? officialMcpUrl
          : null,
      officialTag: officialMcpTag,
      keywords: ["mcp", "modelcontextprotocol", "model-context-protocol"],
      penalty: AGENTIC_CHECKLIST_POINTS.mcp,
      validateUrl: nonForumUrl,
      researchAllowed: true,
    },
    {
      key: "llmsTxt",
      label: "llms.txt",
      shortLabel: "llms.txt",
      value: null,
      explicitUrl: null,
      officialUrl: officialLlmsUrl,
      officialTag: officialAgentic?.llmsTxtSourceLabel ?? "llms.txt",
      keywords: [],
      penalty: AGENTIC_CHECKLIST_POINTS.llmsTxt,
      researchAllowed: false,
    },
    {
      key: "sdkOrCli",
      label: "SDK/CLI",
      shortLabel: "SDK/CLI",
      value: a.sdk_or_cli ?? null,
      explicitUrl: explicitSdkUrl,
      officialUrl: officialSdkUrl,
      officialTag:
        officialAgentic?.sdkOrCliSourceLabel ??
        (officialSdkUrl && safeHostOf(officialSdkUrl) === "github.com" ? "GitHub" : "SDK/CLI"),
      keywords: ["sdk", "cli", "client", "pypi.org", "npmjs.com", "pkg.go.dev"],
      penalty: AGENTIC_CHECKLIST_POINTS.sdkOrCli,
      validateUrl: (url) => isOfficialSdkOrCliUrl(url, sdkOpts),
      researchAllowed: true,
    },
  ];

  const claims = defs.map((def) => {
    const officialCheck = officialAgentic?.checks?.[def.key];
    const fallback =
      def.researchAllowed && def.value === true
        ? (sources.find(
            (url) =>
              def.keywords.some((keyword) => url.toLowerCase().includes(keyword)) &&
              (!def.validateUrl || def.validateUrl(url)),
          ) ?? null)
        : null;
    const rawSource =
      def.officialUrl ??
      (def.researchAllowed && def.value === true ? (def.explicitUrl ?? fallback) : null);
    const source = rawSource && isUrl(rawSource) ? rawSource : null;
    const fromOfficial = def.officialUrl !== null && source === def.officialUrl;

    let status: AgenticCheckStatus;
    let checkedUrl: string | null;
    if (source !== null) {
      status = "found";
      checkedUrl = source;
    } else if (officialCheck?.status === "not_found") {
      status = "not_found";
      checkedUrl = officialCheck.checkedUrl ?? null;
    } else if (def.researchAllowed && def.value === false && hasResearchSources) {
      status = "not_found";
      checkedUrl = officialCheck?.checkedUrl ?? sources[0] ?? def.explicitUrl ?? null;
    } else {
      status = "unknown";
      checkedUrl = officialCheck?.checkedUrl ?? null;
    }

    const note = officialCheck?.note;
    const sourceLabel =
      status === "found"
        ? fromOfficial
          ? (def.officialTag ?? undefined)
          : def.key === "sdkOrCli" && source && safeHostOf(source) === "github.com"
            ? "GitHub"
            : def.key === "sdkOrCli"
              ? "SDK/CLI"
              : undefined
        : undefined;

    return {
      ...def,
      source,
      fromOfficial,
      found: status === "found",
      status,
      checkedUrl,
      note,
      sourceLabel,
    };
  });

  const isAgentic = officialAgentic?.isAgentic ?? null;
  const hasIsAgentic = Boolean(isAgentic && isUrl(isAgentic.reportUrl));
  const readinessScore = hasIsAgentic ? Math.round(clamp(isAgentic!.score)) : null;
  const isAgenticCooked = readinessScore !== null ? clamp(100 - readinessScore) : null;
  const officialIsAgenticCheck = officialAgentic?.checks?.isAgentic;
  const isAgenticHostNote =
    hasIsAgentic && isAgentic!.scannedHost && isAgentic!.scannedHost !== cleanDomain
      ? `Scanned ${isAgentic!.scannedHost}`
      : officialIsAgenticCheck?.note;
  const isAgenticCheck: AgenticCheckRecord = hasIsAgentic
    ? {
        status: "found",
        checkedUrl: isAgentic!.reportUrl,
        sourceLabel: "Is Agentic",
        ...(isAgenticHostNote ? { note: isAgenticHostNote } : {}),
      }
    : officialIsAgenticCheck?.status === "not_found"
      ? {
          status: "not_found",
          checkedUrl: officialIsAgenticCheck.checkedUrl ?? null,
          ...(officialIsAgenticCheck.note ? { note: officialIsAgenticCheck.note } : {}),
        }
      : {
          status: "unknown",
          checkedUrl: officialIsAgenticCheck?.checkedUrl ?? null,
          ...(officialIsAgenticCheck?.note ? { note: officialIsAgenticCheck.note } : {}),
        };

  const agenticChecks: AgenticChecks = {
    publicApi: {
      status: claims[0]!.status,
      checkedUrl: claims[0]!.checkedUrl,
      ...(claims[0]!.sourceLabel ? { sourceLabel: claims[0]!.sourceLabel } : {}),
      ...(claims[0]!.note ? { note: claims[0]!.note } : {}),
    },
    openApi: {
      status: claims[1]!.status,
      checkedUrl: claims[1]!.checkedUrl,
      ...(claims[1]!.sourceLabel ? { sourceLabel: claims[1]!.sourceLabel } : {}),
      ...(claims[1]!.note ? { note: claims[1]!.note } : {}),
    },
    mcp: {
      status: claims[2]!.status,
      checkedUrl: claims[2]!.checkedUrl,
      ...(claims[2]!.sourceLabel ? { sourceLabel: claims[2]!.sourceLabel } : {}),
      ...(claims[2]!.note ? { note: claims[2]!.note } : {}),
    },
    llmsTxt: {
      status: claims[3]!.status,
      checkedUrl: claims[3]!.checkedUrl,
      ...(claims[3]!.sourceLabel ? { sourceLabel: claims[3]!.sourceLabel } : {}),
      ...(claims[3]!.note ? { note: claims[3]!.note } : {}),
    },
    sdkOrCli: {
      status: claims[4]!.status,
      checkedUrl: claims[4]!.checkedUrl,
      ...(claims[4]!.sourceLabel ? { sourceLabel: claims[4]!.sourceLabel } : {}),
      ...(claims[4]!.note ? { note: claims[4]!.note } : {}),
    },
    isAgentic: isAgenticCheck,
  };

  const sourced = claims.filter((claim) => claim.status === "found");
  const notFound = claims.filter((claim) => claim.status === "not_found");
  const hasExplicitChecklistChecks = claims.some(
    (claim) => officialAgentic?.checks?.[claim.key] !== undefined,
  );
  const hasAnyChecklistCheck =
    sourced.length > 0 || notFound.length > 0 || hasExplicitChecklistChecks;
  const hasChecklistData = hasAnyChecklistCheck || hasIsAgentic;

  const breakdown: MetricBreakdownItem[] = claims.map((claim) => {
    if (claim.status === "found") {
      return {
        label: claim.label,
        points: 0,
        maxPoints: claim.penalty,
        status: "found",
        sourceUrl: claim.source!,
        summary: claim.sourceLabel ? `Found (${claim.sourceLabel})` : "Found",
      };
    }
    if (claim.status === "not_found") {
      return {
        label: claim.label,
        points: claim.penalty,
        maxPoints: claim.penalty,
        status: "not_found",
        summary: claim.note ? `Checked, none found · ${claim.note}` : "Checked, none found",
      };
    }
    if (hasChecklistData) {
      return {
        label: claim.label,
        points: claim.penalty / 2,
        maxPoints: claim.penalty,
        status: "unknown",
        summary: claim.note ? `Not checked (neutral) · ${claim.note}` : "Not checked (neutral)",
      };
    }
    return {
      label: claim.label,
      points: 0,
      maxPoints: 0,
      status: "unknown",
      summary: claim.note ? `Not checked · ${claim.note}` : "Not checked",
    };
  });

  breakdown.push(
    hasIsAgentic && readinessScore !== null && isAgenticCooked !== null
      ? {
          label: "Is Agentic",
          points: isAgenticCooked,
          maxPoints: 100,
          status: "found",
          sourceUrl: isAgentic!.reportUrl,
          summary: `Readiness ${readinessScore}/100${isAgentic!.scannedHost ? ` (${isAgentic!.scannedHost})` : ""} · 35% blend`,
        }
      : isAgenticCheck.status === "not_found"
        ? {
            label: "Is Agentic",
            points: 0,
            maxPoints: 0,
            status: "not_found",
            summary: "Checked, none found",
          }
        : {
            label: "Is Agentic",
            points: 0,
            maxPoints: 0,
            status: "unknown",
            summary: isAgenticCheck.note ? `Not checked · ${isAgenticCheck.note}` : "Not checked",
          },
  );

  const signals: Signal[] = sourced.map((claim) => {
    if (claim.key === "llmsTxt") {
      const llmsHost = safeHostOf(claim.source!);
      return {
        text:
          llmsHost && cleanDomain && llmsHost !== cleanDomain
            ? `llms.txt: found (${llmsHost})`
            : "llms.txt: found",
        sourceUrl: claim.source!,
        sourceLabel: "llms.txt",
        evidenceLabel: "llms.txt",
      };
    }
    if (claim.key === "sdkOrCli") {
      const isGh =
        safeHostOf(claim.source!) === "github.com" ||
        Boolean(claim.officialTag?.startsWith("GitHub"));
      if (isGh) {
        const ghLabel =
          claim.officialTag && claim.officialTag.startsWith("GitHub")
            ? claim.officialTag
            : "GitHub";
        return {
          text: `SDK/CLI: found (${ghLabel})`,
          sourceUrl: claim.source!,
          sourceLabel: "GitHub",
          evidenceLabel: "GitHub",
        };
      }
      return {
        text:
          claim.officialTag && claim.officialTag !== "SDK/CLI"
            ? `SDK/CLI: found (${claim.officialTag})`
            : "SDK/CLI: found",
        sourceUrl: claim.source!,
        sourceLabel: "SDK/CLI",
        evidenceLabel: "SDK/CLI",
      };
    }
    return {
      text:
        claim.fromOfficial && claim.officialTag
          ? `${claim.label}: found (${claim.officialTag})`
          : `${claim.label}: found`,
      sourceUrl: claim.source!,
    };
  });

  if (
    officialAgentic?.manufactMcp &&
    typeof officialAgentic.manufactMcp.score === "number" &&
    isUrl(officialAgentic.manufactMcp.catalogUrl)
  ) {
    signals.push({
      text: `Manufact MCP score: ${Math.round(clamp(officialAgentic.manufactMcp.score))}/100 (${officialAgentic.manufactMcp.name})`,
      sourceUrl: officialAgentic.manufactMcp.catalogUrl,
      evidenceLabel: "Manufact",
    });
  }

  if (hasIsAgentic && readinessScore !== null) {
    const hostSuffix = isAgentic!.scannedHost ? ` · ${isAgentic!.scannedHost}` : "";
    signals.push({
      text: `Is Agentic (Vercel/Ora${hostSuffix}): ${readinessScore}/100 (${isAgentic!.scoreLabel})`,
      sourceUrl: isAgentic!.reportUrl,
      evidenceLabel: "Is Agentic",
    });
  }
  return readinessMetric(agenticChecks, breakdown, signals);
}

export function readinessMetric(
  agenticChecks: AgenticChecks,
  breakdown: MetricBreakdownItem[],
  signals: Signal[],
): Metric {
  const scan = breakdown.find((b) => b.label === "Is Agentic" && b.status === "found");
  const checklist = breakdown.filter((b) => b.label !== "Is Agentic");
  if (!scan && !checklist.some((b) => b.maxPoints > 0)) {
    return metric("agentic", null, "No Agentic checks or Is Agentic report.", signals, breakdown, {
      agenticChecks,
    });
  }
  const points = Object.entries(AGENTIC_CHECKLIST_POINTS).reduce((sum, [key, weight]) => {
    const status = agenticChecks[key as AgenticCheckKey].status;
    return sum + (status === "found" ? 0 : status === "not_found" ? weight : weight / 2);
  }, 0);
  const penalty = Math.round(points);
  const score = scan ? Math.round((65 * penalty + 35 * scan.points) / 100) : penalty;
  const explanation =
    "Found checks add zero, a verified absence adds the full penalty and an unknown check adds half." +
    (scan ? " The checklist supplies 65% and the Is Agentic scan supplies 35%." : "");
  return metric("agentic", score, explanation, signals, breakdown, { agenticChecks });
}

export function scoreHygiene(hygiene: HygieneOfficialRecords | null, domain = ""): Metric {
  if (!hygiene) {
    return metric(
      "hygiene",
      null,
      "No public DNS or RFC 9116 security.txt records observed for this domain.",
      [],
    );
  }
  const cleanDomain = domain
    .trim()
    .toLowerCase()
    .replace(/^www\./, "");
  const dohUrl = (name: string, rrtype: "TXT" | "CAA") =>
    `https://dns.google/resolve?name=${encodeURIComponent(name)}&type=${rrtype}`;
  const secTxtUrl = cleanDomain
    ? `https://${cleanDomain}/.well-known/security.txt`
    : "https://securitytxt.org/";

  const signals: Signal[] = [];
  const breakdown: MetricBreakdownItem[] = [];
  let points = 0;
  let observedMax = 0;

  if (hygiene.dmarc) {
    observedMax += 35;
    const p = hygiene.dmarc.policy;
    const pts = p === "reject" ? 0 : p === "quarantine" ? 10 : p === "none" ? 25 : 35;
    points += pts;
    const summary =
      p === "reject"
        ? "DMARC enforced (p=reject)"
        : p === "quarantine"
          ? "DMARC set to p=quarantine (p=reject recommended)"
          : p === "none"
            ? "DMARC monitor-only (p=none)"
            : "No _dmarc TXT record published";
    breakdown.push({ label: "DMARC", points: pts, maxPoints: 35, summary });
    signals.push({
      text: `DMARC (${cleanDomain ? `_dmarc.${cleanDomain}` : "_dmarc"}): ${summary}`,
      sourceUrl: dohUrl(cleanDomain ? `_dmarc.${cleanDomain}` : "example.com", "TXT"),
      evidenceLabel: "DNS",
    });
  }

  if (hygiene.spf) {
    observedMax += 25;
    const p = hygiene.spf.policy;
    const pts = p === "strict" ? 0 : p === "soft" ? 8 : p === "permissive" ? 20 : 25;
    points += pts;
    const summary =
      p === "strict"
        ? "SPF enforces hard fail (-all)"
        : p === "soft"
          ? "SPF uses soft fail (~all)"
          : p === "permissive"
            ? "SPF is permissive (+all / ?all / no all)"
            : "No v=spf1 record published";
    breakdown.push({ label: "SPF", points: pts, maxPoints: 25, summary });
    signals.push({
      text: `SPF (${cleanDomain || "domain"}): ${summary}`,
      sourceUrl: dohUrl(cleanDomain || "example.com", "TXT"),
      evidenceLabel: "DNS",
    });
  }

  if (hygiene.securityTxt) {
    observedMax += 15;
    const s = hygiene.securityTxt.status;
    const pts = s === "valid" ? 0 : s === "incomplete" ? 7 : s === "expired" ? 12 : 15;
    points += pts;
    const summary =
      s === "valid"
        ? `Valid RFC 9116 security.txt${hygiene.securityTxt.expiresAt ? ` (expires ${hygiene.securityTxt.expiresAt.slice(0, 10)})` : ""}`
        : s === "incomplete"
          ? "security.txt present but missing valid Expires date"
          : s === "expired"
            ? `security.txt expired (${hygiene.securityTxt.expiresAt?.slice(0, 10) ?? "past due"})`
            : "No /.well-known/security.txt disclosure file";
    breakdown.push({ label: "security.txt", points: pts, maxPoints: 15, summary });
    signals.push({
      text: `security.txt: ${summary}`,
      sourceUrl: secTxtUrl,
      evidenceLabel: "security.txt",
    });
  }

  if (hygiene.caa) {
    observedMax += 15;
    const ok = hygiene.caa.count > 0;
    const pts = ok ? 0 : 15;
    points += pts;
    const summary = ok
      ? `CAA restricts issuance${hygiene.caa.issuers.length ? ` (${hygiene.caa.issuers.slice(0, 3).join(", ")})` : ` (${hygiene.caa.count} record${hygiene.caa.count === 1 ? "" : "s"})`}`
      : "No DNS CAA records restricting CA issuance";
    breakdown.push({ label: "CAA", points: pts, maxPoints: 15, summary });
    signals.push({
      text: `CAA (${cleanDomain || "domain"}): ${summary}`,
      sourceUrl: dohUrl(cleanDomain || "example.com", "CAA"),
      evidenceLabel: "DNS",
    });
  }

  if (typeof hygiene.dnssec === "boolean") {
    observedMax += 10;
    const pts = hygiene.dnssec ? 0 : 10;
    points += pts;
    const summary = hygiene.dnssec ? "DNSSEC validated (AD bit set)" : "DNSSEC not enabled";
    breakdown.push({ label: "DNSSEC", points: pts, maxPoints: 10, summary });
    signals.push({
      text: `DNSSEC (${cleanDomain || "domain"}): ${summary}`,
      sourceUrl: dohUrl(cleanDomain || "example.com", "TXT"),
      evidenceLabel: "DNS",
    });
  }

  if (hygiene.postQuantumTls) {
    observedMax += 10;
    const pts = hygiene.postQuantumTls.supported ? 0 : 10;
    points += pts;
    const summary = hygiene.postQuantumTls.supported
      ? `Hybrid post-quantum TLS supported${hygiene.postQuantumTls.kex ? ` (${hygiene.postQuantumTls.kex})` : ""}`
      : "No hybrid post-quantum TLS key exchange detected";
    breakdown.push({ label: "Post-quantum TLS", points: pts, maxPoints: 10, summary });
    signals.push({
      text: `Post-quantum TLS (${cleanDomain || "domain"}): ${summary}`,
      sourceUrl: hygiene.postQuantumTls.sourceUrl,
      evidenceLabel: "Cloudflare Radar",
    });
  }

  if (hygiene.webPerformance) {
    observedMax += 10;
    const perfScore = Math.round(clamp(hygiene.webPerformance.performanceScore));
    const pts = Math.round(((100 - perfScore) / 100) * 10);
    points += pts;
    const lcpText =
      typeof hygiene.webPerformance.lcpMs === "number"
        ? `, LCP ${(hygiene.webPerformance.lcpMs / 1000).toFixed(1)}s`
        : "";
    const summary = `Mobile PageSpeed ${perfScore}/100${lcpText}`;
    breakdown.push({ label: "Web speed", points: pts, maxPoints: 10, summary });
    signals.push({
      text: `Web speed (${cleanDomain || "domain"}): ${summary}`,
      sourceUrl: hygiene.webPerformance.sourceUrl,
      evidenceLabel: "PageSpeed",
    });
  }

  if (observedMax === 0) {
    return metric(
      "hygiene",
      null,
      "No public DNS or RFC 9116 security.txt records observed for this domain.",
      [],
    );
  }

  const normalized = Math.round(clamp((points / observedMax) * 100));
  const summaryParts = breakdown.map((b) => `${b.label}: ${b.points}/${b.maxPoints}`);
  return metric(
    "hygiene",
    normalized,
    `Email & web hygiene checks (${summaryParts.join(" · ")}). Lower penalty reflects stricter spoofing and disclosure controls.`,
    signals,
    breakdown,
  );
}

function measuredShare(m: Metric) {
  if (m.noData || m.score === null || m.key === "toolTiers") return 0;
  if (m.key !== "vulnerabilities") return 1;
  const full = OPERATING_WEIGHTS.vulnerabilities;
  return Math.min(1, Math.max(0, (m.remediation?.limitedWeight ?? full) / full));
}

/** A null is unknown. Only verified observations can move a component away from 50. */
export function operatingSubtotal(metrics: readonly Metric[]) {
  let points = 5000;
  for (const m of metrics) {
    if (m.key === "aiNative" || m.key === "toolTiers") continue;
    const value = m.key === "security" && m.breachFloor ? (m.rawScore ?? m.score) : m.score;
    points += OPERATING_WEIGHTS[m.key] * measuredShare(m) * ((value ?? 50) - 50);
  }
  // One rounding step after all seven inputs, with tolerance only for FP noise at half points.
  return Math.round(clamp(points / 100) + 1e-10);
}

/** Projections for saved v11 reports must still use the split they were scored with. */
export function rawScoreFromMetrics(metrics: readonly Metric[], methodVersion?: string) {
  const security = metrics.find((m) => m.key === "security");
  if (!security || security.noData || security.score === null) return null;
  const operations = operatingSubtotal(metrics);
  const ai = metrics.find((m) => m.key === "aiNative" && !m.noData)?.score ?? 50;
  const raw =
    methodVersion === "v11-ai-native"
      ? (2 * operations + ai) / 3
      : (operations * OPERATIONS_WEIGHT + ai * AI_NATIVE_WEIGHT) / 100;
  return security.breachFloor ? applyBreachFloor(raw) : Number(raw.toFixed(6));
}

export function combine(metrics: Metric[]): {
  score: number | null;
  incomplete: boolean;
  missingMetrics: string[];
  autoCookedReason?: string;
} {
  for (const m of metrics) {
    m.baseWeight = m.key === "toolTiers" ? 0 : WEIGHTS[m.key];
    m.usedWeight = m.baseWeight * measuredShare(m);
  }
  const missingMetrics = metrics.filter((m) => m.noData).map((m) => m.name);
  const score = rawScoreFromMetrics(metrics);
  const breachFloor = score !== null && metrics.some((m) => m.key === "security" && m.breachFloor);
  return {
    score,
    incomplete: score === null,
    missingMetrics,
    ...(breachFloor ? { autoCookedReason: BREACH_AUTO_COOKED_REASON } : {}),
  };
}

export const DEPLOYMENT_CHECKS = [
  "Context",
  "Authorization",
  "Background work or recovery",
  "Verification",
  "Run history",
  "Spending limit",
] as const;
const OUTCOME_FACTORS = [0, 0.5, 0.75, 1] as const;

export function scoreAiNative(domain: string, evidence?: AiNativeEvidence): Metric {
  const unknown = () =>
    metric(
      "aiNative",
      null,
      "No qualifying review for this domain. The AI component stays at 50. Missing evidence says nothing about adoption.",
      [],
    );
  if (!evidence || evidence.domain !== domain.trim().toLowerCase()) return unknown();
  const { model, product, deployment } = evidence;
  let modelCredit: number | null = null;
  let productCredit: number | null = null;
  let deploymentChecks = 0;
  const signals: Signal[] = [];
  if (
    model &&
    [model.total, model.tied, model.below].every(Number.isSafeInteger) &&
    model.total > 1 &&
    model.tied > 0 &&
    model.below >= 0 &&
    model.below + model.tied <= model.total &&
    isUrl(model.source)
  ) {
    const percentile = (100 * (model.below + (model.tied - 1) / 2)) / (model.total - 1);
    modelCredit = Math.max(0, 2 * percentile - 100);
    signals.push({
      text: `${model.name} by ${model.developer} (${model.date}) scored at percentile ${Number(percentile.toFixed(2))} among ${model.total} accessible models in Epoch AI’s ECI.`,
      sourceUrl: model.source,
      aiEvidence: "model",
      sourceLabel: "Epoch AI",
      moreSources: ["https://epoch.ai/eci"],
    });
  }
  if (
    product &&
    ["Lab", "Application", "Infrastructure"].includes(product.role) &&
    product.sources[0] &&
    isUrl(product.sources[0]) &&
    [0, 1, 2].includes(product.work) &&
    [0, 1, 2].includes(product.technology) &&
    [0, 1, 2, 3].includes(product.outcome)
  ) {
    const factor = OUTCOME_FACTORS[product.outcome]!;
    productCredit = (20 * product.work + 15 * product.technology + 10 * product.outcome) * factor;
    signals.push({
      text: `${product.note} Work ${product.work}/2, technology ${product.technology}/2 and outcomes ${product.outcome}/3. Evidence factor ${factor * 100}%.`,
      sourceUrl: product.sources[0],
      aiEvidence: "product",
      moreSources: product.sources.slice(1),
    });
  }
  if (
    deployment &&
    deployment.check.length === DEPLOYMENT_CHECKS.length &&
    deployment.sources[0] &&
    isUrl(deployment.sources[0])
  ) {
    const practices = deployment.check.flatMap((note, i) =>
      note?.trim() ? [`${DEPLOYMENT_CHECKS[i]} — ${note}`] : [],
    );
    deploymentChecks = practices.length;
    if (deploymentChecks)
      signals.push({
        text: [deployment.name, ...practices, deployment.note].filter(Boolean).join(" · "),
        sourceUrl: deployment.sources[0],
        aiEvidence: "deployment",
        moreSources: deployment.sources.slice(1),
      });
  }
  if (!signals.length) {
    const neutral = evidence.neutral;
    if (!neutral?.reason.trim() || strictDayToUtcMs(evidence.reviewedOn) === null) return unknown();
    const sources = neutral.sources.filter((url) => safePublicUrl(url));
    return {
      ...metric(
        "aiNative",
        null,
        `${neutral.reason.trim()} The AI component stays neutral at 50.`,
        [],
      ),
      neutralAiReview: { reviewedOn: evidence.reviewedOn, sources },
    };
  }
  const best = Math.max(modelCredit ?? 0, productCredit ?? 0);
  const credit = best + ((100 - best) * deploymentChecks) / 24;
  const round = (n: number) => Number(n.toFixed(6));
  const explanation = [
    modelCredit === null ? "" : `Model credit ${Number(modelCredit.toFixed(2))}/100.`,
    productCredit === null ? "" : `Product credit ${productCredit}/100.`,
    modelCredit !== null && productCredit !== null ? "Only the higher credit counts." : "",
    deploymentChecks
      ? `The review found ${deploymentChecks} of 6 internal practices. That closes ${Number(((deploymentChecks * 100) / 24).toFixed(2))}% of the remaining gap.`
      : "No internal deployment credit was assigned.",
    `The resulting credit of ${Number(credit.toFixed(2))}/100 lowers this component from 50 by half that credit.`,
  ]
    .filter(Boolean)
    .join(" ");
  return {
    ...metric("aiNative", 50 - credit / 2, explanation, signals),
    aiNative: {
      reviewedOn: evidence.reviewedOn,
      modelCredit: modelCredit === null ? null : round(modelCredit),
      productCredit,
      deploymentChecks,
      credit: round(credit),
    },
  };
}

function collectDatedReleaseSources(
  page: ChangelogPage | null,
  github: GithubReleaseRecords | null,
  now: number,
): {
  changelogDatesFound: number[];
  changelogUrl: string | null;
  changelogFeedUrl: string | null;
  githubDatesForAcceleration: number[];
  githubOrgUrl: string | null;
} {
  const inWindow = (arr: string[]) =>
    arr
      .map((date) => Date.parse(date))
      .filter(
        (date) => Number.isFinite(date) && date <= now && now - date <= CHANGELOG_WINDOW_DAYS * DAY,
      )
      .sort((a, b) => a - b);

  const changelogUrl = page && isUrl(page.url) ? page.url : null;
  const feedDates =
    changelogUrl && page && Array.isArray(page.feedDates) && page.feedDates.length
      ? inWindow(page.feedDates)
      : [];
  const markdownDates =
    !feedDates.length && changelogUrl && page
      ? changelogDates(page.markdown, now).filter((ts) => ts <= now)
      : [];
  const changelogDatesFound = feedDates.length ? feedDates : markdownDates;
  const changelogFeedUrl =
    feedDates.length && page?.feedUrl && isUrl(page.feedUrl) ? page.feedUrl : null;

  const githubOrgUrl = github && isUrl(github.orgUrl) ? github.orgUrl : null;
  const hasPerRepoDates = (github?.repos ?? []).some((repo) => Array.isArray(repo.dates));
  const perRepoRaw = hasPerRepoDates
    ? (github?.repos ?? []).flatMap((repo) => (Array.isArray(repo.dates) ? repo.dates : []))
    : [];
  const perRepoDates = hasPerRepoDates ? inWindow(perRepoRaw) : [];
  const githubDatesForAcceleration =
    hasPerRepoDates && perRepoDates.length ? perRepoDates : inWindow(github?.dates ?? []);

  return {
    changelogDatesFound,
    changelogUrl,
    changelogFeedUrl,
    githubDatesForAcceleration,
    githubOrgUrl,
  };
}

export type ShippingAccelerationResult = {
  score: number;
  unknown: boolean;
  recentDays: number;
  priorDays: number;
  ratio: number | null;
  detail: string;
  signalText: string | null;
  sourceUrl?: string;
  moreSources?: string[];
};

export function scoreShippingAcceleration(
  page: ChangelogPage | null = null,
  github: GithubReleaseRecords | null = null,
  now = Date.now(),
): ShippingAccelerationResult {
  const {
    changelogDatesFound,
    changelogUrl,
    changelogFeedUrl,
    githubDatesForAcceleration,
    githubOrgUrl,
  } = collectDatedReleaseSources(page, github, now);

  const todayUtc = Math.floor(now / DAY) * DAY;
  const distinctDays = new Set<number>();
  let usedChangelog = false;
  let usedGithub = false;

  for (const ts of changelogDatesFound) {
    if (!Number.isFinite(ts) || ts > now) continue;
    distinctDays.add(Math.floor(ts / DAY) * DAY);
    usedChangelog = true;
  }
  for (const ts of githubDatesForAcceleration) {
    if (!Number.isFinite(ts) || ts > now) continue;
    distinctDays.add(Math.floor(ts / DAY) * DAY);
    usedGithub = true;
  }

  let recentDays = 0;
  let priorDays = 0;
  for (const dayMs of distinctDays) {
    if (dayMs > todayUtc - 90 * DAY && dayMs <= todayUtc) {
      recentDays += 1;
    } else if (dayMs > todayUtc - 180 * DAY && dayMs <= todayUtc - 90 * DAY) {
      priorDays += 1;
    }
  }

  const contributingSources = [
    ...(usedChangelog && changelogUrl ? [changelogUrl] : []),
    ...(usedGithub && githubOrgUrl ? [githubOrgUrl] : []),
    ...(usedChangelog && changelogFeedUrl ? [changelogFeedUrl] : []),
  ];
  const fallbackSources = [
    ...(changelogUrl ? [changelogUrl] : []),
    ...(githubOrgUrl ? [githubOrgUrl] : []),
  ];
  const primaryList = contributingSources.length ? contributingSources : fallbackSources;
  const sourceUrl = primaryList[0];
  const moreSources = sourceUrl ? dedupeSourceUrls(primaryList.slice(1), [sourceUrl]) : [];

  return releaseTrend(recentDays, priorDays, sourceUrl, moreSources);
}

export function releaseTrend(
  recentDays: number,
  priorDays: number,
  sourceUrl?: string,
  moreSources: string[] = [],
): ShippingAccelerationResult {
  const unknown = recentDays + priorDays < 2;
  const signalText = unknown
    ? null
    : `Dated releases: ${recentDays} in the last 90 days vs ${priorDays} in the 90 days before`;
  return {
    score: unknown ? 50 : 50 - (40 * (recentDays - priorDays)) / (recentDays + priorDays + 6),
    unknown,
    recentDays,
    priorDays,
    ratio: priorDays > 0 ? recentDays / priorDays : null,
    detail: signalText ?? "Fewer than two dated release days. The trend stays at 50.",
    signalText,
    ...(sourceUrl ? { sourceUrl } : {}),
    ...(moreSources.length ? { moreSources } : {}),
  };
}

export function releaseTrendMetric(trend: ShippingAccelerationResult): Metric {
  const signals: Signal[] = [];
  if (trend.signalText && trend.sourceUrl) {
    signals.push({
      text: trend.signalText,
      sourceUrl: trend.sourceUrl,
      ...(trend.moreSources?.length ? { moreSources: trend.moreSources } : {}),
    });
  }
  return metric(
    "rateOfChange",
    trend.unknown ? null : trend.score,
    "Compares distinct UTC release days in consecutive 90-day windows. Six extra days in the denominator dampen swings in small samples.",
    signals,
    [
      {
        label: "Shipping acceleration",
        points: trend.score,
        maxPoints: 100,
        summary: trend.detail,
        status: trend.unknown ? "unknown" : "found",
        ...(trend.sourceUrl ? { sourceUrl: trend.sourceUrl } : {}),
      },
    ],
  );
}

export function scoreRateOfChange(
  page: ChangelogPage | null = null,
  github: GithubReleaseRecords | null = null,
  now = Date.now(),
): Metric {
  return releaseTrendMetric(scoreShippingAcceleration(page, github, now));
}

export function buildScore(
  r: Research,
  news: NewsArticle[],
  now: number,
  official: OfficialRecords = {},
  companyName = "",
  domain = "",
) {
  ({ research: r, news } = splitIncidents(r, news));
  const metrics = [
    scoreSecurity(
      r,
      news,
      now,
      official.sec ?? [],
      companyName,
      official.security ?? null,
      official.subprocessorBreaches ?? [],
    ),
    scoreHygiene(official.hygiene ?? null, domain),
    scoreVulnerabilities(
      r,
      now,
      official.nvd ?? null,
      official.cves ?? [],
      official.kev ?? null,
      official.csaf ?? null,
      domain,
      official.github?.org ?? null,
    ),
    scoreDeployment(r, official.changelog ?? null, now, official.github ?? null),
    scoreReliability(r, now, official.statusPage ?? null, companyName),
    scoreAgentic(r, official.agentic ?? null, {
      domain,
      githubOrg: official.github?.org ?? null,
    }),
    scoreRateOfChange(official.changelog ?? null, official.github ?? null, now),
    scoreAiNative(domain, official.aiNative),
  ];
  return { metrics, ...combine(metrics) };
}

import { evidenceCoverage } from "./metric-evidence";

export function evidenceSummary(r: BoomerResult): {
  scoredMetrics: number;
  totalMetrics: number;
  signalCount: number;
  officialSources: string[];
} {
  const found = new Set<string>();
  const companyDomain = r.company?.domain ?? "";
  let signalCount = 0;
  for (const m of r.metrics) {
    signalCount += m.signals.length;
    for (const s of m.signals) {
      if (/^SEC filing\b/.test(s.text) || s.sourceUrl.includes("sec.gov")) found.add("SEC");
      if (s.sourceUrl.includes("haveibeenpwned.com")) found.add("HIBP");
      if (/\(Disclose\.io\)/.test(s.text)) found.add("Disclose.io");
      if (/^FedRAMP Authorized\b/.test(s.text) || s.sourceUrl.includes("marketplace.fedramp.gov"))
        found.add("FedRAMP");
      if (
        s.evidenceLabel === "DNS" ||
        s.sourceUrl.includes("dns.google/resolve") ||
        s.sourceUrl.includes("cloudflare-dns.com")
      )
        found.add("DNS");
      if (s.evidenceLabel === "security.txt" || s.sourceUrl.includes("/.well-known/security.txt"))
        found.add("security.txt");
      if (/^NVD sample:/.test(s.text) || s.sourceUrl.includes("nvd.nist.gov")) found.add("NVD");
      if (
        s.evidenceLabel === "CVE.org timeline" ||
        s.evidenceLabel === "CVE record" ||
        s.evidenceLabel === "advisory date" ||
        s.sourceUrl.includes("cve.org") ||
        s.sourceUrl.includes("cveawg.mitre.org") ||
        s.evidenceUrl?.includes("cve.org") ||
        s.evidenceUrl?.includes("cveawg.mitre.org")
      )
        found.add("CVE.org");
      if (s.evidenceLabel === "OSV / GitHub fix") found.add("OSV");
      if (s.evidenceLabel === "GitHub security advisory") found.add("GHSA");
      if (/EPSS \d+%/.test(s.text)) found.add("EPSS");
      if (/^CISA KEV lists\b/.test(s.text)) found.add("CISA KEV");
      if (/^Vendor CSAF feed\b/.test(s.text) || s.evidenceLabel === "vendor CSAF advisory")
        found.add("CSAF");
      if (
        (isVendorAdvisoryLabel(s.sourceLabel) &&
          isVendorAdvisoryHost(s.sourceUrl, companyDomain)) ||
        (isVendorAdvisoryLabel(s.evidenceLabel) &&
          isVendorAdvisoryHost(s.evidenceUrl ?? s.sourceUrl, companyDomain)) ||
        (/\(\s*vendor advisory\s*\)/i.test(s.text) &&
          isVendorAdvisoryHost(s.sourceUrl, companyDomain))
      )
        found.add("Vendor advisory");
      if (
        /^GitHub org\b/.test(s.text) ||
        s.evidenceLabel?.startsWith("GitHub") ||
        s.text.includes("(GitHub)") ||
        s.text.includes("(GitHub org)") ||
        s.text.includes("(GitHub, as of ")
      )
        found.add("GitHub");
      if (/^Changelog feed:/.test(s.text)) found.add("Changelog feed");
      if (s.text.includes("(official feed checked)")) found.add("Status feed");
      if (s.text.includes("(APIs.guru)")) found.add("APIs.guru");
      if (s.text.includes("(MCP Registry)")) found.add("MCP Registry");
      if (s.evidenceLabel === "llms.txt" || s.sourceLabel === "llms.txt") found.add("llms.txt");
      if (s.evidenceLabel === "SDK/CLI" || s.sourceLabel === "SDK/CLI") found.add("SDK/CLI");
      if (
        s.evidenceLabel === "Manufact" ||
        s.text.includes("(Manufact)") ||
        s.sourceUrl.includes("manufact.com")
      )
        found.add("Manufact");
      if (s.evidenceLabel === "Is Agentic" || s.sourceUrl.includes("is-agentic.com"))
        found.add("Is Agentic");
      if (s.evidenceLabel === "Cloudflare Radar" || s.sourceUrl.includes("radar.cloudflare.com"))
        found.add("Cloudflare Radar");
      if (s.evidenceLabel === "PageSpeed" || s.sourceUrl.includes("pagespeed.web.dev"))
        found.add("PageSpeed");
    }
  }
  const order = [
    "SEC",
    "HIBP",
    "Disclose.io",
    "FedRAMP",
    "DNS",
    "security.txt",
    "Cloudflare Radar",
    "PageSpeed",
    "NVD",
    "CVE.org",
    "OSV",
    "GHSA",
    "EPSS",
    "CISA KEV",
    "CSAF",
    "Vendor advisory",
    "GitHub",
    "Changelog feed",
    "Status feed",
    "APIs.guru",
    "MCP Registry",
    "llms.txt",
    "SDK/CLI",
    "Manufact",
    "Is Agentic",
  ];
  return {
    scoredMetrics: evidenceCoverage(r.metrics).observed,
    totalMetrics: r.metrics.length,
    signalCount,
    officialSources: order.filter((label) => found.has(label)),
  };
}
