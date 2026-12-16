import { canReuseMethod } from "./history";
import { AI_LABS, YC_COMPANIES, type CohortCompany } from "./cohorts";
import { FORTUNE_500, type Fortune500Company } from "./fortune500";
import { normalizePublicDomain } from "./trust-policy";

export const CREDITS_PER_LOOKUP = 22;
export const USD_PER_LOOKUP_LOW = 0.013;
export const USD_PER_LOOKUP_HIGH = 0.033;
export const TIMEOUT_FIX_DEPLOYED_AT = "2026-12-10T21:00:00.000Z";
export const BACKFILL_RESET_STATE_ID = "backfill_reset_max_attempts_v9";
export const BACKFILL_TIERS = ["T0", "T1", "T2", "T3", "T4", "T5"] as const;
export const PRIORITY_MIGRATION_SQL = [
  "ALTER TABLE public.score_queue ADD COLUMN IF NOT EXISTS priority smallint NOT NULL DEFAULT 100;",
  "CREATE INDEX IF NOT EXISTS score_queue_status_priority_created_idx ON public.score_queue (status, priority, created_at);",
].join("\n");

export type BackfillTier = (typeof BACKFILL_TIERS)[number];
export type BackfillBucket = "A" | "B";
export type BackfillActionKind =
  "insert" | "requeueDone" | "lowerPriority" | "resetFailed" | "unchanged" | "skipFailed";

export type BackfillLookupInput = {
  domain: string;
  name: string | null;
  score: number | null;
  incomplete: boolean | null;
  scored_at: string | null;
  created_at: string | null;
  method_version?: string | null;
};

export type BackfillQueueInput = {
  domain: string;
  company_name: string;
  status: string;
  attempts: number;
  last_error: string | null;
  priority?: number | null;
  created_at: string;
  updated_at: string;
};

export type BackfillLogoInput = {
  domain: string;
  fetched_at: string | null;
};

export type BackfillFeedInput = {
  domain: string | null;
  company_name: string;
};

export type BackfillTierCounts = {
  bucketA: number;
  bucketB: number;
  total: number;
};

export type BackfillPlanItem = {
  domain: string;
  companyName: string;
  tier: BackfillTier;
  bucket: BackfillBucket;
  priority: number;
  action: BackfillActionKind;
  existingStatus: string | null;
};

export type BackfillPlan = {
  tiers: Record<BackfillTier, BackfillTierCounts>;
  bucketA: number;
  bucketB: number;
  total: number;
  estimatedCredits: number;
  estimatedUsd: { low: number; high: number };
  dailyCap: number;
  daysAtCap: number | null;
  actions: Record<BackfillActionKind, number>;
  items: BackfillPlanItem[];
};

export function tierLabelForPriority(priority: number | null | undefined): BackfillTier | "urgent" {
  if (typeof priority !== "number" || !Number.isFinite(priority)) return "T5";
  if (priority < 10) return "urgent";
  if (priority < 100) return "T0";
  if (priority < 200) return "T1";
  if (priority < 300) return "T2";
  if (priority < 400) return "T3";
  if (priority < 1000) return "T4";
  return "T5";
}

export function isLookupCurrentAndComplete(
  lookup: Pick<BackfillLookupInput, "incomplete" | "score" | "method_version"> | null | undefined,
  currentMethodVersion: string,
): boolean {
  return Boolean(
    lookup &&
    lookup.incomplete === false &&
    typeof lookup.score === "number" &&
    Number.isFinite(lookup.score) &&
    canReuseMethod(lookup.method_version, currentMethodVersion),
  );
}

export function isMissingPriorityColumnError(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const record = error as Record<string, unknown>;
  const code = typeof record["code"] === "string" ? record["code"] : "";
  const message = typeof record["message"] === "string" ? record["message"] : "";
  if (code === "42703" || code === "PGRST204") {
    return !message || /priority/i.test(message);
  }
  return /priority/i.test(message) && /does not exist|schema cache|could not find/i.test(message);
}

function normalizeDomainKey(raw: string | null | undefined): string | null {
  return normalizePublicDomain(raw);
}

function emptyTierCounts(): Record<BackfillTier, BackfillTierCounts> {
  return {
    T0: { bucketA: 0, bucketB: 0, total: 0 },
    T1: { bucketA: 0, bucketB: 0, total: 0 },
    T2: { bucketA: 0, bucketB: 0, total: 0 },
    T3: { bucketA: 0, bucketB: 0, total: 0 },
    T4: { bucketA: 0, bucketB: 0, total: 0 },
    T5: { bucketA: 0, bucketB: 0, total: 0 },
  };
}

