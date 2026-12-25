// Roast storage in memory, filled with made-up posts. A local dev server and tests ONLY.
// Load it with a dynamic import behind ROASTS_DEV so the invented posts never ship.
// It behaves like roasts-db.server.ts plus the SQL in docs/roasts/LOVABLE-REQUEST.md.
import { CLAIM_TRIES, type Agent } from "./roast-agents";
import type { AgentStore } from "./roast-agents.store";
import type { XPost } from "./roast-x";
import type { XAccount, XStore } from "./roast-x.store";
import {
  AGENTS_PER_PERSON,
  HANDLE_RE,
  REPORTS_TO_HIDE,
  type Crowd,
  type ReactionCounts,
  type ReactionKind,
  type ReportReason,
  type RoastSort,
  type Stance,
} from "./roasts";
import { DEV_USER_ID } from "./roasts.auth";
import { SAMPLE_REPLIES, SAMPLE_ROASTS } from "./roasts-fixtures";
import { isDomain, isId, pageSize, readCursor, shorten, writeCursor } from "./roasts-db.server";
import type { NewRoast, RoastStore, StoredPage, StoredRoast } from "./roasts.store";

type Person = {
  handle: string;
  burns: number;
  moderator: boolean;
  banned: boolean;
  since: string;
};
type Post = Omit<NewRoast, "userId"> & {
  id: string;
  userId: string;
  reactions: ReactionCounts;
  createdAt: string;
};
type Report = { reason: ReportReason; resolved: boolean };
type SavedAgent = Agent & { userId: string; keyHash: string; removed: boolean };
type Claim = Parameters<AgentStore["startClaim"]>[0] & {
  status: "waiting" | "allowed" | "denied";
  userId: string | null;
  tries: number;
  createdAt: number;
  collected: boolean;
};
type SavedXPost = XPost & { dayKey: string | null };

const MINUTE_MS = 60_000;
const DAY_MS = 86_400_000;

const HOT_EPOCH = Date.UTC(2026, 0, 1);
/** The same number as the `hot` column. */
const hot = (post: Post) =>
  Math.round(
    Date.parse(post.createdAt) - HOT_EPOCH + Math.log10(1 + post.reactions.burn) * 45_000_000,
  );
const sortKey = (sort: RoastSort, post: Post) => (sort === "hot" ? hot(post) : post.createdAt);
const order = <T extends number | string>(a: T, b: T) => (a < b ? -1 : a > b ? 1 : 0);
const oldestFirst = (a: Post, b: Post) => order(a.createdAt, b.createdAt) || order(a.id, b.id);

/**
 * The three stores over one set of people and posts. `makeModerator` stands in for the owner's one
 * line of SQL.
 */
