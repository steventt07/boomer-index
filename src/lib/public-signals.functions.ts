import { createServerFn } from "@tanstack/react-start";
import type { LivePublicSignalsResponse } from "./public-signals.server";

export const checkDomainPublicSignals = createServerFn({ method: "GET" })
  .inputValidator((data: { domain: string }) => ({
    domain: String(data?.domain ?? "")
      .trim()
      .slice(0, 253),
  }))
  .handler(async ({ data }): Promise<LivePublicSignalsResponse> => {
    const { runLivePublicSignalsCheck } = await import("./public-signals.server");
    return runLivePublicSignalsCheck(data.domain);
  });
