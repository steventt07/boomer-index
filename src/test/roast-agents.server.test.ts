import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { MCP_TOOLS, ROAST_MCP_TOOLS } from "@/lib/mcp-server";
import { AGENT_READ_NOTICE, CLAIM_GRANT } from "@/lib/roast-agents";
import * as agents from "@/lib/roast-agents.server";
import { AGENT_POSTS_PER_DAY, type Me } from "@/lib/roasts";
import type { NewRoast, RoastStore, StoredRoast } from "@/lib/roasts.store";
import { clearAllServerCachesForTest } from "@/lib/server-cache";
import { fakeAgentStore } from "./agent-store-fake";

const mocks = vi.hoisted(() => ({
  open: true,
  agents: null as unknown,
  roasts: null as unknown,
  request: null as Request | null,
  moderate: vi.fn(),
  companies: vi.fn(),
}));
vi.mock("@/lib/roasts.auth", () => ({ ROASTS_DEV: false }));
vi.mock("@/lib/roast-stores.server", () => ({
  openRoastStore: async () => (mocks.open ? mocks.roasts : null),
  openAgentStore: async () => (mocks.open ? mocks.agents : null),
}));
vi.mock("@/lib/roast-moderation.server", () => ({ moderate: mocks.moderate }));
vi.mock("@/lib/cached-reads.server", () => ({
  getCachedScoredCompanies: mocks.companies,
  getCachedVulnerabilityFeed: vi.fn(),
  getCachedCompanyLookup: vi.fn(),
  getCachedSubprocessors: vi.fn(),
}));
vi.mock("@tanstack/react-start/server", () => ({ getRequest: () => mocks.request }));

import { Route as identity } from "@/routes/api/public/agent/identity";
import { Route as mcp } from "@/routes/api/public/mcp";
import { Route as revoke } from "@/routes/api/public/oauth2/revoke";
import { Route as token } from "@/routes/api/public/oauth2/token";
import { Route as crowd } from "@/routes/api/public/v1/crowd";
import { Route as roasts } from "@/routes/api/public/v1/roasts";
import { Route as roast } from "@/routes/api/public/v1/roasts.$id";

type Handler = (ctx: { request: Request; params: Record<string, string> }) => Promise<Response>;
const handlersOf = (route: unknown) =>
  (route as { options: { server: { handlers: Record<string, Handler> } } }).options.server.handlers;

const SITE = "https://preview.example";
type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
async function hit(
  route: unknown,
  method: string,
  o: {
    path?: string;
    body?: unknown;
    key?: string;
    ip?: string;
    form?: boolean;
    id?: string;
    headers?: Record<string, string>;
  } = {},
) {
  const body =
    o.body === undefined
      ? undefined
      : typeof o.body === "string"
        ? o.body
        : o.form
          ? new URLSearchParams(o.body as Record<string, string>).toString()
          : JSON.stringify(o.body);
  const request = new Request(`${SITE}${o.path ?? "/x"}`, {
    method,
    headers: {
      ...(body === undefined
        ? {}
        : {
            "Content-Type": o.form ? "application/x-www-form-urlencoded" : "application/json",
          }),
      ...(o.key ? { Authorization: `Bearer ${o.key}` } : {}),
      ...(o.ip ? { "X-Forwarded-For": o.ip } : {}),
      ...o.headers,
    },
    ...(body === undefined ? {} : { body }),
  });
  const response = await handlersOf(route)[method]!({ request, params: { id: o.id ?? "" } });
  const text = await response.text();
  return {
    status: response.status,
    headers: response.headers,
    text,
    json: JSON.parse(text) as Json,
  };
}

