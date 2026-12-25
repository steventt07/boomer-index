// Everything behind the roast pages: reads, posting, limits and moderator actions.
// Saved data only: this never scores a company and never calls a paid lookup.
// Never log what someone wrote or who wrote it.
import { getCachedScoredCompanies, getCachedVulnerabilityFeed } from "./cached-reads.server";
import { CURRENT_METHOD_VERSION } from "./history";
import { assessReviewPending } from "./review-pending";
import { computeRankPool, type RankPool } from "./ranking";
import { buildGrill, movesThisWeek, todayOrder, utcDay } from "./roast-grill";
import type { AgentCaller } from "./roast-agents";
import type {
  Crowd,
  Done,
  Gated,
  Grill,
  HeldRoast,
  Me,
  MyMarks,
  ReactionCounts,
  ReactionKind,
  ReportReason,
  Roast,
  RoastCompany,
  Roaster,
  RoastInput,
  RoastPage,
  RoastSort,
  Stance,
} from "./roasts";
import { AGENT_POSTS_PER_DAY } from "./roasts";
import { openRoastStore } from "./roast-stores.server";
import { ROASTS_DEV } from "./roasts.auth";
import type { RoastStore } from "./roasts.store";
import { unpackCompanies } from "./scored-companies";
import { KeyedTtlCache } from "./server-cache";

const PAGE_SIZE = 20;
const MAX_REPLIES = 100;
const MAX_HELD = 50;
const TODAY_CHECKS = 12;
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

const off = { enabled: false } as const;
/** People read the message. The public API also needs a code that never changes. */
export type RefusalCode =
  | "closed"
  | "server_error"
  | "banned"
  | "no_name"
  | "not_found"
  | "not_scored"
  | "invalid_roast"
  | "blocked"
  | "duplicate"
  | "rate_limited";
export type Refusal = { ok: false; message: string; code?: RefusalCode; retryAfter?: number };
/** `retryAfter` is in seconds. */
const no = (message: string, code?: RefusalCode, retryAfter?: number): Refusal => ({
  ok: false,
  message,
  ...(code ? { code } : {}),
  ...(retryAfter ? { retryAfter } : {}),
});
const CLOSED = no("Roasts aren’t open yet.", "closed");
const BROKEN = no("Something went wrong on our side. Try again in a minute.", "server_error");
const GONE = no("That roast is gone.", "not_found");
const NOT_SCORED = no("We haven’t scored that company yet, so it can’t be roasted.", "not_scored");
const slowDown = (message: string, waitMs: number) => no(message, "rate_limited", waitMs / 1000);

// ---------- Store and caches ----------

/** Shares the company list's scope, so a newly saved score also refreshes the score shown here. */
const cache = <V>(ttlMs: number, maxEntries: number) =>
  new KeyedTtlCache<V>({ scope: "scored-companies", ttlMs, staleTtlMs: ttlMs, maxEntries });

type Companies = { byDomain: Map<string, RoastCompany>; ranked: number };
type Thread = { roast: Roast | null; replies: Roast[] };
type Profile = Roaster & { since: string; roasts: number };

const companyCache = cache<Companies>(15_000, 1);
const feedCache = cache<RoastPage>(15_000, 200);
const threadCache = cache<Thread>(15_000, 200);
const profileCache = cache<Profile | null>(15_000, 200);
const crowdCache = cache<Crowd>(15_000, 500);
const grillCache = cache<Grill>(5 * MINUTE, 2);

/** Posts, counts and burns show up in all three, so they go together. */
function forgetRoasts() {
  feedCache.clear();
  threadCache.clear();
  profileCache.clear();
}

async function gated<T>(read: (store: RoastStore) => Promise<T>): Promise<Gated<T>> {
  try {
    const store = await openRoastStore();
    return store ? { enabled: true, ...(await read(store)) } : off;
  } catch {
    console.error("Roast read failed.");
    return off;
  }
}

/** A dev server usually has no database. A real failed read still throws. */
const orInDev = <T>(read: Promise<T>, fallback: T): Promise<T> =>
  ROASTS_DEV ? read.catch(() => fallback) : read;

// ---------- Companies ----------

const cleanDomain = (raw: string) =>
  raw
    .trim()
    .toLowerCase()
    .replace(/^www\./, "");

