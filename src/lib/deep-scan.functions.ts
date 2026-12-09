import { createServerFn } from "@tanstack/react-start";
import { getDeepScanCapabilities } from "./deep-scan.server";

export const getDeepScanStatus = createServerFn({ method: "GET" }).handler(async () =>
  getDeepScanCapabilities(),
);
