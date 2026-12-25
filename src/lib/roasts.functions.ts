import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import {
  FLAIRS,
  HANDLE_RE,
  REACTIONS,
  REPORT_REASONS,
  ROAST_MAX,
  STANCES,
  type FlairId,
} from "./roasts";
import { requireRoaster } from "./roasts.auth";

const id = z.string().uuid();
const domain = z.string().trim().toLowerCase().min(3).max(253);
const handle = z.string().trim().toLowerCase().regex(HANDLE_RE);
const flair = z.enum(FLAIRS.map((f) => f.id) as [FlairId, ...FlairId[]]);
const server = () => import("./roasts.server");

// Anyone. No sign-in, so these can be cached and rendered on the server.
export const getRoastFeed = createServerFn({ method: "GET" })
  .inputValidator((d) =>
    z
      .object({
        sort: z.enum(["hot", "new"]).default("hot"),
        domain: domain.optional(),
        handle: handle.optional(),
        cursor: z.string().max(200).optional(),
      })
      .parse(d ?? {}),
  )
  .handler(async ({ data }) => (await server()).readFeed(data));
export const getRoast = createServerFn({ method: "GET" })
  .inputValidator((d) => z.object({ id }).parse(d))
  .handler(async ({ data }) => (await server()).readRoast(data.id));
export const getCrowd = createServerFn({ method: "GET" })
  .inputValidator((d) => z.object({ domain }).parse(d))
  .handler(async ({ data }) => (await server()).readCrowd(data.domain));
export const getGrill = createServerFn({ method: "GET" }).handler(async () =>
  (await server()).readGrill(),
);
export const getRoaster = createServerFn({ method: "GET" })
  .inputValidator((d) => z.object({ handle }).parse(d))
  .handler(async ({ data }) => (await server()).readRoaster(data.handle));

// Signed in.
export const getMe = createServerFn({ method: "GET" })
  .middleware([requireRoaster])
  .handler(async ({ context }) => (await server()).readMe(context.userId));
export const getMyMarks = createServerFn({ method: "POST" })
  .middleware([requireRoaster])
  .inputValidator((d) =>
    z.object({ roastIds: z.array(id).max(100), domains: z.array(domain).max(20) }).parse(d),
  )
  .handler(async ({ data, context }) =>
    (await server()).readMarks(context.userId, data.roastIds, data.domains),
  );
export const claimHandle = createServerFn({ method: "POST" })
  .middleware([requireRoaster])
  .inputValidator((d) => z.object({ handle: z.string().max(60) }).parse(d))
  .handler(async ({ data, context }) => (await server()).claimHandle(context.userId, data.handle));
export const postRoast = createServerFn({ method: "POST" })
  .middleware([requireRoaster])
  .inputValidator((d) =>
    z
      .object({
        domain,
        flair,
        parentId: id.nullish(),
        stance: z.enum(STANCES).nullish(),
        body: z.string().max(ROAST_MAX * 4),
        link: z.string().max(2000).nullish(),
      })
      .parse(d),
  )
  .handler(async ({ data, context }) => (await server()).postRoast(context.userId, data));
export const deleteRoast = createServerFn({ method: "POST" })
  .middleware([requireRoaster])
  .inputValidator((d) => z.object({ id }).parse(d))
  .handler(async ({ data, context }) => (await server()).deleteRoast(context.userId, data.id));
export const deleteAccount = createServerFn({ method: "POST" })
  .middleware([requireRoaster])
  .inputValidator((d) => z.object({ name: z.string().max(60).nullable() }).parse(d))
  .handler(async ({ data, context }) => (await server()).deleteAccount(context.userId, data.name));
export const reactToRoast = createServerFn({ method: "POST" })
  .middleware([requireRoaster])
  .inputValidator((d) => z.object({ id, kind: z.enum(REACTIONS), on: z.boolean() }).parse(d))
  .handler(async ({ data, context }) =>
    (await server()).react(context.userId, data.id, data.kind, data.on),
  );
export const voteOnCompany = createServerFn({ method: "POST" })
  .middleware([requireRoaster])
  .inputValidator((d) => z.object({ domain, stance: z.enum(STANCES).nullable() }).parse(d))
  .handler(async ({ data, context }) =>
    (await server()).vote(context.userId, data.domain, data.stance),
  );
export const reportRoast = createServerFn({ method: "POST" })
  .middleware([requireRoaster])
  .inputValidator((d) => z.object({ id, reason: z.enum(REPORT_REASONS) }).parse(d))
  .handler(async ({ data, context }) =>
    (await server()).report(context.userId, data.id, data.reason),
  );

// Moderators. The server checks the role again on every call.
export const getHeldRoasts = createServerFn({ method: "GET" })
  .middleware([requireRoaster])
  .handler(async ({ context }) => (await server()).readHeld(context.userId));
export const decideRoast = createServerFn({ method: "POST" })
  .middleware([requireRoaster])
  .inputValidator((d) =>
    z
      .object({ id, status: z.enum(["live", "removed"]), banAuthor: z.boolean().default(false) })
      .parse(d),
  )
  .handler(async ({ data, context }) => (await server()).decide(context.userId, data));
