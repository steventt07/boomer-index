import { readCachedLookupsBatch } from "./leaderboard.server";
import { readSubprocessorsBatch, type PublicSubprocessors } from "./subprocessors.server";
import type { BoomerResult } from "./scoring";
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
  blockActiveCritical?: string | boolean | null | undefined;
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
  const [lookupsMap, subprocessorsMap] = await Promise.all([
    readCachedLookupsBatch(domains).catch(() => new Map<string, BoomerResult>()),
    readSubprocessorsBatch(domains).catch(() => new Map<string, PublicSubprocessors>()),
  ]);

  const entries: StackAuditEntryInput[] = domains.map((domain) => ({
    domain,
    result: lookupsMap.get(domain) ?? null,
    subprocessors: subprocessorsMap.get(domain) ?? null,
  }));

  return {
    ok: true,
    audit: evaluateStackAudit(entries, policy, origin),
  };
}
