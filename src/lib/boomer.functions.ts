import { createServerFn } from "@tanstack/react-start";
import { getRequestIP } from "@tanstack/react-start/server";
import { z } from "zod";
import { runLookup } from "./boomer.server";
import { readCachedLookup, readLeaderboard } from "./leaderboard.server";
import { maintainPublicFeeds, readVulnerabilityFeed } from "./feeds.server";
import { readFortune500 } from "./fortune500.server";

export const boomerScore = createServerFn({ method: "POST" })
  .inputValidator((d) => z.object({ query: z.string().trim().min(2).max(200) }).parse(d))
  .handler(async ({ data }) => {
    const ip = getRequestIP({ xForwardedFor: true }) ?? "unknown";
    return runLookup(data.query, ip);
  });

export const getLeaderboard = createServerFn({ method: "GET" }).handler(async () => readLeaderboard());

export const getCachedLookup = createServerFn({ method: "POST" })
  .inputValidator((d) => z.object({ domain: z.string().trim().min(3).max(253) }).parse(d))
  .handler(async ({ data }) => readCachedLookup(data.domain));

export const getVulnerabilityFeed = createServerFn({ method: "GET" }).handler(async () => readVulnerabilityFeed());

export const getFortune500 = createServerFn({ method: "GET" }).handler(async () => readFortune500());

export const maintainFeeds = createServerFn({ method: "POST" }).handler(async () => maintainPublicFeeds());
