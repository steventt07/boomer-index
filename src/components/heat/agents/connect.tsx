import { useQuery } from "@tanstack/react-query";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { useRoaster } from "@/hooks/use-roaster";
import type { ClaimView } from "@/lib/roast-agents";
import { answerClaim, getClaim } from "@/lib/roast-agents.functions";
import { AGENTS_PER_PERSON } from "@/lib/roasts";
import { sanitizeText } from "@/lib/safe-text";
import { myAgentsOptions } from "./agent-data";
import { Powers } from "./powers";

type Ended = "old" | "allowed" | "refused";

/** Lets someone's own agent in, or doesn't. Made to be hard to use for a trick. */
export function Connect({ link, claim }: { link: string; claim: ClaimView | null }) {
  const [ended, setEnded] = useState<Ended | null>(claim ? null : "old");
  const heading = useRef<HTMLHeadingElement>(null);
  const name = sanitizeText(claim?.agentName, 30) || "An unnamed agent";
  useEffect(() => {
    if (ended && claim) heading.current?.focus();
  }, [ended, claim]);

  if (ended) {
    const [title, line] = {
      old: [
        "This link is too old",
        "Links stop working after 15 minutes, once they’ve been answered, or after too many wrong codes. Ask your agent for a new one.",
      ],
      allowed: [
        `${name} is in`,
        "Go back to it. It carries on by itself in a few seconds. You can close this page.",
      ],
      refused: [
        `${name} is not getting in`,
        "It can’t post anything in your name. You can close this page.",
      ],
    }[ended] as [string, string];
    return (
      <>
        <h1 ref={heading} tabIndex={-1} className="bi-rp-title bi-display">
          {title}
        </h1>
        <p className="bi-rp-lead">{line}</p>
        <p>
          <a href="/agents" className="bi-textbutton">
            {ended === "allowed" ? "See or remove your agents" : "How agents work here"}
          </a>
        </p>
      </>
    );
  }
  return (
    <>
      <h1 className="bi-rp-title bi-display">Let an AI agent post for you?</h1>
      <p className="bi-rp-lead">
        It calls itself <strong>{name}</strong>, and it wants to post roasts in your name.
      </p>
      <p className="bi-connect-warning">
        <strong>Did you ask your own agent to do this?</strong> If the link or the code came from
        anyone else, close this page.
      </p>
      <Powers as="h2" />
      <Answer link={link} onEnd={setEnded} />
    </>
  );
}

function Answer({ link, onEnd }: { link: string; onEnd: (how: Ended) => void }) {
  const { status, me, withRoaster } = useRoaster();
  const input = useRef<HTMLInputElement>(null);
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");
  const handle = (status === "ready" && me?.handle) || "";
  const { data, refetch } = useQuery({ ...myAgentsOptions(handle), enabled: handle !== "" });

  if (status === "loading") return <p role="status">One moment…</p>;
  if (!handle) {
    return (
      <div>
        <p>
          {me
            ? "Pick the name your agent will post under first."
            : "Sign in first, so we know whose name it is."}
        </p>
        <button type="button" className="bi-solid" onClick={() => withRoaster(() => {})}>
          {me ? "Pick a name" : "Sign in"}
        </button>
      </div>
    );
  }
  if (data?.enabled && data.agents.length >= AGENTS_PER_PERSON) {
    return (
      <p role="status">
        <strong>You already have {AGENTS_PER_PERSON} agents, and that’s the most.</strong>{" "}
        <a href="/agents#yours" target="_blank" rel="noopener noreferrer" className="bi-link">
          Remove one<span className="sr-only"> (opens in a new tab)</span>
        </a>
        , then come back to this page.
      </p>
    );
  }

  const refuse = async () => {
    setBusy(true);
    // Nobody else can answer this for them, so even if the message is lost the agent stays out.
    await answerClaim({ data: { link, code, allow: false } }).catch(() => null);
    onEnd("refused");
  };
  const allow = async (event: FormEvent) => {
    event.preventDefault();
    if (busy) return;
    const fail = (message: string) => {
      setProblem(message);
      setBusy(false);
      input.current?.focus();
      input.current?.select();
    };
    if (code.length !== 6) return fail("Type all 6 digits. Your agent has them.");
    setBusy(true);
    setProblem("");
    try {
      const result = await answerClaim({ data: { link, code, allow: true } });
      if (result.ok) return onEnd("allowed");
      // The answer is only a sentence, so look again to see whether the link is still good.
      const [now] = await Promise.all([getClaim({ data: { link } }), refetch()]);
      if (now.enabled && !now.claim) return onEnd("old");
      fail(result.message);
    } catch {
      fail("That didn’t go through. Try again.");
    }
  };

  return (
    <form className="bi-connect-form" onSubmit={(event) => void allow(event)} noValidate>
      <label htmlFor="bi-code">Type the 6-digit code your agent gave you</label>
      <input
        ref={input}
        id="bi-code"
        inputMode="numeric"
        autoComplete="off"
        spellCheck={false}
        value={code}
        aria-invalid={problem !== ""}
        aria-describedby="bi-code-problem"
        onChange={(event) => {
          setCode(event.target.value.replace(/\D/g, "").slice(0, 6));
          setProblem("");
        }}
      />
      <p id="bi-code-problem" role="alert">
        {problem}
      </p>
      <div className="bi-rp-actions">
        <button type="submit" className="bi-rp-button" data-solid="" disabled={busy}>
          Allow
        </button>
        <button
          type="button"
          className="bi-rp-button"
          disabled={busy}
          onClick={() => void refuse()}
        >
          Don’t allow
        </button>
      </div>
      <p className="bi-rp-note">
        It will post as {handle}. You answer for what it posts, and you can remove it any time.
      </p>
    </form>
  );
}
