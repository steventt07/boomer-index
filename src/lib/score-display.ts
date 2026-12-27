import type { BoomerResult } from "./scoring";
import { scoreBasis } from "./ranking";
import { cookedPercent } from "./levels";

export const PENDING_LABEL = "Incident review pending";
export type ScoreFlags = {
  reviewPending?: boolean | undefined;
  reviewUnknown?: boolean | undefined;
  limitedEvidence?: boolean | undefined;
  scoreBasis?: BoomerResult["scoreBasis"];
};

/** The same warning replaces the level in visible copy and accessible names. */
export function scoreWarning(flags: ScoreFlags) {
  if (flags.reviewPending) return PENDING_LABEL;
  if (flags.reviewUnknown) return "Review unavailable";
  if (flags.limitedEvidence) return "Limited evidence";
  if (flags.scoreBasis === "legacy") return "Earlier method";
  if (flags.scoreBasis === "singleton") return "Too few peers";
  if (flags.scoreBasis === "unavailable") return "Ranking unavailable";
  return null;
}

export function reportWarning(r: BoomerResult, pending: boolean) {
  return scoreWarning({
    reviewPending: pending,
    reviewUnknown: r.feedUnavailable,
    limitedEvidence: !!r.annualControl,
    scoreBasis: r.scoreBasis ?? scoreBasis(r),
  });
}

export function isPercentile(r: BoomerResult) {
  return (r.scoreBasis ?? scoreBasis(r)) === "percentile";
}

export function displayScore(r: BoomerResult, compact = false) {
  if (r.incomplete || r.score === null) return "Incomplete";
  return isPercentile(r)
    ? compact
      ? r.score + "%"
      : cookedPercent(r.score)
    : compact
      ? r.score + "/100"
      : r.score + " raw points";
}