export function createMemory(): {
  store: RoastStore;
  agents: AgentStore;
  x: XStore;
  makeModerator(userId: string): void;
} {
  const people = new Map<string, Person>();
  const posts = new Map<string, Post>();
  const reacted = new Set<string>();
  const reports = new Map<string, Map<string, Report>>();
  const calls = new Map<string, Map<string, Stance>>(); // domain, then person
  const agents = new Map<string, SavedAgent>();
  const claims = new Map<string, Claim>(); // by link id
  const xPosts = new Map<string, SavedXPost>();
  const xSignIns = new Map<string, Parameters<XStore["startSignIn"]>[0]>(); // by person
  let xAccount: (XAccount & { leaseId: string | null; leaseUntil: number }) | null = null;
  let lastTime = 0;
  /** Never the same millisecond twice, so "newest first" keeps the order things arrived in. */
  const nextTime = () => {
    lastTime = Math.max(Date.now(), lastTime + 1);
    return new Date(lastTime).toISOString();
  };

  const liveReplies = (id: string) =>
    [...posts.values()].filter((p) => p.parentId === id && p.status === "live");

  function stored(post: Post): StoredRoast {
    const author = people.get(post.userId)!;
    return {
      id: post.id,
      parentId: post.parentId,
      author: { handle: author.handle, burns: author.burns },
      domain: post.domain,
      scoreThen: post.scoreThen,
      flair: post.flair,
      stance: post.stance,
      body: post.body,
      link: post.link,
      reactions: { ...post.reactions },
      replyCount: liveReplies(post.id).length,
      createdAt: post.createdAt,
      agent: post.agent?.name ?? null,
    };
  }

  const userFor = (handle: string) =>
    [...people].find(([, person]) => person.handle === handle)?.[0];
  const isByBanned = (id: string) => Boolean(people.get(posts.get(id)?.userId ?? "")?.banned);
  const isModerator = (userId: string) => {
    const person = people.get(userId);
    return Boolean(person?.moderator && !person.banned);
  };
  const ownRecent = (userId: string, since: string) =>
    [...posts.values()].filter(
      (p) => p.userId === userId && Date.parse(p.createdAt) >= Date.parse(since),
    );

  function crowd(domain: string): Crowd {
    const votes = [...(calls.get(domain)?.values() ?? [])];
    return {
      domain,
      cooked: votes.filter((v) => v === "cooked").length,
      cooking: votes.filter((v) => v === "cooking").length,
    };
  }

  function setCall(userId: string, domain: string, stance: Stance | null) {
    const forDomain = calls.get(domain) ?? new Map<string, Stance>();
    calls.set(domain, forDomain);
    if (stance === null) forDomain.delete(userId);
    else forDomain.set(userId, stance);
  }

  /** Nobody earns burns from their own reaction. */
  function count(post: Post, userId: string, kind: ReactionKind, delta: 1 | -1) {
    post.reactions[kind] += delta;
    const author = people.get(post.userId);
    if (author && kind === "burn" && post.userId !== userId) {
      author.burns = Math.max(author.burns + delta, 0);
    }
  }
  function takeBack(userId: string, id: string, kind: ReactionKind) {
    const post = posts.get(id);
    if (reacted.delete(`${userId} ${id} ${kind}`) && post) count(post, userId, kind, -1);
  }

  /** Off the books, with every reaction and report on it. Not the same as "removed". */
  function drop(id: string) {
    for (const mark of [...reacted]) {
      const [userId, on, kind] = mark.split(" ") as [string, string, ReactionKind];
      if (on === id) takeBack(userId, id, kind);
    }
    reports.delete(id);
    posts.delete(id);
    forgetOnX(id);
  }

  /** The words of a deleted roast leave the X posts too. The same as the two forget triggers. */
  function forgetOnX(roastId: string) {
    for (const post of xPosts.values()) {
      if (post.roastId !== roastId) continue;
      post.text = "";
      if (post.status === "queued" || post.status === "failed") post.status = "gone";
    }
  }

  // Seed.
  const madeUpId = (n: number) => `20000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
  const since = "2026-11-01T00:00:00.000Z";
  people.set(DEV_USER_ID, {
    handle: "you",
    burns: 0,
    moderator: true,
    banned: false,
    since,
  });
  for (const roast of [...SAMPLE_ROASTS, ...SAMPLE_REPLIES]) {
    const { handle, burns } = roast.author;
    let userId = userFor(handle);
    if (!userId) {
      userId = madeUpId(people.size);
      people.set(userId, { handle, burns, moderator: false, banned: false, since });
    }
    posts.set(roast.id, {
      id: roast.id,
      userId,
      parentId: roast.parentId,
      domain: roast.company.domain,
      flair: roast.flair,
      stance: roast.stance,
      body: roast.body,
      link: roast.link,
      scoreThen: roast.scoreThen,
      status: "live",
      heldFor: null,
      reactions: { ...roast.reactions },
      createdAt: roast.createdAt,
      agent: roast.agent ? { id: madeUpId(900), name: roast.agent } : null,
    });
    // An agent's stance is shown but never counted.
    if (roast.stance && !roast.agent) setCall(userId, roast.company.domain, roast.stance);
  }
  // Enough made-up calls for the crowd meter to show a percentage in two places.
  for (let n = 0; n < 30; n++) {
    setCall(madeUpId(100 + n), "oracle.com", n < 9 ? "cooked" : "cooking");
  }
  for (let n = 0; n < 12; n++) {
    setCall(madeUpId(200 + n), "comcast.com", n < 10 ? "cooked" : "cooking");
  }

  const store: RoastStore = {
    async ready() {
      return true;
    },

    async list({ sort, domain, handle, cursor, limit }): Promise<StoredPage> {
      const empty: StoredPage = { roasts: [], nextCursor: null };
      const after = cursor ? readCursor(sort, cursor) : null;
      if (cursor && !after) return empty;
      if (domain !== undefined && !isDomain(domain)) return empty;
      const userId = handle === undefined ? undefined : userFor(handle);
      if (handle !== undefined && !userId) return empty;

      const afterKey = after && (sort === "hot" ? Number(after.key) : after.key);
      const rows = [...posts.values()]
        .filter(
          (p) =>
            p.status === "live" &&
            p.parentId === null &&
            (domain === undefined || p.domain === domain) &&
            (userId === undefined || p.userId === userId) &&
            (!after || (order(sortKey(sort, p), afterKey!) || order(p.id, after.id)) < 0),
        )
        .sort((a, b) => order(sortKey(sort, b), sortKey(sort, a)) || order(b.id, a.id));
      const size = pageSize(limit);
      const page = rows.slice(0, size);
      const last = page[page.length - 1];
      return {
        roasts: page.map(stored),
        nextCursor:
          rows.length > size && last
            ? writeCursor(sort, { key: String(sortKey(sort, last)), id: last.id })
            : null,
      };
    },

    async get(id, any = false) {
      const post = posts.get(id);
      return post && (any || post.status === "live") ? stored(post) : null;
    },

    async replies(parentId, limit) {
      return liveReplies(parentId).sort(oldestFirst).slice(0, pageSize(limit, 500)).map(stored);
    },

    async add(roast) {
      if (!people.has(roast.userId) || (roast.parentId !== null && !posts.has(roast.parentId))) {
        throw new Error("Roast storage failed (23503).");
      }
      const post: Post = {
        ...roast,
        heldFor: roast.heldFor === null ? null : shorten(roast.heldFor),
        id: crypto.randomUUID(),
        reactions: { burn: 0, fax: 0, cap: 0 },
        createdAt: nextTime(),
      };
      posts.set(post.id, post);
      return stored(post);
    },

    async removeOwn(userId, id, agentId) {
      const post = posts.get(id);
      if (!post || post.userId !== userId) return false;
      if (agentId !== undefined && post.agent?.id !== agentId) return false;
      post.status = "removed";
      forgetOnX(id);
      return true;
    },

    async countAgentPosts(userId, since) {
      return ownRecent(userId, since).filter((p) => p.agent !== null).length;
    },

    async countSince(userId, since, replies) {
      return ownRecent(userId, since).filter((p) => (p.parentId !== null) === replies).length;
    },

    async hasSameBody(userId, body, since) {
      return ownRecent(userId, since).some((p) => p.body === body);
    },

    async react(userId, id, kind: ReactionKind, on) {
      const post = posts.get(id);
      if (post?.status !== "live") return null;
      const mark = `${userId} ${id} ${kind}`;
      if (!on) takeBack(userId, id, kind);
      else if (!reacted.has(mark)) {
        reacted.add(mark);
        count(post, userId, kind, 1);
      }
      return { ...post.reactions };
    },

    async vote(userId, domain, stance) {
      if (isDomain(domain)) setCall(userId, domain, stance);
      return crowd(domain);
    },

    async crowd(domain) {
      return crowd(domain);
    },

    async report(userId, id, reason) {
      const post = posts.get(id);
      if (!post || post.status === "removed") return;
      const forPost = reports.get(id) ?? new Map<string, Report>();
      reports.set(id, forPost);
      if (!forPost.has(userId)) forPost.set(userId, { reason, resolved: false });
      const open = [...forPost.values()].filter((r) => !r.resolved).length;
      if (open >= REPORTS_TO_HIDE && post.status === "live") {
        post.status = "held";
        post.heldFor = `Reported by ${REPORTS_TO_HIDE} people`;
      }
    },

    async marks(userId, roastIds, domains) {
      const reactions: Record<string, ReactionKind[]> = {};
      for (const id of roastIds.filter(isId)) {
        for (const kind of ["burn", "fax", "cap"] as const) {
          if (reacted.has(`${userId} ${id} ${kind}`)) (reactions[id] ??= []).push(kind);
        }
      }
      const votes: Record<string, Stance> = {};
      for (const domain of domains) {
        const stance = calls.get(domain)?.get(userId);
        if (stance) votes[domain] = stance;
      }
      return { reactions, votes };
    },

    async me(userId) {
      const person = people.get(userId);
      return {
        handle: person?.handle ?? null,
        burns: person?.burns ?? 0,
        moderator: person?.moderator ?? false,
        banned: person?.banned ?? false,
        since: person?.since ?? null,
      };
    },

    async claimHandle(userId, handle) {
      if (people.has(userId)) return "already-set";
      if (!HANDLE_RE.test(handle)) throw new Error("Roast storage failed (bad handle).");
      if (userFor(handle)) return "taken";
      people.set(userId, {
        handle,
        burns: 0,
        moderator: false,
        banned: false,
        since: new Date().toISOString(),
      });
      return "ok";
    },

    async roaster(handle) {
      const userId = userFor(handle);
      const person = userId ? people.get(userId) : undefined;
      if (!person) return null;
      return {
        handle: person.handle,
        burns: person.burns,
        since: person.since,
        roasts: [...posts.values()].filter(
          (p) => p.userId === userId && p.status === "live" && p.parentId === null,
        ).length,
      };
    },

    async held(limit) {
      return [...posts.values()]
        .filter((p) => p.status === "held")
        .sort(oldestFirst)
        .slice(0, pageSize(limit, 100))
        .map((post) => {
          const counts: Partial<Record<ReportReason, number>> = {};
          for (const { reason, resolved } of reports.get(post.id)?.values() ?? []) {
            if (!resolved) counts[reason] = (counts[reason] ?? 0) + 1;
          }
          return { ...stored(post), heldFor: post.heldFor ?? "", reports: counts };
        });
    },

    async decide(moderatorId, id, status) {
      const post = posts.get(id);
      if (!isModerator(moderatorId) || !post) return false;
      if (post.status === "removed" && status === "live") return false;
      post.status = status;
      if (status === "removed") forgetOnX(id);
      post.heldFor = null;
      for (const report of reports.get(id)?.values() ?? []) report.resolved = true;
      return true;
    },

    async ban(moderatorId, handle) {
      const userId = userFor(handle);
      const person = userId ? people.get(userId) : undefined;
      if (!isModerator(moderatorId) || !person || person.moderator) return false;
      person.banned = true;
      return true;
    },

    async deleteAccount(userId) {
      for (const mark of [...reacted].filter((m) => m.startsWith(`${userId} `))) {
        const [, id, kind] = mark.split(" ") as [string, string, ReactionKind];
        takeBack(userId, id, kind);
      }
      const own = [...posts.values()].filter((p) => p.userId === userId).map((p) => p.id);
      for (const post of [...posts.values()]) {
        if (post.userId === userId || own.includes(post.parentId ?? "")) drop(post.id);
      }
      for (const forPost of reports.values()) forPost.delete(userId);
      for (const forDomain of calls.values()) forDomain.delete(userId);
      for (const [id, agent] of agents) if (agent.userId === userId) agents.delete(id);
      for (const [id, claim] of claims) if (claim.userId === userId) claims.delete(id);
      xSignIns.delete(userId);
      people.delete(userId);
    },
  };

  const usable = (claim: Claim | undefined): claim is Claim =>
    claim !== undefined &&
    !claim.collected &&
    claim.tries < CLAIM_TRIES &&
    Date.parse(claim.expiresAt) > Date.now();
  const activeAgents = (userId: string) =>
    [...agents.values()].filter((a) => a.userId === userId && !a.removed);
  const publicAgent = ({ id, name, createdAt, lastUsedAt }: SavedAgent): Agent => ({
    id,
    name,
    createdAt,
    lastUsedAt,
  });

  const agentStore: AgentStore = {
    async startClaim(claim) {
      for (const [id, old] of claims) {
        if (Date.parse(old.expiresAt) < Date.now() - DAY_MS) claims.delete(id);
      }
      claims.set(claim.linkId, {
        ...claim,
        status: "waiting",
        userId: null,
        tries: 0,
        createdAt: Date.now(),
        collected: false,
      });
    },

    async countClaims(since) {
      return [...claims.values()].filter((c) => c.createdAt >= Date.parse(since)).length;
    },

    async readClaim(linkId) {
      const claim = claims.get(linkId);
      if (!usable(claim) || claim.status !== "waiting") return null;
      return {
        agentName: claim.agentName,
        expiresAt: new Date(claim.expiresAt).toISOString(),
      };
    },

    async answerClaim({ linkId, userId, codeHash, allow }) {
      const claim = claims.get(linkId);
      if (!usable(claim) || claim.status !== "waiting") return "gone";
      if (!allow) {
        claim.status = "denied";
        claim.userId = userId;
        return "ok";
      }
      if (claim.codeHash !== codeHash) {
        claim.tries += 1;
        return claim.tries >= CLAIM_TRIES ? "gone" : "wrong-code";
      }
      const allowed = [...claims.values()].filter(
        (c) => c.userId === userId && c.status === "allowed" && usable(c),
      );
      if (activeAgents(userId).length + allowed.length >= AGENTS_PER_PERSON) {
        return "too-many-agents";
      }
      claim.status = "allowed";
      claim.userId = userId;
      return "ok";
    },

    async collect(claimHash, keyHash) {
      const claim = [...claims.values()].find((c) => c.claimHash === claimHash);
      if (!usable(claim)) return "gone";
      if (claim.status === "waiting") return "pending";
      if (claim.status === "denied" || claim.userId === null) return "denied";
      claim.collected = true;
      const agent: SavedAgent = {
        id: crypto.randomUUID(),
        name: claim.agentName,
        createdAt: nextTime(),
        lastUsedAt: null,
        userId: claim.userId,
        keyHash,
        removed: false,
      };
      agents.set(agent.id, agent);
      return { agent: publicAgent(agent) };
    },

    async callerFor(keyHash) {
      const agent = [...agents.values()].find((a) => a.keyHash === keyHash && !a.removed);
      if (!agent || people.get(agent.userId)?.banned) return null;
      if (!agent.lastUsedAt || Date.parse(agent.lastUsedAt) < Date.now() - MINUTE_MS) {
        agent.lastUsedAt = new Date().toISOString();
      }
      return { userId: agent.userId, agent: { id: agent.id, name: agent.name } };
    },

    async agents(userId) {
      return activeAgents(userId)
        .sort((a, b) => order(b.createdAt, a.createdAt))
        .map(publicAgent);
    },

    async removeAgent(userId, agentId) {
      const agent = agents.get(agentId);
      if (!agent || agent.userId !== userId || agent.removed) return false;
      agent.removed = true;
      return true;
    },

    async removeKey(keyHash) {
      for (const agent of agents.values()) if (agent.keyHash === keyHash) agent.removed = true;
    },
  };

  const isLive = (roastId: string) => posts.get(roastId)?.status === "live";
  const publicXPost = ({ dayKey: _dayKey, ...post }: SavedXPost): XPost => post;
  const lastSentAt = () =>
    [...xPosts.values()].reduce<string | null>(
      (last, p) => (p.sentAt && (!last || p.sentAt > last) ? p.sentAt : last),
      null,
    );

  const publicXAccount = (): XAccount | null =>
    xAccount && {
      name: xAccount.name,
      access: xAccount.access,
      refresh: xAccount.refresh,
      expiresAt: xAccount.expiresAt,
      trouble: xAccount.trouble,
    };

  const x: XStore = {
    async queue({ roastId, dayKey, text }) {
      if ((roastId === null) === (dayKey === null)) {
        throw new Error("Roast storage failed (23514).");
      }
      const exists = [...xPosts.values()].some((p) =>
        roastId === null ? p.dayKey === dayKey : p.roastId === roastId,
      );
      if (exists) return false;
      const id = crypto.randomUUID();
      xPosts.set(id, {
        id,
        roastId,
        dayKey,
        text,
        status: "queued",
        xId: null,
        problem: null,
        createdAt: nextTime(),
        sentAt: null,
      });
      return true;
    },

    async unqueue(id) {
      return xPosts.get(id)?.status === "queued" && xPosts.delete(id);
    },

    async posts(limit) {
      const waiting = (p: XPost) => (p.status === "queued" ? 0 : 1);
      return [...xPosts.values()]
        .sort((a, b) => waiting(a) - waiting(b) || order(b.createdAt, a.createdAt))
        .slice(0, pageSize(limit, 100))
        .map(publicXPost);
    },

    async lastSentAt() {
      return lastSentAt();
    },

    async takeNext(gapMinutes) {
      const last = lastSentAt();
      if (last && Date.parse(last) > Date.now() - gapMinutes * MINUTE_MS) return null;
      const queued = [...xPosts.values()]
        .filter((p) => p.status === "queued")
        .sort((a, b) => order(a.createdAt, b.createdAt));
      for (const post of queued) {
        if (post.roastId === null || (isLive(post.roastId) && !isByBanned(post.roastId))) {
          post.status = "sending";
          post.sentAt = new Date().toISOString();
          return publicXPost(post);
        }
        post.status = "gone";
        post.text = "";
      }
      return null;
    },

    async finish(id, result) {
      const post = xPosts.get(id);
      if (post?.status !== "sending") return;
      if ("xId" in result) {
        post.status = "sent";
        post.xId = result.xId;
      } else {
        post.status = "failed";
        post.problem = shorten(result.problem);
      }
    },

    async toTakeDown(limit) {
      return [...xPosts.values()]
        .filter((p) => p.status === "sent" && p.roastId !== null && !isLive(p.roastId))
        .sort((a, b) => order(a.sentAt ?? "", b.sentAt ?? ""))
        .slice(0, pageSize(limit, 100))
        .flatMap((p) => (p.xId ? [{ id: p.id, xId: p.xId }] : []));
    },

    async markGone(id) {
      const post = xPosts.get(id);
      if (!post) return;
      post.status = "gone";
      post.text = "";
    },

    async retry(id) {
      const post = xPosts.get(id);
      if (post?.status !== "failed") return false;
      Object.assign(post, { status: "queued", problem: null, sentAt: null });
      return true;
    },

    async picks(limit) {
      const used = new Set([...xPosts.values()].map((p) => p.roastId));
      return [...posts.values()]
        .filter(
          (p) =>
            p.status === "live" &&
            p.parentId === null &&
            Date.parse(p.createdAt) > Date.now() - 14 * DAY_MS &&
            !used.has(p.id) &&
            !isByBanned(p.id),
        )
        .sort((a, b) => b.reactions.burn - a.reactions.burn || oldestFirst(b, a))
        .slice(0, pageSize(limit))
        .map(stored);
    },

    async startSignIn(signIn) {
      xSignIns.set(signIn.userId, signIn);
    },

    async takeSignIn(userId, stateHash) {
      const signIn = xSignIns.get(userId);
      if (signIn?.stateHash !== stateHash || Date.parse(signIn.expiresAt) <= Date.now())
        return null;
      xSignIns.delete(userId);
      return signIn.verifier;
    },

    async account() {
      return publicXAccount();
    },

    async saveAccount(account) {
      xAccount = { ...account, trouble: null, leaseId: null, leaseUntil: 0 };
    },

    async leaseAccount(leaseId, seconds) {
      if (!xAccount || xAccount.trouble === "again" || xAccount.leaseUntil > Date.now())
        return null;
      Object.assign(xAccount, { leaseId, leaseUntil: Date.now() + seconds * 1000 });
      return publicXAccount();
    },

    async saveTokens(leaseId, tokens) {
      if (xAccount?.leaseId !== leaseId) return false;
      xAccount = { name: xAccount.name, ...tokens, trouble: null, leaseId: null, leaseUntil: 0 };
      return true;
    },

    async endLease(leaseId, trouble) {
      if (xAccount?.leaseId !== leaseId) return;
      Object.assign(xAccount, { leaseId: null, leaseUntil: 0 }, trouble && { trouble });
    },

    async expireAccess(access) {
      if (xAccount?.access === access) xAccount.expiresAt = new Date(0).toISOString();
    },

    async deleteAccount() {
      const old = xAccount && { access: xAccount.access, refresh: xAccount.refresh };
      xAccount = null;
      return old;
    },
  };

  return {
    store,
    agents: agentStore,
    x,
    makeModerator(userId) {
      const person = people.get(userId);
      if (person) person.moderator = true;
    },
  };
}

const memory = createMemory();
export const memoryStore = memory.store;
export const memoryAgents = memory.agents;
export const memoryX = memory.x;
