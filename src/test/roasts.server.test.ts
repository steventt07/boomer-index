import { beforeEach, describe, expect, it, vi } from "vitest";
import type { NewRoast, RoastStore, StoredRoast } from "@/lib/roasts.store";
import { clearAllServerCachesForTest } from "@/lib/server-cache";

const mocks = vi.hoisted(() => ({
  auth: { ROASTS_DEV: false },
  db: {} as Record<string, unknown>,
  memory: {} as Record<string, unknown>,
  companies: vi.fn(),
  feed: vi.fn(),
  movers: vi.fn(),
  reports: vi.fn(),
  hacks: vi.fn(),
  historyRows: vi.fn(),
  checkRoast: vi.fn(),
  checkHandle: vi.fn(),
  moderate: vi.fn(),
}));
vi.mock("@/lib/roasts.auth", () => ({
  get ROASTS_DEV() {
    return mocks.auth.ROASTS_DEV;
  },
}));
vi.mock("@/lib/roasts-db.server", () => ({ dbStore: mocks.db }));
vi.mock("@/lib/roasts-memory.server", () => ({ memoryStore: mocks.memory }));
vi.mock("@/lib/roast-rules", () => ({
  checkRoast: mocks.checkRoast,
  checkHandle: mocks.checkHandle,
}));
vi.mock("@/lib/roast-moderation.server", () => ({ moderate: mocks.moderate }));
vi.mock("@/lib/cached-reads.server", () => ({
  getCachedScoredCompanies: mocks.companies,
  getCachedVulnerabilityFeed: mocks.feed,
}));
vi.mock("@/lib/history.server", () => ({ readBiggestMovers: mocks.movers }));
vi.mock("@/lib/leaderboard.server", () => ({
  readCachedLookupsBatch: mocks.reports,
  readFeedHacksByDomains: mocks.hacks,
}));
vi.mock("@/integrations/supabase/client.server", () => {
  const query = {
    select: () => query,
    eq: () => query,
    order: () => query,
    range: mocks.historyRows,
  };
  return { supabaseAdmin: { from: () => query } };
});

import * as roasts from "@/lib/roasts.server";

