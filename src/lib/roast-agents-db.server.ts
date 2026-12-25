// Agent storage on the service-role client. Tables: docs/roasts/LOVABLE-REQUEST.md.
// Codes, claim tokens and keys arrive hashed. Errors never repeat them.
import { CLAIM_TRIES } from "./roast-agents";
import type { AgentStore } from "./roast-agents.store";
import { check, db, isId, iso } from "./roasts-db.server";

const LINK_RE = /^[A-Za-z0-9_-]{16,64}$/;
const DAY_MS = 86_400_000;

export const dbAgents: AgentStore = {
  async startClaim({ linkId, claimHash, codeHash, agentName, expiresAt }) {
    const old = await db()
      .from("roast_agent_claims")
      .delete()
      .lt("expires_at", new Date(Date.now() - DAY_MS).toISOString());
    check(old.error);
    const { error } = await db().from("roast_agent_claims").insert({
      link_id: linkId,
      claim_hash: claimHash,
      code_hash: codeHash,
      agent_name: agentName,
      expires_at: expiresAt,
    });
    check(error);
  },

  async countClaims(since) {
    const { count, error } = await db()
      .from("roast_agent_claims")
      .select("link_id", { count: "exact", head: true })
      .gte("created_at", since);
    check(error);
    return count ?? 0;
  },

  async readClaim(linkId) {
    if (!LINK_RE.test(linkId)) return null;
    const { data, error } = await db()
      .from("roast_agent_claims")
      .select("agent_name, expires_at")
      .eq("link_id", linkId)
      .eq("status", "waiting")
      .lt("tries", CLAIM_TRIES)
      .gt("expires_at", new Date().toISOString())
      .maybeSingle();
    check(error);
    return data && { agentName: data.agent_name, expiresAt: iso(data.expires_at) };
  },

  async answerClaim({ linkId, userId, codeHash, allow }) {
    const { data, error } = await db().rpc("roast_agent_answer", {
      p_link: linkId,
      p_user: userId,
      p_code_hash: codeHash,
      p_allow: allow,
    });
    check(error);
    return data ?? "gone";
  },

  async collect(claimHash, keyHash) {
    const { data, error } = await db().rpc("roast_agent_collect", {
      p_claim_hash: claimHash,
      p_key_hash: keyHash,
    });
    check(error);
    if (!data) return "gone";
    if (data.state !== "agent") return data.state;
    return {
      agent: {
        id: data.id,
        name: data.name,
        createdAt: iso(data.created_at),
        lastUsedAt: null,
      },
    };
  },

  async callerFor(keyHash) {
    const { data, error } = await db().rpc("roast_agent_caller", { p_key_hash: keyHash });
    check(error);
    return data ? { userId: data.user_id, agent: { id: data.id, name: data.name } } : null;
  },

  async agents(userId) {
    const { data, error } = await db()
      .from("roast_agents")
      .select("id, name, created_at, last_used_at")
      .eq("user_id", userId)
      .is("removed_at", null)
      .order("created_at", { ascending: false })
      .order("id", { ascending: false });
    check(error);
    return (data ?? []).map((row) => ({
      id: row.id,
      name: row.name,
      createdAt: iso(row.created_at),
      lastUsedAt: row.last_used_at && iso(row.last_used_at),
    }));
  },

  async removeAgent(userId, agentId) {
    if (!isId(agentId)) return false;
    const { data, error } = await db()
      .from("roast_agents")
      .update({ removed_at: new Date().toISOString() })
      .eq("id", agentId)
      .eq("user_id", userId)
      .is("removed_at", null)
      .select("id");
    check(error);
    return (data?.length ?? 0) > 0;
  },

  async removeKey(keyHash) {
    const { error } = await db()
      .from("roast_agents")
      .update({ removed_at: new Date().toISOString() })
      .eq("key_hash", keyHash)
      .is("removed_at", null);
    check(error);
  },
};