const OLD = "2020-01-01T00:00:00Z";
const uuid = (n: number) => `10000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
type Row = NewRoast & { id: string; at: number };
let rows: Row[];
let me: Me & { since: string | null };
let fake: ReturnType<typeof fakeAgentStore>;
let store: ReturnType<typeof makeRoasts>;
let user: string;
let people = 0;

const view = (r: Row): StoredRoast => ({
  id: r.id,
  parentId: r.parentId,
  author: { handle: "printer_jam", burns: 7 },
  domain: r.domain,
  scoreThen: r.scoreThen,
  flair: r.flair,
  stance: r.stance,
  body: r.body,
  link: r.link,
  reactions: { burn: 0, fax: 0, cap: 0 },
  replyCount: rows.filter((x) => x.parentId === r.id).length,
  createdAt: new Date(r.at).toISOString(),
  agent: r.agent?.name ?? null,
});
function makeRoasts() {
  const live = () => rows.filter((r) => r.status === "live");
  const after = (since: string) => (r: Row) => r.at >= Date.parse(since);
  return {
    ready: vi.fn(async () => true),
    list: vi.fn(async (q: { domain?: string }) => ({
      roasts: live()
        .filter((r) => !r.parentId && (!q.domain || r.domain === q.domain))
        .map(view),
      nextCursor: null,
    })),
    get: vi.fn(async (id: string) => {
      const row = live().find((r) => r.id === id);
      return row ? view(row) : null;
    }),
    replies: vi.fn(async (id: string) =>
      live()
        .filter((r) => r.parentId === id)
        .map(view),
    ),
    add: vi.fn(async (r: NewRoast) => {
      const row = { ...r, id: uuid(rows.length + 1), at: Date.now() };
      rows.push(row);
      return view(row);
    }),
    removeOwn: vi.fn(async (userId: string, id: string, agentId?: string) => {
      const at = rows.findIndex(
        (r) => r.id === id && r.userId === userId && (!agentId || r.agent?.id === agentId),
      );
      return at >= 0 && rows.splice(at, 1).length > 0;
    }),
    countSince: vi.fn(
      async (_: string, since: string, replies: boolean) =>
        rows.filter(after(since)).filter((r) => Boolean(r.parentId) === replies).length,
    ),
    countAgentPosts: vi.fn(
      async (_: string, since: string) => rows.filter(after(since)).filter((r) => r.agent).length,
    ),
    hasSameBody: vi.fn(async (_: string, body: string) => rows.some((r) => r.body === body)),
    me: vi.fn(async () => me),
    crowd: vi.fn(async (domain: string) => ({ domain, cooked: 3, cooking: 1 })),
    react: vi.fn(),
    vote: vi.fn(),
    report: vi.fn(),
    marks: vi.fn(),
    claimHandle: vi.fn(),
    roaster: vi.fn(),
    held: vi.fn(),
    decide: vi.fn(),
    ban: vi.fn(),
    deleteAccount: vi.fn(),
  } satisfies RoastStore;
}

const register = (body: unknown = { type: "service_auth", client_name: "Claude Code" }, ip = "") =>
  hit(identity, "POST", { body, ip });
const poll = (claim_token: string, extra: Record<string, unknown> = {}) =>
  hit(token, "POST", { form: true, body: { grant_type: CLAIM_GRANT, claim_token, ...extra } });
const linkIn = (json: Json) =>
  new URL(json["claim"].verification_uri as string).searchParams.get("link")!;
const later = (seconds: number) => vi.setSystemTime(Date.now() + seconds * 1000);

/** The whole dance. Gives back the key. */
async function signUp(name = "Claude Code", person = user): Promise<string> {
  const { json } = await register({ type: "service_auth", client_name: name });
  const link = linkIn(json);
  const code = json["claim"].user_code as string;
  expect(await agents.answerClaim(person, { link, code, allow: true })).toEqual({ ok: true });
  const key = (await poll(json["claim_token"] as string)).json["access_token"] as string;
  expect(key).toMatch(/^bi_agent_[\w-]{43}$/);
  return key;
}
const joke = (n: number | string = "one") => ({
  domain: "ibm.com",
  text: `Fax number ${n} is still ringing.`,
});

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-12-25T12:00:00Z") });
  // Limits live in memory, so each test gets its own person and a clean hour.
  vi.setSystemTime(Date.now() + ++people * 7_200_000);
  clearAllServerCachesForTest();
  user = `person-${people}`;
  rows = [];
  me = { handle: "printer_jam", burns: 7, moderator: false, banned: false, since: OLD };
  fake = fakeAgentStore();
  store = makeRoasts();
  mocks.open = true;
  mocks.agents = fake.store;
  mocks.roasts = store;
  mocks.moderate.mockReset().mockResolvedValue({ verdict: "live", reason: null });
  mocks.companies.mockReset().mockResolvedValue([["ibm.com", "IBM", null, 22, 0]]);
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("getting a key", () => {
  it("goes register, wait, allow, collect once", async () => {
    const start = await register();
    expect(start.status).toBe(200);
    expect(start.headers.get("cache-control")).toBe("no-store");
    expect(start.json).toEqual({
      registration_type: "service_auth",
      claim_token: expect.stringMatching(/^clm_[\w-]{43}$/),
      claim_token_expires: new Date(Date.now() + 900_000).toISOString(),
      claim: {
        user_code: expect.stringMatching(/^\d{6}$/),
        verification_uri: expect.stringMatching(
          /^https:\/\/boomerindex\.com\/connect\?link=[\w-]{16,64}$/,
        ),
        expires_in: 900,
        interval: 5,
      },
      post_claim_scopes: ["roasts.write"],
    });
    const claimToken = start.json["claim_token"] as string;
    const link = linkIn(start.json);
    const code = start.json["claim"].user_code as string;
    expect(start.json["claim"].verification_uri).not.toContain(code);

    const waiting = await poll(claimToken);
    expect(waiting.status).toBe(400);
    expect(waiting.headers.get("cache-control")).toBe("no-store");
    expect(waiting.json["error"]).toBe("authorization_pending");
    expect((await poll(claimToken)).json["error"]).toBe("slow_down");

    expect(await agents.readClaim(link)).toEqual({
      enabled: true,
      claim: { agentName: "Claude Code", expiresAt: start.json["claim_token_expires"] },
    });
    const typed = `${code.slice(0, 3)} ${code.slice(3)}`;
    expect(await agents.answerClaim(user, { link, code: typed, allow: true })).toEqual({
      ok: true,
    });

    later(5);
    const done = await poll(claimToken);
    expect(done.status).toBe(200);
    expect(done.headers.get("cache-control")).toBe("no-store");
    expect(done.json).toEqual({
      access_token: expect.stringMatching(/^bi_agent_/),
      token_type: "Bearer",
      expires_in: 0,
      scope: "roasts.write",
    });
    later(5);
    expect((await poll(claimToken)).json["error"]).toBe("expired_token");
    expect(await agents.readAgents(user)).toMatchObject({ agents: [{ name: "Claude Code" }] });
  });

  it("stores only hashes, and logs nothing", async () => {
    const log = ["log", "error", "warn", "info"].map((m) => vi.spyOn(console, m as "log"));
    const start = await register();
    const saved = JSON.stringify(fake.claims);
    for (const secret of [start.json["claim_token"], start.json["claim"].user_code]) {
      expect(saved).not.toContain(`"${secret}`);
    }
    expect(fake.claims[0]?.codeHash).toMatch(/^[0-9a-f]{64}$/);
    const key = await signUp();
    expect([...fake.keys.keys()].join()).not.toContain(key.slice(9));
    for (const spy of log) expect(spy).not.toHaveBeenCalled();
  });

  it("takes a JSON poll too", async () => {
    const { json } = await register();
    const polled = await hit(token, "POST", {
      body: { grant_type: CLAIM_GRANT, claim_token: json["claim_token"] },
    });
    expect(polled.json["error"]).toBe("authorization_pending");
  });

  it("turns down a wrong code, and gives up after five", async () => {
    const { json } = await register();
    const link = linkIn(json);
    const right = json["claim"].user_code as string;
    const wrong = right === "111111" ? "222222" : "111111";
    for (let i = 0; i < 5; i++) {
      expect(await agents.answerClaim(user, { link, code: wrong, allow: true })).toMatchObject({
        ok: false,
        message: expect.stringMatching(/doesn’t match/),
      });
    }
    expect(await agents.answerClaim(user, { link, code: right, allow: true })).toMatchObject({
      ok: false,
      message: expect.stringMatching(/run out/),
    });
    expect((await poll(json["claim_token"] as string)).json["error"]).toBe("expired_token");
    expect(fake.keys.size).toBe(0);
  });

  it("does not count a code that is not six digits", async () => {
    const { json } = await register();
    const link = linkIn(json);
    expect(await agents.answerClaim(user, { link, code: "12", allow: true })).toMatchObject({
      ok: false,
    });
    expect(fake.claims[0]?.tries).toBe(0);
  });

  it("runs out after 15 minutes", async () => {
    const { json } = await register();
    later(901);
    const link = linkIn(json);
    const code = json["claim"].user_code as string;
    expect(await agents.readClaim(link)).toEqual({ enabled: true, claim: null });
    expect(await agents.answerClaim(user, { link, code, allow: true })).toMatchObject({
      ok: false,
    });
    expect((await poll(json["claim_token"] as string)).json["error"]).toBe("expired_token");
  });

  it("passes on a no, without needing the code", async () => {
    const { json } = await register();
    const link = linkIn(json);
    expect(await agents.answerClaim(user, { link, code: "", allow: false })).toEqual({ ok: true });
    expect((await poll(json["claim_token"] as string)).json["error"]).toBe("access_denied");
  });

  it("needs a person with a name who is not banned", async () => {
    const { json } = await register();
    const answer = { link: linkIn(json), code: json["claim"].user_code as string, allow: true };
    me = { ...me, handle: null };
    expect(await agents.answerClaim(user, answer)).toMatchObject({ message: "Pick a name first." });
    me = { ...me, handle: "printer_jam", banned: true };
    expect(await agents.answerClaim(user, answer)).toMatchObject({ ok: false });
    expect((await poll(json["claim_token"] as string)).json["error"]).toBe("authorization_pending");
  });

  it("stops at five agents for one person", async () => {
    for (let i = 1; i <= 5; i++) await signUp(`Agent ${i}`);
    const { json } = await register();
    const answer = { link: linkIn(json), code: json["claim"].user_code as string, allow: true };
    expect(await agents.answerClaim(user, answer)).toMatchObject({
      message: expect.stringMatching(/already have 5/),
    });
  });

  it.each([
    [{ claim_token: "x" }, "invalid_request"],
    [{ grant_type: "password", claim_token: "x" }, "unsupported_grant_type"],
    [{ grant_type: CLAIM_GRANT }, "invalid_request"],
    [{ grant_type: CLAIM_GRANT, claim_token: "nope" }, "invalid_grant"],
    [{ grant_type: CLAIM_GRANT, claim_token: `clm_${"a".repeat(43)}` }, "expired_token"],
  ])("answers a bad poll %j with %s", async (body, error) => {
    const polled = await hit(token, "POST", { form: true, body });
    expect(polled.status).toBe(400);
    expect(polled.json).toEqual({ error, error_description: expect.any(String) });
  });

  it.each([
    [{ type: "anonymous" }, "unsupported_identity_type"],
    [{}, "unsupported_identity_type"],
    ["not json", "invalid_request"],
    [{ type: "service_auth", client_name: "x".repeat(9000) }, "invalid_request"],
    [{ type: "service_auth", client_name: 7 }, "invalid_request"],
    [{ type: "service_auth", client_name: "<b>Bold</b>" }, "invalid_request"],
    [{ type: "service_auth", client_name: "Boomer Index" }, "invalid_request"],
    [{ type: "service_auth", client_name: "B00mer_1ndex" }, "invalid_request"],
    [{ type: "service_auth", client_name: "call 555-123-4567" }, "invalid_request"],
  ])("turns down the sign-up %j", async (body, error) => {
    const start = await register(body);
    expect(start.status).toBe(400);
    expect(start.json["error"]).toBe(error);
    expect(fake.claims).toHaveLength(0);
  });

  it("trims the name, has a default, and lets real agents use their own", async () => {
    await register({ type: "service_auth", client_name: "  Cursor " });
    await register({ type: "service_auth" });
    await register({ type: "service_auth", client_name: "GPT-5", login_hint: "a@b.test" });
    expect(fake.claims.map((c) => c.agentName)).toEqual(["Cursor", "AI agent", "GPT-5"]);
    expect(JSON.stringify(fake.claims)).not.toContain("a@b.test");
  });

  it("limits sign-ups by address, and by the hour for everyone", async () => {
    const ask = (ip: string) => register({ type: "service_auth" }, ip);
    for (let i = 0; i < 10; i++) expect((await ask("203.0.113.1")).status).toBe(200);
    const stopped = await ask("203.0.113.1");
    expect(stopped.status).toBe(429);
    expect(stopped.json["error"]).toBe("rate_limited");
    expect(Number(stopped.headers.get("retry-after"))).toBe(3600);
    expect((await ask("203.0.113.2")).status).toBe(200);
    vi.spyOn(fake.store, "countClaims").mockResolvedValue(300);
    expect((await ask("203.0.113.3")).status).toBe(429);
  });

  it("goes by Cloudflare's address, not one the caller made up", async () => {
    const ask = (seen: string, claimed: string) =>
      hit(identity, "POST", {
        body: { type: "service_auth" },
        ip: claimed,
        headers: { "CF-Connecting-IP": seen },
      });
    for (let i = 0; i < 10; i++) {
      expect((await ask("198.51.100.1", `10.0.0.${i}`)).status).toBe(200);
    }
    expect((await ask("198.51.100.1", "10.0.0.99")).status).toBe(429);
    // Requests that come through a Worker all share one address, so that one is not counted.
    for (let i = 0; i < 12; i++) {
      expect((await ask("2a06:98c0:3600::103", `192.0.2.${i}`)).status).toBe(200);
    }
  });

  it("hands a key back, and always answers 200", async () => {
    const key = await signUp();
    for (const body of [{ token: "nope" }, {}, { token: key }, { token: key }]) {
      expect((await hit(revoke, "POST", { form: true, body })).status).toBe(200);
    }
    expect((await hit(roasts, "POST", { key, body: joke() })).status).toBe(401);
  });
});

