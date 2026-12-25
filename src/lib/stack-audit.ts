import type { BoomerResult } from "./scoring";
import { normalizeVendor, VENDOR_DOMAINS } from "./subprocessors";
import type { PublicSubprocessors } from "./subprocessors.server";
import {
  canonicalCompanyPath,
  evaluateTrustPolicy,
  normalizePublicDomain,
  parseTrustPolicyParams,
  type TrustPolicyEvaluation,
  type TrustPolicyOptions,
} from "./trust-policy";

import { MAX_STACK_DOMAINS } from "./manifest.mjs";
export { MAX_STACK_DOMAINS };

export const STACK_PRESETS: ReadonlyArray<{
  label: string;
  description: string;
  domains: string[];
}> = [
  {
    label: "Modern AI Stack",
    description: "Model providers, payments, edge, DB, and hosting",
    domains: [
      "openai.com",
      "anthropic.com",
      "stripe.com",
      "cloudflare.com",
      "supabase.com",
      "vercel.com",
    ],
  },
  {
    label: "Enterprise SaaS",
    description: "Core enterprise CRM, identity, data, observability, and collab",
    domains: [
      "salesforce.com",
      "okta.com",
      "snowflake.com",
      "datadoghq.com",
      "atlassian.com",
      "slack.com",
    ],
  },
  {
    label: "Payments & Cloud",
    description: "Financial rails, cloud compute, edge proxy, and developer forge",
    domains: [
      "stripe.com",
      "plaid.com",
      "cloudflare.com",
      "amazon.com",
      "github.com",
      "twilio.com",
    ],
  },
];

export type StackAuditPolicy = TrustPolicyOptions & {
  failOnUnscored: boolean;
};

export type SharedSubprocessorRisk = {
  key: string;
  name: string;
  domain: string | null;
  count: number;
  sharePct: number;
  usedBy: string[];
  breached: boolean;
  hackSeverity: string | null;
  maxHackPoints: number;
};

export type StackAuditScoredVendor = {
  scored: true;
  rawScore: number | null;
  scoreBasis: TrustPolicyEvaluation["scoreBasis"];
  rankPool: TrustPolicyEvaluation["rankPool"];
  unavailable: boolean;
  domain: string;
  canonicalDomain?: string;
  companyName: string;
  pass: boolean;
  score: number | null;
  incomplete: boolean;
  verdict: string | null;
  breached: boolean;
  reviewUnknown?: boolean;
  limitedEvidence?: boolean;
  reviewPending?: boolean;
  reviewPendingReasons?: string[];
  thinEvidence?: boolean;
  incidentLevel?: "urgent" | "review" | "none" | "unknown";
  methodVersion: string | null;
  researchedAt: string;
  reasons: string[];
  subprocessorCount: number;
  subprocessorPenaltyPoints: number;
  breachedSubprocessors: TrustPolicyEvaluation["breachedSubprocessors"];
  reportUrl: string;
};

export type StackAuditUnscoredVendor = {
  scored: false;
  domain: string;
  companyName: string;
  pass: boolean;
  score: null;
  incomplete: true;
  verdict: null;
  breached: false;
  methodVersion: null;
  researchedAt: null;
  reasons: string[];
  subprocessorCount: 0;
  subprocessorPenaltyPoints: 0;
  breachedSubprocessors: [];
  reportUrl: string;
};

export type StackAuditVendorItem = StackAuditScoredVendor | StackAuditUnscoredVendor;

export type StackAuditResult = {
  requestedCount: number;
  scoredCount: number;
  unscoredCount: number;
  passCount: number;
  failCount: number;
  breachedCount: number;
  overallPass: boolean;
  stackScore: number | null;
  worstScore: number | null;
  worstDomain: string | null;
  policy: StackAuditPolicy;
  vendors: StackAuditVendorItem[];
  sharedSubprocessors: SharedSubprocessorRisk[];
  markdownReport: string;
  generatedAt: string;
};

export type StackAuditEntryInput = {
  domain: string;
  result: BoomerResult | null;
  subprocessors: PublicSubprocessors | null;
};

