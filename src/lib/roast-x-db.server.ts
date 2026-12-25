// Storage for posts on the site's X account. Tables: docs/roasts/LOVABLE-REQUEST.md.
import type { XPost } from "./roast-x";
import type { XAccount, XStore, XTokens } from "./roast-x.store";
import {
  COLUMNS,
  check,
  db,
  isId,
  iso,
  pageSize,
  shorten,
  stored,
  type Joined,
  type XAccountRow,
  type XPostRow,
} from "./roasts-db.server";

const X_COLUMNS = "id, roast_id, text, status, x_id, problem, created_at, sent_at";

const xPost = (row: Omit<XPostRow, "day_key" | "waiting" | "queued_by">): XPost => ({
  id: row.id,
  roastId: row.roast_id,
  text: row.text,
  status: row.status,
  xId: row.x_id,
  problem: row.problem,
  createdAt: iso(row.created_at),
  sentAt: row.sent_at && iso(row.sent_at),
});

const ACCOUNT_COLUMNS = "name, access_token, refresh_token, expires_at, trouble";
const xAccount = (
  row: Pick<XAccountRow, "name" | "access_token" | "refresh_token" | "expires_at" | "trouble">,
): XAccount => ({
  name: row.name,
  access: row.access_token,
  refresh: row.refresh_token,
  expiresAt: iso(row.expires_at),
  trouble: row.trouble,
});
const tokenColumns = ({ access, refresh, expiresAt }: XTokens) => ({
  access_token: access,
  refresh_token: refresh,
  expires_at: expiresAt,
});
const NO_LEASE = { lease_id: null, lease_until: null };

export const dbX: XStore = {
  async queue({ roastId, dayKey, text, moderatorId }) {
    const { error } = await db()
      .from("roast_x_posts")
      .insert({ roast_id: roastId, day_key: dayKey, text, queued_by: moderatorId });
    if (error?.code === "23505") return false;
    check(error);
    return true;
  },

  async unqueue(id) {
    if (!isId(id)) return false;
    const { data, error } = await db()
      .from("roast_x_posts")
      .delete()
      .eq("id", id)
      .eq("status", "queued")
      .select("id");
    check(error);
    return (data?.length ?? 0) > 0;
  },

  async posts(limit) {
    const { data, error } = await db()
      .from("roast_x_posts")
      .select(X_COLUMNS)
      .order("waiting", { ascending: false })
      .order("created_at", { ascending: false })
      .order("id", { ascending: false })
      .limit(pageSize(limit, 100));
    check(error);
    return (data ?? []).map(xPost);
  },

  async lastSentAt() {
    const { data, error } = await db()
      .from("roast_x_posts")
      .select("sent_at")
      .not("sent_at", "is", null)
      .order("sent_at", { ascending: false })
      .limit(1)
      .maybeSingle();
    check(error);
    return data?.sent_at ? iso(data.sent_at) : null;
  },

  async takeNext(gapMinutes) {
    const { data, error } = await db().rpc("roast_x_take", { p_gap_minutes: gapMinutes });
    check(error);
    const row = data?.[0];
    return row ? xPost(row) : null;
  },

  async finish(id, result) {
    if (!isId(id)) return;
    const { error } = await db()
      .from("roast_x_posts")
      .update(
        "xId" in result
          ? { status: "sent", x_id: result.xId }
          : { status: "failed", problem: shorten(result.problem) },
      )
      .eq("id", id)
      .eq("status", "sending");
    check(error);
  },

  async toTakeDown(limit) {
    const { data, error } = await db().rpc("roast_x_take_down", { p_limit: pageSize(limit, 100) });
    check(error);
    return (data ?? []).map((row) => ({ id: row.id, xId: row.x_id }));
  },

  async markGone(id) {
    if (!isId(id)) return;
    const { error } = await db()
      .from("roast_x_posts")
      .update({ status: "gone", text: "" })
      .eq("id", id);
    check(error);
  },

  async retry(id) {
    if (!isId(id)) return false;
    const { data, error } = await db()
      .from("roast_x_posts")
      .update({ status: "queued", problem: null, sent_at: null })
      .eq("id", id)
      .eq("status", "failed")
      .select("id");
    check(error);
    return (data?.length ?? 0) > 0;
  },

  async picks(limit) {
    const { data, error } = await db()
      .rpc("roast_x_picks", { p_limit: pageSize(limit) })
      .select(COLUMNS)
      .order("burn_count", { ascending: false })
      .order("created_at", { ascending: false })
      .order("id", { ascending: false })
      .overrideTypes<Joined[], { merge: false }>();
    check(error);
    return (data ?? []).map(stored);
  },

  async startSignIn({ userId, stateHash, verifier, expiresAt }) {
    const old = await db()
      .from("roast_x_signins")
      .delete()
      .lt("expires_at", new Date().toISOString());
    check(old.error);
    const { error } = await db()
      .from("roast_x_signins")
      .upsert({ user_id: userId, state_hash: stateHash, verifier, expires_at: expiresAt });
    check(error);
  },

  async takeSignIn(userId, stateHash) {
    // One delete, so two tabs can never both get it.
    const { data, error } = await db()
      .from("roast_x_signins")
      .delete()
      .eq("user_id", userId)
      .eq("state_hash", stateHash)
      .gt("expires_at", new Date().toISOString())
      .select("verifier");
    check(error);
    return data?.[0]?.verifier ?? null;
  },

  async account() {
    const { data, error } = await db()
      .from("roast_x_account")
      .select(ACCOUNT_COLUMNS)
      .maybeSingle();
    check(error);
    return data && xAccount(data);
  },

  async saveAccount({ name, ...tokens }) {
    const { error } = await db()
      .from("roast_x_account")
      .upsert({
        id: true,
        name,
        ...tokenColumns(tokens),
        trouble: null,
        ...NO_LEASE,
        connected_at: new Date().toISOString(),
      });
    check(error);
  },

  async leaseAccount(leaseId, seconds) {
    const { data, error } = await db().rpc("roast_x_lease", {
      p_lease: leaseId,
      p_seconds: seconds,
    });
    check(error);
    const row = data?.[0];
    return row ? xAccount(row) : null;
  },

  async saveTokens(leaseId, tokens) {
    const { data, error } = await db()
      .from("roast_x_account")
      .update({ ...tokenColumns(tokens), trouble: null, ...NO_LEASE })
      .eq("lease_id", leaseId)
      .select("id");
    check(error);
    return (data?.length ?? 0) > 0;
  },

  async endLease(leaseId, trouble) {
    const { error } = await db()
      .from("roast_x_account")
      .update({ ...NO_LEASE, ...(trouble ? { trouble } : {}) })
      .eq("lease_id", leaseId);
    check(error);
  },

  async expireAccess(access) {
    const { error } = await db()
      .from("roast_x_account")
      .update({ expires_at: new Date(0).toISOString() })
      .eq("access_token", access);
    check(error);
  },

  async deleteAccount() {
    const { data, error } = await db()
      .from("roast_x_account")
      .delete()
      .eq("id", true)
      .select("access_token, refresh_token");
    check(error);
    const row = data?.[0];
    return row ? { access: row.access_token, refresh: row.refresh_token } : null;
  },
};
