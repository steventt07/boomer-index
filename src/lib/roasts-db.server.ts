// Roast storage on the service-role client. Tables: docs/roasts/LOVABLE-REQUEST.md.
// Errors never carry database details, user text or ids.
import type { SupabaseClient } from "@supabase/supabase-js";
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import {
  HANDLE_RE,
  REPORT_REASONS,
  type Crowd,
  type FlairId,
  type ReactionCounts,
  type ReactionKind,
  type ReportReason,
  type RoastSort,
  type RoastStatus,
  type Stance,
} from "./roasts";
import type { XPostStatus, XTrouble } from "./roast-x";
import type { RoastStore, StoredPage, StoredRoast } from "./roasts.store";

type RoasterRow = {
  user_id: string;
  handle: string;
  burns: number;
  moderator: boolean;
  banned_at: string | null;
  created_at: string;
};
type RoastRow = {
  id: string;
  parent_id: string | null;
  user_id: string;
  agent_id: string | null;
  agent_name: string | null;
  domain: string;
  flair: FlairId;
  stance: Stance | null;
  body: string;
  link: string | null;
  score_then: number | null;
  status: RoastStatus;
  held_for: string | null;
  reply_count: number;
  burn_count: number;
  fax_count: number;
  cap_count: number;
  created_at: string;
  hot: number;
};
type ReactionRow = { user_id: string; roast_id: string; kind: ReactionKind };
type ReportRow = {
  roast_id: string;
  user_id: string;
  reason: ReportReason;
  resolved_at: string | null;
};
type CallRow = { user_id: string; domain: string; stance: Stance; updated_at: string };
type AgentRow = {
  id: string;
  user_id: string;
  name: string;
  key_hash: string;
  created_at: string;
  last_used_at: string | null;
  removed_at: string | null;
};
type ClaimRow = {
  link_id: string;
  claim_hash: string;
  code_hash: string;
  agent_name: string;
  status: "waiting" | "allowed" | "denied";
  tries: number;
  created_at: string;
  expires_at: string;
};
export type XPostRow = {
  id: string;
  roast_id: string | null;
  day_key: string | null;
  text: string;
  status: XPostStatus;
  waiting: boolean;
  x_id: string | null;
  problem: string | null;
  queued_by: string | null;
  created_at: string;
  sent_at: string | null;
};
export type XAccountRow = {
  id: boolean;
  name: string | null;
  access_token: string;
  refresh_token: string;
  expires_at: string;
  trouble: XTrouble | null;
  lease_id: string | null;
  lease_until: string | null;
  connected_at: string;
};
type XSignInRow = { user_id: string; state_hash: string; verifier: string; expires_at: string };

type Link<
  Name extends string,
  Column extends string,
  To extends string,
  ToColumn extends string,
