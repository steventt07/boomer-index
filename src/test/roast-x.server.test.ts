import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { XPost } from "@/lib/roast-x";
import type { XStore } from "@/lib/roast-x.store";
import { SAMPLE_COMPANIES, SAMPLE_ROASTS } from "@/lib/roasts-fixtures";

const mocks = vi.hoisted(() => ({
  me: vi.fn(),
  store: null as unknown,
  readRoast: vi.fn(),
  readGrill: vi.fn(),
  get: vi.fn(),
  access: vi.fn(),
  refused: vi.fn(),
  create: vi.fn(),
  remove: vi.fn(),
  auth: vi.fn(),
}));
vi.mock("@/lib/roast-stores.server", () => ({
  openRoastStore: async () => ({ me: mocks.me, get: mocks.get }),
  openXStore: async () => mocks.store,
}));
vi.mock("@/lib/roasts.server", () => ({
  readRoast: mocks.readRoast,
  readGrill: mocks.readGrill,
}));
vi.mock("@/lib/roast-x-account.server", async (original) => ({
  ...(await original<typeof import("@/lib/roast-x-account.server")>()),
  getAccess: mocks.access,
}));
vi.mock("@/lib/x-client.server", () => ({
  xSecrets: () => ({ id: "id", secret: "secret" }),
  createXPost: mocks.create,
  deleteXPost: mocks.remove,
}));
vi.mock("@tanstack/react-router", () => ({ createFileRoute: () => (config: unknown) => config }));
vi.mock("@/integrations/supabase/cron-auth", () => ({ authenticateCronRequest: mocks.auth }));

import { queueRoast, readDesk, runXSchedule, unqueue } from "@/lib/roast-x.server";
import { Route } from "@/routes/api/public/jobs/post-to-x";

const roast = SAMPLE_ROASTS[0]!;
const MOD = { moderator: true, banned: false };
const NOW = "2026-12-25T15:00:00.000Z";
const post = (extra: Partial<XPost> = {}): XPost => ({
  id: "p1",
  roastId: roast.id,
  text: "“A joke”",
  status: "queued",
  xId: null,
  problem: null,
  createdAt: "2026-12-25T14:00:00.000Z",
  sentAt: null,
  ...extra,
});
const ACCOUNT = {
  name: "boomerindex",
  access: "v1.a.a",
  refresh: "v1.r.r",
  expiresAt: "2026-12-25T16:00:00.000Z",
  trouble: null,
};
const makeStore = () => ({
  account: vi.fn<XStore["account"]>().mockResolvedValue(ACCOUNT),
  retry: vi.fn<XStore["retry"]>().mockResolvedValue(true),
  queue: vi.fn<XStore["queue"]>().mockResolvedValue(true),
  unqueue: vi.fn<XStore["unqueue"]>().mockResolvedValue(true),
  posts: vi.fn<XStore["posts"]>().mockResolvedValue([post()]),
  lastSentAt: vi.fn<XStore["lastSentAt"]>().mockResolvedValue(null),
  takeNext: vi.fn<XStore["takeNext"]>().mockResolvedValue(post({ status: "sending" })),
  finish: vi.fn<XStore["finish"]>().mockResolvedValue(),
  toTakeDown: vi.fn<XStore["toTakeDown"]>().mockResolvedValue([]),
  markGone: vi.fn<XStore["markGone"]>().mockResolvedValue(),
  picks: vi.fn<XStore["picks"]>().mockResolvedValue([]),
});
let store: ReturnType<typeof makeStore>;

