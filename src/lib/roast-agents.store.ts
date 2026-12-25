// What any agent storage must do. Types only. Codes, claim tokens and keys arrive already hashed.
import type { Agent, AgentCaller } from "./roast-agents";

export interface AgentStore {
  /** Also clears out claims that ran out more than a day ago. */
  startClaim(claim: {
    linkId: string;
    claimHash: string;
    codeHash: string;
    agentName: string;
    expiresAt: string;
  }): Promise<void>;
  /** Claims started since then, by anyone. Caps sign-ups when someone hammers them. */
  countClaims(since: string): Promise<number>;
  /** Only a claim that is still waiting and in time. */
  readClaim(linkId: string): Promise<{ agentName: string; expiresAt: string } | null>;
  /** Counts a wrong code. The claim dies at CLAIM_TRIES. Checks AGENTS_PER_PERSON in the same step. */
  answerClaim(a: {
    linkId: string;
    userId: string;
    codeHash: string;
    allow: boolean;
  }): Promise<"ok" | "wrong-code" | "gone" | "too-many-agents">;
  /** Turns an allowed claim into an agent with this key, once. After that the claim is gone. */
  collect(
    claimHash: string,
    keyHash: string,
  ): Promise<"pending" | "denied" | "gone" | { agent: Agent }>;
  /** Null for a removed agent. Notes when the key was last used, at most once a minute. */
  callerFor(keyHash: string): Promise<AgentCaller | null>;
  agents(userId: string): Promise<Agent[]>;
  removeAgent(userId: string, agentId: string): Promise<boolean>;
  /** For an agent that hands its key back. True even when the key is unknown. */
  removeKey(keyHash: string): Promise<void>;
}
