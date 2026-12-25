// AI agents that roast for a person: how they get a key, and what the key can do.
// The routes and the MCP tools both use the answers below, so they always agree.
// Keys, codes and claim tokens are stored only as hashes. Never log them, or who they belong to.
import { z } from "zod";
import {
  AGENT_KEY_PREFIX,
  AGENT_READ_NOTICE,
  AGENT_SCOPE,
  CLAIM_GRANT,
  CLAIM_MINUTES,
  CLAIM_POLL_SECONDS,
  type Agent,
  type AgentCaller,
  type ClaimView,
  type PublicRoast,
} from "./roast-agents";
import { checkRoast } from "./roast-rules";
import { openAgentStore, openRoastStore } from "./roast-stores.server";
import {
  AGENT_NAME_RE,
  AGENTS_PER_PERSON,
  CROWD_MIN_VOTES,
  FLAIRS,
  HANDLE_RE,
  ROAST_MAX,
  STANCES,
  type Done,
  type FlairId,
  type Gated,
  type Roast,
  type RoastInput,
} from "./roasts";
import { ROASTS_DEV } from "./roasts.auth";
import {
  deleteRoast,
  postRoast,
  readCompany,
  readCrowd,
  readFeed,
  readRoast,
  type Refusal,
  type RefusalCode,
} from "./roasts.server";
import { SITE_URL } from "./site";
import { normalizePublicDomain, PUBLIC_CORS_HEADERS } from "./trust-policy";

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const MAX_BODY_BYTES = 8 * 1024;
const SIGNUPS_PER_ADDRESS = 10;
const SIGNUPS_PER_HOUR = 300;
const HELP = `${SITE_URL}/auth.md`;

const off = { enabled: false } as const;
const no = (message: string) => ({ ok: false, message }) as const;
const CLOSED = no("Roasts aren’t open yet.");
const BROKEN = no("Something went wrong on our side. Try again in a minute.");

/** Our own address. A dev server links to itself. */
const siteFor = (request: Request) => (ROASTS_DEV ? new URL(request.url).origin : SITE_URL);

// ---------- Secrets ----------

const secret = (bytes: number) =>
  btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(bytes))))
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replaceAll("=", "");

/** Six digits, every one of them equally likely. */
function sixDigits(): string {
  const fair = Math.floor(2 ** 32 / 1_000_000) * 1_000_000;
  for (;;) {
    const [n] = crypto.getRandomValues(new Uint32Array(1));
    if (n! < fair) return String(n! % 1_000_000).padStart(6, "0");
  }
}

