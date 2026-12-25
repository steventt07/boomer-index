// The only code that talks to X: signing in as the site's own account (OAuth 2.0 with PKCE), and
// creating and deleting its posts. Never log tokens, codes, headers or what a post says.
import { ROASTS_DEV } from "./roasts.auth";
import { randomToken } from "./roast-x-seal.server";
import { SITE_URL } from "./site";

const API = "https://api.x.com/2";
export const X_TIMEOUT_MS = 10_000;
/** Has to match the address saved in the X app, letter for letter. */
export const X_CALLBACK = `${SITE_URL}/mod`;
const SCOPES = ["tweet.read", "tweet.write", "users.read", "offline.access"];

export type XSecrets = { id: string; secret: string };
/** Plain tokens. They live in memory only, for as long as it takes to use or encrypt them. */
export type PlainTokens = { access: string; refresh: string; expiresAt: string };
export type TokenAnswer =
  | { state: "ok"; tokens: PlainTokens }
  /** X does not accept this code or refresh token, and never will. */
  | { state: "refused" }
  /** X does not accept our client id or secret. */
  | { state: "keys" }
  /** No clear answer. It says nothing about the token. */
  | { state: "unknown" };
export type PostAnswer =
  | { state: "ok"; xId: string }
  /** X said no. Nothing was posted. */
  | { state: "refused"; problem: string }
  /** X no longer accepts the access token. Nothing was posted. */
  | { state: "signed-out" }
  /** We asked and don't know what happened. It may be on X. */
  | { state: "unknown" };

/** The dev server only pretends, so it needs no secrets. */
export function xSecrets(): XSecrets | null {
  if (ROASTS_DEV) return { id: "pretend", secret: "pretend" };
  const id = process.env["X_CLIENT_ID"]?.trim();
  const secret = process.env["X_CLIENT_SECRET"]?.trim();
  return id && secret ? { id, secret } : null;
}

type Answer = { status: number; json: Record<string, unknown> };
type Call = { token: string } | { secrets: XSecrets };

/** Null means no clear answer: too slow, cut off, or an error on X's side. */
async function call(
  method: "GET" | "POST" | "DELETE",
  path: string,
  as: Call,
  body?: Record<string, string>,
): Promise<Answer | null> {
  if (ROASTS_DEV) throw new Error("A dev server never calls X.");
  const form = "secrets" in as;
  try {
    const response = await fetch(`${API}${path}`, {
      method,
      headers: {
        authorization: form
          ? `Basic ${btoa(`${as.secrets.id}:${as.secrets.secret}`)}`
          : `Bearer ${as.token}`,
        ...(body
          ? { "content-type": form ? "application/x-www-form-urlencoded" : "application/json" }
          : {}),
      },
      ...(body ? { body: form ? new URLSearchParams(body).toString() : JSON.stringify(body) } : {}),
      redirect: "error",
      signal: AbortSignal.timeout(X_TIMEOUT_MS),
    });
    if (!response.ok) console.error(`X answered ${response.status} to ${method}.`);
    // 408: X stopped waiting. It may still have done the work.
    if (response.status >= 500 || response.status === 408) return null;
    const text = await response.text();
    let json: unknown = null;
    try {
      json = JSON.parse(text);
    } catch {
      // An error page instead of JSON. The status says enough.
    }
    return {
      status: response.status,
      json: json && typeof json === "object" ? (json as Record<string, unknown>) : {},
    };
  } catch {
    console.error(`X did not answer ${method}.`);
    return null;
  }
}

// ---------- Signing in ----------

export function authorizeUrl(id: string, state: string, challenge: string): string {
  const url = new URL("https://x.com/i/oauth2/authorize");
  url.search = new URLSearchParams({
    response_type: "code",
    client_id: id,
    redirect_uri: X_CALLBACK,
    scope: SCOPES.join(" "),
    state,
    code_challenge: challenge,
    code_challenge_method: "S256",
  })
    .toString()
    .replaceAll("+", "%20");
  return url.href;
}

const pretendTokens = (): PlainTokens => ({
  access: randomToken(),
  refresh: randomToken(),
  expiresAt: new Date(Date.now() + 2 * 60 * 60_000).toISOString(),
});

