// What dbStore does around the database. The behaviour itself is in roasts-db.live.test.ts.
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CLAIM_TRIES } from "@/lib/roast-agents";
import { dbAgents } from "@/lib/roast-agents-db.server";
import { dbX } from "@/lib/roast-x-db.server";
import { createDbStore, readCursor, writeCursor } from "@/lib/roasts-db.server";
import {
  AGENT_NAME_RE,
  AGENTS_PER_PERSON,
  FLAIRS,
  HANDLE_RE,
  REACTIONS,
  REPLY_MAX,
  REPORT_REASONS,
  REPORTS_TO_HIDE,
  ROAST_MAX,
  STANCES,
} from "@/lib/roasts";

type Call = [method: string, ...args: unknown[]];
type Result = { data?: unknown; error?: { code: string; message?: string } | null; count?: number };

const fake = vi.hoisted(() => ({
  calls: [] as unknown[][],
  answer: (_target: string): unknown => ({ data: [], error: null }),
  deleteUser: vi.fn(),
}));

// A query builder that records every step and answers when awaited.
vi.mock("@/integrations/supabase/client.server", () => {
  const builder = (target: string): unknown =>
    new Proxy(
      {},
      {
        get(_, method: string) {
          if (method === "then") {
            return (resolve: (v: unknown) => void, reject: (e: unknown) => void) => {
              try {
                resolve(fake.answer(target));
              } catch (error) {
                reject(error);
              }
            };
          }
          return (...args: unknown[]) => {
            fake.calls.push([method, ...args]);
            return builder(target);
          };
        },
      },
    );
  return {
    supabaseAdmin: {
      auth: { admin: { deleteUser: fake.deleteUser } },
      from: (table: string) => {
        fake.calls.push(["from", table]);
        return builder(table);
      },
      rpc: (name: string, args: unknown) => {
        fake.calls.push(["rpc", name, args]);
        return builder(name);
      },
    },
  };
});

const calls = () => fake.calls as Call[];
const answer = (result: Result | ((target: string) => Result)) => {
  fake.answer = typeof result === "function" ? result : () => result;
};
const ID = "10000000-0000-4000-8000-000000000001";