async function sha256(text: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

/** A bare 6-digit code is easy to guess back from its hash, so its link goes in with it. */
const hashCode = (linkId: string, code: string) => sha256(`${linkId}:${code}`);

// ---------- For the signed-in person ----------

export async function readClaim(link: string): Promise<Gated<{ claim: ClaimView | null }>> {
  try {
    const store = await openAgentStore();
    return store ? { enabled: true, claim: await store.readClaim(link) } : off;
  } catch {
    console.error("Agent claim read failed.");
    return off;
  }
}

export async function answerClaim(
  userId: string,
  a: { link: string; code: string; allow: boolean },
): Promise<Done> {
  try {
    const [roasts, store] = await Promise.all([openRoastStore(), openAgentStore()]);
    if (!roasts || !store) return CLOSED;
    const code = a.code.replace(/[\s-]/g, "");
    if (a.allow) {
      const me = await roasts.me(userId);
      if (me.banned) return no("This account can’t post roasts any more.");
      if (!me.handle) return no("Pick a name first.");
      if (!/^\d{6}$/.test(code)) return no("Type the 6-digit code your agent gave you.");
    }
    const answer = await store.answerClaim({
      linkId: a.link,
      userId,
      codeHash: await hashCode(a.link, code),
      allow: a.allow,
    });
    // Saying no always works: either way the agent gets nothing.
    if (answer === "ok" || !a.allow) return { ok: true };
    if (answer === "wrong-code") return no("That code doesn’t match. Check it and try again.");
    if (answer === "too-many-agents") {
      return no(`You already have ${AGENTS_PER_PERSON} agents. Remove one first.`);
    }
    return no("That link has run out. Ask your agent to start again.");
  } catch {
    console.error("Agent claim answer failed.");
    return BROKEN;
  }
}

export async function readAgents(userId: string): Promise<Gated<{ agents: Agent[] }>> {
  try {
    const store = await openAgentStore();
    return store ? { enabled: true, agents: await store.agents(userId) } : off;
  } catch {
    console.error("Agent list read failed.");
    return off;
  }
}

export async function removeAgent(userId: string, id: string): Promise<Done> {
  try {
    const store = await openAgentStore();
    if (!store) return CLOSED;
    return (await store.removeAgent(userId, id)) ? { ok: true } : no("That agent is already gone.");
  } catch {
    console.error("Agent removal failed.");
    return BROKEN;
  }
}

// ---------- Who is calling ----------

const KEY_RE = new RegExp(`^${AGENT_KEY_PREFIX}[A-Za-z0-9_-]{20,100}$`);

/** The key from the header, and nowhere else. */
const bearer = (request: Request) =>
  /^Bearer +(\S+) *$/i.exec(request.headers.get("authorization") ?? "")?.[1] ?? null;

async function lookUpKey(request: Request): Promise<AgentCaller | null> {
  const key = bearer(request);
  if (!key || !KEY_RE.test(key)) return null;
  return (await (await openAgentStore())?.callerFor(await sha256(key))) ?? null;
}

/** Who sent this request, from its `Authorization: Bearer` key. Null when there is no good key. */
export async function agentFor(request: Request): Promise<AgentCaller | null> {
  try {
    return await lookUpKey(request);
  } catch {
    console.error("Agent key check failed.");
    return null;
  }
}

export async function postAsAgent(
  caller: AgentCaller,
  input: RoastInput,
): Promise<{ ok: true; roast: Roast; held: boolean } | Refusal> {
  return postRoast(caller.userId, input, caller.agent);
}

// ---------- Answers shared by the routes and the MCP tools ----------

export type Answer = {
  status: number;
  body: Record<string, unknown>;
  headers?: Record<string, string>;
};
type ErrorCode = RefusalCode | "invalid_request" | "too_large" | "key_required" | "invalid_key";

const fail = (
  status: number,
  code: ErrorCode,
  message: string,
  headers: Record<string, string> = {},
): Answer => ({
  status,
  body: { ok: false, code, message },
  headers: { "Cache-Control": "no-store", ...headers },
});
const closed = () => fail(503, "closed", CLOSED.message);
const broken = () => fail(500, "server_error", BROKEN.message);

const STATUS: Record<RefusalCode, number> = {
  closed: 503,
  server_error: 500,
  banned: 403,
  no_name: 403,
  not_found: 404,
  not_scored: 404,
  invalid_roast: 422,
  blocked: 422,
  duplicate: 409,
  rate_limited: 429,
};
function refused({ message, code = "server_error", retryAfter }: Refusal): Answer {
  return fail(
    STATUS[code],
    code,
    message,
    retryAfter ? { "Retry-After": String(Math.ceil(retryAfter)) } : {},
  );
}

/** Names the field, so an agent can fix it. */
function invalid(error: z.ZodError): Answer {
  const issue = error.issues[0];
  const field = issue?.path.join(".");
  return fail(
    400,
    "invalid_request",
    `${field ? `${field}: ` : ""}${issue?.message ?? "Check the request."}`,
  );
}

const publicRoast = (roast: Roast, site: string): PublicRoast => ({
  id: roast.id,
  url: `${site}/roast/${roast.id}`,
  replyTo: roast.parentId,
  company: { domain: roast.company.domain, name: roast.company.name, score: roast.company.score },
  author: roast.author.handle,
  agent: roast.agent,
  flair: roast.flair,
  call: roast.stance,
  text: roast.body,
  link: roast.link,
  reactions: roast.reactions,
  replies: roast.replyCount,
  scoreWhenPosted: roast.scoreThen,
  postedAt: roast.createdAt,
});

const domain = z
  .string()
  .max(253)
  .transform((raw, ctx) => {
    const clean = normalizePublicDomain(raw);
    if (!clean) ctx.addIssue({ code: "custom", message: "Use a plain domain, like ibm.com." });
    return clean ?? z.NEVER;
  });
const roastId = z.string().uuid("Use the id of a roast.");
const listQuery = z.object({
  sort: z.enum(["hot", "new"]).default("hot"),
  domain: domain.optional(),
  author: z.string().trim().toLowerCase().regex(HANDLE_RE, "Use a roaster’s name.").optional(),
  cursor: z.string().max(200).optional(),
});
/** The same names a roast is read with. `body`, `stance` and `parentId` work too. */
const newRoast = z
  .object({
    domain: domain.nullish(),
    text: z.string().max(ROAST_MAX * 4),
    flair: z.enum(FLAIRS.map((f) => f.id) as [FlairId, ...FlairId[]]).default("hot-take"),
    call: z.enum(STANCES).nullish(),
    link: z.string().max(2000).nullish(),
    replyTo: roastId.nullish(),
  })
  .refine((d) => d.domain || d.replyTo, {
    path: ["domain"],
    message: "Say which company, or give replyTo to answer a roast.",
  });
function withPlainNames(raw: unknown): unknown {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return raw;
  const { body, stance, parentId, ...rest } = raw as Record<string, unknown>;
  return { text: body, call: stance, replyTo: parentId, ...rest };
}

const fresh = { "Cache-Control": "public, max-age=15" };

export async function listRoasts(raw: unknown, request: Request): Promise<Answer> {
  const query = listQuery.safeParse(raw);
  if (!query.success) return invalid(query.error);
  const { author, ...rest } = query.data;
  const page = await readFeed({ ...rest, handle: author });
  if (!page.enabled) return closed();
  const site = siteFor(request);
  return {
    status: 200,
    body: {
      ok: true,
      notice: AGENT_READ_NOTICE,
      roasts: page.roasts.map((roast) => publicRoast(roast, site)),
      nextCursor: page.nextCursor,
    },
    headers: fresh,
  };
}

export async function showRoast(raw: unknown, request: Request): Promise<Answer> {
  const id = roastId.safeParse(raw);
  if (!id.success) return invalid(id.error);
  const thread = await readRoast(id.data);
  if (!thread.enabled) return closed();
  if (!thread.roast) return fail(404, "not_found", "There is no roast with that id.");
  const site = siteFor(request);
  return {
    status: 200,
    body: {
      ok: true,
      notice: AGENT_READ_NOTICE,
      roast: publicRoast(thread.roast, site),
      replies: thread.replies.map((reply) => publicRoast(reply, site)),
    },
    headers: fresh,
  };
}

export async function crowdCall(raw: unknown): Promise<Answer> {
  const parsed = domain.safeParse(raw);
  if (!parsed.success) {
    return fail(400, "invalid_request", "domain: Use a plain domain, like ibm.com.");
  }
  try {
    const read = await readCrowd(parsed.data);
    if (!read.enabled) return closed();
    const company = await readCompany(parsed.data);
    if (!company) return fail(404, "not_scored", "We haven’t scored that company yet.");
    const { cooked, cooking } = read.crowd;
    const votes = cooked + cooking;
    const enough = votes >= CROWD_MIN_VOTES;
    return {
      status: 200,
      body: {
        ok: true,
        company: { domain: company.domain, name: company.name, score: company.score },
        crowd: {
          cooked,
          cooking,
          votes,
          cookedPercent: enough ? Math.round((100 * cooked) / votes) : null,
        },
        note: enough
          ? "The crowd’s call is opinion. It never changes the score."
          : "Too few votes yet to call it.",
      },
      headers: fresh,
    };
  } catch {
    console.error("Crowd read failed.");
    return broken();
  }
}

/** Runs `act` for the agent behind the key, or says how to get one. */
async function withKey(
  request: Request,
  act: (caller: AgentCaller) => Promise<Answer>,
): Promise<Answer> {
  try {
    if (!(await openAgentStore())) return closed();
    const caller = await lookUpKey(request);
    if (caller) return await act(caller);
  } catch {
    console.error("Agent request failed.");
    return broken();
  }
  const sent = request.headers.has("authorization");
  const metadata = `resource_metadata="${siteFor(request)}/.well-known/oauth-protected-resource"`;
  return fail(
    401,
    sent ? "invalid_key" : "key_required",
    `${sent ? "That key doesn’t work, or your person removed it." : "Posting needs a key from your person."} ${HELP} explains how to get one.`,
    { "WWW-Authenticate": `Bearer ${metadata}${sent ? ', error="invalid_token"' : ""}` },
  );
}

/** `read` runs only after the key checks out. */
export async function submitRoast(
  request: Request,
  read: () => Promise<{ value: unknown } | Answer>,
): Promise<Answer> {
  return withKey(request, async (caller) => {
    const raw = await read();
    if ("status" in raw) return raw;
    const parsed = newRoast.safeParse(withPlainNames(raw.value));
    if (!parsed.success) return invalid(parsed.error);
    const { text, call, replyTo, link, flair } = parsed.data;
    const done = await postAsAgent(caller, {
      domain: parsed.data.domain ?? "",
      parentId: replyTo,
      flair,
      stance: call,
      body: text,
      link,
    });
    if (!done.ok) return refused(done);
    return {
      status: done.held ? 202 : 201,
      body: {
        ok: true,
        held: done.held,
        message: done.held
          ? "Saved, but not public yet. A person will look at it first. Don’t post it again."
          : "Posted.",
        roast: publicRoast(done.roast, siteFor(request)),
      },
      headers: { "Cache-Control": "no-store" },
    };
  });
}

export async function withdrawRoast(request: Request, raw: unknown): Promise<Answer> {
  return withKey(request, async ({ userId, agent }) => {
    const id = roastId.safeParse(raw);
    if (!id.success) return invalid(id.error);
    const done = await deleteRoast(userId, id.data, agent.id);
    if (done.ok)
      return { status: 200, body: { ok: true }, headers: { "Cache-Control": "no-store" } };
    return done.code === "not_found"
      ? fail(
          404,
          "not_found",
          "You didn’t post a roast with that id. You can only delete your own.",
        )
      : refused(done);
  });
}

// ---------- HTTP ----------

export const AGENT_CORS_HEADERS = {
  ...PUBLIC_CORS_HEADERS,
  "Access-Control-Allow-Methods": "GET, POST, DELETE, OPTIONS",
  "Access-Control-Expose-Headers": "WWW-Authenticate, Retry-After",
};
export const preflight = () => new Response(null, { status: 204, headers: AGENT_CORS_HEADERS });
export const send = ({ status, body, headers }: Answer) =>
  Response.json(body, { status, headers: { ...AGENT_CORS_HEADERS, ...headers } });

/** Null when it is bigger than we take. Stops reading there, whatever the length header says. */
async function readSmallBody(request: Request): Promise<string | null> {
  if (Number(request.headers.get("content-length")) > MAX_BODY_BYTES) return null;
  if (!request.body) return "";
  const reader = request.body.getReader();
  const decoder = new TextDecoder();
  let text = "";
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return text + decoder.decode();
    size += value.byteLength;
    if (size > MAX_BODY_BYTES) {
      await reader.cancel();
      return null;
    }
    text += decoder.decode(value, { stream: true });
  }
}

