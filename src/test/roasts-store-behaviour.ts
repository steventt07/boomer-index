// One set of expectations for every roast store. Not a test file on its own.
import { beforeEach, describe, expect, it } from "vitest";
import type { AgentStore } from "@/lib/roast-agents.store";
import type { XStore } from "@/lib/roast-x.store";
import { AGENTS_PER_PERSON } from "@/lib/roasts";
import type { NewRoast, RoastStore } from "@/lib/roasts.store";

/** Three stores over the same people and posts. Every call starts with no X posts or account. */
export type Harness = {
  store: RoastStore;
  agents: AgentStore;
  x: XStore;
  /** A new signed-in person with no name yet. */
  user(): Promise<string>;
  makeModerator(userId: string): Promise<void>;
};

const LONG_AGO = "2000-01-01T00:00:00.000Z";
const NOBODY = "99999999-9999-4999-8999-999999999999";
/** Looks like a SHA-256 hash and is never the same twice. */
export const hash = () => (crypto.randomUUID() + crypto.randomUUID()).replaceAll("-", "");
export const inMinutes = (minutes: number) => new Date(Date.now() + minutes * 60_000).toISOString();

export async function claim(agents: AgentStore, agentName = "Claude Code", minutes = 15) {
  const made = { linkId: hash().slice(0, 32), claimHash: hash(), codeHash: hash() };
  await agents.startClaim({ ...made, agentName, expiresAt: inMinutes(minutes) });
  return made;
}

/** Signs an agent up for this person, all the way to its key. */
export async function letIn(agents: AgentStore, userId: string, name = "Claude Code") {
  const { linkId, claimHash, codeHash } = await claim(agents, name);
  expect(await agents.answerClaim({ linkId, userId, codeHash, allow: true })).toBe("ok");
  const keyHash = hash();
  const got = await agents.collect(claimHash, keyHash);
  if (typeof got === "string") throw new Error(`No agent: ${got}`);
  return { ...got.agent, keyHash };
}

