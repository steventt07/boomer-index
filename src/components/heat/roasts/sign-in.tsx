import { useEffect, useState, type FormEvent } from "react";
import { DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { loadAuth, withoutAuthReturn } from "@/hooks/use-roaster";
import { MIN_AGE } from "@/lib/legal-age";

const BROKEN = "Sign-in isn’t working right now. Please try again in a bit.";

/** Our words for what can go wrong. The raw message could repeat the address, so it is never shown. */
function explain(error: { code?: string | undefined; status?: number | undefined }): string {
  if (error.code === "email_address_invalid" || error.code === "validation_failed") {
    return "That email address doesn’t look right.";
  }
  if (error.status === 429) return "Too many tries. Wait a minute, then try again.";
  return BROKEN;
}

/** What is inside the sign-in dialog: Google, or a link by email. No passwords. */
export function SignIn({ problem }: { problem: string | null }) {
  const [email, setEmail] = useState("");
  const [busy, setBusy] = useState<"google" | "email" | null>(null);
  const [sent, setSent] = useState(false);
  const [error, setError] = useState(problem);

  // Pressing Back on Google's page can bring this one back exactly as it was left.
  useEffect(() => {
    const wake = (event: PageTransitionEvent) => event.persisted && setBusy(null);
    window.addEventListener("pageshow", wake);
    return () => window.removeEventListener("pageshow", wake);
  }, []);

  const start = async (how: "google" | "email") => {
    setBusy(how);
    setError(null);
    const back = withoutAuthReturn(window.location.href);
    try {
      const auth = await loadAuth();
      const { error: failed } =
        how === "google"
          ? await auth.signInWithOAuth({ provider: "google", options: { redirectTo: back } })
          : await auth.signInWithOtp({ email: email.trim(), options: { emailRedirectTo: back } });
      if (failed) setError(explain(failed));
      else if (how === "email") setSent(true);
      // Google takes over the page from here, so its button stays busy.
      if (failed || how === "email") setBusy(null);
    } catch {
      setError(BROKEN);
      setBusy(null);
    }
  };
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!busy) void start("email");
  };

  if (sent) {
    return (
      <div role="status">
        <DialogTitle className="bi-display">Check your email</DialogTitle>
        <DialogDescription>
          Open the link we sent and you’re in. It can take a minute, and it may land in spam.
        </DialogDescription>
        <button type="button" className="bi-textbutton" onClick={() => setSent(false)}>
          Didn’t get it? Try again
        </button>
      </div>
    );
  }
  return (
    <>
      <DialogTitle className="bi-display">Sign in to roast</DialogTitle>
      <DialogDescription>
        You’ll post under a made-up name. We never show your email.
      </DialogDescription>
      {error && (
        <p role="alert" className="bi-dialog-problem">
          {error}
        </p>
      )}
      <button
        type="button"
        className="bi-solid"
        disabled={busy !== null}
        onClick={() => void start("google")}
      >
        {busy === "google" ? "Opening Google…" : "Continue with Google"}
      </button>
      <form onSubmit={submit}>
        <label htmlFor="bi-email">Or get a sign-in link by email</label>
        <div className="bi-dialog-row">
          <input
            id="bi-email"
            type="email"
            name="email"
            autoComplete="email"
            placeholder="you@example.com"
            required
            value={email}
            onChange={(event) => setEmail(event.target.value)}
          />
          <button type="submit" disabled={busy !== null}>
            {busy === "email" ? "Sending…" : "Send link"}
          </button>
        </div>
      </form>
      <p className="bi-dialog-small">
        Signing in means you’re {MIN_AGE} or older, you agree to the{" "}
        <a href="/terms" target="_blank" rel="noopener" className="bi-link">
          terms
        </a>{" "}
        and you’ll follow the{" "}
        <a href="/house-rules" target="_blank" rel="noopener" className="bi-link">
          house rules
        </a>
        . What we keep about you is on the{" "}
        <a href="/privacy" target="_blank" rel="noopener" className="bi-link">
          privacy page
        </a>
        .
      </p>
    </>
  );
}