> = {
  foreignKeyName: Name;
  columns: [Column];
  isOneToOne: false;
  referencedRelation: To;
  referencedColumns: [ToColumn];
};
type Table<Row, Links extends unknown[] = []> = {
  Row: Row;
  Insert: Partial<Row>;
  Update: Partial<Row>;
  Relationships: Links;
};
type Fn<Args, Returns> = { Args: Args; Returns: Returns };
/** Only what this file uses. These tables are not in the generated types yet. */
type RoastDatabase = {
  public: {
    Tables: {
      roasters: Table<RoasterRow>;
      roasts: Table<RoastRow, [Link<"roasts_user_id_fkey", "user_id", "roasters", "user_id">]>;
      roast_reactions: Table<ReactionRow>;
      roast_reports: Table<
        ReportRow,
        [Link<"roast_reports_roast_id_fkey", "roast_id", "roasts", "id">]
      >;
      company_calls: Table<CallRow>;
      roast_agents: Table<AgentRow>;
      roast_agent_claims: Table<ClaimRow>;
      roast_x_posts: Table<XPostRow>;
      roast_x_account: Table<XAccountRow>;
      roast_x_signins: Table<XSignInRow>;
    };
    Views: Record<never, never>;
    Functions: {
      roast_react: Fn<
        { p_user: string; p_roast: string; p_kind: ReactionKind; p_on: boolean },
        ReactionCounts | null
      >;
      roast_report: Fn<{ p_user: string; p_roast: string; p_reason: ReportReason }, undefined>;
      roast_decide: Fn<
        { p_moderator: string; p_roast: string; p_status: "live" | "removed" },
        boolean
      >;
      roast_ban: Fn<{ p_moderator: string; p_handle: string }, boolean>;
      roast_agent_answer: Fn<
        { p_link: string; p_user: string; p_code_hash: string; p_allow: boolean },
        "ok" | "wrong-code" | "gone" | "too-many-agents"
      >;
      roast_agent_collect: Fn<
        { p_claim_hash: string; p_key_hash: string },
        | { state: "pending" | "denied" | "gone" }
        | { state: "agent"; id: string; name: string; created_at: string }
      >;
      roast_agent_caller: Fn<
        { p_key_hash: string },
        { user_id: string; id: string; name: string } | null
      >;
      roast_x_take: Fn<{ p_gap_minutes: number }, XPostRow[]>;
      roast_x_take_down: Fn<{ p_limit: number }, Array<{ id: string; x_id: string }>>;
      roast_x_picks: Fn<{ p_limit: number }, RoastRow[]>;
      roast_x_lease: Fn<{ p_lease: string; p_seconds: number }, XAccountRow[]>;
    };
  };
};
/** Shared with roast-agents-db.server.ts and roast-x-db.server.ts. */
export const db = () => supabaseAdmin as unknown as SupabaseClient<RoastDatabase>;

const TABLES = [
  "roasters",
  "roasts",
  "roast_reactions",
  "roast_reports",
  "company_calls",
  "roast_agents",
  "roast_agent_claims",
  "roast_x_posts",
  "roast_x_account",
  "roast_x_signins",
] as const;
/** PostgREST and Postgres codes for "no such table". */
const MISSING = new Set(["PGRST205", "42P01"]);
const RETRY_MS = 60_000;

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const DOMAIN_RE = /^[a-z0-9.-]{3,253}$/;
const TIME_RE = /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(\.\d{1,6})?(Z|[+-]\d\d:\d\d)$/;
export const isId = (value: string) => UUID_RE.test(value);
export const isDomain = (value: string) => DOMAIN_RE.test(value);

/** Where a page ended: the sort value and id of its last roast. */
export type Cursor = { key: string; id: string };

export function writeCursor(sort: RoastSort, at: Cursor): string {
  return `${sort}~${at.key}~${at.id}`;
}

/** Cut by whole characters, never through the middle of an emoji. */
export const shorten = (text: string, max = 500) => Array.from(text).slice(0, max).join("");

/** Null for anything we did not write, so only checked values ever reach a filter. */
export function readCursor(sort: RoastSort, cursor: string): Cursor | null {
  const [kind, key, id, ...rest] = cursor.split("~");
  if (kind !== sort || key === undefined || id === undefined || rest.length || !isId(id)) {
    return null;
  }
  const valid =
    sort === "hot" ? /^-?\d{1,15}$/.test(key) : TIME_RE.test(key) && !Number.isNaN(Date.parse(key));
  return valid ? { key, id } : null;
}

export const pageSize = (limit: number, max = 50) =>
  Math.min(Math.max(Math.trunc(limit) || 1, 1), max);

export const COLUMNS =
  "id, parent_id, agent_name, domain, flair, stance, body, link, score_then, reply_count, burn_count, fax_count, cap_count, created_at, hot, author:roasters!roasts_user_id_fkey(handle, burns)";

export type Joined = Omit<RoastRow, "user_id" | "agent_id" | "status" | "held_for"> & {
  author: { handle: string; burns: number } | null;
};

export const iso = (time: string) => new Date(time).toISOString();

