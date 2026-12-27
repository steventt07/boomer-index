// What the roast parts share: reads, cache updates, time and a few plain sentences.
import { infiniteQueryOptions, queryOptions, type QueryClient } from "@tanstack/react-query";
import { useSyncExternalStore } from "react";
import { displayDate } from "@/lib/display-date";
import {
  CROWD_MIN_VOTES,
  type Crowd,
  type Gated,
  type Roast,
  type RoastCompany,
  type RoastPage,
  type RoastSort,
} from "@/lib/roasts";
import { getCrowd, getGrill, getRoastFeed } from "@/lib/roasts.functions";

type FeedScope = { sort: RoastSort; domain?: string | undefined; handle?: string | undefined };
type FeedData = { pages: Gated<RoastPage>[]; pageParams: (string | undefined)[] };

const FEED = ["roasts", "feed"] as const;

/** Unsent roasts wait in the browser under this. */
export const DRAFT_KEY = "boomer-roast-draft:";
export function forgetDrafts() {
  try {
    for (const key of Object.keys(localStorage)) {
      if (key.startsWith(DRAFT_KEY)) localStorage.removeItem(key);
    }
  } catch {
    // Storage is blocked, so there is nothing in it.
  }
}

export const feedOptions = ({ sort, domain, handle }: FeedScope) =>
  infiniteQueryOptions({
    queryKey: [...FEED, { sort, domain: domain ?? null, handle: handle ?? null }] as const,
    queryFn: ({ pageParam }) => getRoastFeed({ data: { sort, domain, handle, cursor: pageParam } }),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (last) => (last.enabled ? (last.nextCursor ?? undefined) : undefined),
  });

export const crowdOptions = (domain: string) =>
  queryOptions({
    queryKey: ["roasts", "crowd", domain],
    queryFn: () => getCrowd({ data: { domain } }),
  });

export const grillOptions = () =>
  queryOptions({
    queryKey: ["roasts", "grill"],
    queryFn: () => getGrill(),
    staleTime: 5 * 60_000,
  });

/** Someone who just posted sees it at the top of every feed it belongs in, without a reload. */
export function insertRoast(client: QueryClient, roast: Roast) {
  if (roast.parentId) return;
  for (const [key, data] of client.getQueriesData<FeedData>({ queryKey: FEED })) {
    const scope = key[2] as { domain: string | null; handle: string | null };
    const first = data?.pages[0];
    if (!first?.enabled) continue;
    if (scope.domain && scope.domain !== roast.company.domain) continue;
    if (scope.handle && scope.handle !== roast.author.handle) continue;
    client.setQueryData<FeedData>(key, {
      ...data!,
      pages: [{ ...first, roasts: [roast, ...first.roasts] }, ...data!.pages.slice(1)],
    });
  }
}

// A "Roast it" or "Reply" button can sit anywhere on the page and still open the right composer.
export type ComposeTarget = { company?: RoastCompany; parentId?: string };
type Composer = (target: ComposeTarget) => boolean;
const composers = new Set<Composer>();
export function onCompose(open: Composer) {
  composers.add(open);
  return () => void composers.delete(open);
}
/** The first composer that fits takes it. False when there is none on the page. */
export const openComposer = (target: ComposeTarget) => [...composers].some((open) => open(target));

const MINUTE = 60_000;
const everyMinute = (tick: () => void) => {
  const timer = setInterval(tick, MINUTE / 2);
  return () => clearInterval(timer);
};
/** The current minute in the browser. 0 on the server and on first paint, so the two agree. */
const useMinute = () =>
  useSyncExternalStore(
    everyMinute,
    () => Math.floor(Date.now() / MINUTE) * MINUTE,
    () => 0,
  );

const ago = (n: number, unit: string) => `${n} ${unit}${n === 1 ? "" : "s"} ago`;
export function timeAgo(iso: string, now: number): string {
  const minutes = Math.floor((now - Date.parse(iso)) / MINUTE);
  if (!now || !Number.isFinite(minutes) || minutes >= 7 * 24 * 60) return displayDate(iso);
  if (minutes < 1) return "just now";
  if (minutes < 60) return ago(minutes, "minute");
  if (minutes < 24 * 60) return ago(Math.floor(minutes / 60), "hour");
  return ago(Math.floor(minutes / (24 * 60)), "day");
}
export const useTimeAgo = (iso: string) => timeAgo(iso, useMinute());

/** The crowd's share of "Cooked" calls, or null while there are too few to mean anything. */
export function crowdShare({ cooked, cooking }: Pick<Crowd, "cooked" | "cooking">): number | null {
  const votes = cooked + cooking;
  if (votes < CROWD_MIN_VOTES) return null;
  const share = Math.round((cooked / votes) * 100);
  // "100%" would say everyone agrees. If somebody doesn't, it isn't.
  return cooked && cooking ? Math.min(99, Math.max(1, share)) : share;
}

/** One dry line when the crowd and the score are far apart. */
export function disagreement(crowd: number | null, score: number | null): string | null {
  if (crowd === null || score === null || Math.abs(crowd - score) < 30) return null;
  return crowd > score
    ? "That is quite a gap. We have evidence. They have been on hold."
    : "That is quite a gap. We have evidence. They have loyalty.";
}

const number = new Intl.NumberFormat("en-US", { notation: "compact", maximumFractionDigits: 1 });
export const count = (n: number) => number.format(n);

/** Only https links are ever shown. */
export function safeLink(link: string | null): string | null {
  try {
    const url = new URL(link ?? "");
    return url.protocol === "https:" ? url.href : null;
  } catch {
    return null;
  }
}
