// npm run test:db provisions an empty, disposable, loopback-only PostgreSQL database
// and PostgREST. Exercise the existing Lovable schema request against those services.
import { readFileSync } from "node:fs";
import { AuthApiError, createClient, type SupabaseClient, type User } from "@supabase/supabase-js";
import postgres from "postgres";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { describeOperations } from "./service-db-behaviour";
import { dbAgents } from "@/lib/roast-agents-db.server";
import { dbX } from "@/lib/roast-x-db.server";
import { createDbStore } from "@/lib/roasts-db.server";
import { claim, describeRoastStore, hash, letIn } from "./roasts-store-behaviour";

const DB_URL = process.env["ROASTS_TEST_DB_URL"];
const REST_URL = process.env["ROASTS_TEST_REST_URL"];

const state = vi.hoisted(() => ({ client: {} as object }));
vi.mock("@/integrations/supabase/client.server", () => ({
  supabaseAdmin: new Proxy(
    {},
    {
      get(_, prop) {
        const value = Reflect.get(state.client, prop) as unknown;
        return typeof value === "function" ? value.bind(state.client) : value;
      },
    },
  ),
}));

/** Enough of Supabase for the SQL to mean what it means there. */
const SUPABASE_LIKE = `
  create schema if not exists public;
  create schema auth;
  create table auth.users (id uuid primary key default gen_random_uuid());
  do $$ declare r text; begin
    foreach r in array array['anon', 'authenticated', 'service_role', 'supabase_auth_admin'] loop
      if not exists (select 1 from pg_roles where rolname = r) then execute format('create role %I', r); end if;
    end loop;
  end $$;
  alter role service_role bypassrls;
  grant usage on schema public to anon, authenticated, service_role;
  alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
  alter default privileges in schema public grant all on functions to anon, authenticated, service_role;
  grant usage on schema auth to supabase_auth_admin;
  grant select, delete on auth.users to supabase_auth_admin;
`;

const migration = () =>
  /```sql\n(create|--)([\s\S]*?)```/
    .exec(readFileSync("docs/roasts/LOVABLE-REQUEST.md", "utf8"))!
    .slice(1)
    .join("");

