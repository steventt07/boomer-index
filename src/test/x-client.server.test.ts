import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const auth = vi.hoisted(() => ({ ROASTS_DEV: false }));
vi.mock("@/lib/roasts.auth", () => ({
  get ROASTS_DEV() {
    return auth.ROASTS_DEV;
  },
}));

import {
  createXPost,
  deleteXPost,
  readAccountName,
  renewTokens,
  revokeToken,
  swapCode,
  xSecrets,
} from "@/lib/x-client.server";

const KEYS = { X_CLIENT_ID: "the-id", X_CLIENT_SECRET: "the-secret" };
const fetchMock = vi.fn<typeof fetch>();
const answer = (status: number, body: unknown) =>
  fetchMock.mockResolvedValue(new Response(JSON.stringify(body), { status }));
const logged = vi.fn();

beforeEach(() => {
  auth.ROASTS_DEV = false;
  for (const [name, value] of Object.entries(KEYS)) vi.stubEnv(name, value);
  vi.stubGlobal("fetch", fetchMock);
  for (const level of ["error", "info", "log", "warn"] as const) {
    vi.spyOn(console, level).mockImplementation(logged);
  }
});
afterEach(() => {
  // No key and no word of a post may ever reach the logs.
  expect(JSON.stringify(logged.mock.calls)).not.toMatch(/the-|secret joke/);
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  fetchMock.mockReset();
  logged.mockReset();
});

const SECRETS = { id: "the-id", secret: "the-secret" };

describe("asking for tokens", () => {
  it("swaps a code the way X wants it", async () => {
    answer(200, { access_token: "the-access", refresh_token: "the-refresh", expires_in: 7200 });
    const before = Date.now();
    const result = await swapCode(SECRETS, "the-code", "the-verifier");
    expect(result).toMatchObject({
      state: "ok",
      tokens: { access: "the-access", refresh: "the-refresh" },
    });
    const life = result.state === "ok" ? Date.parse(result.tokens.expiresAt) - before : 0;
    expect(Math.abs(life - 7_200_000)).toBeLessThan(2000);
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe("https://api.x.com/2/oauth2/token");
    expect(init).toMatchObject({
      method: "POST",
      redirect: "error",
      headers: {
        authorization: `Basic ${btoa("the-id:the-secret")}`,
        "content-type": "application/x-www-form-urlencoded",
      },
    });
    expect(Object.fromEntries(new URLSearchParams(init!.body as string))).toEqual({
      grant_type: "authorization_code",
      code: "the-code",
      code_verifier: "the-verifier",
      redirect_uri: "https://boomerindex.com/mod",
    });
  });

  it.each([
    [400, { error: "invalid_grant" }, "refused"],
    [400, { error: "invalid_request" }, "refused"],
    [400, { error: "invalid_client" }, "keys"],
    [401, { error: "unauthorized_client" }, "keys"],
    [400, {}, "unknown"],
    [403, {}, "unknown"],
    [429, {}, "unknown"],
    [500, { error: "invalid_grant" }, "unknown"],
    [200, { access_token: "the-access" }, "unknown"],
    [200, null, "unknown"],
  ])("%i %j is %s", async (status, body, state) => {
    answer(status, body);
    expect(await renewTokens(SECRETS, "the-refresh")).toEqual({ state });
  });

  it("does not know when X can't be reached", async () => {
    fetchMock.mockRejectedValue(new TypeError("the-refresh"));
    expect(await renewTokens(SECRETS, "the-refresh")).toEqual({ state: "unknown" });
    expect(await revokeToken(SECRETS, "the-refresh")).toBe(false);
    expect(await readAccountName("the-access")).toBeNull();
  });

  it("only believes a name that could be one", async () => {
    answer(200, { data: { username: "boomerindex" } });
    expect(await readAccountName("the-access")).toBe("boomerindex");
    answer(200, { data: { username: "<b>hi</b>" } });
    expect(await readAccountName("the-access")).toBeNull();
  });
});