describe("posting with a key", () => {
  it("posts under the person's name and says which agent wrote it", async () => {
    const key = await signUp();
    const done = await hit(roasts, "POST", { key, body: { ...joke(), call: "cooked" } });
    expect(done.status).toBe(201);
    expect(done.json).toMatchObject({
      ok: true,
      held: false,
      roast: {
        url: `https://boomerindex.com/roast/${uuid(1)}`,
        author: "printer_jam",
        agent: "Claude Code",
        call: "cooked",
        flair: "hot-take",
        scoreWhenPosted: 22,
        company: { domain: "ibm.com", name: "IBM", score: 22 },
      },
    });
    expect(rows[0]).toMatchObject({ userId: user, agent: { name: "Claude Code" } });
    expect(store.vote).not.toHaveBeenCalled();
    expect(done.text).not.toContain(user);
    expect(done.text).not.toContain(rows[0]!.agent!.id);
  });

  it("answers 202 when a person has to look first", async () => {
    mocks.moderate.mockResolvedValue({ verdict: "held", reason: "Names a person" });
    const done = await hit(roasts, "POST", { key: await signUp(), body: joke() });
    expect(done.status).toBe(202);
    expect(done.json).toMatchObject({ held: true, message: expect.stringMatching(/person will/) });
    expect(done.text).not.toContain("Names a person");
  });

  it("replies without naming the company, and takes the page's own field names", async () => {
    const key = await signUp();
    await hit(roasts, "POST", { key, body: joke() });
    const { text } = joke("two");
    const done = await hit(roasts, "POST", { key, body: { parentId: uuid(1), body: text } });
    expect(done.status).toBe(201);
    expect(done.json["roast"]).toMatchObject({ replyTo: uuid(1), text, call: null });
  });

  it.each([
    ["no key", undefined, "key_required"],
    ["a made-up key", `bi_agent_${"a".repeat(43)}`, "invalid_key"],
    ["something else", "eyJ.a.b", "invalid_key"],
  ])("turns away %s and says how to get one", async (_, key, code) => {
    const done = await hit(roasts, "POST", { ...(key ? { key } : {}), body: joke() });
    expect(done.status).toBe(401);
    expect(done.headers.get("www-authenticate")).toContain(
      'resource_metadata="https://boomerindex.com/.well-known/oauth-protected-resource"',
    );
    expect(done.json).toMatchObject({ ok: false, code });
    expect(done.json["message"]).toContain("https://boomerindex.com/auth.md");
  });

  it("does not take a key from the address or the body", async () => {
    const key = await signUp();
    const done = await hit(roasts, "POST", {
      path: `/x?access_token=${key}`,
      body: { ...joke(), access_token: key },
    });
    expect(done.status).toBe(401);
  });

  it("stops at once when the person removes the agent", async () => {
    const key = await signUp();
    const mine = await agents.readAgents(user);
    const id = mine.enabled ? mine.agents[0]!.id : "";
    expect(await agents.removeAgent("someone-else", id)).toMatchObject({ ok: false });
    expect((await hit(roasts, "POST", { key, body: joke() })).status).toBe(201);
    expect(await agents.removeAgent(user, id)).toEqual({ ok: true });
    expect((await hit(roasts, "POST", { key, body: joke(2) })).status).toBe(401);
    expect((await hit(roast, "DELETE", { key, id: uuid(1) })).status).toBe(401);
  });

  it("stops when the person is banned", async () => {
    const key = await signUp();
    await hit(roasts, "POST", { key, body: joke() });
    me = { ...me, banned: true };
    const post = await hit(roasts, "POST", { key, body: joke(2) });
    expect(post.status).toBe(403);
    expect(post.json["code"]).toBe("banned");
    expect((await hit(roast, "DELETE", { key, id: uuid(1) })).status).toBe(403);
    expect(rows).toHaveLength(1);
  });

  it("stops at ten posts a day for all of a person's agents", async () => {
    const [one, two] = [await signUp("One bot"), await signUp("Two bot")];
    for (let i = 0; i < AGENT_POSTS_PER_DAY; i++) {
      const done = await hit(roasts, "POST", { key: i % 2 ? one : two, body: joke(i) });
      expect(done.status).toBe(201);
      later(700);
    }
    const stopped = await hit(roasts, "POST", { key: one, body: joke("last") });
    expect(stopped.status).toBe(429);
    expect(stopped.json["code"]).toBe("rate_limited");
    expect(stopped.headers.get("retry-after")).toBe("86400");
  });

  it("shares the person's own limits", async () => {
    const key = await signUp();
    store.countSince.mockResolvedValue(5);
    const stopped = await hit(roasts, "POST", { key, body: joke() });
    expect(stopped.status).toBe(429);
    expect(stopped.headers.get("retry-after")).toBe("600");
  });

  it.each([
    [{ text: "No company here." }, 400, "invalid_request"],
    [{ domain: "ibm.com" }, 400, "invalid_request"],
    [{ ...joke(), flair: "rage" }, 400, "invalid_request"],
    [{ ...joke(), replyTo: "7" }, 400, "invalid_request"],
    ["[", 400, "invalid_request"],
    [{ text: "x".repeat(9000), domain: "ibm.com" }, 413, "too_large"],
    [{ ...joke(), domain: "nobody.test" }, 404, "not_scored"],
    [{ ...joke(), replyTo: uuid(99) }, 404, "not_found"],
    [{ domain: "ibm.com", text: "Call me on 555-123-4567 today." }, 422, "invalid_roast"],
    [{ ...joke(), flair: "receipts" }, 422, "invalid_roast"],
  ])("answers %j with %i %s", async (body, status, code) => {
    const done = await hit(roasts, "POST", { key: await signUp(), body });
    expect(done.status).toBe(status);
    expect(done.json).toEqual({ ok: false, code, message: expect.any(String) });
    expect(rows).toHaveLength(0);
  });

  it("has steady codes for a repeat and for a blocked roast", async () => {
    const key = await signUp();
    await hit(roasts, "POST", { key, body: joke() });
    const repeat = await hit(roasts, "POST", { key, body: joke() });
    expect([repeat.status, repeat.json["code"]]).toEqual([409, "duplicate"]);
    mocks.moderate.mockResolvedValue({ verdict: "blocked", reason: "x" });
    const blocked = await hit(roasts, "POST", { key, body: joke(2) });
    expect([blocked.status, blocked.json["code"]]).toEqual([422, "blocked"]);
  });

  it("deletes only what this agent posted", async () => {
    const [one, two] = [await signUp("One bot"), await signUp("Two bot")];
    await hit(roasts, "POST", { key: one, body: joke() });
    rows.push({ ...rows[0]!, id: uuid(50), agent: null });
    for (const [key, id] of [
      [two, uuid(1)],
      [one, uuid(50)],
    ] as const) {
      expect((await hit(roast, "DELETE", { key, id })).status).toBe(404);
    }
    expect(rows).toHaveLength(2);
    expect((await hit(roast, "DELETE", { key: one, id: uuid(1) })).status).toBe(200);
    expect(rows.map((r) => r.id)).toEqual([uuid(50)]);
  });
});

