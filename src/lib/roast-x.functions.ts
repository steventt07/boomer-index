import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireRoaster } from "./roasts.auth";

const input = z.object({ id: z.string().uuid() });
const server = () => import("./roast-x.server");

const signIn = z.object({
  state: z.string().min(20).max(200),
  code: z.string().min(1).max(1000),
});

// Moderators only. The server checks the role on every call.
export const getXDesk = createServerFn({ method: "GET" })
  .middleware([requireRoaster])
  .handler(async ({ context }) => (await server()).readDesk(context.userId));
export const queueForX = createServerFn({ method: "POST" })
  .middleware([requireRoaster])
  .inputValidator((d) => input.parse(d))
  .handler(async ({ data, context }) => (await server()).queueRoast(context.userId, data.id));
export const unqueueFromX = createServerFn({ method: "POST" })
  .middleware([requireRoaster])
  .inputValidator((d) => input.parse(d))
  .handler(async ({ data, context }) => (await server()).unqueue(context.userId, data.id));
export const retryOnX = createServerFn({ method: "POST" })
  .middleware([requireRoaster])
  .inputValidator((d) => input.parse(d))
  .handler(async ({ data, context }) => (await server()).retry(context.userId, data.id));
/** `url` is where to go on X. Null when it is already done, on a dev server. */
export const connectX = createServerFn({ method: "POST" })
  .middleware([requireRoaster])
  .handler(async ({ context }) => (await server()).connectX(context.userId));
export const finishConnectX = createServerFn({ method: "POST" })
  .middleware([requireRoaster])
  .inputValidator((d) => signIn.parse(d))
  .handler(async ({ data, context }) => (await server()).finishConnectX(context.userId, data));
export const disconnectX = createServerFn({ method: "POST" })
  .middleware([requireRoaster])
  .handler(async ({ context }) => (await server()).disconnectX(context.userId));
