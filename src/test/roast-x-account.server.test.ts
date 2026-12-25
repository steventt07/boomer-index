import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createMemory } from "@/lib/roasts-memory.server";
import type { XAccount } from "@/lib/roast-x.store";
import { pretendX, X_ID, X_SECRET } from "./pretend-x";

const mocks = vi.hoisted(() => ({
  auth: { ROASTS_DEV: false, DEV_USER_ID: "00000000-0000-4000-8000-000000000001" },
  memory: null as unknown as ReturnType<typeof import("@/lib/roasts-memory.server").createMemory>,
  readRoast: vi.fn(),
  readGrill: vi.fn(),
}));
vi.mock("@/lib/roasts.auth", () => mocks.auth);
vi.mock("@/integrations/supabase/client.server", () => ({ supabaseAdmin: {} }));
vi.mock("@/lib/roast-stores.server", () => ({
  openRoastStore: async () => mocks.memory.store,
  openXStore: async () => mocks.memory.x,
}));
vi.mock("@/lib/roasts.server", () => ({
  readRoast: mocks.readRoast,
  readGrill: mocks.readGrill,
}));

import { getAccess } from "@/lib/roast-x-account.server";
import { seal, unseal } from "@/lib/roast-x-seal.server";
import {
  connectX,
  disconnectX,
  finishConnectX,
  readDesk,
  retry,
  runXSchedule,
} from "@/lib/roast-x.server";

const MOD = mocks.auth.DEV_USER_ID;
const START = "2026-12-25T15:00:00.000Z";
const HOUR = 60 * 60_000;
let x: ReturnType<typeof pretendX>;
const logged = vi.fn();
/** Everything the server ever answered. */
const answers: unknown[] = [];
const keep = <T>(answer: T): T => (answers.push(answer), answer);

const pass = (ms: number) => vi.setSystemTime(Date.now() + ms);
const store = () => mocks.memory.x;
const signedOut = { ok: false, message: expect.stringContaining("Connect X again") };

async function start(userId = MOD): Promise<string> {
  const started = keep(await connectX(userId));
  if (!started.ok || !started.url) throw new Error("Did not start");
  return started.url;
}
const finish = async (answer: { state: string; code: string }, userId = MOD) =>
  keep(await finishConnectX(userId, answer));
async function connected() {
  expect(await finish(x.approve(await start()))).toMatchObject({ ok: true });
  x.requests.length = 0;
}
const queueOne = (text = "On X") =>
  store().queue({ roastId: null, dayKey: crypto.randomUUID(), text, moderatorId: null });
const desk = async () => {
  const read = keep(await readDesk(MOD));
  if (!read.ok) throw new Error(read.message);
  return read.desk;
};
const anotherModerator = async () => {
  const id = crypto.randomUUID();
  await mocks.memory.store.claimHandle(id, "second_mod");
  mocks.memory.makeModerator(id);
  return id;
};

