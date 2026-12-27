import { createServerFn } from "@tanstack/react-start";
import { getRequestIP } from "@tanstack/react-start/server";
import { z } from "zod";
import { saveFeedback } from "./feedback.server";

export const sendFeedback = createServerFn({ method: "POST" })
  .validator((d) =>
    z
      .object({
        message: z.string().trim().min(5).max(2000),
        email: z.string().trim().email().max(200).or(z.literal("")).optional(),
      })
      .parse(d),
  )
  .handler(async ({ data }) =>
    saveFeedback(
      data.message,
      data.email || null,
      getRequestIP({ xForwardedFor: process.env["TRUST_FORWARDED_IP"] !== "0" }) ?? "unknown",
    ),
  );
