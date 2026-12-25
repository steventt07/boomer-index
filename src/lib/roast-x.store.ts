// What storage for X posts must do. Types only.
import type { StoredRoast } from "./roasts.store";
import type { XPost, XTrouble } from "./roast-x";

/** Every token and verifier in here is already encrypted. Stores never see a plain one. */
export type XTokens = { access: string; refresh: string; expiresAt: string };
export type XAccount = XTokens & { name: string | null; trouble: XTrouble | null };

export interface XStore {
  /** One post per roast, and one per `dayKey` for the site's own post. False when it exists. */
  queue(post: {
    roastId: string | null;
    dayKey: string | null;
    text: string;
    moderatorId: string | null;
  }): Promise<boolean>;
  /** Only while it is still waiting. */
  unqueue(id: string): Promise<boolean>;
  /** Newest first, waiting ones before all others. */
  posts(limit: number): Promise<XPost[]>;
  /** When the last one was handed to X. */
  lastSentAt(): Promise<string | null>;
  /**
   * Takes the oldest waiting post and marks it "sending", in one step, so two runs never take the
   * same one. Null when nothing waits or the last one went out less than `gapMinutes` ago. Roasts
   * that are no longer live, or whose writer was banned, are marked "gone", lose their text and are
   * skipped.
   */
  takeNext(gapMinutes: number): Promise<XPost | null>;
  finish(id: string, result: { xId: string } | { problem: string }): Promise<void>;
  /** Posts still on X whose roast was deleted, removed or held since. */
  toTakeDown(limit: number): Promise<Array<{ id: string; xId: string }>>;
  /** Off X again. Its text goes too. */
  markGone(id: string): Promise<void>;
  /** Puts a post that X refused back in line. False for any other post. */
  retry(id: string): Promise<boolean>;
  /** Live roasts (not replies) of the last 14 days that were never queued, most burns first. */
  picks(limit: number): Promise<StoredRoast[]>;

  /** One per moderator: a new one replaces the last. */
  startSignIn(signIn: {
    userId: string;
    stateHash: string;
    verifier: string;
    expiresAt: string;
  }): Promise<void>;
  /** The verifier, once, and only for the moderator who started it and in time. */
  takeSignIn(userId: string, stateHash: string): Promise<string | null>;

  account(): Promise<XAccount | null>;
  /** Replaces any account that was there, and ends its lease. */
  saveAccount(account: XTokens & { name: string | null }): Promise<void>;
  /** The right to renew the tokens, in one step. Null when someone has it, or there is no use. */
  leaseAccount(leaseId: string, seconds: number): Promise<XAccount | null>;
  /** Saves new tokens and ends the lease. False when the lease is no longer ours. */
  saveTokens(leaseId: string, tokens: XTokens): Promise<boolean>;
  /** Ends our lease without new tokens. Leaves `trouble` as it was unless one is given. */
  endLease(leaseId: string, trouble?: XTrouble): Promise<void>;
  /** X refused this access token before its time, so the next run has to renew it. */
  expireAccess(access: string): Promise<void>;
  /** Deletes the account and returns the tokens it had. */
  deleteAccount(): Promise<{ access: string; refresh: string } | null>;
}