function parseBoolParam(value: unknown, fallback: boolean): boolean {
  if (typeof value === "boolean") return value;
  if (typeof value !== "string" || value.trim() === "") return fallback;
  const lower = value.trim().toLowerCase();
  if (lower === "true" || lower === "1" || lower === "yes") return true;
  if (lower === "false" || lower === "0" || lower === "no") return false;
  return fallback;
}

export function inspectStackDomains(input: string | readonly string[]) {
  const parts = Array.isArray(input)
    ? input.flatMap((chunk) => String(chunk).split(/[\s,;]+/))
    : String(input).split(/[\s,;]+/);
  const seen = new Set<string>();
  const out: string[] = [];
  let invalid = 0;
  for (const part of parts) {
    const clean = normalizePublicDomain(part);
    if (!clean) {
      if (part.trim()) invalid++;
      continue;
    }
    if (seen.has(clean)) continue;
    seen.add(clean);
    out.push(clean);
  }
  return { domains: out, invalid };
}

// Bounded preview only. Decisions must validate coverage with inspectStackDomains.
export function parseStackDomains(input: string | readonly string[]): string[] {
  return inspectStackDomains(input).domains.slice(0, MAX_STACK_DOMAINS);
}

export function parseStackAuditPolicy(params: {
  maxScore?: string | number | null | undefined;
  blockBreached?: string | boolean | null | undefined;
  blockActiveCritical?: string | boolean | null | undefined;
  blockCriticalSubprocessor?: string | boolean | null | undefined;
  allowIncomplete?: string | boolean | null | undefined;
  failOnUnscored?: string | boolean | null | undefined;
}): StackAuditPolicy {
  const base = parseTrustPolicyParams(params);
  return {
    ...base,
    failOnUnscored: parseBoolParam(params.failOnUnscored, false),
  };
}

const SEVERITY_RANK: Record<string, number> = {
  critical: 4,
  high: 3,
  moderate: 2,
  low: 1,
};

