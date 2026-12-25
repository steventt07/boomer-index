// A pretend X for tests, as strict as the real one: PKCE, codes and refresh tokens that work once,
// and access tokens that end. Not a test file on its own.
import { createHash } from "node:crypto";

export const X_ID = "client-id-1";
export const X_SECRET = "client-secret-1";
const API = "https://api.x.com/2";

type Down = "unreachable" | number;
type Sent = { method: string; path: string; authorization: string; body: string };

export function pretendX() {
  let count = 0;
  const codes = new Map<string, { challenge: string; callback: string }>();
  const access = new Set<string>();
  const refresh = new Set<string>();
  const posts = new Map<string, string>();
  const requests: Sent[] = [];
  /** Every secret X ever handed out. None may show up anywhere. */
  const secrets: string[] = [];
  const x = {
    requests,
    secrets,
    posts,
    access,
    refresh,
    clientSecret: X_SECRET,
    username: "boomerindex" as string | null,
    /** Paths that fail right now, and how. */
    down: new Map<string, Down>(),
    /** What X says to the next post instead of taking it. */
    refusePost: null as null | { status: number; body: object },
    delay: 0,
    count: (path: string) => requests.filter((r) => r.path === path).length,

    /** The person says yes on X's page. Returns what X adds to the address. */
    approve(url: string): { state: string; code: string } {
      const q = new URL(url).searchParams;
      const code = `secret-code-${++count}`;
      codes.set(code, { challenge: q.get("code_challenge")!, callback: q.get("redirect_uri")! });
      secrets.push(code);
      return { state: q.get("state")!, code };
    },

    fetch: async (input: RequestInfo | URL, init: RequestInit = {}): Promise<Response> => {
      const url = String(input);
      if (!url.startsWith(API)) throw new Error("Only X's API may be called");
      const path = url.slice(API.length);
      const authorization = new Headers(init.headers).get("authorization") ?? "";
      const body = String(init.body ?? "");
      requests.push({ method: init.method ?? "GET", path, authorization, body });
      if (x.delay) await new Promise((resolve) => setTimeout(resolve, x.delay));
      const down = x.down.get(path);
      if (down === "unreachable") throw new TypeError(`fetch failed ${authorization} ${body}`);
      const answer = (status: number, json: object) =>
        new Response(JSON.stringify(json), { status });
      if (down) return answer(down, { title: "down", detail: `${authorization} ${body}` });

      if (path.startsWith("/oauth2/")) {
        if (authorization !== `Basic ${btoa(`${X_ID}:${x.clientSecret}`)}`) {
          return answer(401, { error: "unauthorized_client" });
        }
        const form = new URLSearchParams(body);
        if (path === "/oauth2/revoke") {
          access.delete(form.get("token")!);
          refresh.delete(form.get("token")!);
          return answer(200, { revoked: true });
        }
        if (form.get("grant_type") === "authorization_code") {
          const code = codes.get(form.get("code")!);
          codes.delete(form.get("code")!);
          const challenge = createHash("sha256")
            .update(form.get("code_verifier") ?? "")
            .digest("base64url");
          if (code?.challenge !== challenge || code.callback !== form.get("redirect_uri")) {
            return answer(400, { error: "invalid_grant" });
          }
        } else if (!refresh.delete(form.get("refresh_token")!)) {
          return answer(400, {
            error: "invalid_request",
            error_description: "Value passed for the token was invalid.",
          });
        }
        const pair = [`secret-access-${++count}`, `secret-refresh-${count}`] as const;
        access.clear();
        access.add(pair[0]);
        refresh.add(pair[1]);
        secrets.push(...pair);
        return answer(200, {
          token_type: "bearer",
          expires_in: 7200,
          access_token: pair[0],
          refresh_token: pair[1],
          scope: "tweet.read tweet.write users.read offline.access",
        });
      }

      if (!access.has(authorization.replace("Bearer ", ""))) return answer(401, { status: 401 });
      if (path === "/users/me") {
        return answer(200, { data: x.username ? { id: "1", username: x.username } : {} });
      }
      if (init.method === "DELETE") {
        return answer(200, { data: { deleted: posts.delete(path.replace("/tweets/", "")) } });
      }
      if (x.refusePost) return answer(x.refusePost.status, x.refusePost.body);
      const id = String(1_900_000_000_000 + ++count);
      const { text } = JSON.parse(body) as { text: string };
      posts.set(id, text);
      return answer(201, { data: { id, text } });
    },
  };
  return x;
}