const id = (n: number) => `10000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const stored = (extra: Partial<StoredRoast> = {}): StoredRoast => ({
  id: id(1),
  parentId: null,
  author: { handle: "printer_jam", burns: 7 },
  domain: "ibm.com",
  scoreThen: 22,
  flair: "hot-take",
  stance: null,
  body: "A joke",
  link: null,
  reactions: { burn: 0, fax: 0, cap: 0 },
  replyCount: 0,
  createdAt: "2026-12-25T00:00:00Z",
  agent: null,
  ...extra,
});
const OLD = "2020-01-01T00:00:00Z";
const person = { handle: "printer_jam", burns: 7, moderator: false, banned: false, since: OLD };
const crowd = { domain: "ibm.com", cooked: 1, cooking: 0 };

function makeStore() {
  return {
    ready: vi.fn<RoastStore["ready"]>().mockResolvedValue(true),
    list: vi.fn<RoastStore["list"]>().mockResolvedValue({ roasts: [stored()], nextCursor: null }),
    get: vi.fn<RoastStore["get"]>().mockResolvedValue(stored()),
    replies: vi.fn<RoastStore["replies"]>().mockResolvedValue([]),
    add: vi
      .fn<RoastStore["add"]>()
      .mockImplementation(async (r: NewRoast) =>
        stored({ id: id(9), body: r.body, stance: r.stance, scoreThen: r.scoreThen }),
      ),
    removeOwn: vi.fn<RoastStore["removeOwn"]>().mockResolvedValue(true),
    countSince: vi.fn<RoastStore["countSince"]>().mockResolvedValue(0),
    countAgentPosts: vi.fn<RoastStore["countAgentPosts"]>().mockResolvedValue(0),
    hasSameBody: vi.fn<RoastStore["hasSameBody"]>().mockResolvedValue(false),
    react: vi.fn<RoastStore["react"]>().mockResolvedValue({ burn: 1, fax: 0, cap: 0 }),
    vote: vi.fn<RoastStore["vote"]>().mockResolvedValue(crowd),
    crowd: vi.fn<RoastStore["crowd"]>().mockResolvedValue(crowd),
    report: vi.fn<RoastStore["report"]>().mockResolvedValue(undefined),
    marks: vi.fn<RoastStore["marks"]>().mockResolvedValue({ reactions: {}, votes: {} }),
    me: vi.fn<RoastStore["me"]>().mockResolvedValue(person),
    claimHandle: vi.fn<RoastStore["claimHandle"]>().mockResolvedValue("ok"),
    roaster: vi.fn<RoastStore["roaster"]>().mockResolvedValue(null),
    held: vi.fn<RoastStore["held"]>().mockResolvedValue([]),
    decide: vi.fn<RoastStore["decide"]>().mockResolvedValue(true),
    ban: vi.fn<RoastStore["ban"]>().mockResolvedValue(true),
    deleteAccount: vi.fn<RoastStore["deleteAccount"]>().mockResolvedValue(undefined),
  } satisfies RoastStore;
}
let store: ReturnType<typeof makeStore>;
let people = 0;
let user: string;
const input = { domain: "ibm.com", flair: "hot-take" as const, body: " A joke " };
const quiet = () => vi.spyOn(console, "error").mockImplementation(() => undefined);

beforeEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
  clearAllServerCachesForTest();
  mocks.auth.ROASTS_DEV = false;
  store = makeStore();
  Object.assign(mocks.db, store);
  user = `user-${++people}`;
  mocks.companies.mockReset().mockResolvedValue([
    ["ibm.com", "IBM", "~ibm.png", 22, 0],
    ["openai.com", "OpenAI", null, 1, 0],
  ]);
  mocks.feed.mockReset().mockResolvedValue({ items: [] });
  mocks.movers.mockReset().mockResolvedValue({ movers: [], annotations: [] });
  mocks.reports
    .mockReset()
    .mockImplementation(
      async (domains: string[]) =>
        new Map(
          domains.map((domain) => [domain, { company: { domain, name: domain }, metrics: [] }]),
        ),
    );
  mocks.hacks.mockReset().mockResolvedValue({ hacksByDomain: new Map(), available: true });
  mocks.historyRows.mockReset().mockResolvedValue({ data: [], error: null });
  mocks.checkRoast
    .mockReset()
    .mockImplementation((i: { body: string }) => ({ ok: true, body: i.body.trim(), link: null }));
  mocks.checkHandle
    .mockReset()
    .mockImplementation((raw: string) => ({ ok: true, handle: raw.toLowerCase() }));
  mocks.moderate.mockReset().mockResolvedValue({ verdict: "live", reason: null });
});

describe("when roasts are not open", () => {
  it("turns every read off and every action down while the tables are missing", async () => {
    store.ready.mockResolvedValue(false);
    const off = { enabled: false };
    expect(await roasts.readFeed({ sort: "hot" })).toEqual(off);
    expect(await roasts.readRoast(id(1))).toEqual(off);
    expect(await roasts.readCrowd("ibm.com")).toEqual(off);
    expect(await roasts.readGrill()).toEqual(off);
    expect(await roasts.readRoaster("printer_jam")).toEqual(off);
    expect(await roasts.readMe(user)).toEqual(off);
    expect(await roasts.readMarks(user, [], [])).toEqual({ reactions: {}, votes: {} });
    expect(await roasts.postRoast(user, input)).toMatchObject({ ok: false });
    expect(store.list).not.toHaveBeenCalled();
    expect(store.add).not.toHaveBeenCalled();
  });
  it("never throws on a failed read, and logs nothing private", async () => {
    const log = quiet();
    store.list.mockRejectedValue(new Error("secret user-1 A joke"));
    store.ready.mockResolvedValue(true);
    expect(await roasts.readFeed({ sort: "hot" })).toEqual({ enabled: false });
    store.me.mockRejectedValue(new Error("secret user-1"));
    expect(await roasts.postRoast(user, input)).toMatchObject({ ok: false });
    expect(JSON.stringify(log.mock.calls)).not.toMatch(/secret|user-|joke/);
  });
  it("uses the memory store and sample companies only on a dev server", async () => {
    mocks.auth.ROASTS_DEV = true;
    Object.assign(mocks.memory, makeStore());
    mocks.companies.mockRejectedValue(new Error("no database"));
    mocks.feed.mockRejectedValue(new Error("no database"));
    mocks.movers.mockRejectedValue(new Error("no database"));
    mocks.reports.mockRejectedValue(new Error("no database"));
    expect(await roasts.readFeed({ sort: "hot" })).toMatchObject({
      enabled: true,
      roasts: [{ company: { name: "IBM", score: 22 } }],
    });
    expect(store.list).not.toHaveBeenCalled();
    expect(await roasts.readGrill()).toMatchObject({ enabled: true, events: [] });
  });
});

describe("reads", () => {
  it("fills in the company from saved data and drops the bare domain", async () => {
    const page = await roasts.readFeed({ sort: "hot", domain: "www.IBM.com" });
    expect(store.list).toHaveBeenCalledWith({ sort: "hot", domain: "ibm.com", limit: 20 });
    if (!page.enabled) throw new Error("off");
    expect(page.roasts[0]?.company).toEqual({
      domain: "ibm.com",
      name: "IBM",
      logo: "https://media.brand.dev/ibm.png",
      score: 22,
    });
    expect(page.roasts[0]).not.toHaveProperty("domain");
  });
  it("shares one read for a short while", async () => {
    await roasts.readFeed({ sort: "hot" });
    await roasts.readFeed({ sort: "hot" });
    expect(store.list).toHaveBeenCalledTimes(1);
    await roasts.readFeed({ sort: "new" });
    expect(store.list).toHaveBeenCalledTimes(2);
  });
  it("returns a roast with its replies, or null", async () => {
    store.replies.mockResolvedValue([stored({ id: id(2), parentId: id(1) })]);
    expect(await roasts.readRoast(id(1))).toMatchObject({
      roast: { id: id(1) },
      replies: [{ id: id(2), company: { name: "IBM" } }],
    });
    store.get.mockResolvedValue(null);
    expect(await roasts.readRoast(id(3))).toEqual({ enabled: true, roast: null, replies: [] });
  });
  it("drops a roast the store returned twice", async () => {
    store.list.mockResolvedValue({
      roasts: [stored(), stored({ id: id(2) }), stored()],
      nextCursor: "next",
    });
    const page = await roasts.readFeed({ sort: "hot" });
    expect(page.enabled && page.roasts.map((r) => r.id)).toEqual([id(1), id(2)]);
    expect(page.enabled && page.nextCursor).toBe("next");
  });
  it("hides a reply once its roast is gone", async () => {
    const reply = stored({ id: id(2), parentId: id(1) });
    store.get.mockImplementation(async (wanted) => (wanted === id(2) ? reply : stored()));
    expect(await roasts.readRoast(id(2))).toMatchObject({ roast: { id: id(2) } });
    clearAllServerCachesForTest();
    store.get.mockImplementation(async (wanted) => (wanted === id(2) ? reply : null));
    expect(await roasts.readRoast(id(2))).toEqual({ enabled: true, roast: null, replies: [] });
  });
  it("does not hand out when a person joined", async () => {
    expect(await roasts.readMe(user)).toEqual({
      enabled: true,
      me: { handle: "printer_jam", burns: 7, moderator: false, banned: false },
    });
  });
});

describe("posting", () => {
  it("saves a live roast with the score right now, and counts the call", async () => {
    const done = await roasts.postRoast(user, { ...input, stance: "cooked" });
    expect(done).toMatchObject({ ok: true, held: false, roast: { company: { name: "IBM" } } });
    expect(store.add).toHaveBeenCalledWith({
      userId: user,
      domain: "ibm.com",
      parentId: null,
      flair: "hot-take",
      stance: "cooked",
      body: "A joke",
      link: null,
      scoreThen: 22,
      status: "live",
      agent: null,
      heldFor: null,
    });
    expect(store.vote).toHaveBeenCalledWith(user, "ibm.com", "cooked");
    expect(mocks.moderate).toHaveBeenCalledWith(
      expect.objectContaining({ company: "IBM", body: "A joke" }),
    );
  });
  it("shows a new roast at once", async () => {
    await roasts.readFeed({ sort: "hot" });
    await roasts.postRoast(user, input);
    await roasts.readFeed({ sort: "hot" });
    expect(store.list).toHaveBeenCalledTimes(2);
  });
  it("keeps the roast when only the call fails", async () => {
    quiet();
    store.vote.mockRejectedValue(new Error("down"));
    expect(await roasts.postRoast(user, { ...input, stance: "cooked" })).toMatchObject({
      ok: true,
    });
  });
  it.each([
    ["no name yet", { handle: null }, /name/],
    ["banned", { banned: true }, /can’t post/],
  ])("turns down someone with %s", async (_, extra, message) => {
    store.me.mockResolvedValue({ ...person, ...extra });
    const done = await roasts.postRoast(user, input);
    expect(done).toMatchObject({ ok: false, message: expect.stringMatching(message) });
    expect(store.add).not.toHaveBeenCalled();
  });
  it("only allows companies we already scored", async () => {
    expect(await roasts.postRoast(user, { ...input, domain: "nope.test" })).toMatchObject({
      ok: false,
      message: expect.stringMatching(/haven’t scored/),
    });
    expect(await roasts.vote(user, "nope.test", "cooked")).toMatchObject({ ok: false });
    expect(store.vote).not.toHaveBeenCalled();
  });
  it("passes on the rules message without paying for a check", async () => {
    mocks.checkRoast.mockReturnValue({ ok: false, message: "Too short." });
    expect(await roasts.postRoast(user, input)).toMatchObject({ ok: false, message: "Too short." });
    expect(mocks.moderate).not.toHaveBeenCalled();
  });
  it("holds, blocks, and holds when the check itself breaks", async () => {
    mocks.moderate.mockResolvedValue({ verdict: "held", reason: "Names a person" });
    expect(await roasts.postRoast(user, input)).toMatchObject({ ok: true, held: true });
    expect(store.add).toHaveBeenLastCalledWith(
      expect.objectContaining({ status: "held", heldFor: "Names a person" }),
    );
    mocks.moderate.mockRejectedValue(new Error("down"));
    expect(await roasts.postRoast(user, input)).toMatchObject({ ok: true, held: true });
    store.add.mockClear();
    mocks.moderate.mockResolvedValue({ verdict: "blocked", reason: "hate" });
    expect(await roasts.postRoast(user, input)).toMatchObject({ ok: false });
    expect(store.add).not.toHaveBeenCalled();
  });
  it("checks and saves exactly what the rules returned, line breaks and all", async () => {
    const clean = { body: "One\nTwo", link: "https://a.test/" };
    mocks.checkRoast.mockReturnValue({ ok: true, ...clean });
    await roasts.postRoast(user, { ...input, body: " One\nTwo ", link: "https://a.test" });
    expect(mocks.moderate).toHaveBeenCalledWith(expect.objectContaining(clean));
    expect(store.add).toHaveBeenCalledWith(expect.objectContaining(clean));
  });
  it("skips the paid check on a dev server, and holds only holdme", async () => {
    mocks.auth.ROASTS_DEV = true;
    Object.assign(mocks.memory, store);
    expect(await roasts.postRoast(user, input)).toMatchObject({ ok: true, held: false });
    const held = await roasts.postRoast(user, { ...input, body: "please holdme" });
    expect(held).toMatchObject({ ok: true, held: true });
    expect(mocks.moderate).not.toHaveBeenCalled();
  });
  it("does not post the same thing twice in a day, or twice at once", async () => {
    const both = await Promise.all([roasts.postRoast(user, input), roasts.postRoast(user, input)]);
    expect(both.map((done) => done.ok)).toEqual([true, false]);
    store.hasSameBody.mockResolvedValue(true);
    expect(await roasts.postRoast(user, input)).toMatchObject({ ok: false });
    expect(store.add).toHaveBeenCalledTimes(1);
  });
  it("stops paying for checks when someone keeps getting blocked", async () => {
    mocks.moderate.mockResolvedValue({ verdict: "blocked", reason: null });
    for (let i = 0; i < 65; i++) await roasts.postRoast(user, input);
    expect(mocks.moderate).toHaveBeenCalledTimes(60);
  });
});

describe("limits", () => {
  const minutesOf = (since: string) => Math.round((Date.now() - Date.parse(since)) / 60_000);
  const counts = (tenMinutes: number, day: number) =>
    store.countSince.mockImplementation(async (_, since) =>
      minutesOf(since) <= 10 ? tenMinutes : day,
    );
  it.each([
    ["4 in 10 minutes", 4, 29, OLD, true],
    ["5 in 10 minutes", 5, 5, OLD, false],
    ["30 in a day", 0, 30, OLD, false],
    ["4 on day one", 0, 4, "today", true],
    ["5 on day one", 0, 5, "today", false],
    ["5 with no known start", 0, 5, null, false],
  ])("%s", async (_, recent, day, since, ok) => {
    counts(recent, day);
    store.me.mockResolvedValue({
      ...person,
      since: since === "today" ? new Date().toISOString() : since,
    });
    expect((await roasts.postRoast(user, input)).ok).toBe(ok);
    expect(store.countSince.mock.calls.every(([, , replies]) => replies === false)).toBe(true);
  });
  it("counts replies on their own, 20 an hour", async () => {
    store.countSince.mockResolvedValue(20);
    expect((await roasts.postRoast(user, { ...input, parentId: id(1) })).ok).toBe(false);
    expect(store.countSince).toHaveBeenCalledTimes(1);
    expect(store.countSince.mock.calls[0]?.[2]).toBe(true);
    expect(minutesOf(store.countSince.mock.calls[0]![1])).toBe(60);
    store.countSince.mockResolvedValue(19);
    expect((await roasts.postRoast(user, { ...input, parentId: id(1) })).ok).toBe(true);
  });
});

describe("replies", () => {
  it("belong to the roast’s company and carry no call", async () => {
    await roasts.postRoast(user, {
      ...input,
      domain: "openai.com",
      parentId: id(1),
      stance: "cooked",
    });
    expect(store.add).toHaveBeenCalledWith(
      expect.objectContaining({ domain: "ibm.com", parentId: id(1), stance: null }),
    );
    expect(store.vote).not.toHaveBeenCalled();
  });
  it("need a live roast and go one level deep", async () => {
    store.get.mockResolvedValue(null);
    expect((await roasts.postRoast(user, { ...input, parentId: id(1) })).ok).toBe(false);
    expect(store.get).toHaveBeenCalledWith(id(1));
    store.get.mockResolvedValue(stored({ parentId: id(5) }));
    expect((await roasts.postRoast(user, { ...input, parentId: id(1) })).ok).toBe(false);
    expect(store.add).not.toHaveBeenCalled();
  });
});

describe("other actions", () => {
  it("claims a name", async () => {
    expect(await roasts.claimHandle(user, "Fax")).toEqual({ ok: true, handle: "fax" });
    store.claimHandle.mockResolvedValue("taken");
    expect(await roasts.claimHandle(user, "Fax")).toMatchObject({ ok: false });
    store.claimHandle.mockResolvedValue("already-set");
    expect(await roasts.claimHandle(user, "Fax")).toMatchObject({ ok: false });
    mocks.checkHandle.mockReturnValue({ ok: false, message: "Too short." });
    expect(await roasts.claimHandle(user, "F")).toEqual({ ok: false, message: "Too short." });
  });
  it("lets even a banned person delete their own roast", async () => {
    store.me.mockResolvedValue({ ...person, banned: true });
    expect(await roasts.deleteRoast(user, id(1))).toEqual({ ok: true });
    store.removeOwn.mockResolvedValue(false);
    expect(await roasts.deleteRoast(user, id(1))).toMatchObject({ ok: false });
  });
  it("deletes an account once they typed its name, and forgets what it had saved", async () => {
    await roasts.readFeed({ sort: "hot" });
    await roasts.readCrowd("ibm.com");
    for (const wrong of [null, "", "printer"]) {
      expect(await roasts.deleteAccount(user, wrong)).toMatchObject({ ok: false });
    }
    expect(store.deleteAccount).not.toHaveBeenCalled();
    expect(await roasts.deleteAccount(user, " Printer_Jam ")).toEqual({ ok: true });
    expect(store.deleteAccount).toHaveBeenCalledExactlyOnceWith(user);
    await roasts.readFeed({ sort: "hot" });
    await roasts.readCrowd("ibm.com");
    expect(store.list).toHaveBeenCalledTimes(2);
    expect(store.crowd).toHaveBeenCalledTimes(2);
  });
  it("deletes an account that never picked a name", async () => {
    store.me.mockResolvedValue({ ...person, handle: null });
    expect(await roasts.deleteAccount(user, null)).toEqual({ ok: true });
  });
  it("does not let a banned person start again by deleting their account", async () => {
    store.me.mockResolvedValue({ ...person, banned: true });
    expect(await roasts.deleteAccount(user, person.handle)).toMatchObject({ code: "banned" });
    expect(store.deleteAccount).not.toHaveBeenCalled();
  });
  it("says so when deleting an account fails", async () => {
    quiet();
    store.deleteAccount.mockRejectedValue(new Error("no"));
    expect(await roasts.deleteAccount(user, person.handle)).toMatchObject({ code: "server_error" });
  });
  it("reacts, votes and reports, and shows the change at once", async () => {
    await roasts.readFeed({ sort: "hot" });
    await roasts.readCrowd("ibm.com");
    expect(await roasts.react(user, id(1), "burn", true)).toMatchObject({ reactions: { burn: 1 } });
    expect(await roasts.vote(user, "ibm.com", "cooked")).toEqual({ ok: true, crowd });
    expect(await roasts.report(user, id(1), "spam")).toEqual({ ok: true });
    await roasts.readFeed({ sort: "hot" });
    await roasts.readCrowd("ibm.com");
    expect(store.list).toHaveBeenCalledTimes(2);
    expect(store.crowd).toHaveBeenCalledTimes(2);
    store.react.mockResolvedValue(null);
    expect(await roasts.react(user, id(1), "burn", true)).toMatchObject({ ok: false });
    store.get.mockResolvedValue(null);
    expect(await roasts.report(user, id(1), "spam")).toMatchObject({ ok: false });
  });
});

describe("moderators", () => {
  const decision = { id: id(1), status: "removed" as const, banAuthor: true };
  it("checks the role on every call", async () => {
    store.me.mockResolvedValue({ ...person, moderator: true });
    expect(await roasts.readHeld(user)).toEqual({ ok: true, roasts: [] });
    store.me.mockResolvedValue(person);
    expect(await roasts.readHeld(user)).toMatchObject({ ok: false });
    expect(await roasts.decide(user, decision)).toMatchObject({ ok: false });
    expect(store.held).toHaveBeenCalledTimes(1);
    expect(store.decide).not.toHaveBeenCalled();
    expect(store.ban).not.toHaveBeenCalled();
  });
  it("decides, and bans only when asked", async () => {
    store.me.mockResolvedValue({ ...person, moderator: true });
    expect(await roasts.decide(user, { ...decision, banAuthor: false })).toEqual({ ok: true });
    expect(store.ban).not.toHaveBeenCalled();
    expect(store.get).toHaveBeenCalledWith(id(1), true);
    expect(await roasts.decide(user, decision)).toEqual({ ok: true });
    expect(store.ban).toHaveBeenCalledWith(user, "printer_jam");
  });
  it("leaves the roast waiting when the ban fails", async () => {
    store.me.mockResolvedValue({ ...person, moderator: true });
    store.ban.mockResolvedValue(false);
    expect(await roasts.decide(user, decision)).toMatchObject({ ok: false });
    expect(store.decide).not.toHaveBeenCalled();
  });
});

describe("the grill", () => {
  const recent = new Date(Date.now() - 5 * 864e5).toISOString().slice(0, 10);
  const pick = async () => {
    const grill = await roasts.readGrill();
    return grill.enabled ? (grill.today?.company.domain ?? null) : "off";
  };
  it("picks a well-known company and reads the pieces once", async () => {
    const first = await pick();
    expect(["ibm.com", "openai.com"]).toContain(first);
    expect(await pick()).toBe(first);
    expect(mocks.reports).toHaveBeenCalledTimes(1);
  });
  it("passes over a company with a recent hack in the feed or in its report", async () => {
    const first = (await pick())!;
    const other = first === "ibm.com" ? "openai.com" : "ibm.com";
    clearAllServerCachesForTest();
    mocks.hacks.mockResolvedValue({
      hacksByDomain: new Map([[first, [{ published_on: recent }]]]),
      available: true,
    });
    expect(await pick()).toBe(other);
    clearAllServerCachesForTest();
    mocks.reports.mockImplementation(
      async (domains: string[]) =>
        new Map(
          domains.map((domain) => [
            domain,
            {
              company: { domain, name: domain },
              metrics: [],
              incidentWatch: {
                incidents: [
                  {
                    domain,
                    basis: "review",
                    sources: [],
                    finding: "confirmed",
                    occurredOn: null,
                    publishedOn: recent,
                  },
                ],
              },
            },
          ]),
        ),
    );
    expect(await pick()).toBeNull();
  });
  it("picks nobody when the hack list could not be read", async () => {
    mocks.hacks.mockResolvedValue({ hacksByDomain: new Map(), available: false });
    expect(await pick()).toBeNull();
  });
  it("turns off when saved data cannot be read", async () => {
    quiet();
    mocks.feed.mockRejectedValue(new Error("down"));
    expect(await pick()).toBe("off");
  });
  it("compares places on the day a move started with places now", async () => {
    const day = (ago: number) => new Date(Date.now() - ago * 864e5).toISOString().slice(0, 10);
    mocks.companies.mockResolvedValue([
      ["ibm.com", "IBM", null, 100, 0],
      ["openai.com", "OpenAI", null, 0, 0],
    ]);
    mocks.movers.mockResolvedValue({
      movers: [{ domain: "ibm.com", delta: 9, from: day(7), to: day(0), methodChange: false }],
    });
    const { CURRENT_METHOD_VERSION } = await import("@/lib/history");
    const row = (domain: string, score: number) => ({
      domain,
      score,
      incomplete: false,
      method_version: CURRENT_METHOD_VERSION,
    });
    mocks.historyRows.mockResolvedValue({
      data: [row("ibm.com", 30), row("openai.com", 40)],
      error: null,
    });
    expect(await roasts.readGrill()).toMatchObject({
      events: [{ text: "Went from 0% to 100% cooked this week" }],
    });
  });
});
