import { companyCohortBadges } from "./company-badges";
import { assessEvidence } from "./public-metrics";
import type { BoomerResult } from "./scoring";
import type { PublicSubprocessors } from "./subprocessors.server";

/** Keep aliases, evidence, review state and supplier availability identical over HTTP and MCP. */
export function publicScore(
  domain: string,
  result: BoomerResult,
  subprocessors: PublicSubprocessors | null,
) {
  const evidence = assessEvidence(result);
  const canonicalDomain = result.company.domain;
  return {
    domain,
    canonicalDomain,
    result,
    reviewPending: evidence.reviewPending,
    reviewPendingReasons: evidence.reviewPendingReasons,
    reviewUnknown: Boolean(result.feedUnavailable),
    limitedEvidence: Boolean(result.annualControl),
    thinEvidence: evidence.thinEvidence,
    evidence,
    cohorts: companyCohortBadges(canonicalDomain),
    subprocessors,
  };
}
