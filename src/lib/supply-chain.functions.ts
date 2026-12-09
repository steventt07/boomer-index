import { createServerFn } from "@tanstack/react-start";
import type { SupplyChainBlastRadius, SupplyChainOverview } from "./supply-chain";

export type SupplyChainMapResponse = {
  overview: SupplyChainOverview;
  focusBlastRadius: SupplyChainBlastRadius | null;
};

export const getSupplyChainMap = createServerFn({ method: "GET" })
  .inputValidator((data: { vendor?: string | undefined } | undefined) => ({
    vendor: typeof data?.vendor === "string" ? data.vendor.trim().slice(0, 120) : undefined,
  }))
  .handler(async ({ data }): Promise<SupplyChainMapResponse> => {
    const { readSupplyChainOverview } = await import("./supply-chain.server");
    return await readSupplyChainOverview(data.vendor);
  });
