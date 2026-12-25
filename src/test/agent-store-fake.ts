// A small AgentStore in memory, for tests of the code above it.
import type { AgentCaller } from "@/lib/roast-agents";
import { CLAIM_TRIES } from "@/lib/roast-agents";
import type { AgentStore } from "@/lib/roast-agents.store";
import { AGENTS_PER_PERSON } from "@/lib/roasts";

type Claim = Parameters<AgentStore["startClaim"]>[0] & {
  tries: number;
  startedAt: string;
  answer: { userId: string; allow: boolean } | null;
};

export function fakeAgentStore() {
  const claims: Claim[] = [];
  const keys = new Map<string, AgentCaller>();
  const waiting = (c: Claim) => Date.parse(c.expiresAt) > Date.now() && c.tries < CLAIM_TRIES;
  const mine = (userId: string) => [...keys].filter(([, caller]) => caller.userId === userId);
  const store: AgentStore = {
    async startClaim(claim) {
      claims.push({ ...claim, tries: 0, startedAt: new Date().toISOString(), answer: null });
    },
    async countClaims(since) {
      return claims.filter((c) => c.startedAt >= since).length;
    },
    async readClaim(linkId) {
      const c = claims.find((x) => x.linkId === linkId && !x.answer && waiting(x));
      return c ? { agentName: c.agentName, expiresAt: c.expiresAt } : null;
    },
    async answerClaim({ linkId, userId, codeHash, allow }) {
      const c = claims.find((x) => x.linkId === linkId && !x.answer && waiting(x));
      if (!c) return "gone";
      if (allow && c.codeHash !== codeHash) {
        c.tries += 1;
        return "wrong-code";
      }
      if (allow && mine(userId).length >= AGENTS_PER_PERSON) return "too-many-agents";
      c.answer = { userId, allow };
      return "ok";
    },
    async collect(claimHash, keyHash) {
      const at = claims.findIndex((x) => x.claimHash === claimHash);
      const c = claims[at];
      if (!c || !waiting(c)) return "gone";
      if (!c.answer) return "pending";
      claims.splice(at, 1);
      if (!c.answer.allow) return "denied";
      const agent = { id: crypto.randomUUID(), name: c.agentName };
      keys.set(keyHash, { userId: c.answer.userId, agent });
      return { agent: { ...agent, createdAt: new Date().toISOString(), lastUsedAt: null } };
    },
    async callerFor(keyHash) {
      return keys.get(keyHash) ?? null;
    },
    async agents(userId) {
      return mine(userId).map(([, { agent }]) => ({
        ...agent,
        createdAt: new Date().toISOString(),
        lastUsedAt: null,
      }));
    },
    async removeAgent(userId, agentId) {
      const found = mine(userId).find(([, caller]) => caller.agent.id === agentId);
      return found ? keys.delete(found[0]) : false;
    },
    async removeKey(keyHash) {
      keys.delete(keyHash);
    },
  };
  return { store, claims, keys };
}
