import { readCachedLookup } from "./leaderboard.server";
import { readSubprocessors } from "./subprocessors.server";
import {
  evaluateStackAudit,
  parseStackAuditPolicy,
  parseStackDomains,
  type StackAuditEntryInput,
  type StackAuditResult,
} from "./stack-audit";

export type StackAuditPolicyInput = {
  maxScore?: string | number | null | undefined;
  blockBreached?: string | boolean | null | undefined;
  blockCriticalSubprocessor?: string | boolean | null | undefined;
  allowIncomplete?: string | boolean | null | undefined;
  failOnUnscored?: string | boolean | null | undefined;
};

export async function runStackAudit(
  rawDomains: string | readonly string[],
  policyParams: StackAuditPolicyInput = {},
  origin = "https://boomerindex.com",
): Promise<{ ok: true; audit: StackAuditResult } | { ok: false; code: string; message: string }> {
  const domains = parseStackDomains(rawDomains);
  if (!domains.length) {
    return {
      ok: false,
      code: "invalid_domains",
      message: "Provide at least one valid domain (e.g. 'stripe.com, cloudflare.com').",
    };
  }

  const policy = parseStackAuditPolicy(policyParams);
  const entries: StackAuditEntryInput[] = await Promise.all(
    domains.map(async (domain) => {
      const [lookup, subprocessors] = await Promise.all([
        readCachedLookup(domain).catch(() => null),
        readSubprocessors(domain).catch(() => null),
      ]);
      return {
        domain,
        result: lookup && lookup.ok ? lookup.result : null,
        subprocessors,
      };
    }),
  );

  return {
    ok: true,
    audit: evaluateStackAudit(entries, policy, origin),
  };
}