describe("createXPost", () => {
  it("sends only the text, once", async () => {
    answer(201, { data: { id: "1234567890123456789", text: "a secret joke" } });
    expect(await createXPost("the-access", "a secret joke")).toEqual({
      state: "ok",
      xId: "1234567890123456789",
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe("https://api.x.com/2/tweets");
    expect(init).toMatchObject({ method: "POST", body: '{"text":"a secret joke"}' });
    expect(init!.headers).toEqual({
      authorization: "Bearer the-access",
      "content-type": "application/json",
    });
    expect(init!.signal).toBeInstanceOf(AbortSignal);
  });

  it.each([
    [403, { type: "https://api.x.com/2/problems/missing-scopes" }, /only read/],
    [402, { title: "Payment Required" }, /out of credit/],
    [429, { type: "https://api.x.com/2/problems/rate-limit-exceeded" }, /reached a limit/],
    [403, { detail: "You are not allowed to create a Tweet with duplicate content." }, /repeats/],
    [403, { detail: "Your client app is not configured with the right permissions" }, /only read/],
    [403, { detail: "Your account is suspended" }, /did not allow/],
    [403, null, /did not allow/],
    [400, { detail: "a secret joke is bad" }, /error 400/],
  ])("%i %j is a refusal in plain words", async (status, body, problem) => {
    answer(status, body);
    const result = await createXPost("the-access", "a secret joke");
    expect(result).toEqual({ state: "refused", problem: expect.stringMatching(problem) });
    expect(JSON.stringify(result)).not.toContain("secret joke");
  });

  it("knows a sign-in problem from a refused post", async () => {
    answer(401, { title: "Unauthorized" });
    expect(await createXPost("the-access", "a secret joke")).toEqual({ state: "signed-out" });
  });

  it("does not know when X times out, breaks or answers nonsense", async () => {
    fetchMock.mockRejectedValueOnce(new DOMException("the-key a secret joke", "TimeoutError"));
    expect(await createXPost("the-access", "a secret joke")).toEqual({ state: "unknown" });
    answer(503, {});
    expect(await createXPost("the-access", "a secret joke")).toEqual({ state: "unknown" });
    answer(408, {});
    expect(await createXPost("the-access", "a secret joke")).toEqual({ state: "unknown" });
    answer(201, { data: {} });
    expect(await createXPost("the-access", "a secret joke")).toEqual({ state: "unknown" });
  });

  it("gives up after 10 seconds", async () => {
    const timeout = vi.spyOn(AbortSignal, "timeout");
    answer(201, { data: { id: "1" } });
    await createXPost("the-access", "hi");
    expect(timeout).toHaveBeenCalledWith(10_000);
  });
});

describe("deleteXPost", () => {
  it.each([
    [200, { data: { deleted: true } }, "gone"],
    [404, { title: "Not Found Error" }, "gone"],
    [200, { data: { deleted: false } }, "unknown"],
    [401, {}, "signed-out"],
    [500, {}, "unknown"],
  ])("%i %j", async (status, body, gone) => {
    answer(status, body);
    expect(await deleteXPost("the-access", "123")).toBe(gone);
    expect(fetchMock.mock.calls[0]![0]).toBe("https://api.x.com/2/tweets/123");
    expect(fetchMock.mock.calls[0]![1]).toMatchObject({ method: "DELETE" });
  });

  it("only takes a real id", async () => {
    expect(await deleteXPost("the-access", "../users")).toBe("unknown");
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe("when it may run", () => {
  it.each(Object.keys(KEYS))("is off without %s", (name) => {
    vi.stubEnv(name, " ");
    expect(xSecrets()).toBeNull();
  });

  it("only pretends on a dev server, even with real keys", async () => {
    auth.ROASTS_DEV = true;
    expect(xSecrets()).toEqual({ id: "pretend", secret: "pretend" });
    expect(await createXPost("the-access", "hi")).toMatchObject({
      state: "ok",
      xId: expect.stringMatching(/^pretend-/),
    });
    expect(await deleteXPost("the-access", "123")).toBe("gone");
    expect((await renewTokens(SECRETS, "x")).state).toBe("ok");
    expect(await revokeToken(SECRETS, "x")).toBe(true);
    expect(await readAccountName("x")).toBe("boomerindex_dev");
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