beforeEach(() => {
  fake.calls = [];
  answer({ data: [], error: null });
  vi.useFakeTimers();
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("ready", () => {
  it("remembers yes for good", async () => {
    const store = createDbStore();
    expect(await store.ready()).toBe(true);
    const asked = calls().length;
    answer({ error: { code: "PGRST205" } });
    vi.advanceTimersByTime(3_600_000);
    expect(await store.ready()).toBe(true);
    expect(calls()).toHaveLength(asked);
  });

  it.each(["PGRST205", "42P01"])(
    "says no for a minute when a table is missing (%s)",
    async (code) => {
      const store = createDbStore();
      answer((table) => ({ error: table === "company_calls" ? { code } : null }));
      expect(await store.ready()).toBe(false);
      expect(console.error).not.toHaveBeenCalled();

      const asked = calls().length;
      answer({ error: null });
      vi.advanceTimersByTime(59_000);
      expect(await store.ready()).toBe(false);
      expect(calls()).toHaveLength(asked);
      vi.advanceTimersByTime(1_001);
      expect(await store.ready()).toBe(true);
    },
  );

  it("never throws, and logs no details", async () => {
    answer(() => {
      throw new Error("Missing Supabase environment variable: secret-thing");
    });
    expect(await createDbStore().ready()).toBe(false);
    answer({ error: { code: "08006", message: "secret-thing" } });
    expect(await createDbStore().ready()).toBe(false);
    expect(JSON.stringify(vi.mocked(console.error).mock.calls)).not.toContain("secret-thing");
  });

  it("asks once when many ask together", async () => {
    const store = createDbStore();
    await Promise.all([store.ready(), store.ready(), store.ready()]);
    expect(calls().filter(([m]) => m === "from")).toHaveLength(10);
  });
});

describe("input", () => {
  it("reads back only the cursors it writes", () => {
    const hot = { key: "30958472046", id: ID };
    const fresh = { key: "2026-12-25T07:34:32.045794+00:00", id: ID };
    expect(readCursor("hot", writeCursor("hot", hot))).toEqual(hot);
    expect(readCursor("new", writeCursor("new", fresh))).toEqual(fresh);
    for (const bad of [
      writeCursor("new", fresh),
      `hot~1.5~${ID}`,
      `hot~1),or(id.neq.1~${ID}`,
      `hot~1~${ID})`,
      `hot~1~${ID}~more`,
      "hot~1",
      "",
    ]) {
      expect(readCursor("hot", bad)).toBeNull();
    }
    expect(readCursor("new", `new~2026-13-45T99:00:00Z~${ID}`)).toBeNull();
    expect(readCursor("new", `new~now()~${ID}`)).toBeNull();
  });

  it("asks the database nothing about ids, domains or names that cannot exist", async () => {
    const store = createDbStore();
    await store.list({ sort: "hot", cursor: "nonsense", limit: 5 });
    await store.list({ sort: "hot", domain: "a.com,status.eq.held", limit: 5 });
    await store.list({ sort: "hot", handle: "a),(b", limit: 5 });
    await store.get("1 or 1=1");
    await store.replies("x", 5);
    await store.removeOwn(ID, "x");
    await store.react(ID, "x", "burn", true);
    await store.report(ID, "x", "spam");
    await store.decide(ID, "x", "live");
    await store.ban(ID, "A B");
    await store.roaster("A B");
    await store.marks(ID, ["x"], ["a b"]);
    await store.removeOwn(ID, ID, "x");
    await dbAgents.readClaim("a),(b");
    await dbAgents.removeAgent(ID, "x");
    await dbX.unqueue("x");
    await dbX.finish("x", { xId: "1" });
    await dbX.markGone("x");
    await dbX.retry("x");
    expect(calls()).toEqual([]);
  });

  it("never puts what someone typed into a filter", async () => {
    const body = "),or(status.eq.held";
    answer({ data: [{ body }], error: null });
    expect(await createDbStore().hasSameBody(ID, body, "2026-01-01T00:00:00Z")).toBe(true);
    expect(JSON.stringify(calls())).not.toContain(body);
  });
});

it("throws without repeating database details", async () => {
  answer({ data: null, error: { code: "23514", message: "secret-thing" } });
  await expect(createDbStore().get(ID)).rejects.toThrow("Roast storage failed (23514).");
});

describe("deleting an account", () => {
  it("deletes the sign-in, and leaves the rest to the tables' own rules", async () => {
    fake.deleteUser.mockResolvedValue({ error: null });
    await createDbStore().deleteAccount(ID);
    expect(fake.deleteUser).toHaveBeenCalledExactlyOnceWith(ID);
    expect(calls()).toEqual([]);
  });

  it("is done when the account is already gone, and says so when it failed", async () => {
    fake.deleteUser.mockResolvedValue({ error: { status: 404, code: "user_not_found" } });
    await expect(createDbStore().deleteAccount(ID)).resolves.toBeUndefined();
    fake.deleteUser.mockResolvedValue({ error: { status: 500, code: "unexpected_failure" } });
    await expect(createDbStore().deleteAccount(ID)).rejects.toThrow("unexpected_failure");
  });
});

describe("the SQL for Lovable", () => {
  const request = readFileSync("docs/roasts/LOVABLE-REQUEST.md", "utf8");
  const list = (values: readonly string[]) => `(${values.map((v) => `'${v}'`).join(", ")})`;

  it("allows exactly what roasts.ts allows", () => {
    expect(request).toContain(`flair in ${list(FLAIRS.map((f) => f.id))}`);
    expect(request).toContain(`stance in ${list(STANCES)}`);
    expect(request).toContain(`kind in ${list(REACTIONS)}`);
    expect(request).toContain(`reason in ${list(REPORT_REASONS)}`);
    expect(request).toContain(`handle ~ '${HANDLE_RE.source}'`);
    expect(request).toContain(`then ${ROAST_MAX} else ${REPLY_MAX} end`);
    expect(request).toContain(`resolved_at is null) >= ${REPORTS_TO_HIDE} then`);
    expect(request).toContain(`'Reported by ${REPORTS_TO_HIDE} people'`);
  });

  it("has the same limits for agents as the code", () => {
    expect(request.split(`~ '${AGENT_NAME_RE.source}'`)).toHaveLength(4);
    expect(request).toContain(`claim.tries >= ${CLAIM_TRIES} or claim.expires_at`);
    expect(request).toContain(`claim.tries + 1 >= ${CLAIM_TRIES} then 'gone'`);
    expect(request).toContain(`expires_at > now()) >= ${AGENTS_PER_PERSON} then`);
  });

  it("locks every table to the server", () => {
    const tables = [...request.matchAll(/create table public\.(\w+)/g)].map((m) => m[1]!);
    expect(tables).toEqual([
      "roasters",
      "roast_agents",
      "roast_agent_claims",
      "roasts",
      "roast_reactions",
      "roast_reports",
      "company_calls",
      "roast_x_posts",
      "roast_x_account",
      "roast_x_signins",
    ]);
    for (const table of tables) {
      expect(request).toContain(`alter table public.${table} enable row level security;`);
    }
    const functions = [...request.matchAll(/create function public\.(\w+)/g)].map((m) => m[1]!);
    for (const fn of functions) {
      expect(request.slice(request.indexOf("revoke all on function"))).toContain(`public.${fn}(`);
    }
    expect(request.match(/set search_path = ''/g)).toHaveLength(functions.length);
  });
});
