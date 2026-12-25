import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  lazy,
  Suspense,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ComponentType,
  type ReactNode,
} from "react";
import {
  loadAuth,
  mayBeSignedIn,
  readAuthReturn,
  RoasterContext,
  saveIntent,
  takeIntent,
  withoutAuthReturn,
  type RoasterIntent,
  type RoasterState,
} from "@/hooks/use-roaster";
import { rankFor } from "@/lib/roasts";
import { DEV_USER_ID, ROASTS_DEV } from "@/lib/roasts.auth";
import {
  getMe,
  getRoaster,
  reactToRoast,
  reportRoast,
  voteOnCompany,
} from "@/lib/roasts.functions";
import type { AccountDialogProps } from "./account-dialog";

// If it can't be fetched, say so. Without this the whole page would go down with it.
const NotLoaded = ({ open }: AccountDialogProps) =>
  open && (
    <p role="alert" className="bi-notice">
      Sign-in didn’t load. Reload the page and try again.
    </p>
  );
const AccountDialog = lazy<ComponentType<AccountDialogProps>>(() =>
  import("./account-dialog").catch(() => ({ default: NotLoaded })),
);

/** Does what someone was about to do before they left to sign in, and says how it went. */
async function finish(intent: RoasterIntent): Promise<string> {
  try {
    if (intent.kind === "react") {
      const { id, reaction, on } = intent;
      const done = await reactToRoast({ data: { id, kind: reaction, on } });
      return done.ok ? "You’re in, and your reaction counted." : done.message;
    }
    if (intent.kind === "vote") {
      const done = await voteOnCompany({ data: { domain: intent.domain, stance: intent.stance } });
      return done.ok ? "You’re in, and your call counted." : done.message;
    }
    const done = await reportRoast({ data: { id: intent.id, reason: intent.reason } });
    return done.ok ? "Thanks. Your report was sent." : done.message;
  } catch {
    return "You’re signed in, but that didn’t go through. Please try again.";
  }
}