const companies = () =>
  companyCache.getOrLoad("all", async () => {
    const saved = unpackCompanies(await orInDev(getCachedScoredCompanies(), []));
    const list: RoastCompany[] = saved.map(({ domain, name, logo, score }) => ({
      domain,
      name,
      logo,
      score,
    }));
    if (ROASTS_DEV && !list.length) {
      list.push(...Object.values((await import("./roasts-fixtures")).SAMPLE_COMPANIES));
    }
    return {
      byDomain: new Map(list.map((company) => [company.domain, company])),
      ranked: saved.filter((company) => !company.older).length,
    };
  });

/** Turns stored rows, which only know the domain, into rows that carry the company. */
async function withCompany<T extends { domain: string }>(
  rows: readonly T[],
): Promise<Array<Omit<T, "domain"> & { company: RoastCompany }>> {
  const { byDomain } = await companies();
  return rows.map(({ domain, ...row }) => ({
    ...row,
    company: byDomain.get(domain) ?? { domain, name: domain, logo: null, score: null },
  }));
}

/** A company we already scored, or null. */
export async function readCompany(domain: string): Promise<RoastCompany | null> {
  return (await companies()).byDomain.get(cleanDomain(domain)) ?? null;
}

// ---------- Public reads ----------

export type FeedQuery = {
  sort: RoastSort;
  domain?: string | undefined;
  handle?: string | undefined;
  cursor?: string | undefined;
};
export async function readFeed(q: FeedQuery): Promise<Gated<RoastPage>> {
  const domain = q.domain && cleanDomain(q.domain);
  const { sort, handle, cursor } = q;
  return gated((store) =>
    feedCache.getOrLoad(JSON.stringify([sort, domain, handle, cursor]), async () => {
      const page = await store.list({
        sort,
        ...(domain ? { domain } : {}),
        ...(handle ? { handle } : {}),
        ...(cursor ? { cursor } : {}),
        limit: PAGE_SIZE,
      });
      // Burns move while someone scrolls, so the store may hand back the same roast twice.
      const unique = [...new Map(page.roasts.map((roast) => [roast.id, roast])).values()];
      return { roasts: await withCompany(unique), nextCursor: page.nextCursor };
    }),
  );
}

export async function readRoast(
  id: string,
): Promise<Gated<{ roast: Roast | null; replies: Roast[] }>> {
  return gated((store) =>
    threadCache.getOrLoad(id, async () => {
      const stored = await store.get(id);
      // A reply goes when its roast goes.
      const orphan = stored?.parentId && !(await store.get(stored.parentId));
      if (!stored || orphan) return { roast: null, replies: [] };
      const replies = stored.parentId ? [] : await store.replies(id, MAX_REPLIES);
      const [roast, ...rest] = await withCompany([stored, ...replies]);
      return { roast: roast ?? null, replies: rest };
    }),
  );
}

export async function readCrowd(rawDomain: string): Promise<Gated<{ crowd: Crowd }>> {
  const domain = cleanDomain(rawDomain);
  return gated(async (store) => ({
    crowd: await crowdCache.getOrLoad(domain, () => store.crowd(domain)),
  }));
}

export async function readRoaster(
  handle: string,
): Promise<Gated<{ roaster: (Roaster & { since: string; roasts: number }) | null }>> {
  return gated(async (store) => ({
    roaster: await profileCache.getOrLoad(handle, () => store.roaster(handle)),
  }));
}

export async function readGrill(): Promise<Gated<Grill>> {
  const now = new Date();
  return gated(() => grillCache.getOrLoad(utcDay(now), () => loadGrill(now)));
}

async function loadGrill(now: Date): Promise<Grill> {
  const { byDomain, ranked } = await companies();
  const [feed, movers, today] = await Promise.all([
    orInDev(
      getCachedVulnerabilityFeed().then((data) => data.items),
      [],
    ),
    orInDev(
      import("./history.server").then(async (m) => (await m.readBiggestMovers()).movers),
      [],
    ),
    pickToday(todayOrder(byDomain, now).slice(0, TODAY_CHECKS), now),
  ]);
  const days = [...new Set(movesThisWeek(movers, now).map((mover) => mover.from))];
  const pools = await Promise.all(days.map(async (day) => [day, await rankPoolOn(day)] as const));
  return buildGrill({
    now,
    companies: byDomain,
    news: feed,
    movers,
    poolThen: new Map(pools),
    rankedNow: ranked,
    today,
  });
}