beforeEach(() => {
  vi.useFakeTimers({ now: new Date(START), toFake: ["Date"] });
  mocks.auth.ROASTS_DEV = false;
  mocks.memory = createMemory();
  mocks.readRoast.mockResolvedValue({ enabled: true, roast: null, replies: [] });
  mocks.readGrill.mockResolvedValue({ enabled: true, today: null, events: [] });
  x = pretendX();
  vi.stubGlobal("fetch", x.fetch);
  vi.stubEnv("X_CLIENT_ID", X_ID);
  vi.stubEnv("X_CLIENT_SECRET", X_SECRET);
  answers.length = 0;
  logged.mockReset();
  for (const level of ["error", "warn", "info", "log", "debug"] as const) {
    vi.spyOn(console, level).mockImplementation(logged);
  }
});
afterEach(async () => {
  // In every test: no secret in a log, in an answer, or readable in the store.
  const seen = JSON.stringify([
    logged.mock.calls.flat().map(String),
    answers,
    await store().account(),
  ]);
  for (const secret of [...x.secrets, X_SECRET]) expect(seen).not.toContain(secret);
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("connecting", () => {
  it("goes to X with the right address, and comes back connected", async () => {
    const url = new URL(await start());
    expect(url.origin + url.pathname).toBe("https://x.com/i/oauth2/authorize");
    expect(Object.fromEntries(url.searchParams)).toEqual({
      response_type: "code",
      client_id: X_ID,
      redirect_uri: "https://boomerindex.com/mod",
      scope: "tweet.read tweet.write users.read offline.access",
      state: expect.stringMatching(/^[\w-]{43}$/),
      code_challenge: expect.stringMatching(/^[\w-]{43}$/),
      code_challenge_method: "S256",
    });
    expect(url.search).toContain("scope=tweet.read%20tweet.write");
    expect(await desk()).toMatchObject({ connection: "off", account: null, nextAt: null });

    expect(await finish(x.approve(url.href))).toEqual({ ok: true, account: "boomerindex" });
    expect(await desk()).toMatchObject({ connection: "on", account: "boomerindex" });
    expect(x.count("/users/me")).toBe(1);
    await desk();
    expect(x.count("/users/me")).toBe(1); // the name is saved
  });

  it("uses each state once", async () => {
    const url = await start();
    const answer = x.approve(url);
    await finish(answer);
    x.requests.length = 0;
    expect(await finish({ ...x.approve(url), state: answer.state })).toEqual(signedOut);
    expect(x.requests).toEqual([]);
  });

  it("takes no wrong, old or replaced state", async () => {
    const wrong = { ...x.approve(await start()), state: "x".repeat(43) };
    expect(await finish(wrong)).toEqual(signedOut);
    const replaced = x.approve(await start());
    const old = x.approve(await start());
    expect(await finish(replaced)).toEqual(signedOut);
    pass(10 * 60_000);
    expect(await finish(old)).toEqual(signedOut);
    expect(x.requests).toEqual([]);
    expect(await store().account()).toBeNull();
  });

  it("takes someone else's state from nobody, and leaves it to its owner", async () => {
    const other = await anotherModerator();
    const answer = x.approve(await start());
    expect(await finish(answer, other)).toEqual(signedOut);
    expect(await finish(answer, crypto.randomUUID())).toMatchObject({ ok: false });
    expect(x.requests).toEqual([]);
    expect(await finish(answer)).toMatchObject({ ok: true });
  });

  it("is for moderators only", async () => {
    const visitor = crypto.randomUUID();
    const onlyMods = { ok: false, message: "Only moderators can do that." };
    expect(await connectX(visitor)).toEqual(onlyMods);
    expect(await finishConnectX(visitor, { state: "s", code: "c" })).toEqual(onlyMods);
    expect(await disconnectX(visitor)).toEqual(onlyMods);
    expect(await retry(visitor, "p")).toEqual(onlyMods);
  });

  it("says which way it failed", async () => {
    const answer = x.approve(await start());
    expect(await finish({ ...answer, code: "made-up" })).toMatchObject({ ok: false });

    x.clientSecret = "changed at X";
    expect(await finish(x.approve(await start()))).toEqual({
      ok: false,
      message: expect.stringContaining("X_CLIENT_SECRET"),
    });
    x.down.set("/oauth2/token", "unreachable");
    expect(await finish(x.approve(await start()))).toEqual({
      ok: false,
      message: expect.stringContaining("did not answer"),
    });
    expect(await store().account()).toBeNull();
  });

  it("needs both secrets", async () => {
    vi.stubEnv("X_CLIENT_SECRET", " ");
    expect(await connectX(MOD)).toMatchObject({ ok: false });
    expect(await desk()).toMatchObject({ connection: "no-secrets", picks: [] });
    expect(await runXSchedule()).toEqual({ sent: 0, takenDown: 0 });
  });

  it("works without a name", async () => {
    x.username = null;
    expect(await finish(x.approve(await start()))).toEqual({ ok: true, account: null });
    expect(await desk()).toMatchObject({ connection: "on", account: null });
  });
});

describe("the access token", () => {
  it("is used as it is while it is fresh, and renewed when it is not", async () => {
    await connected();
    const first = await getAccess(store());
    expect(x.access.has(first!.token)).toBe(true);
    expect(x.requests).toEqual([]);

    pass(2 * HOUR);
    const second = await getAccess(store());
    expect(second!.token).not.toBe(first!.token);
    expect(x.count("/oauth2/token")).toBe(1);
    pass(2 * HOUR);
    expect(x.access.has((await getAccess(store()))!.token)).toBe(true);
  });

  it("is renewed once when two runs ask together", async () => {
    await connected();
    pass(2 * HOUR);
    x.delay = 30;
    const both = await Promise.all([getAccess(store()), getAccess(store())]);
    expect(both.filter(Boolean)).toHaveLength(1);
    expect(x.count("/oauth2/token")).toBe(1);
    expect((await store().account())?.trouble).toBeNull();
    expect(await getAccess(store())).not.toBeNull();
  });

  it("is saved before it is used", async () => {
    await connected();
    pass(2 * HOUR);
    const save = vi.spyOn(store(), "saveTokens").mockRejectedValue(new Error("db"));
    await expect(getAccess(store())).rejects.toThrow("db");
    expect(save).toHaveBeenCalledTimes(2);
  });

  it("asks a moderator when X no longer knows the refresh token", async () => {
    await connected();
    await queueOne();
    pass(2 * HOUR);
    x.refresh.clear();
    expect(await runXSchedule()).toEqual({ sent: 0, takenDown: 0 });
    expect(await desk()).toMatchObject({ connection: "again", nextAt: null, picks: [] });
    expect((await desk()).posts).toMatchObject([{ status: "queued" }]);
    // It does not keep asking X.
    x.requests.length = 0;
    await runXSchedule();
    expect(x.requests).toEqual([]);

    await connected();
    expect(await desk()).toMatchObject({ connection: "on" });
    expect((await runXSchedule()).sent).toBe(1);
  });

  it.each(["unreachable", 503, 429, 408] as const)(
    "stays connected when X is out of reach (%s)",
    async (down) => {
      await connected();
      await queueOne();
      pass(2 * HOUR);
      x.down.set("/oauth2/token", down);
      expect(await runXSchedule()).toEqual({ sent: 0, takenDown: 0 });
      expect(await desk()).toMatchObject({ connection: "on" });
      expect((await desk()).posts).toMatchObject([{ status: "queued", problem: null }]);
      x.down.clear();
      expect((await runXSchedule()).sent).toBe(1);
    },
  );

  it("says so when X refuses our id or secret, and recovers by itself", async () => {
    await connected();
    await queueOne();
    pass(2 * HOUR);
    x.clientSecret = "changed at X";
    await runXSchedule();
    expect(await desk()).toMatchObject({ connection: "keys", nextAt: null });
    x.clientSecret = X_SECRET;
    expect((await runXSchedule()).sent).toBe(1);
    expect(await desk()).toMatchObject({ connection: "on" });
  });
});

describe("what is stored", () => {
  const change = async (extra: Partial<XAccount>) => {
    const account = (await store().account())!;
    await store().saveAccount({ ...account, ...extra });
  };

  it("is encrypted anew each time, and tied to its field", async () => {
    const [one, two] = [await seal("t", "access", "s"), await seal("t", "access", "s")];
    expect(one).toMatch(/^v1\.[\w-]{16}\.[\w-]+$/);
    expect(one).not.toBe(two);
    expect(await unseal(one, "access", "s")).toBe("t");
    expect(await unseal(one, "refresh", "s")).toBeNull();
    expect(await unseal(one, "access", "other")).toBeNull();
    for (const bad of [
      "",
      "v1",
      "v1.a.b",
      "v2.a.b",
      `${one}.x`,
      one.replace("v1", "v2"),
      "v1.!.!",
    ]) {
      expect(await unseal(bad, "access", "s")).toBeNull();
    }
    const [v, iv, data] = one.split(".");
    const flipped = `${data![0] === "A" ? "B" : "A"}${data!.slice(1)}`;
    expect(await unseal([v, iv, flipped].join("."), "access", "s")).toBeNull();
  });

  it("is not trusted after someone changed it", async () => {
    await connected();
    const { access, refresh } = (await store().account())!;
    // Swapped columns decrypt with the same key, but not in the other's place.
    await change({ access: refresh, refresh: access });
    expect(await getAccess(store())).toBeNull();
    expect(await desk()).toMatchObject({ connection: "again" });
    expect(x.requests).toEqual([]);
  });

  it("is no use after the client secret changed", async () => {
    await connected();
    await queueOne();
    vi.stubEnv("X_CLIENT_SECRET", "a new secret");
    x.clientSecret = "a new secret";
    expect(await runXSchedule()).toEqual({ sent: 0, takenDown: 0 });
    expect(await desk()).toMatchObject({ connection: "again" });
    expect((await desk()).posts).toMatchObject([{ status: "queued" }]);
    await connected();
    expect((await runXSchedule()).sent).toBe(1);
  });
});

describe("sending", () => {
  it("puts a post back when X ends our access early, then renews and sends it", async () => {
    await connected();
    await queueOne("Once only");
    x.access.clear();
    expect(await runXSchedule()).toEqual({ sent: 0, takenDown: 0 });
    expect((await desk()).posts).toMatchObject([{ status: "queued", problem: null }]);
    expect((await runXSchedule()).sent).toBe(1);
    expect([...x.posts.values()]).toEqual(["Once only"]);
    expect((await runXSchedule()).sent).toBe(0);
  });

  it("tries again what X refused, when a moderator says so", async () => {
    await connected();
    await queueOne();
    x.refusePost = { status: 402, body: { title: "Credits depleted secret-ish" } };
    await runXSchedule();
    const [failed] = (await desk()).posts;
    expect(failed).toMatchObject({
      status: "failed",
      problem: expect.stringContaining("out of credit"),
    });
    x.refusePost = null;
    expect((await runXSchedule()).sent).toBe(0); // never by itself
    expect(await retry(MOD, failed!.id)).toEqual({ ok: true });
    expect((await runXSchedule()).sent).toBe(1);
    expect(await retry(MOD, failed!.id)).toMatchObject({ ok: false });
    expect(x.posts.size).toBe(1);
  });

  it("never tries again what X did not answer", async () => {
    await connected();
    await queueOne();
    x.down.set("/tweets", "unreachable");
    await runXSchedule();
    x.down.clear();
    pass(2 * 60_000);
    const [stuck] = (await desk()).posts;
    expect(stuck).toMatchObject({
      status: "sending",
      problem: expect.stringContaining("never answered"),
    });
    expect(await retry(MOD, stuck!.id)).toMatchObject({ ok: false });
    pass(24 * HOUR);
    await runXSchedule();
    expect(x.posts.size).toBe(0);
  });

  it("does not retry the site's own post on another day", async () => {
    await connected();
    await queueOne();
    x.refusePost = { status: 403, body: {} };
    await runXSchedule();
    const { id } = (await desk()).posts[0]!;
    pass(24 * HOUR);
    expect(await retry(MOD, id)).toMatchObject({ ok: false });
  });
});

describe("disconnecting", () => {
  it("ends both tokens at X and forgets them", async () => {
    await connected();
    expect(keep(await disconnectX(MOD))).toEqual({ ok: true, confirmed: true });
    expect([x.access.size, x.refresh.size]).toEqual([0, 0]);
    expect(await store().account()).toBeNull();
    expect(await desk()).toMatchObject({ connection: "off", account: null });
    await queueOne();
    expect(await runXSchedule()).toEqual({ sent: 0, takenDown: 0 });
  });

  it("forgets them even when X does not answer, and says so", async () => {
    await connected();
    x.down.set("/oauth2/revoke", "unreachable");
    expect(keep(await disconnectX(MOD))).toEqual({ ok: true, confirmed: false });
    expect(await store().account()).toBeNull();
  });

  it("beats a renewal that is under way", async () => {
    await connected();
    pass(2 * HOUR);
    x.delay = 200;
    const renewing = getAccess(store());
    await vi.waitFor(() => expect(x.count("/oauth2/token")).toBe(1));
    await store().deleteAccount();
    expect(await renewing).toBeNull();
    expect(await store().account()).toBeNull();
    expect(x.refresh.size).toBe(0); // the new pair was handed back
  });
});

it("only pretends on a dev server", async () => {
  mocks.auth.ROASTS_DEV = true;
  vi.stubEnv("X_CLIENT_ID", "");
  vi.stubEnv("X_CLIENT_SECRET", "");
  expect(await desk()).toMatchObject({ connection: "off" });
  expect(await connectX(MOD)).toEqual({ ok: true, url: null });
  expect(await desk()).toMatchObject({ connection: "on", account: "boomerindex_dev" });
  await queueOne();
  expect((await runXSchedule()).sent).toBe(1);
  pass(24 * HOUR);
  await queueOne();
  expect((await runXSchedule()).sent).toBe(1);
  expect(await disconnectX(MOD)).toEqual({ ok: true, confirmed: true });
  expect(x.requests).toEqual([]);
});
