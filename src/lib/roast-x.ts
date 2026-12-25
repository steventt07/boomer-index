// Posting roasts to the site's own X account. Pure types and constants, no I/O.

/** Posts a day when X_POSTS_PER_DAY is not set. X charges 20 US cents for each post with a link. */
export const X_POSTS_PER_DAY = 3;
export const X_POSTS_PER_DAY_MAX = 12;

/**
 * queued: waiting for its turn. sending: handed to X, answer not in yet (never retried, so nothing
 * goes out twice). sent: on X. failed: X said no. gone: taken down again, or skipped.
 */
export type XPostStatus = "queued" | "sending" | "sent" | "failed" | "gone";
export type XPost = {
  id: string;
  /** Null for the site's own daily post. */
  roastId: string | null;
  /** Empty once the roast is deleted or the post is taken down. */
  text: string;
  status: XPostStatus;
  /** The post's id on X. */
  xId: string | null;
  problem: string | null;
  createdAt: string;
  sentAt: string | null;
};

/** "again": a moderator has to connect once more. "keys": X refused our client id or secret. */
export type XTrouble = "again" | "keys";
/**
 * no-secrets: X_CLIENT_ID or X_CLIENT_SECRET is missing. off: nobody has connected the account.
 * on: posts go out. The rest is XTrouble. Posts can only be sent while it is "on" or "keys".
 */
export type XConnection = "no-secrets" | "off" | "on" | XTrouble;

/** What a moderator sees: is it on, how often, what is waiting, and what would do well. */
export type XDesk = {
  connection: XConnection;
  /** The account's name on X, without the @. Null when not connected, or when X did not say. */
  account: string | null;
  perDay: number;
  nextAt: string | null;
  posts: XPost[];
  picks: import("./roasts").Roast[];
};