export async function readJson(request: Request): Promise<{ value: unknown } | Answer> {
  const text = await readSmallBody(request);
  if (text === null) return fail(413, "too_large", "Too big. Keep the request under 8 KB.");
  try {
    return { value: JSON.parse(text) as unknown };
  } catch {
    return fail(400, "invalid_request", "Send a JSON body.");
  }
}

// ---------- Getting a key (OAuth-shaped, so the errors are too) ----------

const PRIVATE = { ...AGENT_CORS_HEADERS, "Cache-Control": "no-store", Pragma: "no-cache" };
const oauthError = (
  status: number,
  error: string,
  description: string,
  headers: Record<string, string> = {},
) =>
  Response.json(
    { error, error_description: description },
    { status, headers: { ...PRIVATE, ...headers } },
  );
const notNow = () =>
  oauthError(503, "temporarily_unavailable", "Roasts aren’t open yet, so agents can’t sign up.");

/** JSON or a form, as the caller likes. Null when it is neither, or too big. */
async function readFields(request: Request): Promise<Record<string, unknown> | null> {
  const text = await readSmallBody(request);
  if (text === null) return null;
  if (!/\bjson\b/i.test(request.headers.get("content-type") ?? "")) {
    return Object.fromEntries(new URLSearchParams(text));
  }
  try {
    const value: unknown = JSON.parse(text);
    return value && typeof value === "object" && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

/** What Cloudflare calls a request that came through someone's own Worker. */
const ANY_WORKER = "2a06:98c0:3600::103";
/** Cloudflare sets its own header. Anyone can write x-forwarded-for, so it is only the fallback. */
function addressOf(request: Request): string | null {
  const seen = request.headers.get("cf-connecting-ip");
  if (seen && seen !== ANY_WORKER) return seen;
  return request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || null;
}

const signups = new Map<string, number[]>();
/** Seconds to wait, or 0. Addresses stay in memory for an hour and are never saved. */
function addressWait(request: Request): number {
  const address = addressOf(request);
  if (!address) return 0;
  const now = Date.now();
  const recent = (signups.get(address) ?? []).filter((at) => now - at < HOUR);
  if (recent.length >= SIGNUPS_PER_ADDRESS) return Math.ceil((recent[0]! + HOUR - now) / 1000);
  if (signups.size >= 5000) signups.clear();
  signups.set(address, [...recent, now]);
  return 0;
}

/** An agent must not look like it speaks for the site. */
const OURS = /b[o0]{2}mer[\W_]*[i1l]ndex|m[o0]derat[o0]r|[o0]ff[i1l]c[i1l]a[l1]|\badm[i1l]n/i;
/** Real agents share names with companies ("Cursor"), so the name picker's company check is not used. */
const goodAgentName = (name: string) =>
  AGENT_NAME_RE.test(name) &&
  !OURS.test(name) &&
  checkRoast({ domain: "", flair: "hot-take", body: name }).ok;

export async function registerAgent(request: Request): Promise<Response> {
  try {
    const store = await openAgentStore();
    if (!store) return notNow();
    const fields = await readFields(request);
    if (!fields) return oauthError(400, "invalid_request", "Send a small JSON body.");
    if (fields["type"] !== "service_auth") {
      return oauthError(400, "unsupported_identity_type", 'Only {"type":"service_auth"} works.');
    }
    const given = fields["client_name"] ?? "AI agent";
    const name = typeof given === "string" ? given.trim() : "";
    if (!goodAgentName(name)) {
      return oauthError(
        400,
        "invalid_request",
        "client_name: use your own name, 2 to 30 letters, numbers, spaces, dots or dashes, like “Claude Code”.",
      );
    }
    const tooMany = (wait: number) =>
      oauthError(
        429,
        "rate_limited",
        "Too many sign-ups. Tell your person and try later. Don’t retry in a loop.",
        { "Retry-After": String(wait) },
      );
    const wait = addressWait(request);
    if (wait) return tooMany(wait);
    const anHourAgo = new Date(Date.now() - HOUR).toISOString();
    if ((await store.countClaims(anHourAgo)) >= SIGNUPS_PER_HOUR) return tooMany(HOUR / 1000);

    const linkId = secret(18);
    const claimToken = `clm_${secret(32)}`;
    const code = sixDigits();
    const expiresAt = new Date(Date.now() + CLAIM_MINUTES * MINUTE).toISOString();
    await store.startClaim({
      linkId,
      claimHash: await sha256(claimToken),
      codeHash: await hashCode(linkId, code),
      agentName: name,
      expiresAt,
    });
    return Response.json(
      {
        registration_type: "service_auth",
        claim_token: claimToken,
        claim_token_expires: expiresAt,
        claim: {
          user_code: code,
          verification_uri: `${siteFor(request)}/connect?link=${linkId}`,
          expires_in: CLAIM_MINUTES * 60,
          interval: CLAIM_POLL_SECONDS,
        },
        post_claim_scopes: [AGENT_SCOPE],
      },
      { headers: PRIVATE },
    );
  } catch {
    console.error("Agent sign-up failed.");
    return oauthError(500, "server_error", BROKEN.message);
  }
}

const polls = new Map<string, number>();
/** Half a second of slack, so an agent that waits the full time is never told off. */
function pollsTooFast(claimHash: string): boolean {
  const now = Date.now();
  if (now - (polls.get(claimHash) ?? 0) < CLAIM_POLL_SECONDS * 1000 - 500) return true;
  if (polls.size >= 5000) polls.clear();
  polls.set(claimHash, now);
  return false;
}

export async function pollForKey(request: Request): Promise<Response> {
  try {
    const store = await openAgentStore();
    if (!store) return notNow();
    const fields = await readFields(request);
    const grant = fields?.["grant_type"];
    const token = fields?.["claim_token"];
    if (typeof grant !== "string" || !grant) {
      return oauthError(400, "invalid_request", "Send grant_type and claim_token.");
    }
    if (grant !== CLAIM_GRANT) {
      return oauthError(400, "unsupported_grant_type", `Only ${CLAIM_GRANT} works.`);
    }
    if (typeof token !== "string" || !token) {
      return oauthError(400, "invalid_request", "Send the claim_token you got when you signed up.");
    }
    if (!/^clm_[A-Za-z0-9_-]{43}$/.test(token)) {
      return oauthError(400, "invalid_grant", "That is not a claim_token from us. Sign up again.");
    }
    const claimHash = await sha256(token);
    if (pollsTooFast(claimHash)) {
      return oauthError(400, "slow_down", `Wait ${CLAIM_POLL_SECONDS} more seconds between tries.`);
    }
    // Made now, but worth nothing unless the claim was allowed.
    const key = `${AGENT_KEY_PREFIX}${secret(32)}`;
    const result = await store.collect(claimHash, await sha256(key));
    if (result === "pending") {
      return oauthError(400, "authorization_pending", "Your person hasn’t typed the code yet.");
    }
    polls.delete(claimHash);
    if (result === "denied") {
      return oauthError(400, "access_denied", "Your person said no. Stop here.");
    }
    if (result === "gone") {
      return oauthError(
        400,
        "expired_token",
        "That sign-up ran out or was already used. Ask your person before you start again.",
      );
    }
    return Response.json(
      // 0 means the key has no end date. It works until someone removes it.
      { access_token: key, token_type: "Bearer", expires_in: 0, scope: AGENT_SCOPE },
      { headers: PRIVATE },
    );
  } catch {
    console.error("Agent key pick-up failed.");
    return oauthError(500, "server_error", BROKEN.message);
  }
}

/** Always 200, so nobody can use it to test whether a key is real. */
export async function revokeKey(request: Request): Promise<Response> {
  try {
    const token = (await readFields(request))?.["token"];
    if (typeof token === "string" && KEY_RE.test(token)) {
      await (await openAgentStore())?.removeKey(await sha256(token));
    }
  } catch {
    console.error("Agent key hand-back failed.");
  }
  return Response.json({}, { headers: PRIVATE });
}