describe.skipIf(!DB_URL || !REST_URL)("database store, live", () => {
  let sql: ReturnType<typeof postgres>;

  const user = async () => {
    const [row] = await sql`insert into auth.users default values returning id`;
    return row!["id"] as string;
  };
  const harness = async () => {
    await sql`truncate public.roast_x_posts, public.roast_x_account, public.roast_x_signins`;
    return {
      store: createDbStore(),
      agents: dbAgents,
      x: dbX,
      user,
      makeModerator: async (id: string) => {
        await sql`update public.roasters set moderator = true where user_id = ${id}`;
      },
    };
  };

  beforeAll(async () => {
    const token = process.env["BOOMER_TEST_INSTANCE"];
    const db = new URL(DB_URL!);
    if (
      !token ||
      !/^[a-f0-9]{20}$/.test(token) ||
      db.hostname !== "127.0.0.1" ||
      db.protocol !== "postgres:" ||
      db.pathname !== "/boomer_test_" + token ||
      !db.port ||
      db.search ||
      !/^http:\/\/127\.0\.0\.1:\d+$/.test(REST_URL!)
    )
      throw new Error("Use npm run test:db to start a fresh isolated database.");
    state.client = createClient(REST_URL!, "test-key", {
      auth: { persistSession: false },
      global: {
        // A bare PostgREST has no /rest/v1 prefix and checks no token.
        fetch: (input, init) => {
          const headers = new Headers(init?.headers);
          headers.delete("authorization");
          return fetch(String(input).replace("/rest/v1", ""), { ...init, headers });
        },
      },
    });
    sql = postgres(DB_URL!, { onnotice: () => {} });
    const [prior] =
      await sql`select current_database() as name, count(*) as tables from pg_tables where schemaname in ('public','auth')`;
    if (prior?.["name"] !== "boomer_test_" + token || Number(prior?.["tables"]) !== 0)
      throw new Error("Refusing to use a nonempty database.");
    // There is no sign-in server here. Supabase's own deletes accounts as this role, which has no
    // rights on the roast tables.
    (state.client as SupabaseClient).auth.admin.deleteUser = async (id) => {
      const gone = await sql.begin(async (tx) => {
        await tx.unsafe("set local role supabase_auth_admin");
        return tx`delete from auth.users where id = ${id} returning id`;
      });
      return gone.length
        ? { data: { user: {} as User }, error: null }
        : {
            data: { user: null },
            error: new AuthApiError("User not found", 404, "user_not_found"),
          };
    };
    await sql.unsafe(SUPABASE_LIKE);
    await sql.unsafe(migration());
    await sql`select pg_notify('pgrst', 'reload schema')`;
    await vi.waitFor(async () => expect(await createDbStore().ready()).toBe(true), {
      timeout: 15_000,
      interval: 250,
    });
  }, 30_000);

  afterAll(async () => {
    await sql?.end();
  });

  describeRoastStore("database", harness);

  async function scene() {
    const { store, user: newUser } = await harness();
    const person = async () => {
      const id = await newUser();
      const handle = `u_${id.replaceAll("-", "").slice(0, 16)}`;
      await store.claimHandle(id, handle);
      return { id, handle };
    };
    const author = await person();
    const roast = await store.add({
      userId: author.id,
      domain: "live.test",
      parentId: null,
      flair: "cope",
      stance: null,
      body: "Fine, actually.",
      link: null,
      scoreThen: null,
      status: "live",
      heldFor: null,
      agent: null,
    });
    return { store, person, author, roast };
  }

  it("stays exact when many people act at once", async () => {
    const { store, author, roast } = await scene();
    const fans = await Promise.all(Array.from({ length: 20 }, user));
    await Promise.all(
      fans.flatMap((fan) => [
        store.react(fan, roast.id, "burn", true),
        store.react(fan, roast.id, "burn", true),
      ]),
    );
    expect((await store.get(roast.id))?.reactions.burn).toBe(20);
    expect((await store.me(author.id)).burns).toBe(20);

    await Promise.all(fans.slice(0, 3).map((fan) => store.report(fan, roast.id, "spam")));
    expect(await store.get(roast.id)).toBeNull();
  });

  it("cleans up after a deleted account", async () => {
    const { store, person, author, roast } = await scene();
    const fan = await person();
    await store.react(fan.id, roast.id, "burn", true);
    await store.add({
      userId: fan.id,
      domain: "live.test",
      parentId: roast.id,
      flair: "cope",
      stance: null,
      body: "Reply.",
      link: null,
      scoreThen: null,
      status: "live",
      heldFor: null,
      agent: null,
    });
    await store.report(fan.id, roast.id, "spam");
    await store.vote(fan.id, "live.test", "cooked");
    const agent = await letIn(dbAgents, fan.id);
    const waiting = await claim(dbAgents);
    await dbAgents.answerClaim({ ...waiting, userId: fan.id, allow: true });
    await store.add({
      userId: fan.id,
      domain: "live.test",
      parentId: null,
      flair: "cope",
      stance: null,
      body: "Written by an agent.",
      link: null,
      scoreThen: null,
      status: "live",
      heldFor: null,
      agent: { id: agent.id, name: agent.name },
    });
    await dbX.queue({ roastId: roast.id, dayKey: null, text: "On X", moderatorId: fan.id });
    await dbX.finish((await dbX.takeNext(0))!.id, { xId: "7" });

    // Supabase deletes accounts as a role with no rights on the roast tables.
    await sql.begin(async (tx) => {
      await tx.unsafe("set local role supabase_auth_admin");
      await tx`delete from auth.users where id = ${fan.id}`;
    });
    expect(await store.get(roast.id)).toMatchObject({
      reactions: { burn: 0, fax: 0, cap: 0 },
      replyCount: 0,
    });
    expect((await store.me(author.id)).burns).toBe(0);
    expect(await store.crowd("live.test")).toMatchObject({ cooked: 0 });
    expect(await dbAgents.callerFor(agent.keyHash)).toBeNull();
    expect(await dbAgents.agents(fan.id)).toEqual([]);
    expect(await dbAgents.collect(waiting.claimHash, hash())).toBe("gone");
    expect(await dbX.toTakeDown(10)).toEqual([]);

    await sql.begin(async (tx) => {
      await tx.unsafe("set local role supabase_auth_admin");
      await tx`delete from auth.users where id = ${author.id}`;
    });
    expect(await store.get(roast.id, true)).toBeNull();
    // The roast is gone for good, and so are its words, but we still know to take it down from X.
    expect(await dbX.toTakeDown(10)).toMatchObject([{ xId: "7" }]);
    expect((await dbX.posts(10)).map((p) => p.text)).toEqual([""]);
  });

  describe("two servers at once", () => {
    type Query = (on: postgres.ReservedSql) => PromiseLike<readonly postgres.Row[]>;
    /**
     * Runs `first` in a transaction and leaves it open, so `second` really does start before the
     * first one is done. Returns both answers, and whether the second had to wait.
     */
    async function overlap(first: Query, second: Query) {
      const [a, b] = await Promise.all([sql.reserve(), sql.reserve()]);
      try {
        await a`begin`;
        const one = (await first(a))[0]?.["r"] as unknown;
        let done = false;
        const later = Promise.resolve(second(b)).then((rows) => {
          done = true;
          return rows[0]?.["r"] as unknown;
        });
        await new Promise((resolve) => setTimeout(resolve, 150));
        const waited = !done;
        await a`commit`;
        return { one, two: await later, waited };
      } finally {
        a.release();
        b.release();
      }
    }
    const answer =
      (c: { linkId: string; codeHash: string }, userId: string): Query =>
      (on) =>
        on`select public.roast_agent_answer(${c.linkId}, ${userId}, ${c.codeHash}, true) as r`;

    it("lets one person answer a claim", async () => {
      const [ann, bob] = [await user(), await user()];
      const c = await claim(dbAgents);
      expect(await overlap(answer(c, ann), answer(c, bob))).toEqual({
        one: "ok",
        two: "gone",
        waited: true,
      });
      await dbAgents.collect(c.claimHash, hash());
      expect(await dbAgents.agents(ann)).toHaveLength(1);
      expect(await dbAgents.agents(bob)).toHaveLength(0);
    });

    it("gives the last agent place away once", async () => {
      const ann = await user();
      for (let i = 0; i < 4; i++) await letIn(dbAgents, ann);
      const [c, d] = [await claim(dbAgents), await claim(dbAgents)];
      expect(await overlap(answer(c, ann), answer(d, ann))).toEqual({
        one: "ok",
        two: "too-many-agents",
        waited: true,
      });
    });

    it("counts every wrong code", async () => {
      const ann = await user();
      const c = await claim(dbAgents);
      const answers = await Promise.all(
        Array.from({ length: 12 }, () =>
          dbAgents.answerClaim({ linkId: c.linkId, userId: ann, codeHash: hash(), allow: true }),
        ),
      );
      expect(answers.filter((a) => a === "wrong-code")).toHaveLength(4);
      expect(await dbAgents.answerClaim({ ...c, userId: ann, allow: true })).toBe("gone");
    });

    it("hands out one key per claim", async () => {
      const ann = await user();
      const c = await claim(dbAgents);
      await dbAgents.answerClaim({ ...c, userId: ann, allow: true });
      const collect: Query = (on) =>
        on`select public.roast_agent_collect(${c.claimHash}, ${hash()}) ->> 'state' as r`;
      expect(await overlap(collect, collect)).toEqual({ one: "agent", two: "gone", waited: true });
      expect(await dbAgents.agents(ann)).toHaveLength(1);

      const again = await claim(dbAgents);
      await dbAgents.answerClaim({ ...again, userId: ann, allow: true });
      const many = await Promise.all(
        Array.from({ length: 8 }, () => dbAgents.collect(again.claimHash, hash())),
      );
      expect(many.filter((got) => got !== "gone")).toHaveLength(1);
      expect(await dbAgents.agents(ann)).toHaveLength(2);
    });

    it("never hands one X post out twice, and keeps the gap", async () => {
      const queue = async () => {
        await sql`truncate public.roast_x_posts`;
        for (const day of ["1", "2", "3"]) {
          await dbX.queue({ roastId: null, dayKey: day, text: day, moderatorId: null });
        }
      };
      const take =
        (gap: number): Query =>
        (on) =>
          on`select text as r from public.roast_x_take(${gap})`;
      await queue();
      expect(await overlap(take(60), take(60))).toEqual({ one: "1", two: undefined, waited: true });
      await queue();
      expect(await overlap(take(0), take(0))).toEqual({ one: "1", two: "2", waited: true });

      await queue();
      const paced = await Promise.all(Array.from({ length: 8 }, () => dbX.takeNext(60)));
      expect(paced.filter(Boolean)).toHaveLength(1);
      await queue();
      const free = await Promise.all(Array.from({ length: 8 }, () => dbX.takeNext(0)));
      expect(free.flatMap((p) => p?.text ?? []).sort()).toEqual(["1", "2", "3"]);
    });

    it("renews the X tokens once when two runs need them", async () => {
      const save = () =>
        dbX.saveAccount({
          name: "boomerindex",
          access: "v1.a.a",
          refresh: "v1.r.r",
          expiresAt: "2026-01-01T00:00:00Z",
        });
      await save();
      const lease: Query = (on) =>
        on`select name as r from public.roast_x_lease(${crypto.randomUUID()}, 60)`;
      expect(await overlap(lease, lease)).toEqual({
        one: "boomerindex",
        two: undefined,
        waited: true,
      });
      await save();
      const many = await Promise.all(
        Array.from({ length: 8 }, () => dbX.leaseAccount(crypto.randomUUID(), 60)),
      );
      expect(many.filter(Boolean)).toHaveLength(1);
    });

    it("lets one of two tabs finish the same sign-in", async () => {
      const ann = await user();
      const stateHash = hash();
      const signIn = { userId: ann, stateHash, verifier: "v1.x.y" };
      await dbX.startSignIn({ ...signIn, expiresAt: "2099-01-01T00:00:00Z" });
      const many = await Promise.all(
        Array.from({ length: 8 }, () => dbX.takeSignIn(ann, stateHash)),
      );
      expect(many.filter(Boolean)).toEqual(["v1.x.y"]);
    });

    it("never keeps a second account or a token in plain text", async () => {
      const row = { access_token: "v1.a", refresh_token: "v1.r", expires_at: "2099-01-01" };
      await sql`truncate public.roast_x_account`;
      await expect(
        sql`insert into public.roast_x_account ${sql({ ...row, access_token: "plain" })}`,
      ).rejects.toThrow();
      await sql`insert into public.roast_x_account ${sql(row)}`;
      await expect(sql`insert into public.roast_x_account ${sql(row)}`).rejects.toThrow();
      await expect(
        sql`insert into public.roast_x_account ${sql({ ...row, id: false })}`,
      ).rejects.toThrow();
    });

    it("does not send a post that is being taken off the list", async () => {
      await sql`truncate public.roast_x_posts`;
      for (const day of ["1", "2"]) {
        await dbX.queue({ roastId: null, dayKey: day, text: day, moderatorId: null });
      }
      const { two } = await overlap(
        (on) => on`delete from public.roast_x_posts where text = '1' returning text as r`,
        (on) => on`select text as r from public.roast_x_take(0)`,
      );
      expect(two).toBe("2");
    });
  });

  it("closes every table and function to visitors", async () => {
    for (const role of ["anon", "authenticated"]) {
      const [row] = await sql`
        select
          (select count(*) from pg_class c
            where c.relnamespace = 'public'::regnamespace and c.relkind = 'r'
              and (has_table_privilege(${role}, c.oid, 'select, insert, update, delete')
                or not c.relrowsecurity)) as tables,
          (select count(*) from pg_proc p
            where p.pronamespace = 'public'::regnamespace
              and has_function_privilege(${role}, p.oid, 'execute')) as functions`;
      expect(row).toEqual({ tables: "0", functions: "0" });
    }
  });
  // Keep the preceding schema-wide roast permission check isolated. The
  // rest of the service relies on RLS as well as table grants.
  describeOperations(() => sql);
});
