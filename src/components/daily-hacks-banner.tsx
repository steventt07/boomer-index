import { ArrowDown } from "lucide-react";
import type { PublicFeedRow } from "@/lib/feeds";
import { heat } from "@/lib/levels";

const SHORT_ORIGIN_LABELS: Record<string, string> = {
  "HIBP Verified": "HIBP",
  "SEC 8-K": "SEC 8-K",
  BleepingComputer: "Bleeping",
  "The Hacker News": "THN",
  "Krebs on Security": "Krebs",
  SecurityWeek: "SecWeek",
  DataBreaches: "DataBreaches",
  "Public news": "News",
};

export function DailyHacksBanner({
  items,
  hacksLast7d,
  onSelect,
  onLookup,
  loading,
}: {
  items: readonly PublicFeedRow[];
  hacksLast7d: number;
  onSelect: (domain: string) => void;
  onLookup: (domain: string) => void;
  loading: boolean;
}) {
  const hacks = items.filter((item) => (item.kind ?? (item.cveId ? "cve" : "hack")) === "hack");
  if (hacks.length === 0) return null;

  const recentChips = hacks.slice(0, 3);
  const countLabel = hacksLast7d > 0 ? `${hacksLast7d} in 7d` : `${hacks.length} recent`;

  return (
    <div
      role="region"
      aria-label="Daily Hacks Radar"
      className="mx-auto mt-4 flex max-w-2xl flex-wrap items-center justify-center gap-x-2.5 gap-y-2 rounded-2xl border border-cooked/30 bg-cooked/5 px-3.5 py-2 text-xs"
    >
      <div className="flex items-center gap-2">
        <span
          aria-hidden="true"
          className="size-2 rounded-full bg-cooked animate-pulse motion-reduce:animate-none"
        />
        <span className="font-semibold text-foreground">Daily Hacks Radar</span>
        <span className="rounded-full border border-cooked/35 bg-cooked/10 px-2 py-0.5 font-mono text-[10px] font-semibold text-cooked tabular-nums">
          {countLabel}
        </span>
      </div>

      <div className="flex flex-wrap items-center justify-center gap-1.5">
        {recentChips.map((item) => {
          const originShort = SHORT_ORIGIN_LABELS[item.sourceLabel ?? "Public news"] ?? "Hack";
          const chipKey = `${item.domain ?? item.companyName}:${item.sourceUrl}`;
          if (!item.domain) {
            return (
              <a
                key={chipKey}
                href="#feed"
                className="inline-flex items-center gap-1.5 rounded-full border border-border bg-card px-2.5 py-0.5 font-medium text-foreground transition hover:border-cooked/50"
              >
                <span className="max-w-[120px] truncate">{item.companyName}</span>
                <span className="font-mono text-[10px] text-cooked">{originShort}</span>
              </a>
            );
          }

          return (
            <button
              key={chipKey}
              type="button"
              disabled={loading}
              onClick={() =>
                item.score !== null ? onSelect(item.domain!) : onLookup(item.domain!)
              }
              className="inline-flex items-center gap-1.5 rounded-full border border-border bg-card px-2.5 py-0.5 font-medium text-foreground transition hover:border-cooked/50 hover:bg-muted disabled:opacity-50"
            >
              <span className="max-w-[120px] truncate">{item.companyName}</span>
              <span className="font-mono text-[10px] text-cooked">{originShort}</span>
              {item.score !== null && (
                <span
                  className="font-mono text-[10px] font-bold tabular-nums"
                  style={{ color: heat(item.score) }}
                >
                  {item.score}
                </span>
              )}
            </button>
          );
        })}
      </div>

      <a
        href="#feed"
        className="inline-flex items-center gap-1 font-mono text-[11px] font-semibold text-cooked underline-offset-2 hover:underline"
      >
        <span>View radar</span>
        <ArrowDown className="size-3" aria-hidden="true" />
      </a>
    </div>
  );
}
