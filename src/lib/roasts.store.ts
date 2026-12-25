// What any roast storage must do. Types only.
import type {
  Crowd,
  HeldRoast,
  Me,
  MyMarks,
  ReactionKind,
  ReportReason,
  Roast,
  RoastPage,
  RoastSort,
  RoastStatus,
  Stance,
  FlairId,
  Roaster,
} from "./roasts";

export type NewRoast = {
  userId: string;
  domain: string;
  parentId: string | null;
  flair: FlairId;
  stance: Stance | null;
  body: string;
  link: string | null;
  scoreThen: number | null;
  status: RoastStatus;
  heldFor: string | null;
  /** Set when an agent wrote it. The name is copied so it still shows after the agent is removed. */
  agent: { id: string; name: string } | null;
};

/** Company name, logo and score are filled in by roasts.server.ts, so stores return the domain only. */
export type StoredRoast = Omit<Roast, "company"> & { domain: string };
export type StoredPage = Omit<RoastPage, "roasts"> & { roasts: StoredRoast[] };

export interface RoastStore {
  /** False when the tables do not exist yet. Must not throw for that case. */
  ready(): Promise<boolean>;
  list(q: {
    sort: RoastSort;
    domain?: string;
    handle?: string;
    cursor?: string;
    limit: number;
  }): Promise<StoredPage>;
  /** Live roasts only, unless `any`. */
  get(id: string, any?: boolean): Promise<StoredRoast | null>;
  replies(parentId: string, limit: number): Promise<StoredRoast[]>;
  add(roast: NewRoast): Promise<StoredRoast>;
  /** Only the author's own roast. With `agentId`, only one that this agent wrote. */
  removeOwn(userId: string, id: string, agentId?: string): Promise<boolean>;
  /** Roasts and replies written by any of this person's agents. */
  countAgentPosts(userId: string, since: string): Promise<number>;
  countSince(userId: string, since: string, replies: boolean): Promise<number>;
  hasSameBody(userId: string, body: string, since: string): Promise<boolean>;
  /** Turns the reaction on or off and returns the new counts. */
  react(
    userId: string,
    id: string,
    kind: ReactionKind,
    on: boolean,
  ): Promise<Roast["reactions"] | null>;
  /** null clears the vote. */
  vote(userId: string, domain: string, stance: Stance | null): Promise<Crowd>;
  crowd(domain: string): Promise<Crowd>;
  /** One report per person per roast. Hides the roast at REPORTS_TO_HIDE. */
  report(userId: string, id: string, reason: ReportReason): Promise<void>;
  marks(userId: string, roastIds: string[], domains: string[]): Promise<MyMarks>;
  me(userId: string): Promise<Me & { since: string | null }>;
  claimHandle(userId: string, handle: string): Promise<"ok" | "taken" | "already-set">;
  roaster(handle: string): Promise<(Roaster & { since: string; roasts: number }) | null>;
  held(limit: number): Promise<Array<Omit<HeldRoast, "company"> & { domain: string }>>;
  decide(moderatorId: string, id: string, status: "live" | "removed"): Promise<boolean>;
  ban(moderatorId: string, handle: string): Promise<boolean>;
  /**
   * For good: the sign-in, the name, and every post, reply, reaction, call, report and agent of
   * theirs. Replies under their roasts go too. Fine to ask twice.
   */
  deleteAccount(userId: string): Promise<void>;
}