function compareOptionalAsc(a: string | null | undefined, b: string | null | undefined): number {
  const cleanA = typeof a === "string" && a.trim() ? a.trim() : null;
  const cleanB = typeof b === "string" && b.trim() ? b.trim() : null;
  if (cleanA && cleanB) return cleanA.localeCompare(cleanB);
  if (cleanA) return -1;
  if (cleanB) return 1;
  return 0;
}

export function buildBackfillPlan(input: {
  lookups: readonly BackfillLookupInput[];
  scoreQueue: readonly BackfillQueueInput[];
  brandLogos: readonly BackfillLogoInput[];
  feedItems: readonly BackfillFeedInput[];
  homepageDomains: readonly string[];
  leaderboardDomains: readonly string[];
  currentMethodVersion: string;
  dailyCap: number;
  resetFailedBeforeIso?: string;
  alreadyResetMaxAttempts?: boolean;
  aiLabs?: readonly CohortCompany[];
  ycCompanies?: readonly CohortCompany[];
  fortune500?: readonly Fortune500Company[];
}): BackfillPlan {
  const aiLabs = input.aiLabs ?? AI_LABS;
  const ycCompanies = input.ycCompanies ?? YC_COMPANIES;
  const fortune500 = input.fortune500 ?? FORTUNE_500;
  const resetFailedBeforeIso = input.resetFailedBeforeIso ?? TIMEOUT_FIX_DEPLOYED_AT;
  const alreadyResetMaxAttempts = Boolean(input.alreadyResetMaxAttempts);

  const lookupByDomain = new Map<string, BackfillLookupInput>();
  for (const row of input.lookups) {
    const domain = normalizeDomainKey(row.domain);
    if (domain && !lookupByDomain.has(domain)) lookupByDomain.set(domain, { ...row, domain });
  }

  const queueByDomain = new Map<string, BackfillQueueInput>();
  for (const row of input.scoreQueue) {
    const domain = normalizeDomainKey(row.domain);
    if (domain && !queueByDomain.has(domain)) queueByDomain.set(domain, { ...row, domain });
  }

  const logoByDomain = new Map<string, BackfillLogoInput>();
  for (const row of input.brandLogos) {
    const domain = normalizeDomainKey(row.domain);
    if (domain && !logoByDomain.has(domain)) logoByDomain.set(domain, { ...row, domain });
  }

  const feedNameByDomain = new Map<string, string>();
  for (const row of input.feedItems) {
    const domain = normalizeDomainKey(row.domain);
    if (domain && !feedNameByDomain.has(domain) && row.company_name.trim()) {
      feedNameByDomain.set(domain, row.company_name.trim());
    }
  }

  const cohortNameByDomain = new Map<string, string>();
  for (const entry of [...aiLabs, ...ycCompanies, ...fortune500]) {
    const domain = normalizeDomainKey(entry.domain);
    if (domain && !cohortNameByDomain.has(domain)) {
      cohortNameByDomain.set(domain, entry.company);
    }
  }

  const universe = new Set<string>([
    ...lookupByDomain.keys(),
    ...queueByDomain.keys(),
    ...logoByDomain.keys(),
    ...feedNameByDomain.keys(),
    ...cohortNameByDomain.keys(),
  ]);
  for (const d of [...input.homepageDomains, ...input.leaderboardDomains]) {
    const clean = normalizeDomainKey(d);
    if (clean) universe.add(clean);
  }

  const eligible = new Set<string>();
  for (const domain of universe) {
    const lookup = lookupByDomain.get(domain);
    if (!isLookupCurrentAndComplete(lookup, input.currentMethodVersion)) {
      eligible.add(domain);
    }
  }

  const tierAssignments = new Map<string, { tier: BackfillTier; priority: number }>();

  let t0Idx = 0;
  for (const raw of input.homepageDomains) {
    const domain = normalizeDomainKey(raw);
    if (!domain || !eligible.has(domain) || tierAssignments.has(domain)) continue;
    tierAssignments.set(domain, { tier: "T0", priority: Math.min(99, 10 + t0Idx) });
    t0Idx += 1;
  }

  let t1Idx = 0;
  for (const raw of input.leaderboardDomains) {
    const domain = normalizeDomainKey(raw);
    if (!domain || !eligible.has(domain) || tierAssignments.has(domain)) continue;
    tierAssignments.set(domain, { tier: "T1", priority: Math.min(199, 100 + t1Idx) });
    t1Idx += 1;
  }

  for (const entry of [...aiLabs].sort((a, b) => a.rank - b.rank)) {
    const domain = normalizeDomainKey(entry.domain);
    if (!domain || !eligible.has(domain) || tierAssignments.has(domain)) continue;
    tierAssignments.set(domain, { tier: "T2", priority: Math.min(299, 200 + entry.rank) });
  }

  for (const entry of [...ycCompanies].sort((a, b) => a.rank - b.rank)) {
    const domain = normalizeDomainKey(entry.domain);
    if (!domain || !eligible.has(domain) || tierAssignments.has(domain)) continue;
    tierAssignments.set(domain, { tier: "T3", priority: Math.min(399, 300 + entry.rank) });
  }

  for (const entry of [...fortune500].sort((a, b) => a.rank - b.rank)) {
    const domain = normalizeDomainKey(entry.domain);
    if (!domain || !eligible.has(domain) || tierAssignments.has(domain)) continue;
    tierAssignments.set(domain, { tier: "T4", priority: Math.min(999, 400 + entry.rank) });
  }

  const t5Domains = [...eligible]
    .filter((domain) => !tierAssignments.has(domain))
    .sort((a, b) => {
      const lookupA = lookupByDomain.get(a);
      const lookupB = lookupByDomain.get(b);
      if (lookupA && !lookupB) return -1;
      if (!lookupA && lookupB) return 1;
      if (lookupA && lookupB) {
        const tsDiff = compareOptionalAsc(
          lookupA.scored_at ?? lookupA.created_at,
          lookupB.scored_at ?? lookupB.created_at,
        );
        if (tsDiff !== 0) return tsDiff;
        return a.localeCompare(b);
      }
      const logoDiff = compareOptionalAsc(
        logoByDomain.get(a)?.fetched_at,
        logoByDomain.get(b)?.fetched_at,
      );
      if (logoDiff !== 0) return logoDiff;
      return a.localeCompare(b);
    });

  t5Domains.forEach((domain, idx) => {
    tierAssignments.set(domain, { tier: "T5", priority: Math.min(30_000, 1000 + idx) });
  });

  const tiers = emptyTierCounts();
  const actions: Record<BackfillActionKind, number> = {
    insert: 0,
    requeueDone: 0,
    lowerPriority: 0,
    resetFailed: 0,
    unchanged: 0,
    skipFailed: 0,
  };
  let bucketA = 0;
  let bucketB = 0;
  const items: BackfillPlanItem[] = [];

  for (const domain of eligible) {
    const assignment = tierAssignments.get(domain)!;
    const lookup = lookupByDomain.get(domain);
    const existing = queueByDomain.get(domain);
    const bucket: BackfillBucket = lookup ? "A" : "B";
    if (bucket === "A") {
      bucketA += 1;
      tiers[assignment.tier].bucketA += 1;
    } else {
      bucketB += 1;
      tiers[assignment.tier].bucketB += 1;
    }
    tiers[assignment.tier].total += 1;

    let action: BackfillActionKind;
    if (!existing) {
      action = "insert";
    } else if (existing.status === "done") {
      action = "requeueDone";
    } else if (existing.status === "queued" || existing.status === "running") {
      action =
        existing.priority == null || assignment.priority < existing.priority
          ? "lowerPriority"
          : "unchanged";
    } else if (existing.status === "failed") {
      action =
        !alreadyResetMaxAttempts &&
        existing.last_error === "max_attempts" &&
        existing.updated_at &&
        existing.updated_at < resetFailedBeforeIso
          ? "resetFailed"
          : "skipFailed";
    } else {
      action = "requeueDone";
    }
    actions[action] += 1;

    const companyName =
      lookup?.name?.trim() ||
      cohortNameByDomain.get(domain) ||
      existing?.company_name?.trim() ||
      feedNameByDomain.get(domain) ||
      domain;

    items.push({
      domain,
      companyName,
      tier: assignment.tier,
      bucket,
      priority: assignment.priority,
      action,
      existingStatus: existing?.status ?? null,
    });
  }

  items.sort((a, b) => a.priority - b.priority || a.domain.localeCompare(b.domain));
  const total = items.length;
  const dailyCap = Math.max(0, Math.floor(input.dailyCap));

  return {
    tiers,
    bucketA,
    bucketB,
    total,
    estimatedCredits: total * CREDITS_PER_LOOKUP,
    estimatedUsd: {
      low: Number((total * USD_PER_LOOKUP_LOW).toFixed(2)),
      high: Number((total * USD_PER_LOOKUP_HIGH).toFixed(2)),
    },
    dailyCap,
    daysAtCap: dailyCap > 0 ? Math.ceil(total / dailyCap) : null,
    actions,
    items,
  };
}