/** The first company in today's order that nobody would mind us picking on today. */
async function pickToday(order: readonly RoastCompany[], now: Date): Promise<RoastCompany | null> {
  if (!order.length) return null;
  const domains = order.map((company) => company.domain);
  const cutoff = utcDay(now, 30);
  const read = async () => {
    const { readCachedLookupsBatch, readFeedHacksByDomains } = await import("./leaderboard.server");
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const [reports, feed] = await Promise.all([
      readCachedLookupsBatch(domains),
      readFeedHacksByDomains(supabaseAdmin, domains, now.getTime()),
    ]);
    // Not knowing about hacks is not the same as there being none.
    if (!feed.available) return null;
    return order.find(({ domain }) => {
      const report = reports.get(domain);
      if (!report || assessReviewPending(report).pending) return false;
      const inFeed = feed.hacksByDomain.get(domain) ?? [];
      const inReport = report.incidentWatch?.incidents ?? [];
      return (
        !inFeed.some((hack) => hack.published_on >= cutoff) &&
        !inReport.some((hack) => hack.publishedOn >= cutoff || (hack.occurredOn ?? "") >= cutoff)
      );
    });
  };
  return (await orInDev(read(), order[0])) ?? null;
}

/** Everyone's place on an earlier day, from the saved daily snapshots. */
async function rankPoolOn(day: string): Promise<RankPool> {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const size = 1000;
  const rows = [];
  for (let from = 0; ; from += size) {
    const page = await supabaseAdmin
      .from("score_history")
      .select("domain, score, incomplete, method_version")
      .eq("snapshot_date", day)
      .order("domain")
      .range(from, from + size - 1);
    if (page.error) throw new Error("Score history is unavailable right now.");
    rows.push(...(page.data ?? []));
    if ((page.data?.length ?? 0) < size) break;
  }
  return computeRankPool(
    rows.map((row) => ({ ...row, methodVersion: row.method_version })),
    CURRENT_METHOD_VERSION,
  );
}

// ---------- Signed in ----------

type FullMe = Awaited<ReturnType<RoastStore["me"]>>;
type Gate = (me: FullMe) => Refusal | null;

const anyone: Gate = () => null;
const notBanned: Gate = (me) =>
  me.banned ? no("This account can’t post roasts any more.", "banned") : null;
const roaster: Gate = (me) =>
  notBanned(me) ?? (me.handle ? null : no("Pick a name first.", "no_name"));
const moderator: Gate = (me) =>
  me.moderator && !me.banned ? null : no("Only moderators can do that.");

/** Looks the person up again on every call, then runs the action if they may. */
async function acting<R>(
  userId: string,
  gate: Gate,
  act: (store: RoastStore, me: FullMe) => Promise<R>,
): Promise<R | Refusal> {
  try {
    const store = await openRoastStore();
    if (!store) return CLOSED;
    const me = await store.me(userId);
    const problem = gate(me);
    return problem ?? (await act(store, me));
  } catch {
    console.error("Roast action failed.");
    return BROKEN;
  }
}

export async function readMe(userId: string): Promise<Gated<{ me: Me }>> {
  return gated(async (store) => {
    const { handle, burns, moderator, banned } = await store.me(userId);
    return { me: { handle, burns, moderator, banned } };
  });
}

export async function readMarks(
  userId: string,
  roastIds: string[],
  domains: string[],
): Promise<MyMarks> {
  const marks = await gated((store) => store.marks(userId, roastIds, domains.map(cleanDomain)));
  return marks.enabled
    ? { reactions: marks.reactions, votes: marks.votes }
    : { reactions: {}, votes: {} };
}

export async function claimHandle(userId: string, raw: string): Promise<Done<{ handle: string }>> {
  return acting(userId, notBanned, async (store) => {
    const { checkHandle } = await import("./roast-rules");
    const checked = checkHandle(raw);
    if (!checked.ok) return checked;
    const claimed = await store.claimHandle(userId, checked.handle);
    if (claimed === "taken") return no("Someone already has that name. Try another.");
    if (claimed === "already-set") return no("You already have a name.");
    profileCache.invalidate(checked.handle);
    return { ok: true, handle: checked.handle };
  });
}

// ---------- Posting ----------

type AgentOf = AgentCaller["agent"];