export function describeRoastStore(name: string, open: () => Promise<Harness>) {
  describe(`${name}: store behaviour`, () => {
    let h: Harness;
    let store: RoastStore;
    let agents: AgentStore;
    let x: XStore;
    let n = 0;
    // Names and domains no seed uses, so seeded data stays out of the way.
    const handle = () => `t${Date.now().toString(36).slice(-6)}_${n++}`;
    const domain = () => `case-${Date.now().toString(36)}-${n++}.test`;

    beforeEach(async () => {
      h = await open();
      ({ store, agents, x } = h);
    });

    async function person(moderator = false) {
      const id = await h.user();
      const name = handle();
      expect(await store.claimHandle(id, name)).toBe("ok");
      if (moderator) await h.makeModerator(id);
      return { id, handle: name };
    }

    const post = (userId: string, on: string, extra: Partial<NewRoast> = {}) =>
      store.add({
        userId,
        domain: on,
        parentId: null,
        flair: "hot-take",
        stance: "cooked",
        body: "Still faxing.",
        link: null,
        scoreThen: 40,
        status: "live",
        heldFor: null,
        agent: null,
        ...extra,
      });

    const bodies = async (q: Parameters<RoastStore["list"]>[0]) =>
      (await store.list(q)).roasts.map((r) => r.body);

    it("is ready", async () => {
      expect(await store.ready()).toBe(true);
    });

    it("gives each person one name, and each name to one person", async () => {
      const a = await h.user();
      const b = await h.user();
      const name = handle();
      expect(await store.me(a)).toEqual({
        handle: null,
        burns: 0,
        moderator: false,
        banned: false,
        since: null,
      });
      expect(await store.claimHandle(a, name)).toBe("ok");
      expect(await store.claimHandle(a, handle())).toBe("already-set");
      expect(await store.claimHandle(b, name)).toBe("taken");
      expect(await store.me(a)).toMatchObject({ handle: name, burns: 0 });
      expect((await store.me(a)).since).toMatch(/^\d{4}-.*Z$/);
      expect(await store.roaster(name)).toMatchObject({ handle: name, roasts: 0 });
      expect(await store.roaster(handle())).toBeNull();
    });

    it("saves a roast and reads it back", async () => {
      const a = await person();
      const on = domain();
      const body = `Quote " comma , paren ) and.dot <b>`;
      const saved = await post(a.id, on, { body, link: "https://example.com/a" });
      expect(saved).toMatchObject({
        parentId: null,
        author: { handle: a.handle, burns: 0 },
        domain: on,
        scoreThen: 40,
        flair: "hot-take",
        stance: "cooked",
        body,
        link: "https://example.com/a",
        reactions: { burn: 0, fax: 0, cap: 0 },
        replyCount: 0,
      });
      expect(await store.get(saved.id)).toEqual(saved);
      expect(await store.hasSameBody(a.id, body, LONG_AGO)).toBe(true);
      expect(await store.hasSameBody(a.id, "Still faxing", LONG_AGO)).toBe(false);
      expect(await store.hasSameBody(a.id, body, "2999-01-01T00:00:00.000Z")).toBe(false);
      expect(await store.hasSameBody(NOBODY, body, LONG_AGO)).toBe(false);
    });

    it("shows only live roasts, unless asked for any", async () => {
      const a = await person();
      const on = domain();
      const held = await post(a.id, on, { status: "held", heldFor: "Looks personal" });
      expect(await store.get(held.id)).toBeNull();
      expect(await store.get(held.id, true)).toMatchObject({ id: held.id });
      expect(await bodies({ sort: "new", domain: on, limit: 10 })).toEqual([]);
      expect(await store.react(a.id, held.id, "burn", true)).toBeNull();
    });

    it("counts replies and keeps them out of feeds", async () => {
      const a = await person();
      const b = await person();
      const on = domain();
      const top = await post(a.id, on, { body: "top" });
      const first = await post(b.id, on, { parentId: top.id, body: "first" });
      await post(b.id, on, { parentId: top.id, body: "second" });
      await post(b.id, on, { parentId: top.id, body: "waiting", status: "held", heldFor: "x" });

      expect((await store.get(top.id))?.replyCount).toBe(2);
      expect((await store.replies(top.id, 10)).map((r) => r.body)).toEqual(["first", "second"]);
      expect(await bodies({ sort: "new", domain: on, limit: 10 })).toEqual(["top"]);
      expect(await store.countSince(b.id, LONG_AGO, true)).toBe(3);
      expect(await store.countSince(b.id, LONG_AGO, false)).toBe(0);
      expect(await store.countSince(a.id, LONG_AGO, false)).toBe(1);

      expect(await store.removeOwn(b.id, first.id)).toBe(true);
      expect(await store.removeOwn(b.id, first.id)).toBe(true);
      expect((await store.get(top.id))?.replyCount).toBe(1);
      expect((await store.replies(top.id, 10)).map((r) => r.body)).toEqual(["second"]);
    });

    it("lets only the author remove a roast", async () => {
      const a = await person();
      const b = await person();
      const roast = await post(a.id, domain());
      expect(await store.removeOwn(b.id, roast.id)).toBe(false);
      expect(await store.get(roast.id)).not.toBeNull();
      expect(await store.removeOwn(a.id, roast.id)).toBe(true);
      expect(await store.get(roast.id)).toBeNull();
      // Removing it does not buy back a posting slot.
      expect(await store.countSince(a.id, LONG_AGO, false)).toBe(1);
    });

    it("turns reactions on and off, and gives no burns for your own", async () => {
      const a = await person();
      const b = await person();
      const c = await person();
      const roast = await post(a.id, domain());

      expect(await store.react(b.id, roast.id, "burn", true)).toEqual({
        burn: 1,
        fax: 0,
        cap: 0,
      });
      expect(await store.react(b.id, roast.id, "burn", true)).toMatchObject({ burn: 1 });
      await store.react(b.id, roast.id, "fax", true);
      await store.react(c.id, roast.id, "cap", true);
      expect(await store.react(a.id, roast.id, "burn", true)).toEqual({
        burn: 2,
        fax: 1,
        cap: 1,
      });
      expect((await store.me(a.id)).burns).toBe(1);
      expect((await store.get(roast.id))?.author.burns).toBe(1);

      expect((await store.marks(b.id, [roast.id], [])).reactions[roast.id]?.sort()).toEqual([
        "burn",
        "fax",
      ]);
      expect(await store.marks(b.id, [], [])).toEqual({ reactions: {}, votes: {} });

      await store.react(a.id, roast.id, "burn", false);
      await store.react(b.id, roast.id, "burn", false);
      expect(await store.react(b.id, roast.id, "burn", false)).toEqual({
        burn: 0,
        fax: 1,
        cap: 1,
      });
      expect((await store.me(a.id)).burns).toBe(0);
      expect(await store.react(b.id, NOBODY, "burn", true)).toBeNull();
    });

    it("keeps one call per person per company", async () => {
      const a = await h.user();
      const b = await h.user();
      const on = domain();
      expect(await store.crowd(on)).toEqual({ domain: on, cooked: 0, cooking: 0 });
      expect(await store.vote(a, on, "cooked")).toEqual({ domain: on, cooked: 1, cooking: 0 });
      await store.vote(b, on, "cooked");
      expect(await store.vote(a, on, "cooking")).toEqual({ domain: on, cooked: 1, cooking: 1 });
      expect((await store.marks(a, [], [on])).votes).toEqual({ [on]: "cooking" });
      expect(await store.vote(a, on, null)).toEqual({ domain: on, cooked: 1, cooking: 0 });
      expect((await store.marks(a, [], [on])).votes).toEqual({});
    });

    it("hides a roast when three different people report it", async () => {
      const mod = await person(true);
      const a = await person();
      const [r1, r2, r3, r4] = [await h.user(), await h.user(), await h.user(), await h.user()];
      const roast = await post(a.id, domain());

      await store.report(r1!, roast.id, "spam");
      await store.report(r1!, roast.id, "hate");
      await store.report(r2!, roast.id, "spam");
      expect(await store.get(roast.id)).not.toBeNull();
      await store.report(r3!, roast.id, "person");
      expect(await store.get(roast.id)).toBeNull();

      const queued = (await store.held(100)).find((r) => r.id === roast.id);
      expect(queued).toMatchObject({
        heldFor: "Reported by 3 people",
        reports: { spam: 2, person: 1 },
      });
      expect(queued?.reports.hate).toBeUndefined();

      // A moderator keeps it. The old reports are spent, so one more does not hide it.
      expect(await store.decide(a.id, roast.id, "live")).toBe(false);
      expect(await store.decide(mod.id, roast.id, "live")).toBe(true);
      expect(await store.get(roast.id)).not.toBeNull();
      await store.report(r1!, roast.id, "spam");
      await store.report(r4!, roast.id, "spam");
      expect(await store.get(roast.id)).not.toBeNull();
      expect((await store.held(100)).some((r) => r.id === roast.id)).toBe(false);
    });

    it("never brings back a removed roast", async () => {
      const mod = await person(true);
      const a = await person();
      const roast = await post(a.id, domain(), { status: "held", heldFor: "Check this" });
      expect((await store.held(100)).find((r) => r.id === roast.id)).toMatchObject({
        heldFor: "Check this",
        reports: {},
      });
      await store.removeOwn(a.id, roast.id);
      expect(await store.decide(mod.id, roast.id, "live")).toBe(false);
      expect(await store.decide(mod.id, roast.id, "removed")).toBe(true);
      expect(await store.get(roast.id)).toBeNull();
      expect(await store.decide(mod.id, NOBODY, "live")).toBe(false);
    });

    it("lets moderators ban people, but not each other", async () => {
      const mod = await person(true);
      const other = await person(true);
      const a = await person();
      expect(await store.ban(a.id, mod.handle)).toBe(false);
      expect(await store.ban(mod.id, other.handle)).toBe(false);
      expect(await store.ban(mod.id, handle())).toBe(false);
      expect((await store.me(a.id)).banned).toBe(false);
      expect(await store.ban(mod.id, a.handle)).toBe(true);
      expect((await store.me(a.id)).banned).toBe(true);
    });

    async function walk(q: Omit<Parameters<RoastStore["list"]>[0], "cursor">) {
      const seen: string[] = [];
      let cursor: string | undefined;
      do {
        const page = await store.list(cursor === undefined ? q : { ...q, cursor });
        expect(page.roasts.length).toBeLessThanOrEqual(q.limit);
        seen.push(...page.roasts.map((r) => r.body));
        cursor = page.nextCursor ?? undefined;
      } while (cursor !== undefined && seen.length < 50);
      return seen;
    }

    it("takes everything of a deleted account along, and leaves everyone else's", async () => {
      const [gone, stays] = [await person(), await person()];
      const on = domain();
      const theirs = await post(gone.id, on);
      const other = await post(stays.id, on, { body: "Still here." });
      const under = await post(stays.id, on, { parentId: theirs.id, body: "Reply to them." });
      const reply = await post(gone.id, on, { parentId: other.id, body: "Reply by them." });
      await store.react(stays.id, theirs.id, "burn", true);
      await store.react(gone.id, other.id, "burn", true);
      await store.report(gone.id, other.id, "spam");
      await store.vote(gone.id, on, "cooked");
      await store.vote(stays.id, on, "cooking");
      const agent = await letIn(agents, gone.id);
      await x.queue({ roastId: theirs.id, dayKey: null, text: "On X", moderatorId: stays.id });
      await x.finish((await x.takeNext(0))!.id, { xId: "77" });

      await store.deleteAccount(gone.id);

      expect(await store.roaster(gone.handle)).toBeNull();
      expect(await store.me(gone.id)).toMatchObject({ handle: null, burns: 0 });
      for (const { id } of [theirs, under, reply]) expect(await store.get(id, true)).toBeNull();
      expect(await store.get(other.id)).toMatchObject({
        reactions: { burn: 0, fax: 0, cap: 0 },
        replyCount: 0,
      });
      expect((await store.me(stays.id)).burns).toBe(0);
      expect(await store.crowd(on)).toMatchObject({ cooked: 0, cooking: 1 });
      expect(await agents.callerFor(agent.keyHash)).toBeNull();
      // The words are gone at once, and we still know what to take down from X.
      expect((await x.posts(10)).map((p) => p.text)).toEqual([""]);
      expect(await x.toTakeDown(10)).toMatchObject([{ xId: "77" }]);

      // A second press changes nothing, and the name is free again.
      await store.deleteAccount(gone.id);
      expect(await store.claimHandle(await h.user(), gone.handle)).toBe("ok");
    });

    it("pages new roasts without gaps or repeats", async () => {
      const a = await person();
      const on = domain();
      for (let i = 0; i < 7; i++) await post(a.id, on, { body: `${i}` });
      const all = ["6", "5", "4", "3", "2", "1", "0"];
      expect(await walk({ sort: "new", domain: on, limit: 3 })).toEqual(all);
      expect(await walk({ sort: "new", handle: a.handle, limit: 2 })).toEqual(all);
      // Exactly one page leaves no cursor behind.
      expect((await store.list({ sort: "new", domain: on, limit: 7 })).nextCursor).toBeNull();

      // Something new arriving does not shift the next page.
      const first = await store.list({ sort: "new", domain: on, limit: 3 });
      await post(a.id, on, { body: "late" });
      expect(
        await bodies({ sort: "new", domain: on, limit: 3, cursor: first.nextCursor! }),
      ).toEqual(["3", "2", "1"]);
    });

    it("ranks hot by burns, then by age, across pages", async () => {
      const a = await person();
      const fans = [await h.user(), await h.user()];
      const on = domain();
      const ids: string[] = [];
      for (let i = 0; i < 5; i++) ids.push((await post(a.id, on, { body: `${i}` })).id);
      for (const fan of fans) await store.react(fan, ids[1]!, "burn", true);
      await store.react(fans[0]!, ids[3]!, "burn", true);
      await store.react(fans[0]!, ids[0]!, "fax", true); // Only burns rank.
      expect(await walk({ sort: "hot", domain: on, limit: 2 })).toEqual(["1", "3", "4", "2", "0"]);
    });

    it("ignores cursors, names and domains it did not make", async () => {
      const a = await person();
      const on = domain();
      await post(a.id, on);
      await post(a.id, on);
      const newer = (await store.list({ sort: "new", domain: on, limit: 1 })).nextCursor!;
      const nothing = { roasts: [], nextCursor: null };
      for (const cursor of ["x", "new~1~2", `hot~1),id.neq.(1~${NOBODY}`, newer]) {
        expect(await store.list({ sort: "hot", domain: on, cursor, limit: 5 })).toEqual(nothing);
      }
      expect(await store.list({ sort: "new", domain: "a,b)", limit: 5 })).toEqual(nothing);
      expect(await store.list({ sort: "new", handle: "no such", limit: 5 })).toEqual(nothing);
      expect(await store.list({ sort: "new", handle: handle(), limit: 5 })).toEqual(nothing);
      expect(await store.get("not-an-id")).toBeNull();
      expect(await store.replies("not-an-id", 5)).toEqual([]);
    });

    it("lets an agent in once its person types the code", async () => {
      const a = await person();
      const { linkId, claimHash, codeHash } = await claim(agents);
      const seen = await agents.readClaim(linkId);
      expect(seen?.agentName).toBe("Claude Code");
      expect(seen?.expiresAt).toMatch(/^\d{4}-.*Z$/);
      expect(await agents.collect(claimHash, hash())).toBe("pending");

      const answer = { linkId, userId: a.id, codeHash, allow: true };
      expect(await agents.answerClaim({ ...answer, codeHash: hash() })).toBe("wrong-code");
      expect(await agents.answerClaim(answer)).toBe("ok");
      expect(await agents.answerClaim(answer)).toBe("gone");
      expect(await agents.readClaim(linkId)).toBeNull();
      expect(await agents.agents(a.id)).toEqual([]);

      const keyHash = hash();
      const got = await agents.collect(claimHash, keyHash);
      if (typeof got === "string") throw new Error(got);
      expect(got.agent).toMatchObject({ name: "Claude Code", lastUsedAt: null });
      expect(await agents.collect(claimHash, hash())).toBe("gone");
      expect(await agents.agents(a.id)).toEqual([got.agent]);

      const caller = { userId: a.id, agent: { id: got.agent.id, name: "Claude Code" } };
      expect(await agents.callerFor(keyHash)).toEqual(caller);
      expect(await agents.callerFor(hash())).toBeNull();
      const used = (await agents.agents(a.id))[0]?.lastUsedAt;
      expect(used).toMatch(/^\d{4}-.*Z$/);
      // Used again within the minute: not written again.
      expect(await agents.callerFor(keyHash)).toEqual(caller);
      expect((await agents.agents(a.id))[0]?.lastUsedAt).toBe(used);
    });

    it("ends a claim at the fifth wrong code, a no, or its time", async () => {
      const a = await person();
      const wrong = (linkId: string) =>
        agents.answerClaim({ linkId, userId: a.id, codeHash: hash(), allow: true });

      const guessed = await claim(agents);
      for (let i = 0; i < 4; i++) expect(await wrong(guessed.linkId)).toBe("wrong-code");
      expect(await agents.readClaim(guessed.linkId)).not.toBeNull();
      expect(await wrong(guessed.linkId)).toBe("gone");
      expect(await agents.readClaim(guessed.linkId)).toBeNull();
      expect(await agents.answerClaim({ ...guessed, userId: a.id, allow: true })).toBe("gone");
      expect(await agents.collect(guessed.claimHash, hash())).toBe("gone");

      // Saying no needs no code.
      const refused = await claim(agents);
      const no = { linkId: refused.linkId, userId: a.id, codeHash: "", allow: false };
      expect(await agents.answerClaim(no)).toBe("ok");
      expect(await agents.collect(refused.claimHash, hash())).toBe("denied");
      expect(await agents.answerClaim({ ...refused, userId: a.id, allow: true })).toBe("gone");

      const late = await claim(agents, "Claude Code", -1);
      expect(await agents.readClaim(late.linkId)).toBeNull();
      expect(await agents.answerClaim({ ...late, userId: a.id, allow: true })).toBe("gone");
      expect(await agents.collect(late.claimHash, hash())).toBe("gone");
      expect(await agents.collect(hash(), hash())).toBe("gone");
      expect(await agents.readClaim("not a link")).toBeNull();
      expect(await agents.agents(a.id)).toEqual([]);
    });

    it("counts sign-ups, and forgets those a day out of time", async () => {
      const before = await agents.countClaims(LONG_AGO);
      const a = await person();
      await letIn(agents, a.id);
      await claim(agents, "Claude Code", -25 * 60);
      expect(await agents.countClaims(LONG_AGO)).toBe(before + 2);
      await claim(agents, "Claude Code", -23 * 60);
      expect(await agents.countClaims(LONG_AGO)).toBe(before + 2);
      expect(await agents.countClaims(inMinutes(5))).toBe(0);
    });

    it("stops at five agents, counting the ones still on their way in", async () => {
      const a = await person();
      const first = await letIn(agents, a.id, "Agent 1");
      for (let i = 2; i < AGENTS_PER_PERSON; i++) await letIn(agents, a.id, `Agent ${i}`);
      const allowed = await claim(agents, "Agent 5");
      expect(await agents.answerClaim({ ...allowed, userId: a.id, allow: true })).toBe("ok");

      const sixth = { ...(await claim(agents, "Agent 6")), userId: a.id, allow: true };
      expect(await agents.answerClaim(sixth)).toBe("too-many-agents");
      expect(await agents.removeAgent(a.id, first.id)).toBe(true);
      expect(await agents.answerClaim(sixth)).toBe("ok");
      await agents.collect(allowed.claimHash, hash());
      await agents.collect(sixth.claimHash, hash());
      expect((await agents.agents(a.id)).map((agent) => agent.name)).toEqual([
        "Agent 6",
        "Agent 5",
        "Agent 4",
        "Agent 3",
        "Agent 2",
      ]);
    });

    it("kills a key when its agent is removed or its person banned", async () => {
      const mod = await person(true);
      const a = await person();
      const b = await person();
      const one = await letIn(agents, a.id);
      const two = await letIn(agents, a.id);
      const three = await letIn(agents, a.id);

      expect(await agents.removeAgent(b.id, one.id)).toBe(false);
      expect(await agents.removeAgent(a.id, "not-an-id")).toBe(false);
      expect(await agents.callerFor(one.keyHash)).not.toBeNull();
      expect(await agents.removeAgent(a.id, one.id)).toBe(true);
      expect(await agents.callerFor(one.keyHash)).toBeNull();

      await agents.removeKey(two.keyHash);
      await agents.removeKey(hash());
      expect(await agents.callerFor(two.keyHash)).toBeNull();
      expect((await agents.agents(a.id)).map((agent) => agent.id)).toEqual([three.id]);

      expect(await agents.callerFor(three.keyHash)).not.toBeNull();
      await store.ban(mod.id, a.handle);
      expect(await agents.callerFor(three.keyHash)).toBeNull();
    });

    it("marks what an agent wrote, and lets it delete only that", async () => {
      const a = await person();
      const on = domain();
      const one = await letIn(agents, a.id, "Claude Code");
      const two = await letIn(agents, a.id, "Other Bot");
      const mine = await post(a.id, on);
      const theirs = await post(a.id, on, { agent: { id: one.id, name: one.name } });
      await post(a.id, on, { parentId: mine.id, agent: { id: two.id, name: two.name } });
      expect(mine.agent).toBeNull();
      expect(theirs.agent).toBe("Claude Code");
      expect((await store.replies(mine.id, 5))[0]?.agent).toBe("Other Bot");
      expect(await store.countAgentPosts(a.id, LONG_AGO)).toBe(2);
      expect(await store.countAgentPosts(a.id, inMinutes(5))).toBe(0);

      expect(await store.removeOwn(a.id, mine.id, one.id)).toBe(false);
      expect(await store.removeOwn(a.id, theirs.id, two.id)).toBe(false);
      expect(await store.removeOwn(a.id, theirs.id, "not-an-id")).toBe(false);

      // The name stays after the agent is removed, and so does the count.
      await agents.removeAgent(a.id, one.id);
      expect((await store.get(theirs.id))?.agent).toBe("Claude Code");
      expect(await store.removeOwn(a.id, theirs.id, one.id)).toBe(true);
      expect(await store.get(theirs.id)).toBeNull();
      expect(await store.countAgentPosts(a.id, LONG_AGO)).toBe(2);
    });

    const share = (roastId: string, text = "On X") =>
      x.queue({ roastId, dayKey: null, text, moderatorId: null });

    it("queues each roast and each day once", async () => {
      const a = await person();
      const roast = await post(a.id, domain());
      const day = { roastId: null, dayKey: "2026-12-25", text: "Today", moderatorId: null };
      expect(await share(roast.id)).toBe(true);
      expect(await share(roast.id)).toBe(false);
      expect(await x.queue(day)).toBe(true);
      expect(await x.queue(day)).toBe(false);
      expect(await x.queue({ ...day, dayKey: "2026-12-26" })).toBe(true);
      await expect(x.queue({ ...day, dayKey: null })).rejects.toThrow("Roast storage failed");

      const waiting = await x.posts(10);
      expect(waiting.map((p) => p.roastId)).toEqual([null, null, roast.id]);
      expect(waiting[2]).toMatchObject({
        text: "On X",
        status: "queued",
        xId: null,
        problem: null,
        sentAt: null,
      });
      expect(await x.unqueue(waiting[2]!.id)).toBe(true);
      expect(await x.unqueue(waiting[2]!.id)).toBe(false);
      expect(await x.unqueue("not-an-id")).toBe(false);
      expect(await share(roast.id)).toBe(true);
    });

    it("hands posts to X oldest first, with a gap between them", async () => {
      const a = await person();
      const on = domain();
      const [r1, r2, r3] = [await post(a.id, on), await post(a.id, on), await post(a.id, on)];
      for (const [i, roast] of [r1, r2, r3].entries()) await share(roast.id, `${i + 1}`);
      expect(await x.lastSentAt()).toBeNull();

      const first = await x.takeNext(205.7);
      expect(first).toMatchObject({ roastId: r1.id, text: "1", status: "sending" });
      expect(await x.lastSentAt()).toBe(first?.sentAt);
      expect(await x.unqueue(first!.id)).toBe(false);
      expect(await x.takeNext(205.7)).toBeNull();
      await x.finish(first!.id, { xId: "1900000000000000001" });
      // An answer counts once.
      await x.finish(first!.id, { problem: "late" });

      const second = await x.takeNext(0);
      expect(second?.roastId).toBe(r2.id);
      await x.finish(second!.id, { problem: "X said no" });
      expect(await x.takeNext(205.7)).toBeNull();

      const all = await x.posts(10);
      expect(all.map((p) => [p.text, p.status, p.xId, p.problem])).toEqual([
        ["3", "queued", null, null],
        ["2", "failed", null, "X said no"],
        ["1", "sent", "1900000000000000001", null],
      ]);
      expect(await x.posts(1)).toHaveLength(1);
    });

    it("skips roasts that are no longer live, and never hands out the site's post twice", async () => {
      const a = await person();
      const [gone, held] = [await post(a.id, domain()), await post(a.id, domain())];
      await share(gone.id, "gone");
      await share(held.id, "held");
      await x.queue({ roastId: null, dayKey: "2026-12-25", text: "day", moderatorId: null });
      await store.removeOwn(a.id, gone.id);
      for (let i = 0; i < 3; i++) await store.report(await h.user(), held.id, "spam");

      expect((await x.takeNext(0))?.text).toBe("day");
      expect(await x.takeNext(0)).toBeNull();
      // Both lost their words as well as their turn.
      const all = await x.posts(10);
      expect(all.map((p) => [p.text, p.status])).toEqual([
        ["day", "sending"],
        ["", "gone"],
        ["", "gone"],
      ]);
    });

    it("tries again only what X refused, and still keeps one post per roast", async () => {
      const a = await person();
      const roast = await post(a.id, domain());
      await share(roast.id);
      const { id } = (await x.posts(1))[0]!;
      expect(await x.retry(id)).toBe(false); // waiting
      await x.takeNext(0);
      expect(await x.retry(id)).toBe(false); // no answer yet
      await x.finish(id, { problem: "Out of credit" });
      expect(await x.retry(id)).toBe(true);
      expect(await x.posts(10)).toMatchObject([
        { id, status: "queued", problem: null, sentAt: null, text: "On X" },
      ]);
      expect(await share(roast.id)).toBe(false);
      await x.finish((await x.takeNext(0))!.id, { xId: "9" });
      expect(await x.retry(id)).toBe(false); // on X
      expect(await x.retry(NOBODY)).toBe(false);
    });

    it("forgets the words of a deleted roast, whatever became of its post", async () => {
      const a = await person();
      const names = ["sent", "failed", "stuck", "waiting"] as const;
      const roasts = [];
      for (const name of names) {
        const roast = await post(a.id, domain());
        roasts.push(roast);
        await share(roast.id, `words ${name}`);
        if (name === "waiting") continue;
        const { id } = (await x.takeNext(0))!;
        if (name === "sent") await x.finish(id, { xId: "5" });
        if (name === "failed") await x.finish(id, { problem: "no" });
      }
      for (const roast of roasts) await store.removeOwn(a.id, roast.id);
      const all = await x.posts(10);
      expect(all.map((p) => p.text)).toEqual(["", "", "", ""]);
      const status = roasts.map((r) => all.find((p) => p.roastId === r.id)!.status);
      expect(status).toEqual(["sent", "gone", "sending", "gone"]);
      expect(await x.toTakeDown(10)).toMatchObject([{ xId: "5" }]);
      expect(await x.takeNext(0)).toBeNull();
    });

    const tokens = (n: string, minutes = 120) => ({
      access: `v1.access.${n}`,
      refresh: `v1.refresh.${n}`,
      expiresAt: inMinutes(minutes),
    });

    it("gives a sign-in back once, to the person who started it, and in time", async () => {
      const [ann, bob] = [await h.user(), await h.user()];
      const start = (userId: string, minutes = 10) => {
        const signIn = { stateHash: hash(), verifier: `v1.x.${hash()}` };
        return x
          .startSignIn({ userId, ...signIn, expiresAt: inMinutes(minutes) })
          .then(() => signIn);
      };
      const first = await start(ann);
      expect(await x.takeSignIn(ann, hash())).toBeNull();
      expect(await x.takeSignIn(bob, first.stateHash)).toBeNull();
      expect(await x.takeSignIn(ann, first.stateHash)).toBe(first.verifier);
      expect(await x.takeSignIn(ann, first.stateHash)).toBeNull();

      const old = await start(ann, -1);
      expect(await x.takeSignIn(ann, old.stateHash)).toBeNull();
      const [replaced, latest] = [await start(ann), await start(ann)];
      expect(await x.takeSignIn(ann, replaced.stateHash)).toBeNull();
      expect(await x.takeSignIn(ann, latest.stateHash)).toBe(latest.verifier);
    });

    it("keeps one account, and lets one run at a time renew it", async () => {
      expect(await x.account()).toBeNull();
      expect(await x.leaseAccount(crypto.randomUUID(), 60)).toBeNull();
      await x.saveAccount({ name: "first", ...tokens("1") });
      const second = { name: "second", ...tokens("2") };
      await x.saveAccount(second);
      expect(await x.account()).toEqual({ ...second, trouble: null });

      const [mine, other] = [crypto.randomUUID(), crypto.randomUUID()];
      expect(await x.leaseAccount(mine, 60)).toEqual({ ...second, trouble: null });
      expect(await x.leaseAccount(other, 60)).toBeNull();
      expect(await x.saveTokens(other, tokens("9"))).toBe(false);
      expect(await x.saveTokens(mine, tokens("3"))).toBe(true);
      expect(await x.account()).toMatchObject({ name: "second", access: "v1.access.3" });
      expect(await x.saveTokens(mine, tokens("4"))).toBe(false);

      // A run that died does not block the others for good.
      expect(await x.leaseAccount(mine, 0)).not.toBeNull();
      await new Promise((resolve) => setTimeout(resolve, 5));
      expect(await x.leaseAccount(other, 60)).not.toBeNull();
      // Connecting anew beats a renewal that is still under way.
      await x.saveAccount({ name: "third", ...tokens("5") });
      expect(await x.saveTokens(other, tokens("6"))).toBe(false);
      expect(await x.account()).toMatchObject({ name: "third", access: "v1.access.5" });
    });

    it("remembers trouble until the account works again", async () => {
      await x.saveAccount({ name: "a", ...tokens("1") });
      const lease = async () => {
        const id = crypto.randomUUID();
        return (await x.leaseAccount(id, 60)) ? id : null;
      };
      await x.endLease((await lease())!, "keys");
      expect(await x.account()).toMatchObject({ trouble: "keys" });
      await x.endLease((await lease())!); // X was only out of reach
      expect(await x.account()).toMatchObject({ trouble: "keys" });
      await x.saveTokens((await lease())!, tokens("2"));
      expect(await x.account()).toMatchObject({ trouble: null });

      await x.expireAccess("v1.access.1"); // an old one
      expect(Date.parse((await x.account())!.expiresAt)).toBeGreaterThan(Date.now());
      await x.expireAccess("v1.access.2");
      expect(Date.parse((await x.account())!.expiresAt)).toBeLessThan(Date.now());

      await x.endLease((await lease())!, "again");
      expect(await lease()).toBeNull();
      expect(await x.deleteAccount()).toEqual({ access: "v1.access.2", refresh: "v1.refresh.2" });
      expect(await x.deleteAccount()).toBeNull();
      expect(await x.account()).toBeNull();
    });

    it("lists what has to come down from X", async () => {
      const a = await person();
      const [stays, goes] = [await post(a.id, domain()), await post(a.id, domain())];
      for (const [i, roast] of [stays, goes].entries()) {
        await share(roast.id);
        await x.finish((await x.takeNext(0))!.id, { xId: `${i + 1}` });
      }
      await x.queue({ roastId: null, dayKey: "2026-12-25", text: "day", moderatorId: null });
      await x.finish((await x.takeNext(0))!.id, { xId: "3" });
      expect(await x.toTakeDown(10)).toEqual([]);

      await store.removeOwn(a.id, goes.id);
      const down = await x.toTakeDown(10);
      expect(down).toEqual([{ id: expect.any(String), xId: "2" }]);
      await x.markGone(down[0]!.id);
      expect(await x.toTakeDown(10)).toEqual([]);
      const rest = await x.posts(10);
      expect(rest.map((p) => [p.text, p.status])).toEqual([
        ["day", "sent"],
        ["", "gone"],
        ["On X", "sent"],
      ]);
    });

    it("never sends or suggests a roast by someone who was banned", async () => {
      const mod = await person(true);
      const [a, b] = [await person(), await person()];
      const on = domain();
      const waiting = await post(a.id, on, { body: "waiting" });
      await post(a.id, on, { body: "not picked yet" });
      const fine = await post(b.id, on, { body: "fine" });
      await share(waiting.id, "by a banned person");
      await share(fine.id, "by someone else");
      expect(await store.ban(mod.id, a.handle)).toBe(true);

      expect((await x.picks(50)).filter((r) => r.domain === on)).toEqual([]);
      expect(await x.takeNext(0)).toMatchObject({ roastId: fine.id });
      const gone = (await x.posts(10)).find((p) => p.roastId === waiting.id);
      expect(gone).toMatchObject({ status: "gone", text: "" });
    });

    it("suggests live roasts that were never queued, most burns first", async () => {
      const a = await person();
      const on = domain();
      const fans = [await h.user(), await h.user(), await h.user()];
      const made = async (body: string, burns: number, extra: Partial<NewRoast> = {}) => {
        const roast = await post(a.id, on, { body, ...extra });
        for (const fan of fans.slice(0, burns)) await store.react(fan, roast.id, "burn", true);
        return roast;
      };
      const top = await made("one", 1);
      await made("three", 3);
      const queued = await made("queued", 3);
      await made("two", 2, { agent: null });
      const removed = await made("removed", 3);
      await made("reply", 3, { parentId: top.id });
      await share(queued.id);
      await store.removeOwn(a.id, removed.id);

      const mine = async () => (await x.picks(50)).filter((r) => r.domain === on);
      const picks = await mine();
      expect(picks.map((r) => r.body)).toEqual(["three", "two", "one"]);
      expect(picks[0]).toMatchObject({ author: { handle: a.handle }, reactions: { burn: 3 } });
      expect(await x.picks(1)).toHaveLength(1);

      await x.unqueue((await x.posts(1))[0]!.id);
      expect((await mine()).map((r) => r.body)).toContain("queued");
    });
  });
}
