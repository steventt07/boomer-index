import { createServerFn } from "@tanstack/react-start";
import type { StackAuditResult } from "./stack-audit";

export type StackAuditFnInput = {
  domains: string | string[];
  maxScore?: number | undefined;
  blockBreached?: boolean | undefined;
  blockActiveCritical?: boolean | undefined;
  blockCriticalSubprocessor?: boolean | undefined;
  allowIncomplete?: boolean | undefined;
  failOnUnscored?: boolean | undefined;
};

export type StackAuditFnResponse =
  { ok: true; audit: StackAuditResult } | { ok: false; code: string; message: string };

export const auditVendorStack = createServerFn({ method: "POST" })
  .inputValidator((data: StackAuditFnInput) => ({
    domains: Array.isArray(data?.domains)
      ? data.domains.map((d) => String(d ?? "")).slice(0, 50)
      : String(data?.domains ?? "").slice(0, 4000),
    maxScore: data?.maxScore,
    blockBreached: data?.blockBreached,
    blockActiveCritical: data?.blockActiveCritical,
    blockCriticalSubprocessor: data?.blockCriticalSubprocessor,
    allowIncomplete: data?.allowIncomplete,
    failOnUnscored: data?.failOnUnscored,
  }))
  .handler(async ({ data }): Promise<StackAuditFnResponse> => {
    const { runStackAudit } = await import("./stack-audit.server");
    return await runStackAudit(data.domains, {
      maxScore: data.maxScore,
      blockBreached: data.blockBreached,
      blockActiveCritical: data.blockActiveCritical,
      blockCriticalSubprocessor: data.blockCriticalSubprocessor,
      allowIncomplete: data.allowIncomplete,
      failOnUnscored: data.failOnUnscored,
    });
  });
