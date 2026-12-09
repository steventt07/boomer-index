import { Check, Loader2 } from "lucide-react";
import { useEffect, useState } from "react";

const RESEARCH_STAGES = [
  "Resolving company identity & brand domain",
  "Checking HIBP, SEC 8-K, CISA KEV, NVD, Disclose.io & FedRAMP",
  "Reading public status pages, GitHub releases & MCP/API registries",
  "Scoring 5 pillars & verifying every public source URL",
] as const;

export function LookupProgress({
  mode,
  label,
}: {
  mode: "cached" | "fresh";
  label?: string | undefined;
}) {
  const [stageIndex, setStageIndex] = useState(0);
  const [elapsed, setElapsed] = useState(0);

  useEffect(() => {
    if (mode !== "fresh") return;
    setStageIndex(0);
    setElapsed(0);
    const timers = [
      window.setTimeout(() => setStageIndex(1), 3_000),
      window.setTimeout(() => setStageIndex(2), 10_000),
      window.setTimeout(() => setStageIndex(3), 20_000),
    ];
    const ticker = window.setInterval(() => setElapsed((prev) => prev + 1), 1000);
    return () => {
      for (const id of timers) window.clearTimeout(id);
      window.clearInterval(ticker);
    };
  }, [mode, label]);

  if (mode === "cached") {
    return (
      <div className="mx-auto max-w-2xl rounded-2xl border border-border bg-card p-6">
        <div className="flex items-center justify-center gap-2 text-sm font-medium text-foreground">
          <Loader2 className="size-4 animate-spin text-ember" aria-hidden="true" />
          <span>Opening saved breakdown…</span>
        </div>
        <div className="mt-4 grid gap-3 sm:grid-cols-3">
          <div className="h-14 animate-pulse rounded-xl bg-muted motion-reduce:animate-none" />
          <div className="h-14 animate-pulse rounded-xl bg-muted motion-reduce:animate-none" />
          <div className="h-14 animate-pulse rounded-xl bg-muted motion-reduce:animate-none" />
        </div>
        <p className="mt-3 text-center text-xs text-muted-foreground">No fresh research needed.</p>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-xl rounded-2xl border border-border bg-card p-6">
      <div className="flex items-center justify-center gap-2.5">
        <Loader2 className="size-5 animate-spin text-ember" aria-hidden="true" />
        <p className="font-display text-lg font-semibold">
          {label ? `Researching ${label}…` : "Reading the public record…"}
        </p>
      </div>
      <p className="mt-1 text-center text-xs text-muted-foreground">
        Fresh public-signal lookups take ~20–40 seconds. Cached companies open instantly.
      </p>
      <div className="mt-4">
        <div className="mb-1.5 flex items-center justify-between font-mono text-[11px] text-muted-foreground tabular-nums">
          <span>
            Stage {stageIndex + 1} of {RESEARCH_STAGES.length}
          </span>
          <span>{elapsed}s elapsed</span>
        </div>
        <div className="h-1.5 w-full overflow-hidden rounded-full bg-muted">
          <div
            className="h-full rounded-full bg-ember transition-[width] duration-500 motion-reduce:transition-none"
            style={{ width: `${Math.round(((stageIndex + 1) / RESEARCH_STAGES.length) * 100)}%` }}
          />
        </div>
      </div>
      <ol className="mt-4 space-y-2.5 text-left text-xs">
        {RESEARCH_STAGES.map((stage, idx) => {
          const done = idx < stageIndex;
          const active = idx === stageIndex;
          return (
            <li
              key={stage}
              className={`flex items-center gap-2.5 rounded-lg border px-3 py-2 transition ${
                active
                  ? "border-ember/40 bg-ember/5 text-foreground"
                  : done
                    ? "border-border bg-background/60 text-muted-foreground"
                    : "border-transparent bg-muted/40 text-muted-foreground/70"
              }`}
            >
              {done ? (
                <Check className="size-3.5 shrink-0 text-fresh" aria-hidden="true" />
              ) : active ? (
                <Loader2 className="size-3.5 shrink-0 animate-spin text-ember" aria-hidden="true" />
              ) : (
                <span
                  className="size-3.5 shrink-0 rounded-full border border-border"
                  aria-hidden="true"
                />
              )}
              <span className={active ? "font-medium" : undefined}>{stage}</span>
            </li>
          );
        })}
      </ol>
    </div>
  );
}
