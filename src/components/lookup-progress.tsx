import { Check, Loader2 } from "lucide-react";
import { useEffect, useState } from "react";
import { Frame, FramePanel } from "@/components/ui/frame";
import {
  Stepper,
  StepperIndicator,
  StepperItem,
  StepperNav,
  StepperSeparator,
  StepperTitle,
} from "@/components/ui/stepper";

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
      <Frame className="mx-auto max-w-2xl">
        <FramePanel className="paper-sheet p-6">
          <div className="flex items-center justify-center gap-2 text-sm font-medium text-foreground">
            <Loader2 className="size-4 animate-spin text-ember" aria-hidden="true" />
            <span>Opening saved breakdown…</span>
          </div>
          <div className="mt-4 grid gap-3 sm:grid-cols-3">
            <div className="h-14 animate-pulse rounded-xs bg-muted motion-reduce:animate-none" />
            <div className="h-14 animate-pulse rounded-xs bg-muted motion-reduce:animate-none" />
            <div className="h-14 animate-pulse rounded-xs bg-muted motion-reduce:animate-none" />
          </div>
          <p className="mt-3 text-center text-xs text-muted-foreground">
            No fresh research needed.
          </p>
        </FramePanel>
      </Frame>
    );
  }

  return (
    <Frame className="mx-auto max-w-xl">
      <FramePanel className="paper-sheet p-6">
        <div className="flex items-center justify-center gap-2.5">
          <Loader2 className="size-5 animate-spin text-ember" aria-hidden="true" />
          <p className="font-display text-lg font-bold">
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
          <div className="paper-meter-track h-1.5 w-full overflow-hidden rounded-xs">
            <div
              className="h-full rounded-xs bg-ember transition-[width] duration-500 motion-reduce:transition-none"
              style={{ width: `${Math.round(((stageIndex + 1) / RESEARCH_STAGES.length) * 100)}%` }}
            />
          </div>
        </div>
        <Stepper
          value={stageIndex + 1}
          orientation="vertical"
          className="mt-4"
          indicators={{
            completed: <Check className="size-3" aria-hidden="true" />,
            loading: <Loader2 className="size-3 animate-spin" aria-hidden="true" />,
          }}
        >
          <StepperNav className="items-stretch gap-0.5 text-left">
            {RESEARCH_STAGES.map((stage, idx) => {
              const done = idx < stageIndex;
              const active = idx === stageIndex;
              return (
                <StepperItem
                  key={stage}
                  step={idx + 1}
                  completed={done}
                  loading={active}
                  className="items-start not-last:pb-1"
                >
                  <div className="flex w-full items-center gap-2.5 py-1.5 text-xs">
                    <StepperIndicator
                      className={
                        active
                          ? "bg-ember text-accent-foreground"
                          : done
                            ? "bg-fresh text-primary-foreground"
                            : "bg-muted text-muted-foreground"
                      }
                    >
                      {idx + 1}
                    </StepperIndicator>
                    <StepperTitle
                      className={
                        active
                          ? "text-xs font-medium text-foreground"
                          : done
                            ? "text-xs font-normal text-muted-foreground"
                            : "text-xs font-normal text-muted-foreground/70"
                      }
                    >
                      {stage}
                    </StepperTitle>
                  </div>
                  {idx < RESEARCH_STAGES.length - 1 && (
                    <StepperSeparator className="ms-3 group-data-[orientation=vertical]/stepper-nav:h-3" />
                  )}
                </StepperItem>
              );
            })}
          </StepperNav>
        </Stepper>
      </FramePanel>
    </Frame>
  );
}