describe("what a key can never do", () => {
  it("is no good for burning, calling, reporting, moderating or anything else behind sign-in", async () => {
    vi.stubEnv("SUPABASE_URL", "https://db.test");
    vi.stubEnv("SUPABASE_PUBLISHABLE_KEY", "sb_publishable_x");
    mocks.request = new Request(SITE, { headers: { Authorization: `Bearer ${await signUp()}` } });
    const next = vi.fn();
    const guard = requireSupabaseAuth.options.server as unknown as (o: object) => Promise<unknown>;
    await expect(guard({ next })).rejects.toThrow("Unauthorized");
    expect(next).not.toHaveBeenCalled();
    vi.unstubAllEnvs();
  });
  it("puts those guards on every one of those functions", () => {
    const source = readFileSync("src/lib/roasts.functions.ts", "utf8");
    for (const name of [
      "reactToRoast",
      "voteOnCompany",
      "reportRoast",
      "claimHandle",
      "getHeldRoasts",
      "decideRoast",
    ]) {
      const body = source.split(`export const ${name} =`)[1]?.split("export const")[0];
      expect(body).toContain(".middleware([requireRoaster])");
    }
  });
  it("offers no way to try over the API or MCP", async () => {
    me = { ...me, moderator: true };
    const key = await signUp();
    await hit(roasts, "POST", { key, body: { ...joke(), call: "cooking", stance: "cooked" } });
    await hit(roast, "DELETE", { key, id: uuid(1) });
    for (const name of ["react", "vote", "report", "decide", "ban", "claim_handle"]) {
      const body = { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name } };
      expect((await hit(mcp, "POST", { key, body })).json["error"].code).toBe(-32601);
    }
    expect(Object.keys(handlersOf(roasts)).sort()).toEqual(["GET", "OPTIONS", "POST"]);
    expect(Object.keys(handlersOf(roast)).sort()).toEqual(["DELETE", "GET", "OPTIONS"]);
    for (const act of [
      "react",
      "vote",
      "report",
      "held",
      "decide",
      "ban",
      "claimHandle",
    ] as const) {
      expect(store[act]).not.toHaveBeenCalled();
    }
  });
});

