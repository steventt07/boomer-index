// The site's X account: what a moderator sees and picks, and the scheduled run that sends it.
// Never log what a post says or who wrote it.
import type { XConnection, XDesk, XPost } from "./roast-x";
import {
  connectionOf,
  disconnect,
  finishSignIn,
  getAccess,
  startSignIn,
  type Access,
} from "./roast-x-account.server";
import { openRoastStore, openXStore } from "./roast-stores.server";
import {
  grillPost,
  minGapMinutes,
  nextDue,
  postingDay,
  postsPerDay,
  roastPost,
} from "./roast-x-text";
import type { XStore } from "./roast-x.store";
import type { Done, Roast } from "./roasts";
import { readGrill, readRoast } from "./roasts.server";
import type { RoastStore } from "./roasts.store";
import { createXPost, deleteXPost } from "./x-client.server";

const MAX_POSTS = 50;
const MAX_PICKS = 6;
/** Some of the best can't go out, because of an @ or a link, so look at more than we show. */
const PICKS_READ = 15;
const MAX_TAKEDOWNS = 5;
/** Look at more than we take, so a few that X won't delete can't block the rest. */
const TAKEDOWNS_READ = 50;
/** Longer than a run can wait for X. After this a post that is still "sending" is stuck. */
const STUCK_AFTER_MS = 60_000;

const no = (message: string) => ({ ok: false, message }) as const;
const CLOSED = no("Roasts aren’t open yet.");
const BROKEN = no("Something went wrong on our side. Try again in a minute.");
const GONE = no("That roast is gone.");

const pace = () => postsPerDay(process.env["X_POSTS_PER_DAY"]);

/** Looks the person up again on every call. */
async function asModerator<R>(
  userId: string,
  act: (store: XStore, roasts: RoastStore) => Promise<R>,
): Promise<R | ReturnType<typeof no>> {
  try {
    const [roasts, store] = await Promise.all([openRoastStore(), openXStore()]);
    if (!roasts || !store) return CLOSED;
    const me = await roasts.me(userId);
    if (!me.moderator || me.banned) return no("Only moderators can do that.");
    return await act(store, roasts);
  } catch {
    console.error("X desk action failed.");
    return BROKEN;
  }
}

/** We never heard back, so it is never sent again. Someone has to look. */
function explain(post: XPost, now: number): XPost {
  const since = now - Date.parse(post.sentAt ?? post.createdAt);
  return post.status === "sending" && !post.problem && since > STUCK_AFTER_MS
    ? {
        ...post,
        problem: "X never answered. It may be up already, so look at the account on X.",
      }
    : post;
}

/** With "keys" we are still signed in, and it may work again once the secrets are fixed. */
const canSend = (connection: XConnection) => connection === "on" || connection === "keys";

async function readPicks(store: XStore): Promise<Roast[]> {
  const best = await store.picks(PICKS_READ);
  const read = await Promise.all(best.map(({ id }) => readRoast(id)));
  return read
    .flatMap((found) => (found.enabled && found.roast ? [found.roast] : []))
    .filter((roast) => roastPost(roast).ok)
    .slice(0, MAX_PICKS);
}

export async function readDesk(userId: string): Promise<Done<{ desk: XDesk }>> {
  return asModerator(userId, async (store) => {
    const now = new Date();
    const perDay = pace();
    const account = await store.account();
    const connection = connectionOf(account);
    const [posts, last, picks] = await Promise.all([
      store.posts(MAX_POSTS),
      store.lastSentAt(),
      canSend(connection) ? readPicks(store) : [],
    ]);
    const next = connection === "on" ? nextDue(perDay, last, now) : null;
    return {
      ok: true,
      desk: {
        connection,
        account: account?.name ?? null,
        perDay,
        nextAt: next?.toISOString() ?? null,
        posts: posts.map((post) => explain(post, now.getTime())),
        picks,
      },
    };
  });
}

export async function queueRoast(userId: string, id: string): Promise<Done> {
  return asModerator(userId, async (store, roasts) => {
    if (!canSend(connectionOf(await store.account()))) return no("X isn’t connected.");
    const found = await readRoast(id);
    if (!found.enabled) return BROKEN;
    // That read may be a few seconds old. Never save the words of a roast that was just deleted.
    if (!found.roast || !(await roasts.get(id))) return GONE;
    const post = roastPost(found.roast);
    if (!post.ok) return post;
    const added = await store.queue({
      roastId: id,
      dayKey: null,
      text: post.text,
      moderatorId: userId,
    });
    return added ? { ok: true } : no("That one was already picked once.");
  });
}

