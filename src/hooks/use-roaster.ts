// Who is signed in, and how to ask someone to sign in before they do something.
// The state lives in RoasterProvider (components/heat/roasts/account.tsx).
import { createContext, useContext } from "react";
import type { Me, ReactionKind, ReportReason, Stance } from "@/lib/roasts";

/**
 * What someone was about to do, in a form that survives leaving the page for Google. It is replayed
 * once they are back. Unsent roasts are not here: the composer keeps those and opens them again.
 */
export type RoasterIntent =
  | { kind: "react"; id: string; reaction: ReactionKind; on: boolean }
  | { kind: "vote"; domain: string; stance: Stance | null }
  | { kind: "report"; id: string; reason: ReportReason };

export type RoasterState = {
  status: "loading" | "signed-out" | "needs-handle" | "ready";
  me: Me | null;
  /**
   * Runs `action` now if ready; otherwise opens sign-in or the name picker, then runs it.
   * A function cannot survive the trip to Google, so pass `intent` too for anything worth finishing.
   */
  withRoaster(action: () => void, intent?: RoasterIntent): void;
  signOut(): Promise<void>;
};

/** `enabled` is false until we know that roasts are open. */
export const RoasterContext = createContext<RoasterState & { enabled: boolean }>({
  enabled: false,
  status: "loading",
  me: null,
  withRoaster: () => {},
  signOut: async () => {},
});

export const useRoaster = (): RoasterState => useContext(RoasterContext);

const INTENT_KEY = "roaster-intent";
/** An email link works for an hour. After that, finishing the job would only be a surprise. */
const INTENT_MAX_AGE = 60 * 60_000;

/** Keeps one intent at a time. With none, forgets the last one. */
export function saveIntent(intent?: RoasterIntent) {
  try {
    if (intent) sessionStorage.setItem(INTENT_KEY, JSON.stringify({ at: Date.now(), intent }));
    else sessionStorage.removeItem(INTENT_KEY);
  } catch {
    // Storage is blocked or full. Signing in still works, they just have to press the button again.
  }
}

/** Reads the intent and forgets it, so it can never run twice. */
export function takeIntent(): RoasterIntent | null {
  try {
    const raw = sessionStorage.getItem(INTENT_KEY);
    sessionStorage.removeItem(INTENT_KEY);
    const saved = raw ? (JSON.parse(raw) as { at: number; intent: RoasterIntent }) : null;
    return saved && Date.now() - saved.at < INTENT_MAX_AGE ? saved.intent : null;
  } catch {
    return null;
  }
}

/** The sign-in client, loaded on first use. */
export const loadAuth = async () => (await import("@/integrations/supabase/client")).supabase.auth;

/** Whether it is worth loading the sign-in client to look for a session. */
export function mayBeSignedIn(): boolean {
  // Inside the Lovable editor the session is kept by the editor, not by this page.
  if (window.parent !== window) return true;
  try {
    return Object.keys(localStorage).some((key) => /^sb-.+-auth-token$/.test(key));
  } catch {
    return false;
  }
}

/** Reads a sign-in answer from the address: null when there is none, else what went wrong, if anything. */
export function readAuthReturn(href: string): { problem: string | null } | null {
  const url = new URL(href);
  const hash = new URLSearchParams(url.hash.slice(1));
  if (hash.has("access_token")) return { problem: null };
  const from = [hash, url.searchParams].find(
    (p) => p.has("error") && (p.has("error_code") || p.has("error_description")),
  );
  if (!from) return null;
  if (from.get("error_code") === "otp_expired") {
    return { problem: "That link has expired or was already used. Get a new one below." };
  }
  if (from.get("error") === "access_denied") {
    return { problem: "Sign-in was cancelled. You can try again below." };
  }
  return { problem: "Sign-in didn’t work. Please try again." };
}

/** The same address without a sign-in answer in it. */
export function withoutAuthReturn(href: string): string {
  const url = new URL(href);
  for (const key of ["error", "error_code", "error_description"]) url.searchParams.delete(key);
  const hash = new URLSearchParams(url.hash.slice(1));
  if (hash.has("error") || hash.has("access_token")) url.hash = "";
  return url.href;
}
