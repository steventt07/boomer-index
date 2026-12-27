import type { LookupResponse } from "./boomer.server";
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

/** On a cold scorecard start supplier I/O as soon as the saved canonical
 * company is confirmed. Cache hits and callers sharing another reader's load
 * still use exactly the company on the result they receive. */
export async function readScorecard(
  domain: string,
  lookup: (domain: string, confirmed?: (canonical: string) => void) => Promise<LookupResponse>,
  suppliers: (canonical: string) => Promise<PublicSubprocessors>,
) {
  let pending: { domain: string; read: Promise<PublicSubprocessors | null> } | undefined;
  const read = (key: string) => suppliers(key).catch(() => null);
  const saved = await lookup(domain, (key) => {
    pending = { domain: key, read: read(key) };
  });
  if (!saved.ok) return saved;
  const key = saved.result.company.domain;
  const vendors = await (pending?.domain === key ? pending.read : read(key));
  return { ok: true as const, data: publicScore(domain, saved.result, vendors) };
}