beforeEach(() => {
  vi.useFakeTimers({ now: new Date(NOW), toFake: ["Date"] });
  vi.stubEnv("X_POSTS_PER_DAY", "");
  vi.spyOn(console, "error").mockImplementation(() => {});
  mocks.store = store = makeStore();
  mocks.me.mockReset().mockResolvedValue(MOD);
  mocks.readRoast.mockReset().mockResolvedValue({ enabled: true, roast, replies: [] });
  mocks.readGrill.mockReset().mockResolvedValue({
    enabled: true,
    today: { company: SAMPLE_COMPANIES.oracle, prompt: "" },
    events: [],
  });
  mocks.get.mockReset().mockResolvedValue({});
  mocks.refused.mockReset().mockResolvedValue(undefined);
  mocks.access.mockReset().mockResolvedValue({ token: "t", refused: mocks.refused });
  mocks.create.mockReset().mockResolvedValue({ state: "ok", xId: "42" });
  mocks.remove.mockReset().mockResolvedValue("gone");
  mocks.auth.mockReset().mockResolvedValue(null);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("who may use the desk", () => {
  it.each([
    ["a visitor", { moderator: false, banned: false }],
    ["a banned moderator", { moderator: true, banned: true }],
  ])("not %s", async (_, me) => {
    mocks.me.mockResolvedValue(me);
    for (const call of [readDesk("u"), queueRoast("u", roast.id), unqueue("u", "p1")]) {
      expect(await call).toEqual({ ok: false, message: "Only moderators can do that." });
    }
    expect(store.queue).not.toHaveBeenCalled();
    expect(store.unqueue).not.toHaveBeenCalled();
    expect(store.posts).not.toHaveBeenCalled();
  });

  it("says so when roasts are not open or the store fails", async () => {
    mocks.store = null;
    expect(await readDesk("m")).toMatchObject({
      ok: false,
      message: expect.stringContaining("open"),
    });
    mocks.store = store;
    store.posts.mockRejectedValue(new Error("db"));
    expect(await readDesk("m")).toMatchObject({ ok: false });
  });
});

describe("readDesk", () => {
  it("shows the pace, the next time and only picks that can go out", async () => {
    const tagged = { ...SAMPLE_ROASTS[1]!, body: "hey @oracle" };
    store.picks.mockResolvedValue(
      [roast, tagged].map(({ company, ...r }) => ({ ...r, domain: company.domain })),
    );
    mocks.readRoast.mockImplementation(async (id: string) => ({
      enabled: true,
      roast: [roast, tagged].find((r) => r.id === id) ?? null,
      replies: [],
    }));
    store.lastSentAt.mockResolvedValue("2026-12-25T13:00:00.000Z");
    expect(await readDesk("m")).toEqual({
      ok: true,
      desk: {
        connection: "on",
        account: "boomerindex",
        perDay: 3,
        nextAt: "2026-12-25T17:40:00.000Z",
        posts: [post()],
        picks: [roast],
      },
    });
  });

  it("explains a post X never answered, but not one still on its way", async () => {
    store.posts.mockResolvedValue([
      post({ id: "new", status: "sending", sentAt: "2026-12-25T14:59:50.000Z" }),
      post({ id: "old", status: "sending", sentAt: "2026-12-25T14:50:00.000Z" }),
    ]);
    const read = await readDesk("m");
    expect(read.ok && read.desk.posts.map((p) => p.problem)).toEqual([
      null,
      expect.stringContaining("never answered"),
    ]);
  });

  it("promises nothing while not connected", async () => {
    store.account.mockResolvedValue(null);
    expect(await readDesk("m")).toMatchObject({
      desk: { connection: "off", account: null, nextAt: null, picks: [] },
    });
    store.account.mockResolvedValue({ ...ACCOUNT, trouble: "again" });
    expect(await readDesk("m")).toMatchObject({
      desk: { connection: "again", account: "boomerindex", nextAt: null, picks: [] },
    });
  });

  it("gives away nothing about the tokens", async () => {
    expect(JSON.stringify(await readDesk("m"))).not.toMatch(/v1\.|refresh|expires/);
  });
});

describe("queueRoast", () => {
  it("queues the finished text under the moderator's name", async () => {
    expect(await queueRoast("m", roast.id)).toEqual({ ok: true });
    expect(store.queue).toHaveBeenCalledWith({
      roastId: roast.id,
      dayKey: null,
      text: expect.stringContaining(`/roast/${roast.id}`),
      moderatorId: "m",
    });
  });

  it("refuses what is gone, unsuitable, repeated or not connected", async () => {
    mocks.readRoast.mockResolvedValueOnce({ enabled: true, roast: null, replies: [] });
    expect(await queueRoast("m", roast.id)).toMatchObject({ ok: false });
    mocks.readRoast.mockResolvedValueOnce({
      enabled: true,
      roast: { ...roast, body: "see evil.com" },
      replies: [],
    });
    expect(await queueRoast("m", roast.id)).toMatchObject({ ok: false });
    store.account.mockResolvedValueOnce(null);
    expect(await queueRoast("m", roast.id)).toMatchObject({ ok: false });
    // Deleted a second ago, while the cached read still has it.
    mocks.get.mockResolvedValueOnce(null);
    expect(await queueRoast("m", roast.id)).toMatchObject({ ok: false });
    expect(store.queue).not.toHaveBeenCalled();
    store.queue.mockResolvedValue(false);
    expect(await queueRoast("m", roast.id)).toMatchObject({ ok: false });
  });

  it("can't take back what is no longer waiting", async () => {
    store.unqueue.mockResolvedValue(false);
    expect(await unqueue("m", "p1")).toMatchObject({ ok: false });
  });
});

describe("runXSchedule", () => {
  it("takes down first, then sends one", async () => {
    store.toTakeDown.mockResolvedValue([
      { id: "a", xId: "1" },
      { id: "b", xId: "2" },
    ]);
    mocks.remove.mockImplementation(async (_token: string, xId: string) =>
      xId === "2" ? "gone" : "unknown",
    );
    expect(await runXSchedule()).toEqual({ sent: 1, takenDown: 1 });
    expect(store.markGone.mock.calls).toEqual([["b"]]);
    expect(mocks.create).toHaveBeenCalledTimes(1);
    expect(mocks.remove.mock.invocationCallOrder[1]!).toBeLessThan(
      mocks.create.mock.invocationCallOrder[0]!,
    );
    expect(store.takeNext).toHaveBeenCalledWith(140);
    expect(store.finish).toHaveBeenCalledWith("p1", { xId: "42" });
    expect(store.queue).not.toHaveBeenCalled(); // something else was waiting
  });

  it("still sends when taking down fails", async () => {
    store.toTakeDown.mockRejectedValue(new Error("db"));
    expect(await runXSchedule()).toEqual({ sent: 1, takenDown: 0 });
  });

  it("does nothing at all until connected", async () => {
    store.account.mockResolvedValue(null);
    expect(await runXSchedule()).toEqual({ sent: 0, takenDown: 0 });
    expect(mocks.access).not.toHaveBeenCalled();
    expect(store.toTakeDown).not.toHaveBeenCalled();
    expect(store.takeNext).not.toHaveBeenCalled();
  });

  it.each([
    ["too soon", { last: "2026-12-25T13:00:00.000Z" }],
    ["at night in the US", { now: "2026-12-25T08:00:00.000Z" }],
    ["paused", { perDay: "0" }],
  ])("only takes down when %s", async (_, { last, now, perDay }: Record<string, string>) => {
    if (last) store.lastSentAt.mockResolvedValue(last);
    if (now) vi.setSystemTime(new Date(now));
    if (perDay) vi.stubEnv("X_POSTS_PER_DAY", perDay);
    store.toTakeDown.mockResolvedValue([{ id: "a", xId: "1" }]);
    expect(await runXSchedule()).toEqual({ sent: 0, takenDown: 1 });
    expect(store.takeNext).not.toHaveBeenCalled();
    expect(store.queue).not.toHaveBeenCalled();
  });

  it("takes no post before it has a working access token", async () => {
    mocks.access.mockResolvedValue(null);
    expect(await runXSchedule()).toEqual({ sent: 0, takenDown: 0 });
    expect(store.queue).not.toHaveBeenCalled();
    expect(store.takeNext).not.toHaveBeenCalled();
  });

  it("does not bother X when there is nothing to do", async () => {
    store.lastSentAt.mockResolvedValue("2026-12-25T13:00:00.000Z");
    await runXSchedule();
    expect(mocks.access).not.toHaveBeenCalled();
  });

  it("tries five take-downs a run, and stubborn ones never block the rest", async () => {
    const all = Array.from({ length: 12 }, (_, i) => ({ id: `${i}`, xId: `${i + 1}` }));
    const left = () => all.filter(({ id }) => !store.markGone.mock.calls.some(([g]) => g === id));
    store.toTakeDown.mockImplementation(async (limit) => left().slice(0, limit));
    // X never deletes the five oldest.
    mocks.remove.mockImplementation(async (_token: string, xId: string) =>
      Number(xId) <= 5 ? "unknown" : "gone",
    );
    await runXSchedule();
    expect(mocks.remove).toHaveBeenCalledTimes(5);
    for (let run = 0; run < 60; run++) await runXSchedule();
    expect(left().map(({ xId }) => xId)).toEqual(["1", "2", "3", "4", "5"]);
  });

  it("stops at once when X signs us out while taking down", async () => {
    store.toTakeDown.mockResolvedValue([
      { id: "a", xId: "1" },
      { id: "b", xId: "2" },
    ]);
    mocks.remove.mockResolvedValue("signed-out");
    expect(await runXSchedule()).toEqual({ sent: 0, takenDown: 0 });
    expect(mocks.remove).toHaveBeenCalledTimes(1);
    expect(mocks.refused).toHaveBeenCalledTimes(1);
    expect(store.markGone).not.toHaveBeenCalled();
    expect(store.takeNext).not.toHaveBeenCalled();
  });

  it("saves why X said no", async () => {
    mocks.create.mockResolvedValue({ state: "refused", problem: "Out of credit." });
    expect(await runXSchedule()).toEqual({ sent: 0, takenDown: 0 });
    expect(store.finish).toHaveBeenCalledWith("p1", { problem: "Out of credit." });
  });

  it("leaves a post as sending when X never answers, and does not try again", async () => {
    mocks.create.mockResolvedValue({ state: "unknown" });
    expect(await runXSchedule()).toEqual({ sent: 0, takenDown: 0 });
    expect(mocks.create).toHaveBeenCalledTimes(1);
    expect(store.finish).not.toHaveBeenCalled();
  });
});

describe("the site's own post", () => {
  beforeEach(() => store.posts.mockResolvedValue([]));

  it("is made when nothing waits", async () => {
    await runXSchedule();
    expect(store.queue).toHaveBeenCalledWith({
      roastId: null,
      dayKey: "2026-12-25",
      text: expect.stringMatching(/^On the grill today: Oracle\. We say 4% cooked\./),
      moderatorId: null,
    });
    expect(store.queue.mock.invocationCallOrder[0]!).toBeLessThan(
      store.takeNext.mock.invocationCallOrder[0]!,
    );
  });

  it("is made once a day, also after midnight UTC", async () => {
    const own = post({ roastId: null, status: "sent", text: "On the grill today: IBM." });
    store.posts.mockResolvedValue([own]);
    await runXSchedule();
    vi.setSystemTime(new Date("2026-12-26T01:00:00.000Z"));
    await runXSchedule();
    expect(store.queue).not.toHaveBeenCalled();
    vi.setSystemTime(new Date("2026-12-26T13:00:00.000Z"));
    await runXSchedule();
    expect(store.queue).toHaveBeenCalledTimes(1);
  });

  it("is skipped without a company, or when the words went out before", async () => {
    mocks.readGrill.mockResolvedValueOnce({ enabled: true, today: null, events: [] });
    await runXSchedule();
    expect(store.queue).not.toHaveBeenCalled();
    await runXSchedule();
    const { text } = store.queue.mock.calls[0]![0];
    store.queue.mockClear();
    store.posts.mockResolvedValue([
      post({ roastId: null, status: "sent", text, createdAt: "2026-11-01T14:00:00.000Z" }),
    ]);
    await runXSchedule();
    expect(store.queue).not.toHaveBeenCalled();
  });

  it("does not hold up the rest when it fails", async () => {
    mocks.readGrill.mockRejectedValue(new Error("db"));
    expect((await runXSchedule()).sent).toBe(1);
  });
});

describe("the scheduled route", () => {
  const POST = (
    Route as unknown as {
      server: { handlers: { POST: (arg: { request: Request }) => Promise<Response> } };
    }
  ).server.handlers.POST;
  const run = () => POST({ request: new Request("https://x.test", { method: "POST" }) });

  it("runs only for the scheduler", async () => {
    mocks.auth.mockResolvedValue(new Response("Unauthorized", { status: 401 }));
    expect((await run()).status).toBe(401);
    expect(store.takeNext).not.toHaveBeenCalled();
  });

  it("reports what it did, or that it failed, without details", async () => {
    expect(await (await run()).json()).toEqual({ ok: true, summary: { sent: 1, takenDown: 0 } });
    store.takeNext.mockRejectedValue(new Error("private detail"));
    const failed = await run();
    expect(failed.status).toBe(500);
    expect(await failed.text()).not.toContain("private");
  });
});
