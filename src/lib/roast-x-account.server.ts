// The site's X account: connecting it, disconnecting it, and keeping its access token fresh.
// Tokens are encrypted before they are stored, and never leave the server or reach a log.
import type { XConnection } from "./roast-x";
import { randomToken, seal, sha256, toBase64Url, unseal } from "./roast-x-seal.server";
import type { XAccount, XStore, XTokens } from "./roast-x.store";
import { ROASTS_DEV } from "./roasts.auth";
import type { Done } from "./roasts";
import {
  authorizeUrl,
  readAccountName,
  renewTokens,
  revokeToken,
  swapCode,
  xSecrets,
  type PlainTokens,
  type XSecrets,
} from "./x-client.server";

const MINUTE = 60_000;
const SIGN_IN_MINUTES = 10;
/** A token must outlive the run that uses it. */
const FRESH_FOR = 5 * MINUTE;
/** Longer than X gets to answer plus our own saving, so a lease only runs out when a run died. */
const LEASE_SECONDS = 60;

const no = (message: string) => ({ ok: false, message }) as const;
const NO_SECRETS = no("X_CLIENT_ID and X_CLIENT_SECRET are missing from Lovable’s Secrets.");

const hex = (data: Uint8Array) => Array.from(data, (b) => b.toString(16).padStart(2, "0")).join("");

async function sealTokens(tokens: PlainTokens, { secret }: XSecrets): Promise<XTokens> {
  const [access, refresh] = await Promise.all([
    seal(tokens.access, "access", secret),
    seal(tokens.refresh, "refresh", secret),
  ]);
  return { access, refresh, expiresAt: tokens.expiresAt };
}

export function connectionOf(account: XAccount | null): XConnection {
  if (!xSecrets()) return "no-secrets";
  return account ? (account.trouble ?? "on") : "off";
}

// ---------- Connecting ----------

/** Where to send the moderator. Null when there is nowhere to go, because a dev server pretends. */
export async function startSignIn(
  store: XStore,
  userId: string,
): Promise<Done<{ url: string | null }>> {
  const secrets = xSecrets();
  if (!secrets) return NO_SECRETS;
  if (ROASTS_DEV) {
    const done = await connect(store, secrets, "pretend", "pretend");
    return done.ok ? { ok: true, url: null } : done;
  }
  const [state, verifier] = [randomToken(), randomToken()];
  await store.startSignIn({
    userId,
    stateHash: hex(await sha256(state)),
    verifier: await seal(verifier, "verifier", secrets.secret),
    expiresAt: new Date(Date.now() + SIGN_IN_MINUTES * MINUTE).toISOString(),
  });
  return {
    ok: true,
    url: authorizeUrl(secrets.id, state, toBase64Url(await sha256(verifier))),
  };
}

export async function finishSignIn(
  store: XStore,
  userId: string,
  answer: { state: string; code: string },
): Promise<Done<{ account: string | null }>> {
  const secrets = xSecrets();
  if (!secrets) return NO_SECRETS;
  // Gone after this line, whatever X says next.
  const sealed = await store.takeSignIn(userId, hex(await sha256(answer.state)));
  const verifier = sealed && (await unseal(sealed, "verifier", secrets.secret));
  if (!verifier) {
    return no("That sign-in is too old, was used before or was not yours. Connect X again.");
  }
  return connect(store, secrets, answer.code, verifier);
}

async function connect(
  store: XStore,
  secrets: XSecrets,
  code: string,
  verifier: string,
): Promise<Done<{ account: string | null }>> {
  const swapped = await swapCode(secrets, code, verifier);
  if (swapped.state === "keys") {
    return no(
      "X did not accept X_CLIENT_ID and X_CLIENT_SECRET. Check them in Lovable’s Secrets, publish, then connect X again.",
    );
  }
  if (swapped.state === "refused") return no("X took too long or said no. Connect X again.");
  if (swapped.state === "unknown") return no("X did not answer properly. Connect X again.");
  const { tokens } = swapped;
  const account = await readAccountName(tokens.access);
  await store.saveAccount({ ...(await sealTokens(tokens, secrets)), name: account });
  return { ok: true, account };
}

export async function disconnect(store: XStore): Promise<Done<{ confirmed: boolean }>> {
  // Ours goes first, so nothing can be posted while we wait for X.
  const old = await store.deleteAccount();
  const secrets = xSecrets();
  if (!old || !secrets) return { ok: true, confirmed: old === null };
  const revoked = await Promise.all(
    (["refresh", "access"] as const).map(async (field) => {
      const token = await unseal(old[field], field, secrets.secret);
      return token !== null && (await revokeToken(secrets, token));
    }),
  );
  return { ok: true, confirmed: revoked.every(Boolean) };
}

// ---------- A working access token ----------

export type Access = {
  token: string;
  /** Call this when X refuses the token before its time. The next run then renews it. */
  refused(): Promise<void>;
};

async function usable(
  store: XStore,
  account: XAccount,
  { secret }: XSecrets,
): Promise<Access | null> {
  if (Date.parse(account.expiresAt) < Date.now() + FRESH_FOR) return null;
  const token = await unseal(account.access, "access", secret);
  return token === null ? null : { token, refused: () => store.expireAccess(account.access) };
}

/** Null when there is none right now. The next run asks again, unless a moderator has to help. */
export async function getAccess(store: XStore): Promise<Access | null> {
  const secrets = xSecrets();
  if (!secrets) return null;
  const account = await store.account();
  if (!account || account.trouble === "again") return null;
  const ready = await usable(store, account, secrets);
  if (ready) return ready;

  const leaseId = crypto.randomUUID();
  const mine = await store.leaseAccount(leaseId, LEASE_SECONDS);
  if (!mine) return null; // Another run is renewing it.
  // It may have been renewed between our look and our lease.
  const renewed = await usable(store, mine, secrets);
  if (renewed) {
    await store.endLease(leaseId);
    return renewed;
  }
  const refresh = await unseal(mine.refresh, "refresh", secrets.secret);
  // Unreadable: the client secret was changed, or the row was.
  const answer =
    refresh === null ? { state: "refused" as const } : await renewTokens(secrets, refresh);
  if (answer.state !== "ok") {
    const trouble = { refused: "again", keys: "keys", unknown: undefined } as const;
    await store.endLease(leaseId, trouble[answer.state]);
    return null;
  }
  // X has already dropped the old pair, so the new one is saved before anything uses it.
  const sealed = await sealTokens(answer.tokens, secrets);
  if (!(await saveTokens(store, leaseId, sealed))) {
    // Disconnected while we were asking: nobody will use these. If it was connected anew, leave
    // them alone, because revoking could end the new sign-in too.
    if (!(await store.account())) await revokeToken(secrets, answer.tokens.refresh);
    return null;
  }
  return usable(store, { ...mine, ...sealed }, secrets);
}

/** Losing the new pair would sign us out, so one hiccup of the database gets a second try. */
async function saveTokens(store: XStore, leaseId: string, tokens: XTokens): Promise<boolean> {
  try {
    return await store.saveTokens(leaseId, tokens);
  } catch {
    return store.saveTokens(leaseId, tokens);
  }
}
