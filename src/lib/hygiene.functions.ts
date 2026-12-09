import { createServerFn } from "@tanstack/react-start";
import type { LiveHygieneAuditResponse } from "./hygiene.server";

export const checkDomainHygiene = createServerFn({ method: "GET" })
  .inputValidator((data: { domain: string }) => ({
    domain: String(data?.domain ?? "")
      .trim()
      .slice(0, 253),
  }))
  .handler(async ({ data }): Promise<LiveHygieneAuditResponse> => {
    const { runLiveHygieneAudit } = await import("./hygiene.server");
    return runLiveHygieneAudit(data.domain);
  });
