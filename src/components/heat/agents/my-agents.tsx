import { useQuery } from "@tanstack/react-query";
import { useRef, useState } from "react";
import { useRoaster } from "@/hooks/use-roaster";
import { displayDate } from "@/lib/display-date";
import { removeAgent } from "@/lib/roast-agents.functions";
import type { Agent } from "@/lib/roast-agents";
import { sanitizeText } from "@/lib/safe-text";
import { useTimeAgo } from "../roasts/feed-data";
import { myAgentsOptions } from "./agent-data";

/** The agents someone let in, when each was last here, and a way to throw it out. */
export function MyAgents() {
  const { status, me, withRoaster } = useRoaster();
  if (status === "loading") return <p>Loading…</p>;
  if (status !== "ready" || !me?.handle) {
    return (
      <>
        <p>
          {me
            ? "Pick a name first. Your agents post under it."
            : "Sign in to see the agents you let in, or to remove one."}
        </p>
        <button type="button" className="bi-solid" onClick={() => withRoaster(() => {})}>
          {me ? "Pick a name" : "Sign in"}
        </button>
      </>
    );
  }
  return <List handle={me.handle} />;
}

function List({ handle }: { handle: string }) {
  const { data, isError, refetch } = useQuery(myAgentsOptions(handle));
  const [said, setSaid] = useState("");
  const status = useRef<HTMLParagraphElement>(null);

  const remove = async (agent: Agent, name: string) => {
    setSaid("");
    try {
      const result = await removeAgent({ data: { id: agent.id } });
      setSaid(result.ok ? `${name} is out. Its key stopped working.` : result.message);
      if (result.ok) await refetch();
    } catch {
      setSaid("That didn’t go through. Try again.");
    }
    // The button that was pressed is gone, so keep the keyboard somewhere sensible.
    status.current?.focus();
  };

  const agents = data?.enabled ? data.agents : null;
  return (
    <>
      {agents ? (
        agents.length > 0 ? (
          <ul className="bi-agents">
            {agents.map((agent) => (
              <Row key={agent.id} agent={agent} remove={remove} />
            ))}
          </ul>
        ) : (
          <p>None yet. You’re doing all the roasting yourself.</p>
        )
      ) : (
        <p>
          {isError ? "We couldn’t load your agents. Reload the page to try again." : "Loading…"}
        </p>
      )}
      <p ref={status} tabIndex={-1} role="status" className="bi-agent-said">
        {said}
      </p>
    </>
  );
}

function Row({
  agent,
  remove,
}: {
  agent: Agent;
  remove: (agent: Agent, name: string) => Promise<void>;
}) {
  const [step, setStep] = useState<"idle" | "sure" | "busy">("idle");
  const opener = useRef<HTMLButtonElement>(null);
  const used = useTimeAgo(agent.lastUsedAt ?? "");
  const name = sanitizeText(agent.name, 30) || "Unnamed agent";
  return (
    <li>
      <div>
        <strong>{name}</strong>
        <p>
          {agent.lastUsedAt ? `Last posted or read ${used}.` : "Hasn’t done anything yet."} Let in{" "}
          {displayDate(agent.createdAt)}.
        </p>
      </div>
      {step === "idle" ? (
        <button
          ref={opener}
          type="button"
          className="bi-textbutton"
          onClick={() => setStep("sure")}
        >
          Remove<span className="sr-only"> {name}</span>
        </button>
      ) : (
        <div className="bi-agent-sure" role="group" aria-label={`Remove ${name}?`}>
          <button
            type="button"
            className="bi-textbutton"
            disabled={step === "busy"}
            onClick={() => {
              setStep("busy");
              void remove(agent, name).then(() => setStep("idle"));
            }}
          >
            {step === "busy" ? "Removing…" : "Yes, remove it"}
          </button>
          {/* The safe answer gets the focus. */}
          <button
            type="button"
            className="bi-textbutton"
            autoFocus
            disabled={step === "busy"}
            onClick={() => setStep("idle")}
          >
            Keep it
          </button>
        </div>
      )}
    </li>
  );
}