async function askForTokens(secrets: XSecrets, body: Record<string, string>): Promise<TokenAnswer> {
  if (ROASTS_DEV) return { state: "ok", tokens: pretendTokens() };
  const asked = Date.now();
  const answer = await call("POST", "/oauth2/token", { secrets }, body);
  if (!answer) return { state: "unknown" };
  const { status, json } = answer;
  if (status === 200) {
    const { access_token: access, refresh_token: refresh, expires_in: seconds } = json;
    if (typeof access !== "string" || !access || typeof refresh !== "string" || !refresh) {
      return { state: "unknown" };
    }
    const life = typeof seconds === "number" && seconds > 0 ? seconds : 0;
    return {
      state: "ok",
      tokens: { access, refresh, expiresAt: new Date(asked + life * 1000).toISOString() },
    };
  }
  const { error } = json;
  if (status === 401 || error === "invalid_client" || error === "unauthorized_client") {
    return { state: "keys" };
  }
  // X says "invalid_request" for a token it does not know, not only "invalid_grant".
  if (status === 400 && (error === "invalid_grant" || error === "invalid_request")) {
    return { state: "refused" };
  }
  return { state: "unknown" };
}

export const swapCode = (secrets: XSecrets, code: string, verifier: string) =>
  askForTokens(secrets, {
    grant_type: "authorization_code",
    code,
    redirect_uri: X_CALLBACK,
    code_verifier: verifier,
  });

export const renewTokens = (secrets: XSecrets, refresh: string) =>
  askForTokens(secrets, { grant_type: "refresh_token", refresh_token: refresh });

/** True when X confirmed it. */
export async function revokeToken(secrets: XSecrets, token: string): Promise<boolean> {
  if (ROASTS_DEV) return true;
  return (await call("POST", "/oauth2/revoke", { secrets }, { token }))?.status === 200;
}

/** The account we are signed in as, without the @. Null when X does not say. */
export async function readAccountName(token: string): Promise<string | null> {
  if (ROASTS_DEV) return "boomerindex_dev";
  const answer = await call("GET", "/users/me", { token });
  const name = (answer?.json["data"] as { username?: unknown } | undefined)?.username;
  return typeof name === "string" && /^[A-Za-z0-9_]{1,30}$/.test(name) ? name : null;
}

// ---------- Posts ----------

/** Fixed sentences only. X's own words can repeat the post, so they are read but never passed on. */
function plainProblem({ status, json }: Answer): string {
  const said = `${json["type"]} ${json["title"]} ${json["detail"]}`.toLowerCase();
  if (status === 402 || /credits|spend(?:ing)?[ -]?(?:cap|limit)/.test(said)) {
    return "X says the account is out of credit or over its spending limit. Fix it at console.x.com.";
  }
  if (status === 429) return "X says we have reached a limit. Later posts may still go out.";
  if (said.includes("duplicate")) return "X says this repeats an earlier post.";
  if (/permission|missing-scopes|unsupported-authentication/.test(said)) {
    return "The X app may only read. Set it to read and write, then disconnect and connect X again.";
  }
  if (status === 403) return "X did not allow this post. Look for a notice from X on the account.";
  return `X could not take this post (error ${status}).`;
}

const isId = (id: unknown): id is string => typeof id === "string" && /^\d{1,19}$/.test(id);

export async function createXPost(token: string, text: string): Promise<PostAnswer> {
  if (ROASTS_DEV) {
    console.info("Dev server: pretended to post to X.");
    return { state: "ok", xId: `pretend-${crypto.randomUUID().slice(0, 8)}` };
  }
  const answer = await call("POST", "/tweets", { token }, { text });
  if (!answer) return { state: "unknown" };
  if (answer.status === 401) return { state: "signed-out" };
  if (answer.status >= 300) return { state: "refused", problem: plainProblem(answer) };
  const xId = (answer.json["data"] as { id?: unknown } | undefined)?.id;
  return isId(xId) ? { state: "ok", xId } : { state: "unknown" };
}

/** "gone" when the post is off X. Safe to ask again after anything else. */
export async function deleteXPost(
  token: string,
  xId: string,
): Promise<"gone" | "signed-out" | "unknown"> {
  if (ROASTS_DEV) {
    console.info("Dev server: pretended to delete a post on X.");
    return "gone";
  }
  if (!isId(xId)) return "unknown";
  const answer = await call("DELETE", `/tweets/${xId}`, { token });
  if (answer?.status === 401) return "signed-out";
  const deleted = (answer?.json["data"] as { deleted?: unknown } | undefined)?.deleted === true;
  return deleted || answer?.status === 404 ? "gone" : "unknown";
}
