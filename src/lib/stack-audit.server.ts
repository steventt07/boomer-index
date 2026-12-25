import { observeHold } from "@/lib/gate-observations.server";
import { readCachedLookupsBatch } from "./leaderboard.server";
import { readSubprocessorsBatch } from "./subprocessors.server";
import {
  evaluateStackAudit,
  parseStackAuditPolicy,
  inspectStackDomains,
  MAX_STACK_DOMAINS,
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
  const { domains, invalid } = inspectStackDomains(rawDomains);
  if (invalid || domains.length > MAX_STACK_DOMAINS) {
    return {
      ok: false,
      code: "invalid_domains",
      message: invalid
        ? "Remove invalid domains before running the audit."
        : "Too many domains (" +
          domains.length +
          "). Split the list into groups of " +
          MAX_STACK_DOMAINS +
          " or fewer.",
    };
  }
  if (!domains.length) {
    return {
      ok: false,
      code: "invalid_domains",
      message: "Provide at least one valid domain (e.g. 'stripe.com, cloudflare.com').",
    };
  }

  const policy = parseStackAuditPolicy(policyParams);
  const lookupsMap = await readCachedLookupsBatch(domains, { resolveAliases: true }).catch(
    () => null,
  );
  if (!lookupsMap) {
    observeHold();
    return {
      ok: false,
      code: "service_unavailable",
      message: "Saved scores or company aliases are temporarily unavailable.",
    };
  }
  const canonical = [...new Set([...lookupsMap.values()].map((report) => report.company.domain))];
  const subprocessorsMap = canonical.length
    ? await readSubprocessorsBatch(canonical).catch(() => null)
    : new Map();
  if (!subprocessorsMap && policy.blockCriticalSubprocessor) {
    observeHold();
    return {
      ok: false,
      code: "service_unavailable",
      message: "The required supplier check is unavailable.",
    };
  }
  const entries: StackAuditEntryInput[] = domains.map((domain) => {
    const result = lookupsMap.get(domain) ?? null;
    return {
      domain,
      result,
      subprocessors: result ? (subprocessorsMap?.get(result.company.domain) ?? null) : null,
    };
  });

  const audit = evaluateStackAudit(entries, policy, origin);
  for (const v of audit.vendors) if (v.scored) observeHold(v);
  const missing = audit.vendors.find((v) => v.scored && v.unavailable);
  if (missing)
    return { ok: false, code: "service_unavailable", message: missing.reasons.join(" ") };
  return { ok: true, audit };
}
