import { reportWarning } from "./score-display";
import { freshPool } from "./gate-snapshot.mjs";
import { scoreBasis } from "./ranking";
import { cookedLevel } from "./levels";
import { assessEvidence, type EvidenceAssessment } from "./public-metrics";
import { assessReviewPending, assessThinEvidence } from "./review-pending";
import type { BoomerResult } from "./scoring";
import type { PublicSubprocessors } from "./subprocessors.server";

export const PUBLIC_CORS_HEADERS: Record<string, string> = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Accept, Authorization",
};

import { normalizePublicDomain } from "./manifest.mjs";
export { normalizePublicDomain };

export function canonicalCompanyPath(rawDomain: string): string {
  const clean =
    normalizePublicDomain(rawDomain) ??
    rawDomain
      .trim()
      .toLowerCase()
      .replace(/^www\./, "");
  return `/c/${encodeURIComponent(clean)}`;
}

export type TrustPolicyOptions = {
  maxScore: number;
  blockBreached: boolean;
  blockActiveCritical?: boolean;
  blockCriticalSubprocessor: boolean;
  allowIncomplete: boolean;
};

export type TrustPolicyEvaluation = {
  domain: string;
  companyName: string;
  scoreBasis: NonNullable<BoomerResult["scoreBasis"]>;
  rankPool: BoomerResult["rankPool"] | null;
  unavailable: boolean;
  rawScore: number | null;
  pass: boolean;
  score: number | null;
  incomplete: boolean;
  verdict: string | null;
  breached: boolean;
  incidentLevel?: "urgent" | "review" | "none" | "unknown";
  reviewUnknown?: boolean;
  limitedEvidence?: boolean;
  reviewPending?: boolean;
  reviewPendingReasons?: string[];
  thinEvidence?: boolean;
  methodVersion: string | null;
  researchedAt: string;
  policy: TrustPolicyOptions;
  reasons: string[];
  breachedSubprocessors: Array<{
    name: string;
    severity: string | null;
    points: number;
  }>;
  evidence: EvidenceAssessment;
  reportUrl: string;
};

function parseBoolParam(value: string | null | undefined, fallback: boolean): boolean {
  if (value === null || value === undefined || value === "") return fallback;
  const lower = value.trim().toLowerCase();
  if (lower === "true" || lower === "1" || lower === "yes") return true;
  if (lower === "false" || lower === "0" || lower === "no") return false;
  return fallback;
}

export function parseTrustPolicyParams(params: {
  maxScore?: string | number | null | undefined;
  blockBreached?: string | boolean | null | undefined;
  blockActiveCritical?: string | boolean | null | undefined;
  blockCriticalSubprocessor?: string | boolean | null | undefined;
  allowIncomplete?: string | boolean | null | undefined;
}): TrustPolicyOptions {
  const parsedMax =
    typeof params.maxScore === "number"
      ? params.maxScore
      : typeof params.maxScore === "string" && params.maxScore.trim() !== ""
        ? Number(params.maxScore)
        : 60;
  const maxScore = Number.isFinite(parsedMax)
    ? Math.max(0, Math.min(100, Math.round(parsedMax)))
    : 60;

  const blockBreached =
    typeof params.blockBreached === "boolean"
      ? params.blockBreached
      : parseBoolParam(params.blockBreached, false);

  const blockCriticalSubprocessor =
    typeof params.blockCriticalSubprocessor === "boolean"
      ? params.blockCriticalSubprocessor
      : parseBoolParam(params.blockCriticalSubprocessor, false);

  const allowIncomplete =
    typeof params.allowIncomplete === "boolean"
      ? params.allowIncomplete
      : parseBoolParam(params.allowIncomplete, false);

  return {
    maxScore,
    blockBreached,
    blockActiveCritical:
      typeof params.blockActiveCritical === "boolean"
        ? params.blockActiveCritical
        : parseBoolParam(params.blockActiveCritical, true),
    blockCriticalSubprocessor,
    allowIncomplete,
  };
}

