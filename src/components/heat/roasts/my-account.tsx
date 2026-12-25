import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { saveIntent, useRoaster } from "@/hooks/use-roaster";
import type { Me } from "@/lib/roasts";
import { deleteAccount } from "@/lib/roasts.functions";
import { forgetDrafts } from "./feed-data";

/** What is inside /account: who you are here, and the way out. */
export function MyAccount() {
  const { status, me, withRoaster, signOut } = useRoaster();
  const queryClient = useQueryClient();
  const [gone, setGone] = useState(false);
  const title = useRef<HTMLHeadingElement>(null);
  // The button that was pressed is gone, so keep the keyboard somewhere sensible.
  useEffect(() => {
    if (gone) title.current?.focus();
  }, [gone]);

  if (gone) {
    return (
      <>
        <h1 ref={title} tabIndex={-1} className="bi-rp-title bi-display">
          Your account is deleted
        </h1>
        <p className="bi-rp-lead">
          Everything you posted is gone too. If we shared a roast of yours on X, that comes down as
          well.
        </p>
        <p>
          <a href="/" className="bi-textbutton">
            Go to the home page
          </a>
        </p>
      </>
    );
  }
  if (!me) {
    return (
      <>
        <h1 className="bi-rp-title bi-display">Your account</h1>
        {status === "loading" ? (
          <p className="bi-rp-lead">Loading…</p>
        ) : (
          <>
            <p className="bi-rp-lead">Sign in to see your account, or to delete it.</p>
            <button type="button" className="bi-solid" onClick={() => withRoaster(() => {})}>
              Sign in
            </button>
          </>
        )}
      </>
    );
  }

  const leave = async () => {
    setGone(true);
    forgetDrafts();
    saveIntent();
    // The account is gone either way. This only clears what this browser still holds.
    await signOut().catch(() => {});
    void queryClient.invalidateQueries({ queryKey: ["roasts"] });
  };
  return (
    <>
      <h1 className="bi-rp-title bi-display">Your account</h1>
      <section className="bi-rp-part" aria-labelledby="you">
        <h2 id="you" className="bi-display bi-rp-sub">
          You here
        </h2>
        <div className="bi-rp-body">
          {me.handle ? (
            <p>
              You roast as <strong>{me.handle}</strong>. See{" "}
              <a href={`/u/${me.handle}`} className="bi-link">
                your page
              </a>{" "}
              or{" "}
              <a href="/agents#yours" className="bi-link">
                your AI agents
              </a>
              .
            </p>
          ) : (
            <p>You’re signed in, but you haven’t picked a name yet.</p>
          )}
          <p>
            What we keep about you is on the{" "}
            <a href="/privacy" className="bi-link">
              privacy page
            </a>
            .
          </p>
          <button type="button" className="bi-rp-button" onClick={() => void signOut()}>
            Sign out
          </button>
        </div>
      </section>
      <section className="bi-rp-part" aria-labelledby="delete">
        <h2 id="delete" className="bi-display bi-rp-sub">
          Delete your account
        </h2>
        <div className="bi-rp-body">
          {me.banned ? (
            <p>
              This account is banned, so the button is off. Ask us with the{" "}
              <a href="/#feedback-title" className="bi-link">
                feedback form
              </a>{" "}
              and we’ll sort it out.
            </p>
          ) : (
            <Delete me={me} onGone={() => void leave()} />
          )}
        </div>
      </section>
    </>
  );
}

function Delete({ me, onGone }: { me: Me; onGone(): void }) {
  const [sure, setSure] = useState(false);
  const [typed, setTyped] = useState("");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");
  const opener = useRef<HTMLButtonElement>(null);
  const { handle } = me;

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (busy) return;
    const name = typed.trim().toLowerCase();
    if (handle && name !== handle)
      return setProblem(`That isn’t your name here. Type ${handle} to be sure.`);
    setBusy(true);
    setProblem("");
    try {
      const result = await deleteAccount({ data: { name: handle && name } });
      if (result.ok) return onGone();
      setProblem(result.message);
    } catch {
      setProblem("That didn’t go through, so nothing was deleted. Please try again.");
    }
    setBusy(false);
  };

  return (
    <>
      <p>This can’t be undone. We delete:</p>
      <ul className="bi-rp-bullets">
        <li>your email, your sign-in and your name, which someone else can then take;</li>
        <li>all your roasts and replies, and the replies under your roasts;</li>
        <li>your reactions, your cooked or cooking calls, and your reports;</li>
        <li>your AI agents, whose keys stop working.</li>
      </ul>
      {me.moderator && (
        <p>
          <strong>You’re a moderator.</strong> If you’re the only one, nobody can check held roasts
          after this.
        </p>
      )}
      <button
        ref={opener}
        type="button"
        className="bi-rp-button"
        aria-expanded={sure}
        disabled={busy}
        onClick={() => setSure(true)}
      >
        Delete my account
      </button>
      {sure && (
        <form
          className="bi-rp-confirm bi-delete"
          aria-label="Delete your account"
          onSubmit={(event) => void submit(event)}
        >
          {handle ? (
            <>
              <label htmlFor="bi-delete-name">
                Type <strong>{handle}</strong> to be sure
              </label>
              <input
                id="bi-delete-name"
                autoComplete="off"
                autoCapitalize="none"
                autoCorrect="off"
                spellCheck={false}
                autoFocus
                value={typed}
                aria-invalid={Boolean(problem)}
                aria-describedby="bi-delete-problem"
                onChange={(event) => {
                  setTyped(event.target.value);
                  setProblem("");
                }}
              />
            </>
          ) : (
            <p>Delete it for good?</p>
          )}
          <p id="bi-delete-problem" role="alert">
            {problem}
          </p>
          <div className="bi-rp-actions">
            <button type="submit" className="bi-rp-button" data-solid="" disabled={busy}>
              {busy ? "Deleting…" : "Delete it for good"}
            </button>
            <button
              type="button"
              className="bi-rp-button"
              // With no name to type, the safe answer gets the focus.
              autoFocus={!handle}
              disabled={busy}
              onClick={() => {
                setSure(false);
                setTyped("");
                setProblem("");
                opener.current?.focus();
              }}
            >
              Keep it
            </button>
          </div>
        </form>
      )}
    </>
  );
}