/** What each person may do, themselves or through an agent. Null when they are fine to post. */
async function overLimit(
  store: RoastStore,
  userId: string,
  me: FullMe,
  isReply: boolean,
  agent: AgentOf | null,
): Promise<Refusal | null> {
  const now = Date.now();
  const since = (ms: number) => new Date(now - ms).toISOString();
  const count = (ms: number) => store.countSince(userId, since(ms), isReply);
  if (agent && (await store.countAgentPosts(userId, since(DAY))) >= AGENT_POSTS_PER_DAY) {
    return slowDown(
      `Agents get ${AGENT_POSTS_PER_DAY} posts a day for each person. Come back tomorrow.`,
      DAY,
    );
  }
  if (isReply) {
    return (await count(HOUR)) >= 20
      ? slowDown("That’s 20 replies in an hour. Take a short break.", HOUR)
      : null;
  }
  const [recent, today] = await Promise.all([count(10 * MINUTE), count(DAY)]);
  const firstDay = !me.since || now - Date.parse(me.since) < DAY;
  if (firstDay && today >= 5) {
    return slowDown("New accounts get 5 roasts on day one. Come back tomorrow.", DAY);
  }
  if (today >= 30) return slowDown("That’s 30 roasts in a day. Come back tomorrow.", DAY);
  if (recent >= 5) {
    return slowDown("That’s 5 roasts in 10 minutes. Let them cool for a bit.", 10 * MINUTE);
  }
  return null;
}

/** One post at a time per person, so a double click can't slip past the limits. */
const posting = new Set<string>();

/** Blocked posts are never saved, so the store can't count them. This caps the checks they cost us. */
const CHECKS_PER_HOUR = 60;
const checks = new Map<string, number[]>();
function mayCheck(userId: string): boolean {
  const now = Date.now();
  const recent = (checks.get(userId) ?? []).filter((at) => now - at < HOUR);
  if (recent.length >= CHECKS_PER_HOUR) return false;
  if (checks.size >= 5000) checks.clear();
  checks.set(userId, [...recent, now]);
  return true;
}

type Posted = { ok: true; roast: Roast; held: boolean };

/**
 * `held: true` means it was saved but a moderator has to look at it first.
 * With `agent`, that agent wrote it for this person and the roast says so.
 */
export async function postRoast(
  userId: string,
  input: RoastInput,
  agent: AgentOf | null = null,
): Promise<Posted | Refusal> {
  if (posting.has(userId)) {
    return slowDown("Your last one is still posting. Give it a second.", 2000);
  }
  posting.add(userId);
  try {
    return await acting(userId, roaster, (store, me) => addRoast(store, me, userId, input, agent));
  } finally {
    posting.delete(userId);
  }
}

type Judge = typeof import("./roast-moderation.server").moderate;

/** A dev server has no AI key, so there everything goes live except a body with "holdme" in it. */
const judge: Judge = async (post) => {
  if (ROASTS_DEV) {
    return post.body.includes("holdme")
      ? { verdict: "held", reason: "Says holdme" }
      : { verdict: "live", reason: null };
  }
  try {
    return await (await import("./roast-moderation.server")).moderate(post);
  } catch {
    // If the check breaks, a person looks at it. It is never waved through.
    return { verdict: "held", reason: "The automatic check did not run" };
  }
};

async function addRoast(
  store: RoastStore,
  me: FullMe,
  userId: string,
  input: RoastInput,
  agent: AgentOf | null,
): Promise<Posted | Refusal> {
  const parent = input.parentId ? await store.get(input.parentId) : null;
  if (input.parentId && !parent) return GONE;
  if (parent?.parentId) {
    return no("You can’t reply to a reply. Reply to the roast instead.", "invalid_roast");
  }
  const domain = parent?.domain ?? cleanDomain(input.domain);
  const company = (await companies()).byDomain.get(domain);
  if (!company || company.score === null) return NOT_SCORED;

  const { checkRoast } = await import("./roast-rules");
  const checked = checkRoast({ ...input, domain });
  if (!checked.ok) return no(checked.message, "invalid_roast");
  const { body, link } = checked;

  const dayAgo = new Date(Date.now() - DAY).toISOString();
  const [limit, repeat] = await Promise.all([
    overLimit(store, userId, me, parent !== null, agent),
    store.hasSameBody(userId, body, dayAgo),
  ]);
  if (limit) return limit;
  if (repeat) return no("You already posted that one today. Write a new one.", "duplicate");
  if (!mayCheck(userId)) return slowDown("That’s a lot of tries. Come back in an hour.", HOUR);

  const { verdict, reason } = await judge({
    body,
    link,
    company: company.name,
    flair: input.flair,
  });
  if (verdict === "blocked") {
    return no(
      "We can’t post that one. Roast the company, not a person, and leave out hate, threats and private details.",
      "blocked",
    );
  }

  const held = verdict === "held";
  // A reply is just talk. Only a roast carries a call.
  const stance = parent ? null : (input.stance ?? null);
  const stored = await store.add({
    userId,
    domain,
    parentId: parent?.id ?? null,
    flair: input.flair,
    stance,
    body,
    link,
    scoreThen: company.score,
    status: held ? "held" : "live",
    heldFor: held ? (reason ?? "Needs a look") : null,
    agent,
  });
  forgetRoasts();
  // Calls are for people: an agent's stance is shown on its roast but never counted.
  if (stance && !agent) {
    // The roast is already saved, so a failed vote must not look like a failed post.
    await store
      .vote(userId, domain, stance)
      .catch(() => console.error("Roast call was not counted."));
    crowdCache.invalidate(domain);
  }
  const { domain: _, ...rest } = stored;
  return { ok: true, roast: { ...rest, company }, held };
}

