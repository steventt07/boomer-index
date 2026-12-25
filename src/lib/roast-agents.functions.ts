import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireRoaster } from "./roasts.auth";

const link = z.string().regex(/^[A-Za-z0-9_-]{16,64}$/);
const server = () => import("./roast-agents.server");

/** For /connect: which agent is asking. Null when the link is old or wrong. */
export const getClaim = createServerFn({ method: "GET" })
  .inputValidator((d) => z.object({ link }).parse(d))
  .handler(async ({ data }) => (await server()).readClaim(data.link));
export const answerClaim = createServerFn({ method: "POST" })
  .middleware([requireRoaster])
  .inputValidator((d) =>
    z.object({ link, code: z.string().trim().max(20), allow: z.boolean() }).parse(d),
  )
  .handler(async ({ data, context }) => (await server()).answerClaim(context.userId, data));
export const getMyAgents = createServerFn({ method: "GET" })
  .middleware([requireRoaster])
  .handler(async ({ context }) => (await server()).readAgents(context.userId));
export const removeAgent = createServerFn({ method: "POST" })
  .middleware([requireRoaster])
  .inputValidator((d) => z.object({ id: z.string().uuid() }).parse(d))
  .handler(async ({ data, context }) => (await server()).removeAgent(context.userId, data.id));
