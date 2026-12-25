import { useState, type FormEvent } from "react";
import { DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { HANDLE_RE } from "@/lib/roasts";
import { claimHandle } from "@/lib/roasts.functions";

// Any pair fits in 20 characters, with room for "_99".
const THINGS = ["fax", "toner", "printer", "floppy", "dial_up", "pager", "cubicle", "reply_all"];
const PEOPLE = ["fan", "goblin", "intern", "wizard", "victim", "poet", "enjoyer", "monk"];

const pick = (list: readonly string[]) => list[Math.floor(Math.random() * list.length)]!;
/** Three different ideas. Numbers go on the end once a plain one turned out to be taken. */
function newIdeas(numbered: boolean): string[] {
  const ideas = new Set<string>();
  while (ideas.size < 3) {
    const end = numbered ? `_${10 + Math.floor(Math.random() * 90)}` : "";
    ideas.add(`${pick(THINGS)}_${pick(PEOPLE)}${end}`);
  }
  return [...ideas];
}

/** Turns what people naturally type into what a name can hold. */
const tidy = (typed: string) => typed.toLowerCase().replace(/[\s-]+/g, "_");

function formatProblem(handle: string): string | null {
  if (/[^a-z0-9_]/.test(handle)) return "Use only letters a to z, numbers and underscores.";
  if (handle.length > 20) return "That’s too long. 20 characters at most.";
  if (!HANDLE_RE.test(handle)) return "A little longer. 3 characters at least.";
  return null;
}

/** What is inside the name dialog. The server has the last word on whether a name is allowed. */
export function PickHandle({ onDone, onFail }: { onDone(handle: string): void; onFail(): void }) {
  const [handle, setHandle] = useState("");
  const [ideas, setIdeas] = useState(() => ["fax_machine_fan", ...newIdeas(false).slice(1)]);
  const [refused, setRefused] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const problem = handle ? formatProblem(handle) : null;

  const choose = (next: string) => {
    setHandle(next);
    setRefused(null);
  };
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (saving) return;
    if (!HANDLE_RE.test(handle)) return setRefused(formatProblem(handle));
    setSaving(true);
    setRefused(null);
    try {
      const result = await claimHandle({ data: { handle } });
      if (result.ok) return onDone(result.handle);
      setRefused(result.message);
      setIdeas(newIdeas(true));
      onFail();
    } catch {
      setRefused("That didn’t save. Please try again.");
    }
    setSaving(false);
  };

  return (
    <>
      <DialogTitle className="bi-display">Pick a name</DialogTitle>
      <DialogDescription>
        It goes on every roast you post. No need for your real name.{" "}
        <strong>You can’t change it later.</strong>
      </DialogDescription>
      <form onSubmit={(event) => void submit(event)} noValidate>
        <label htmlFor="bi-handle">Name</label>
        <div className="bi-dialog-row">
          <input
            id="bi-handle"
            name="handle"
            autoComplete="off"
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            autoFocus
            value={handle}
            aria-invalid={Boolean(refused ?? problem)}
            aria-describedby="bi-handle-note"
            onChange={(event) => choose(tidy(event.target.value))}
          />
          <button type="submit" disabled={saving}>
            {saving ? "Saving…" : "Use this name"}
          </button>
        </div>
        <p id="bi-handle-note" aria-live="polite" className="bi-dialog-note">
          {refused ??
            problem ??
            (handle
              ? "Looks good. We’ll check that it’s free."
              : "3 to 20 letters, numbers or underscores.")}
        </p>
      </form>
      <p id="bi-ideas">Or take one of these</p>
      <ul className="bi-ideas" aria-labelledby="bi-ideas">
        {ideas.map((idea) => (
          <li key={idea}>
            <button type="button" className="bi-textbutton" onClick={() => choose(idea)}>
              {idea}
            </button>
          </li>
        ))}
      </ul>
      <button
        type="button"
        className="bi-textbutton bi-dialog-small"
        onClick={() => setIdeas(newIdeas(refused !== null))}
      >
        More ideas
      </button>
    </>
  );
}