export async function unqueue(userId: string, id: string): Promise<Done> {
  return asModerator(userId, async (store) =>
    (await store.unqueue(id)) ? { ok: true } : no("Too late, that one is no longer waiting."),
  );
}

/** Only what X clearly refused. A post it never answered may be up already. */
export async function retry(userId: string, id: string): Promise<Done> {
  return asModerator(userId, async (store) => {
    const post = (await store.posts(MAX_POSTS)).find((p) => p.id === id);
    if (post && !post.roastId && postingDay(new Date(post.createdAt)) !== postingDay(new Date())) {
      return no("That one was only for its own day.");
    }
    return (await store.retry(id)) ? { ok: true } : no("That one can’t be tried again.");
  });
}

export async function connectX(userId: string): Promise<Done<{ url: string | null }>> {
  return asModerator(userId, (store) => startSignIn(store, userId));
}

export async function finishConnectX(
  userId: string,
  answer: { state: string; code: string },
): Promise<Done<{ account: string | null }>> {
  return asModerator(userId, (store) => finishSignIn(store, userId, answer));
}

/** `confirmed` is false when X did not say that our access is over. */
export async function disconnectX(userId: string): Promise<Done<{ confirmed: boolean }>> {
  return asModerator(userId, disconnect);
}

/** The site's own post, once a day, and only when nobody picked anything. */
async function queueOwnPost(store: XStore, now: Date): Promise<void> {
  const posts = await store.posts(MAX_POSTS);
  const day = postingDay(now);
  const waiting = posts.some((post) => post.status === "queued");
  const done = posts.some((p) => !p.roastId && postingDay(new Date(p.createdAt)) === day);
  if (waiting || done) return;
  const grill = await readGrill();
  const text = grill.enabled && grill.today ? grillPost(grill.today.company) : null;
  // X refuses the same words twice.
  if (!text || posts.some((post) => post.text === text)) return;
  await store.queue({ roastId: null, dayKey: day, text, moderatorId: null });
}

async function takeDown(
  store: XStore,
  access: Access,
  down: Awaited<ReturnType<XStore["toTakeDown"]>>,
): Promise<{ takenDown: number; signedOut: boolean }> {
  let takenDown = 0;
  try {
    for (const { id, xId } of down) {
      const result = await deleteXPost(access.token, xId);
      if (result === "signed-out") {
        await access.refused();
        return { takenDown, signedOut: true };
      }
      if (result !== "gone") continue;
      await store.markGone(id);
      takenDown++;
    }
  } catch {
    // The next run tries again. It must not stop today's post.
    console.error("Taking posts down from X failed.");
  }
  return { takenDown, signedOut: false };
}

async function sendOne(store: XStore, access: Access, now: Date): Promise<number> {
  // Without its own post the run can still send what people picked.
  await queueOwnPost(store, now).catch(() => console.error("The site's own X post was not made."));
  const post = await store.takeNext(minGapMinutes(pace()));
  if (!post) return 0;
  // From here on it is marked "sending". It is sent again only if X clearly said no.
  const result = await createXPost(access.token, post.text);
  if (result.state === "unknown") return 0;
  if (result.state === "signed-out") {
    // Not the post's fault, and nothing was posted, so it goes back in line.
    await store.finish(post.id, { problem: "X signed us out before this one went." });
    await store.retry(post.id);
    await access.refused();
    return 0;
  }
  await store.finish(
    post.id,
    result.state === "ok" ? { xId: result.xId } : { problem: result.problem },
  );
  return result.state === "ok" ? 1 : 0;
}

function anyFew<T>(all: T[], count: number): T[] {
  const left = [...all];
  const few: T[] = [];
  while (left.length && few.length < count) {
    few.push(...left.splice(Math.floor(Math.random() * left.length), 1));
  }
  return few;
}

/** One run of the schedule: take down what should go, then send at most one post. */
export async function runXSchedule(): Promise<{ sent: number; takenDown: number }> {
  const nothing = { sent: 0, takenDown: 0 };
  const store = await openXStore();
  if (!store || !canSend(connectionOf(await store.account()))) return nothing;
  const now = new Date();
  const [down, last] = await Promise.all([
    store.toTakeDown(TAKEDOWNS_READ).catch(() => []),
    store.lastSentAt(),
  ]);
  const next = nextDue(pace(), last, now);
  const due = next !== null && next <= now;
  if (!down.length && !due) return nothing;
  // Before any post is taken, so trouble with the sign-in never uses one up.
  const access = await getAccess(store);
  if (!access) return nothing;
  const { takenDown, signedOut } = await takeDown(store, access, anyFew(down, MAX_TAKEDOWNS));
  return { sent: due && !signedOut ? await sendOne(store, access, now) : 0, takenDown };
}