/** Holds who is signed in and owns the sign-in and name dialogs. Goes once around the whole site. */
export function RoasterProvider({ children }: { children: ReactNode }) {
  const queryClient = useQueryClient();
  /** undefined while we find out, null when signed out. */
  const [userId, setUserId] = useState<string | null>();
  const [open, setOpen] = useState(false);
  /** Counts openings, so the dialog never comes back halfway through the last one. */
  const [round, setRound] = useState(0);
  const [problem, setProblem] = useState<string | null>(null);
  const [notice, setNotice] = useState("");
  const wanted = useRef<(() => void) | null>(null);
  const opener = useRef<Element | null>(null);
  const stopListening = useRef<(() => void) | null>(null);

  const listen = useCallback(async () => {
    if (stopListening.current) return;
    let stopped = false;
    stopListening.current = () => (stopped = true);
    try {
      const auth = await loadAuth();
      if (stopped) return;
      // Fires once straight away with what is stored, then on every change, other tabs included.
      const { data } = auth.onAuthStateChange((_event, session) =>
        setUserId(session?.user.id ?? null),
      );
      stopListening.current = () => data.subscription.unsubscribe();
    } catch {
      stopListening.current = null;
      setUserId(null);
    }
  }, []);

  useEffect(() => {
    if (ROASTS_DEV) return setUserId(DEV_USER_ID);
    const answer = readAuthReturn(window.location.href);
    if (answer) {
      setProblem(answer.problem);
      setOpen(true);
      if (answer.problem) {
        window.history.replaceState(
          window.history.state,
          "",
          withoutAuthReturn(window.location.href),
        );
      }
    }
    if (answer || mayBeSignedIn()) {
      void listen();
    } else {
      // They came back without signing in, so they changed their mind.
      saveIntent();
      setUserId(null);
    }
    return () => {
      stopListening.current?.();
      stopListening.current = null;
    };
  }, [listen]);

  const meKey = useMemo(() => ["roaster", "me", userId], [userId]);
  const meQuery = useQuery({
    queryKey: meKey,
    queryFn: () => getMe(),
    enabled: typeof userId === "string",
    staleTime: 5 * 60_000,
    // The name may have been picked in the tab that the email link opened.
    refetchOnWindowFocus: ({ state }) =>
      state.data?.enabled && !state.data.me.handle ? "always" : false,
  });
  // getMe only answers people who are signed in. Everyone else asks for a page nobody can have.
  const openQuery = useQuery({
    queryKey: ["roaster", "open"],
    queryFn: () => getRoaster({ data: { handle: "___" } }),
    enabled: userId === null || meQuery.isError,
    staleTime: Infinity,
  });
  const enabled = meQuery.data?.enabled ?? openQuery.data?.enabled ?? false;
  const me = (userId && meQuery.data?.enabled && meQuery.data.me) || null;
  const status: RoasterState["status"] = me
    ? me.handle
      ? "ready"
      : "needs-handle"
    : userId === undefined || (userId && meQuery.isPending) || openQuery.isPending
      ? "loading"
      : "signed-out";

  const { isError: meFailed, refetch: retryMe } = meQuery;
  const withRoaster = useCallback<RoasterState["withRoaster"]>(
    (action, intent) => {
      if (status === "ready") return action();
      wanted.current = action;
      saveIntent(intent);
      opener.current = document.activeElement;
      if (status === "loading") return;
      if (ROASTS_DEV && !me) return setUserId(DEV_USER_ID);
      setProblem(meFailed ? "We couldn’t load your account. Please sign in again." : null);
      if (meFailed) void retryMe();
      setRound((n) => n + 1);
      setOpen(true);
    },
    [status, me, meFailed, retryMe],
  );
  const signOut = useCallback(async () => {
    if (!ROASTS_DEV) await (await loadAuth()).signOut({ scope: "local" });
    setUserId(null);
    queryClient.removeQueries({ queryKey: ["roaster", "me"] });
  }, [queryClient]);

  // Once we know who they are: carry on with what they wanted, or ask for what is missing.
  useEffect(() => {
    if (status === "loading") return;
    if (status !== "ready" || !enabled) {
      if (enabled && wanted.current) setOpen(true);
      return;
    }
    const action = wanted.current;
    const intent = takeIntent();
    wanted.current = null;
    setOpen(false);
    setProblem(null);
    if (action) return action();
    if (!intent) return;
    void finish(intent).then((result) => {
      setNotice(result);
      void queryClient.invalidateQueries({
        predicate: ({ queryKey }) => /roast|crowd|grill/.test(String(queryKey[0])),
      });
    });
  }, [status, enabled, queryClient]);

  const asking = open && enabled && status !== "ready";
  // Stays once it has been there, so it can hand the focus back when it closes.
  const asked = useRef(false);
  if (asking) asked.current = true;
  // Hear about a sign-in that happens in another tab, which is where email links open.
  useEffect(() => {
    if (asking && !ROASTS_DEV) void listen();
  }, [asking, listen]);

  const cancel = () => {
    wanted.current = null;
    saveIntent();
    setProblem(null);
    setOpen(false);
  };
  const returnFocus = (event: Event) => {
    event.preventDefault();
    // Someone back from Google goes on with their letter. Otherwise "Sign in" may be gone, and the
    // account menu took its place.
    const back = opener.current?.isConnected
      ? opener.current
      : (document.querySelector(".bi-composer[data-back] textarea") ??
        document.querySelector(".bi-account :is(summary, button), button.bi-account"));
    if (back instanceof HTMLElement) back.focus();
  };

  const value = useMemo(
    () => ({ enabled, status, me, withRoaster, signOut }),
    [enabled, status, me, withRoaster, signOut],
  );
  return (
    <RoasterContext.Provider value={value}>
      {children}
      {asked.current && (
        <Suspense fallback={null}>
          <AccountDialog
            open={asking}
            step={
              status === "signed-out"
                ? "sign-in"
                : status === "needs-handle"
                  ? "name"
                  : status === "loading"
                    ? "waiting"
                    : null
            }
            round={round}
            problem={problem}
            onCancel={cancel}
            onReturnFocus={returnFocus}
            onNamed={(handle) =>
              me && queryClient.setQueryData(meKey, { enabled: true, me: { ...me, handle } })
            }
            onNameRefused={() => void queryClient.invalidateQueries({ queryKey: meKey })}
          />
        </Suspense>
      )}
      <div aria-live="polite">
        {notice && (
          <div className="bi-notice">
            <p>{notice}</p>
            <button type="button" className="bi-textbutton" onClick={() => setNotice("")}>
              Close
            </button>
          </div>
        )}
      </div>
    </RoasterContext.Provider>
  );
}

/** For the site header: "Sign in", or your name with a small menu. Nothing until roasts are open. */
export function AccountButton() {
  const { enabled, status, me, withRoaster, signOut } = useContext(RoasterContext);
  if (!enabled || status === "loading") return null;
  if (status !== "ready" || !me) {
    return (
      <button
        type="button"
        className="bi-textbutton bi-account"
        onClick={() => withRoaster(() => {})}
      >
        {me ? "Pick a name" : "Sign in"}
      </button>
    );
  }
  return (
    <details
      className="bi-menu bi-account"
      onKeyDown={(event) => {
        if (event.key !== "Escape" || !event.currentTarget.open) return;
        event.currentTarget.open = false;
        event.currentTarget.querySelector("summary")?.focus();
      }}
      onBlur={(event) => {
        if (event.relatedTarget && !event.currentTarget.contains(event.relatedTarget)) {
          event.currentTarget.open = false;
        }
      }}
    >
      <summary className="bi-textbutton">
        <span className="bi-wide-only">{me.handle}</span>
        <span className="bi-phone-only">You</span>
      </summary>
      <ul>
        <li className="bi-account-who">
          <strong>{me.handle}</strong>
          {rankFor(me.burns)}, {me.burns.toLocaleString("en-US")}{" "}
          {me.burns === 1 ? "burn" : "burns"}
        </li>
        <li>
          <a href={`/u/${me.handle}`}>Your page</a>
        </li>
        <li>
          <a href="/account">Your account</a>
        </li>
        {me.moderator && (
          <li>
            <a href="/mod">Moderator page</a>
          </li>
        )}
        <li>
          <button type="button" onClick={() => void signOut()}>
            Sign out
          </button>
        </li>
      </ul>
    </details>
  );
}