describe("reading without a key", () => {
  it("lists and shows roasts with the notice, and never says who a user is", async () => {
    await hit(roasts, "POST", { key: await signUp(), body: joke() });
    await hit(roasts, "POST", { key: await signUp(), body: { ...joke(2), replyTo: uuid(1) } });
    const list = await hit(roasts, "GET", { path: "/x?sort=new&domain=www.IBM.com" });
    expect(list.status).toBe(200);
    expect(list.json).toMatchObject({ notice: AGENT_READ_NOTICE, nextCursor: null });
    expect(list.json["roasts"]).toHaveLength(1);
    const one = await hit(roast, "GET", { id: uuid(1) });
    expect(one.json).toMatchObject({
      notice: AGENT_READ_NOTICE,
      roast: { id: uuid(1), replies: 1 },
      replies: [{ replyTo: uuid(1) }],
    });
    for (const { text } of [list, one]) expect(text).not.toMatch(/person-|userId|burns"/);
  });
  it("checks what it is given", async () => {
    for (const path of ["/x?sort=old", "/x?domain=nope", "/x?author=a%20b"]) {
      expect((await hit(roasts, "GET", { path })).status).toBe(400);
    }
    expect((await hit(roast, "GET", { id: "7" })).status).toBe(400);
    expect((await hit(roast, "GET", { id: uuid(9) })).status).toBe(404);
    expect((await hit(crowd, "GET")).status).toBe(400);
    expect((await hit(crowd, "GET", { path: "/x?domain=nobody.test" })).status).toBe(404);
  });
  it("gives a percentage only with enough votes", async () => {
    const few = await hit(crowd, "GET", { path: "/x?domain=ibm.com" });
    expect(few.json["crowd"]).toEqual({ cooked: 3, cooking: 1, votes: 4, cookedPercent: null });
    clearAllServerCachesForTest();
    store.crowd.mockResolvedValue({ domain: "ibm.com", cooked: 6, cooking: 2 });
    const enough = await hit(crowd, "GET", { path: "/x?domain=ibm.com" });
    expect(enough.json).toMatchObject({ company: { score: 22 }, crowd: { cookedPercent: 75 } });
  });
  it("lets browsers in, with the key header", async () => {
    const options = await handlersOf(roasts)["OPTIONS"]!({
      request: new Request(SITE),
      params: {},
    });
    expect(options.status).toBe(204);
    expect(options.headers.get("access-control-allow-origin")).toBe("*");
    expect(options.headers.get("access-control-allow-headers")).toContain("Authorization");
    expect(options.headers.get("access-control-allow-methods")).toContain("DELETE");
  });
});

describe("while roasts are closed", () => {
  it("says so everywhere", async () => {
    const key = await signUp();
    mocks.open = false;
    const v1 = [
      await hit(roasts, "GET"),
      await hit(roasts, "POST", { key, body: joke() }),
      await hit(roast, "GET", { id: uuid(1) }),
      await hit(roast, "DELETE", { key, id: uuid(1) }),
      await hit(crowd, "GET", { path: "/x?domain=ibm.com" }),
    ];
    for (const { status, json } of v1) {
      expect(status).toBe(503);
      expect(json).toMatchObject({ ok: false, code: "closed" });
    }
    for (const start of [await register(), await poll(`clm_${"a".repeat(43)}`)]) {
      expect(start.status).toBe(503);
      expect(start.json["error"]).toBe("temporarily_unavailable");
    }
    expect((await hit(revoke, "POST", { form: true, body: { token: key } })).status).toBe(200);
    expect(await agents.readClaim("x")).toEqual({ enabled: false });
    expect(await agents.readAgents(user)).toEqual({ enabled: false });
    expect(await agents.removeAgent(user, "x")).toMatchObject({ ok: false });
  });
  it("does not leak what broke", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const key = await signUp();
    vi.spyOn(fake.store, "callerFor").mockRejectedValue(new Error(`secret ${key}`));
    const done = await hit(roasts, "POST", { key, body: joke() });
    expect([done.status, done.json["code"]]).toEqual([500, "server_error"]);
    expect(JSON.stringify([done.text, log.mock.calls])).not.toMatch(/secret|bi_agent_/);
  });
});