export function evaluateTrustPolicy(
  result: BoomerResult,
  subprocessors: PublicSubprocessors | null,
  policy: TrustPolicyOptions,
  origin = "https://boomerindex.com",
): TrustPolicyEvaluation {
  const secMetric = result.metrics.find((m) => m.key === "security");
  const breached = Boolean(
    result.confirmedIncident || result.autoCookedReason || secMetric?.breachFloor,
  );
  const scored =
    !result.incomplete && typeof result.score === "number" && Number.isFinite(result.score);
  const reviewPending = scored ? assessReviewPending(result) : { pending: false, reasons: [] };
  const thinEvidence = assessThinEvidence(result);
  const verdict = scored
    ? (reportWarning(result, reviewPending.pending) ?? cookedLevel(result.score!).name)
    : null;
  const breachedSubprocessors = (subprocessors?.vendors ?? [])
    .filter((v) => (v.hackPoints ?? 0) > 0 || v.recentBreach)
    .map((v) => ({
      name: v.name,
      severity: v.hackSeverity ?? null,
      points: v.hackPoints ?? 0,
    }));

  const basis = scoreBasis(result);
  const reasons: string[] = [];
  if (
    (scored &&
      (basis === "unavailable" || (basis === "percentile" && !freshPool(result.rankPool?.asOf)))) ||
    (!result.incomplete && !scored)
  ) {
    reasons.push("The current percentile is unavailable. Retry when ranking data is fresh.");
  }
  if (policy.blockCriticalSubprocessor && subprocessors?.status !== "found") {
    reasons.push("The required supplier evidence is unavailable.");
  }
  if (result.feedUnavailable && (policy.blockActiveCritical !== false || policy.blockBreached)) {
    reasons.push("The required incident feed is unavailable.");
  }
  const unavailable = reasons.length > 0;
  if (scored && basis === "singleton")
    reasons.push("Too few comparable companies to apply a percentile threshold.");
  if (scored && basis === "legacy")
    reasons.push("This report needs a current-method score before percentile verification.");

  if (!scored && !policy.allowIncomplete) {
    reasons.push("Score is incomplete or unavailable under verified public signals.");
  }

  if (policy.blockBreached && (breached || result.legacyIncidentFlag)) {
    reasons.push(
      result.autoCookedReason ??
        (result.legacyIncidentFlag
          ? "The opt-in five-year incident rule flagged this company."
          : "Confirmed direct incident within the last five years."),
    );
  }

  if (scored && basis === "percentile" && result.score! > policy.maxScore) {
    reasons.push(`Score ${result.score}/100 exceeds policy threshold maxScore=${policy.maxScore}.`);
  }

  if (policy.blockActiveCritical !== false && result.incidentWatch?.level === "urgent") {
    reasons.push("Confirmed active critical incident affecting the vendor directly.");
  }

  if (policy.blockCriticalSubprocessor) {
    const critical = breachedSubprocessors.filter((v) => v.severity === "critical");
    if (critical.length > 0) {
      reasons.push(
        `Critical breached sub-processor dependency detected: ${critical.map((c) => c.name).join(", ")}.`,
      );
    }
  }

  const cleanOrigin = origin.replace(/\/+$/, "");
  return {
    domain: result.company.domain,
    companyName: result.company.name,
    scoreBasis: basis,
    rawScore: result.rawScore ?? (basis === "percentile" ? null : result.score),
    rankPool: result.rankPool ?? null,
    unavailable,
    pass: reasons.length === 0,
    score: scored ? result.score : null,
    incomplete: result.incomplete,
    verdict,
    breached,
    incidentLevel: result.incidentWatch?.level ?? "unknown",
    reviewUnknown: !!result.feedUnavailable,
    limitedEvidence: !!result.annualControl,
    reviewPending: reviewPending.pending,
    reviewPendingReasons: reviewPending.reasons,
    thinEvidence: thinEvidence.thin,
    methodVersion: result.methodVersion ?? null,
    researchedAt: result.researchedAt,
    policy,
    reasons,
    breachedSubprocessors,
    evidence: assessEvidence(result),
    reportUrl: `${cleanOrigin}${canonicalCompanyPath(result.company.domain)}`,
  };
}