/** With `agentId`, only a roast that this agent wrote. A ban stops agents, but not the person. */
export async function deleteRoast(
  userId: string,
  id: string,
  agentId?: string,
): Promise<{ ok: true } | Refusal> {
  return acting(userId, agentId ? notBanned : anyone, async (store) => {
    if (!(await store.removeOwn(userId, id, agentId))) {
      return no("You can only delete your own roasts.", "not_found");
    }
    forgetRoasts();
    return { ok: true as const };
  });
}

/**
 * For good. `name` is what they typed to be sure, or null when they never picked one.
 * A banned person has to ask us: signing up again with the same email would undo the ban.
 */
export async function deleteAccount(userId: string, name: string | null): Promise<Done> {
  return acting(userId, anyone, async (store, me) => {
    if (me.banned) return no("This account is banned, so please ask us to delete it.", "banned");
    if (me.handle !== null && name?.trim().toLowerCase() !== me.handle) {
      return no("That isn’t the name on this account.");
    }
    await store.deleteAccount(userId);
    forgetRoasts();
    crowdCache.clear();
    return { ok: true };
  });
}

export async function react(
  userId: string,
  id: string,
  kind: ReactionKind,
  on: boolean,
): Promise<Done<{ reactions: ReactionCounts }>> {
  return acting(userId, roaster, async (store) => {
    const reactions = await store.react(userId, id, kind, on);
    if (!reactions) return GONE;
    forgetRoasts();
    return { ok: true, reactions };
  });
}

export async function vote(
  userId: string,
  rawDomain: string,
  stance: Stance | null,
): Promise<Done<{ crowd: Crowd }>> {
  const domain = cleanDomain(rawDomain);
  return acting(userId, roaster, async (store) => {
    if (!(await companies()).byDomain.has(domain)) return NOT_SCORED;
    const crowd = await store.vote(userId, domain, stance);
    crowdCache.invalidate(domain);
    return { ok: true, crowd };
  });
}

export async function report(userId: string, id: string, reason: ReportReason): Promise<Done> {
  return acting(userId, roaster, async (store) => {
    if (!(await store.get(id))) return GONE;
    await store.report(userId, id, reason);
    // Enough reports hide it.
    forgetRoasts();
    return { ok: true };
  });
}

// ---------- Moderators ----------

export async function readHeld(userId: string): Promise<Done<{ roasts: HeldRoast[] }>> {
  return acting(userId, moderator, async (store) => ({
    ok: true,
    roasts: await withCompany(await store.held(MAX_HELD)),
  }));
}

export async function decide(
  userId: string,
  d: { id: string; status: "live" | "removed"; banAuthor: boolean },
): Promise<Done> {
  return acting(userId, moderator, async (store) => {
    const roast = await store.get(d.id, true);
    if (!roast) return GONE;
    // Ban first: if it fails, the roast is still waiting and can be decided without the ban.
    if (d.banAuthor && !(await store.ban(userId, roast.author.handle))) {
      return no("Nothing was changed: that account can’t be banned. Moderators never can.");
    }
    const decided = await store.decide(userId, d.id, d.status);
    forgetRoasts();
    return decided ? { ok: true } : GONE;
  });
}