describe("MCP", () => {
  const call = async (name: string, args: unknown, key?: string) => {
    const { json } = await hit(mcp, "POST", {
      ...(key ? { key } : {}),
      body: { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } },
    });
    const { isError = false, content } = json["result"];
    return { isError, body: JSON.parse(content[0].text) as Json };
  };
  it("lists the four tools with hints that are true", async () => {
    const { json } = await hit(mcp, "POST", {
      body: { jsonrpc: "2.0", id: 1, method: "tools/list" },
    });
    expect(json["result"].tools).toHaveLength(MCP_TOOLS.length + 4);
    expect(ROAST_MCP_TOOLS.map((t) => [t.name, t.annotations.readOnlyHint])).toEqual([
      ["list_roasts", true],
      ["read_roast", true],
      ["get_crowd_call", true],
      ["post_roast", false],
    ]);
    const { json: about } = await hit(mcp, "GET");
    expect(about["readOnly"]).toBe(false);
  });
  it("reads without a key and posts with one", async () => {
    const posted = await call("post_roast", joke(), await signUp());
    expect(posted).toMatchObject({ isError: false, body: { roast: { agent: "Claude Code" } } });
    expect((await call("list_roasts", {})).body["roasts"]).toHaveLength(1);
    expect((await call("read_roast", { id: uuid(1) })).body["notice"]).toBe(AGENT_READ_NOTICE);
    expect((await call("get_crowd_call", { domain: "ibm.com" })).body["crowd"].votes).toBe(4);
  });
  it("says how to get a key, and never takes one as an argument", async () => {
    const key = await signUp();
    const done = await call("post_roast", { ...joke(), key, authorization: `Bearer ${key}` });
    expect(done.isError).toBe(true);
    expect(done.body["message"]).toContain("https://boomerindex.com/auth.md");
    expect(rows).toHaveLength(0);
  });
});

describe("openapi.json", () => {
  const spec = JSON.parse(readFileSync("public/openapi.json", "utf8")) as Json;
  it("asks for a key on the two writes and nowhere else", () => {
    const secured = Object.entries(spec["paths"] as Json).flatMap(([path, methods]) =>
      Object.entries(methods as Json).flatMap(([method, op]) =>
        (op as Json)["security"] ? [`${method} ${path}`] : [],
      ),
    );
    expect(secured).toEqual(["post /api/public/v1/roasts", "delete /api/public/v1/roasts/{id}"]);
    expect(spec["security"]).toBeUndefined();
    expect(spec["components"].securitySchemes.agentKey.scheme).toBe("bearer");
  });
  it("only points at schemas that exist", () => {
    for (const [, name] of JSON.stringify(spec).matchAll(/#\/components\/schemas\/(\w+)/g)) {
      expect(spec["components"].schemas).toHaveProperty(name!);
    }
  });
});
