import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { getCachedSubprocessors } from "./cached-reads.server";
import { pendingSubprocessors } from "./subprocessors.server";

export const getSubprocessors = createServerFn({ method: "GET" })
  .validator((input) =>
    z
      .object({
        domain: z
          .string()
          .trim()
          .toLowerCase()
          .min(3)
          .max(253)
          .regex(/^(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/),
      })
      .parse(input),
  )
  .handler(async ({ data }) => {
    try {
      return await getCachedSubprocessors(data.domain);
    } catch {
      return pendingSubprocessors();
    }
  });