function formatMarkdownReport(audit: Omit<StackAuditResult, "markdownReport">): string {
  const statusEmoji = audit.overallPass ? "PASS" : "FAIL";
  const scoreSummary =
    audit.stackScore !== null ? `${audit.stackScore}/100 avg` : "no complete scores";
  const lines: string[] = [
    `### Boomer Index Stack Audit (${statusEmoji})`,
    "",
    `- **Vendors audited:** ${audit.requestedCount} (${audit.scoredCount} scored, ${audit.unscoredCount} unscored)`,
    `- **Stack average:** ${scoreSummary} · **Worst:** ${audit.worstScore !== null && audit.worstDomain ? `${audit.worstDomain} (${audit.worstScore}/100)` : "n/a"} · **First-party breached:** ${audit.breachedCount}`,
    `- **Policy:** \`maxScore <= ${audit.policy.maxScore}\` · \`blockBreached=${audit.policy.blockBreached}\` · \`blockActiveCritical=${audit.policy.blockActiveCritical ?? false}\` · \`blockCriticalSubprocessor=${audit.policy.blockCriticalSubprocessor}\` · \`failOnUnscored=${audit.policy.failOnUnscored}\``,
    "",
    "| Domain | Score | Verdict | Status | Notes |",
    "| --- | ---: | --- | --- | --- |",
  ];

  for (const v of audit.vendors) {
    const scoreTags = v.scored
      ? [v.limitedEvidence ? "limited evidence" : null, v.thinEvidence ? "thin evidence" : null]
          .filter(Boolean)
          .join(", ")
      : "";
    const scoreCell =
      v.score !== null
        ? `${v.score}${v.scoreBasis === "percentile" ? "%" : " raw points"}${scoreTags ? ` (${scoreTags})` : ""}`
        : "Unscored";
    const verdictCell = v.verdict ?? (v.scored ? "Incomplete" : "Not cached");
    const statusCell = v.pass ? "PASS" : "FAIL";
    const notesCell = v.reasons.length
      ? v.reasons.join("; ").replace(/\|/g, "/")
      : v.breached
        ? "Confirmed recent breach"
        : "Passes policy";
    lines.push(
      `| \`${v.domain}\` | ${scoreCell} | ${verdictCell} | **${statusCell}** | ${notesCell} |`,
    );
  }

  if (audit.sharedSubprocessors.length > 0) {
    lines.push("", "#### Shared Sub-Processor Concentration", "");
    lines.push("| Sub-processor | Shared By | Share | Hack Risk |");
    lines.push("| --- | ---: | ---: | --- |");
    for (const sp of audit.sharedSubprocessors.slice(0, 10)) {
      const risk = sp.breached
        ? `${sp.hackSeverity ?? "hack"}${sp.maxHackPoints > 0 ? ` (+${sp.maxHackPoints} pts)` : ""}`
        : "Clean / unflagged";
      lines.push(
        `| **${sp.name}**${sp.domain ? ` (\`${sp.domain}\`)` : ""} | ${sp.count} (${sp.usedBy.slice(0, 4).join(", ")}${sp.usedBy.length > 4 ? ", ..." : ""}) | ${sp.sharePct}% | ${risk} |`,
      );
    }
  }

  return lines.join("\n");
}

export function evaluateStackAudit(
  entries: readonly StackAuditEntryInput[],
  policy: StackAuditPolicy,
  origin = "https://boomerindex.com",
  nowIso = new Date().toISOString(),
): StackAuditResult {
  const cleanOrigin = origin.replace(/\/+$/, "");
  const vendors: StackAuditVendorItem[] = [];

  type SharedAccum = {
    key: string;
    name: string;
    domain: string | null;
    usedBy: Set<string>;
    breached: boolean;
    hackSeverity: string | null;
    maxHackPoints: number;
  };
  const sharedMap = new Map<string, SharedAccum>();

  let scoredWithNumCount = 0;
  let scoreSum = 0;
  let worstScore: number | null = null;
  let worstDomain: string | null = null;
  let scoredCount = 0;
  let unscoredCount = 0;
  let passCount = 0;
  let failCount = 0;
  let breachedCount = 0;

  for (const entry of entries) {
    const cleanDomain = normalizePublicDomain(entry.domain);
    if (!cleanDomain) continue;

    if (!entry.result) {
      unscoredCount += 1;
      const pass = !policy.failOnUnscored;
      if (pass) passCount += 1;
      else failCount += 1;
      vendors.push({
        scored: false,
        domain: cleanDomain,
        companyName: cleanDomain,
        pass,
        score: null,
        incomplete: true,
        verdict: null,
        breached: false,
        methodVersion: null,
        researchedAt: null,
        reasons: policy.failOnUnscored
          ? ["Domain has not been scored in Boomer Index yet (failOnUnscored enabled)."]
          : ["Not scored yet — passes softly unless failOnUnscored=true."],
        subprocessorCount: 0,
        subprocessorPenaltyPoints: 0,
        breachedSubprocessors: [],
        reportUrl: `${cleanOrigin}${canonicalCompanyPath(cleanDomain)}`,
      });
      continue;
    }

    scoredCount += 1;
    const evaluation = evaluateTrustPolicy(entry.result, entry.subprocessors, policy, cleanOrigin);
    if (evaluation.pass) passCount += 1;
    else failCount += 1;
    if (evaluation.breached) breachedCount += 1;
    if (
      evaluation.scoreBasis === "percentile" &&
      !evaluation.unavailable &&
      typeof evaluation.score === "number" &&
      Number.isFinite(evaluation.score)
    ) {
      scoredWithNumCount += 1;
      scoreSum += evaluation.score;
      if (worstScore === null || evaluation.score > worstScore) {
        worstScore = evaluation.score;
        worstDomain = cleanDomain;
      }
    }

    const vendorList = entry.subprocessors?.vendors ?? [];
    vendors.push({
      scored: true,
      scoreBasis: evaluation.scoreBasis,
      rawScore: evaluation.rawScore,
      rankPool: evaluation.rankPool,
      unavailable: evaluation.unavailable,
      domain: cleanDomain,
      ...(evaluation.domain !== cleanDomain ? { canonicalDomain: evaluation.domain } : {}),
      companyName: evaluation.companyName,
      pass: evaluation.pass,
      score: evaluation.score,
      incomplete: evaluation.incomplete,
      verdict: evaluation.verdict,
      breached: evaluation.breached,
      incidentLevel: evaluation.incidentLevel ?? "unknown",
      methodVersion: evaluation.methodVersion,
      ...(evaluation.limitedEvidence ? { limitedEvidence: true } : {}),
      ...(evaluation.reviewUnknown ? { reviewUnknown: true } : {}),
      ...(evaluation.reviewPending
        ? {
            reviewPending: true,
            reviewPendingReasons: evaluation.reviewPendingReasons ?? [],
          }
        : {}),
      ...(evaluation.thinEvidence ? { thinEvidence: true } : {}),
      researchedAt: evaluation.researchedAt,
      reasons: evaluation.reasons,
      subprocessorCount: vendorList.length,
      subprocessorPenaltyPoints: entry.subprocessors?.totalPenaltyPoints ?? 0,
      breachedSubprocessors: evaluation.breachedSubprocessors,
      reportUrl: evaluation.reportUrl,
    });

    const seenInConsumer = new Set<string>();
    for (const sp of vendorList) {
      const normName = normalizeVendor(sp.name);
      const spDomain = sp.linked?.domain ?? (normName ? (VENDOR_DOMAINS[normName] ?? null) : null);
      const bucketKey = spDomain ?? normName;
      if (!bucketKey || seenInConsumer.has(bucketKey)) continue;
      seenInConsumer.add(bucketKey);

      const isBreached = Boolean(sp.recentBreach || (sp.hackPoints ?? 0) > 0 || sp.hackSeverity);
      const pts =
        typeof sp.hackPoints === "number" && Number.isFinite(sp.hackPoints) ? sp.hackPoints : 0;
      const existing = sharedMap.get(bucketKey);
      if (existing) {
        existing.usedBy.add(cleanDomain);
        if (!existing.domain && spDomain) existing.domain = spDomain;
        if (isBreached) existing.breached = true;
        if (pts > existing.maxHackPoints) existing.maxHackPoints = pts;
        if (
          sp.hackSeverity &&
          (SEVERITY_RANK[sp.hackSeverity] ?? 0) > (SEVERITY_RANK[existing.hackSeverity ?? ""] ?? 0)
        ) {
          existing.hackSeverity = sp.hackSeverity;
        }
      } else {
        sharedMap.set(bucketKey, {
          key: bucketKey,
          name: sp.name.trim() || bucketKey,
          domain: spDomain,
          usedBy: new Set([cleanDomain]),
          breached: isBreached,
          hackSeverity: sp.hackSeverity ?? null,
          maxHackPoints: pts,
        });
      }
    }
  }

  const denominator = Math.max(1, vendors.length);
  const sharedSubprocessors: SharedSubprocessorRisk[] = [...sharedMap.values()]
    .filter((item) => item.usedBy.size >= 2 || item.breached)
    .map((item) => ({
      key: item.key,
      name: item.name,
      domain: item.domain,
      count: item.usedBy.size,
      sharePct: Math.round((item.usedBy.size / denominator) * 1000) / 10,
      usedBy: [...item.usedBy].sort(),
      breached: item.breached,
      hackSeverity: item.hackSeverity,
      maxHackPoints: item.maxHackPoints,
    }))
    .sort(
      (a, b) =>
        Number(b.breached) - Number(a.breached) ||
        b.maxHackPoints - a.maxHackPoints ||
        b.count - a.count ||
        a.name.localeCompare(b.name),
    );

  const partial: Omit<StackAuditResult, "markdownReport"> = {
    requestedCount: vendors.length,
    scoredCount,
    unscoredCount,
    passCount,
    failCount,
    breachedCount,
    overallPass: vendors.length > 0 && failCount === 0,
    stackScore: scoredWithNumCount > 0 ? Math.round(scoreSum / scoredWithNumCount) : null,
    worstScore,
    worstDomain,
    policy,
    vendors,
    sharedSubprocessors,
    generatedAt: nowIso,
  };

  return {
    ...partial,
    markdownReport: formatMarkdownReport(partial),
  };
}