export function stored(row: Joined): StoredRoast {
  return {
    id: row.id,
    parentId: row.parent_id,
    author: { handle: row.author?.handle ?? "gone", burns: row.author?.burns ?? 0 },
    domain: row.domain,
    scoreThen: row.score_then,
    flair: row.flair,
    stance: row.stance,
    body: row.body,
    link: row.link,
    reactions: { burn: row.burn_count, fax: row.fax_count, cap: row.cap_count },
    replyCount: row.reply_count,
    createdAt: iso(row.created_at),
    agent: row.agent_name,
  };
}

type Failure = { code?: string } | null;
export function check(error: Failure): void {
  if (error) throw new Error(`Roast storage failed (${error.code || "unknown"}).`);
}

async function findRoaster(column: "user_id" | "handle", value: string) {
  const { data, error } = await db()
    .from("roasters")
    .select("user_id, handle, burns, moderator, banned_at, created_at")
    .eq(column, value)
    .maybeSingle();
  check(error);
  return data;
}

async function probe(): Promise<boolean> {
  try {
    // Not a HEAD request: those carry no error body.
    const results = await Promise.all(TABLES.map((table) => db().from(table).select("*").limit(1)));
    const errors = results.flatMap((result) => (result.error ? [result.error] : []));
    if (errors.some((error) => !MISSING.has(error.code))) {
      console.error("Roast storage check failed; roasts stay hidden.");
    }
    return errors.length === 0;
  } catch {
    console.error("Roast storage check failed; roasts stay hidden.");
    return false;
  }
}

export function createDbStore(): RoastStore {
  let found = false;
  let retryAt = 0;
  let checking: Promise<boolean> | null = null;

  async function crowd(domain: string): Promise<Crowd> {
    const none = { domain, cooked: 0, cooking: 0 };
    if (!isDomain(domain)) return none;
    const count = async (stance: Stance) => {
      const result = await db()
        .from("company_calls")
        .select("*", { count: "exact", head: true })
        .eq("domain", domain)
        .eq("stance", stance);
      check(result.error);
      return result.count ?? 0;
    };
    const [cooked, cooking] = await Promise.all([count("cooked"), count("cooking")]);
    return { domain, cooked, cooking };
  }

  return {
    async ready() {
      if (found) return true;
      if (Date.now() < retryAt) return false;
      checking ??= probe().then((ok) => {
        found = ok;
        if (!ok) retryAt = Date.now() + RETRY_MS;
        checking = null;
        return ok;
      });
      return checking;
    },

    async list({ sort, domain, handle, cursor, limit }): Promise<StoredPage> {
      const empty: StoredPage = { roasts: [], nextCursor: null };
      const after = cursor ? readCursor(sort, cursor) : null;
      if (cursor && !after) return empty;
      if (domain !== undefined && !isDomain(domain)) return empty;
      let userId: string | undefined;
      if (handle !== undefined) {
        if (!HANDLE_RE.test(handle)) return empty;
        userId = (await findRoaster("handle", handle))?.user_id;
        if (!userId) return empty;
      }

      const size = pageSize(limit);
      const column = sort === "hot" ? "hot" : "created_at";
      let query = db().from("roasts").select(COLUMNS).eq("status", "live").is("parent_id", null);
      if (domain !== undefined) query = query.eq("domain", domain);
      if (userId !== undefined) query = query.eq("user_id", userId);
      if (after) {
        // (column, id) < (key, id). Both values passed readCursor.
        query = query
          .filter(column, "lte", after.key)
          .or(`${column}.lt."${after.key}",id.lt.${after.id}`);
      }
      const { data, error } = await query
        .order(column, { ascending: false })
        .order("id", { ascending: false })
        .limit(size + 1);
      check(error);

      const rows = data ?? [];
      const page = rows.slice(0, size);
      const last = page[page.length - 1];
      return {
        roasts: page.map(stored),
        nextCursor:
          rows.length > size && last
            ? writeCursor(sort, {
                key: sort === "hot" ? String(last.hot) : last.created_at,
                id: last.id,
              })
            : null,
      };
    },

    async get(id, any = false) {
      if (!isId(id)) return null;
      let query = db().from("roasts").select(COLUMNS).eq("id", id);
      if (!any) query = query.eq("status", "live");
      const { data, error } = await query.maybeSingle();
      check(error);
      return data ? stored(data) : null;
    },

    async replies(parentId, limit) {
      if (!isId(parentId)) return [];
      const { data, error } = await db()
        .from("roasts")
        .select(COLUMNS)
        .eq("parent_id", parentId)
        .eq("status", "live")
        .order("created_at")
        .order("id")
        .limit(pageSize(limit, 500));
      check(error);
      return (data ?? []).map(stored);
    },

    async add(roast) {
      const { data, error } = await db()
        .from("roasts")
        .insert({
          user_id: roast.userId,
          domain: roast.domain,
          parent_id: roast.parentId,
          flair: roast.flair,
          stance: roast.stance,
          body: roast.body,
          link: roast.link,
          score_then: roast.scoreThen,
          status: roast.status,
          held_for: roast.heldFor === null ? null : shorten(roast.heldFor),
          agent_id: roast.agent?.id ?? null,
          agent_name: roast.agent?.name ?? null,
        })
        .select(COLUMNS)
        .single();
      check(error);
      if (!data) throw new Error("Roast storage failed (no row).");
      return stored(data);
    },

    async removeOwn(userId, id, agentId) {
      if (!isId(id) || (agentId !== undefined && !isId(agentId))) return false;
      let query = db()
        .from("roasts")
        .update({ status: "removed" })
        .eq("id", id)
        .eq("user_id", userId);
      if (agentId !== undefined) query = query.eq("agent_id", agentId);
      const { data, error } = await query.select("id");
      check(error);
      return (data?.length ?? 0) > 0;
    },

    async countAgentPosts(userId, since) {
      // By name, not id: the name stays when the agent is gone, so removing one resets nothing.
      const { count, error } = await db()
        .from("roasts")
        .select("id", { count: "exact", head: true })
        .eq("user_id", userId)
        .gte("created_at", since)
        .not("agent_name", "is", null);
      check(error);
      return count ?? 0;
    },

    async countSince(userId, since, replies) {
      const query = db()
        .from("roasts")
        .select("id", { count: "exact", head: true })
        .eq("user_id", userId)
        .gte("created_at", since);
      const result = await (replies
        ? query.not("parent_id", "is", null)
        : query.is("parent_id", null));
      check(result.error);
      return result.count ?? 0;
    },

    async hasSameBody(userId, body, since) {
      // Compared here so that what someone typed never becomes part of a query filter.
      // Posting limits keep one person's recent roasts far below this cap.
      const { data, error } = await db()
        .from("roasts")
        .select("body")
        .eq("user_id", userId)
        .gte("created_at", since)
        .order("created_at", { ascending: false })
        .limit(500);
      check(error);
      return (data ?? []).some((row) => row.body === body);
    },

    async react(userId, id, kind, on) {
      if (!isId(id)) return null;
      const { data, error } = await db().rpc("roast_react", {
        p_user: userId,
        p_roast: id,
        p_kind: kind,
        p_on: on,
      });
      check(error);
      return data ?? null;
    },

    async vote(userId, domain, stance) {
      if (!isDomain(domain)) return { domain, cooked: 0, cooking: 0 };
      const calls = db().from("company_calls");
      const { error } = await (stance === null
        ? calls.delete().eq("user_id", userId).eq("domain", domain)
        : calls.upsert(
            { user_id: userId, domain, stance, updated_at: new Date().toISOString() },
            { onConflict: "user_id,domain" },
          ));
      check(error);
      return crowd(domain);
    },

    crowd,

    async report(userId, id, reason) {
      if (!isId(id)) return;
      const { error } = await db().rpc("roast_report", {
        p_user: userId,
        p_roast: id,
        p_reason: reason,
      });
      check(error);
    },

    async marks(userId, roastIds, domains) {
      const ids = roastIds.filter(isId);
      const names = domains.filter(isDomain);
      const [reacted, called] = await Promise.all([
        ids.length
          ? db()
              .from("roast_reactions")
              .select("roast_id, kind")
              .eq("user_id", userId)
              .in("roast_id", ids)
          : null,
        names.length
          ? db()
              .from("company_calls")
              .select("domain, stance")
              .eq("user_id", userId)
              .in("domain", names)
          : null,
      ]);
      check(reacted?.error ?? null);
      check(called?.error ?? null);

      const reactions: Record<string, ReactionKind[]> = {};
      for (const row of reacted?.data ?? []) (reactions[row.roast_id] ??= []).push(row.kind);
      const votes: Record<string, Stance> = {};
      for (const row of called?.data ?? []) votes[row.domain] = row.stance;
      return { reactions, votes };
    },

    async me(userId) {
      const row = await findRoaster("user_id", userId);
      return {
        handle: row?.handle ?? null,
        burns: row?.burns ?? 0,
        moderator: row?.moderator ?? false,
        banned: Boolean(row?.banned_at),
        since: row ? iso(row.created_at) : null,
      };
    },

    async claimHandle(userId, handle) {
      if (await findRoaster("user_id", userId)) return "already-set";
      // The server explains bad names before this; the table refuses them too.
      if (!HANDLE_RE.test(handle)) throw new Error("Roast storage failed (bad handle).");
      const { error } = await db().from("roasters").insert({ user_id: userId, handle });
      if (error?.code === "23505") {
        // Either the name went to someone else, or this person claimed one a moment ago.
        return (await findRoaster("user_id", userId)) ? "already-set" : "taken";
      }
      check(error);
      return "ok";
    },

    async roaster(handle) {
      if (!HANDLE_RE.test(handle)) return null;
      const row = await findRoaster("handle", handle);
      if (!row) return null;
      const result = await db()
        .from("roasts")
        .select("id", { count: "exact", head: true })
        .eq("user_id", row.user_id)
        .eq("status", "live")
        .is("parent_id", null);
      check(result.error);
      return {
        handle: row.handle,
        burns: row.burns,
        since: iso(row.created_at),
        roasts: result.count ?? 0,
      };
    },

    async held(limit) {
      const { data, error } = await db()
        .from("roasts")
        .select(`${COLUMNS}, held_for, roast_reports(reason, resolved_at)`)
        .eq("status", "held")
        .order("created_at")
        .order("id")
        .limit(pageSize(limit, 100));
      check(error);
      return (data ?? []).map((row) => {
        const reports: Partial<Record<ReportReason, number>> = {};
        for (const report of row.roast_reports) {
          if (report.resolved_at === null && REPORT_REASONS.includes(report.reason)) {
            reports[report.reason] = (reports[report.reason] ?? 0) + 1;
          }
        }
        return { ...stored(row), heldFor: row.held_for ?? "", reports };
      });
    },

    async decide(moderatorId, id, status) {
      if (!isId(id)) return false;
      const { data, error } = await db().rpc("roast_decide", {
        p_moderator: moderatorId,
        p_roast: id,
        p_status: status,
      });
      check(error);
      return data === true;
    },

    async ban(moderatorId, handle) {
      if (!HANDLE_RE.test(handle)) return false;
      const { data, error } = await db().rpc("roast_ban", {
        p_moderator: moderatorId,
        p_handle: handle,
      });
      check(error);
      return data === true;
    },

    async deleteAccount(userId) {
      // Every roast table points at auth.users with "on delete cascade", so this one call is all of
      // it or none of it.
      const { error } = await supabaseAdmin.auth.admin.deleteUser(userId);
      if (error && error.status !== 404) check({ code: error.code ?? "auth" });
    },
  };
}

export const dbStore: RoastStore = createDbStore();
