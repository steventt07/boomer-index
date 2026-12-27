import { CompanyLogo } from "@/components/company-logo";
import { feedLogo } from "@/lib/feed-logos";
import { ArrowDown } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import type { PublicFeedRow } from "@/lib/feeds";
import { displayCompanyName } from "@/lib/company-display";
import { heat } from "@/lib/levels";
import { sanitizeText } from "@/lib/safe-text";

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
  onViewRadar,
}: {
  items: readonly PublicFeedRow[];
  hacksLast7d: number;
  onSelect: (domain: string) => void;
  onLookup: (domain: string) => void;
  loading: boolean;
  onViewRadar?: () => void;
}) {
  const hacks = items.filter((item) => (item.kind ?? (item.cveId ? "cve" : "hack")) === "hack");
  if (hacks.length === 0) return null;

  const recentChips = hacks.slice(0, 3);
  const countLabel = hacksLast7d > 0 ? `${hacksLast7d} in 7d` : `${hacks.length} recent`;

  return (
    <div
      role="region"
      aria-label="Daily Hacks Radar"
      className="mx-auto mt-4 flex max-w-4xl flex-wrap items-center justify-between gap-x-3 gap-y-2 rounded-2xl border border-border/80 bg-card/75 px-3.5 py-2 text-xs shadow-xs sm:px-4"
    >
      <div className="flex items-center gap-2">
        <span
          aria-hidden="true"
          className="size-2 rounded-full bg-cooked animate-pulse motion-reduce:animate-none"
        />
        <span className="font-display font-bold tracking-[-0.01em] text-foreground">
          Daily Hacks Radar
        </span>
        <Badge
          variant="destructive-light"
          size="xs"
          className="font-mono font-semibold text-cooked tabular-nums"
        >
          {countLabel}
        </Badge>
      </div>

      <div className="no-scrollbar order-3 flex w-full flex-nowrap items-center gap-1.5 overflow-x-auto overscroll-x-contain pb-0.5 sm:order-2 sm:w-auto sm:flex-wrap sm:justify-center sm:overflow-visible sm:pb-0">
        {recentChips.map((item) => {
          const originShort = sanitizeText(
            SHORT_ORIGIN_LABELS[item.sourceLabel ?? "Public news"] ?? "Hack",
            40,
          );
          const safeCompany = sanitizeText(item.companyName, 160);
          const displayLabel = sanitizeText(displayCompanyName(safeCompany), 160);
          const chipKey = `${item.domain ?? item.companyName}:${item.sourceUrl}`;
          if (!item.domain) {
            return (
              <a
                key={chipKey}
                href="#feed"
                title={safeCompany}
                onClick={
                  onViewRadar
                    ? (event) => {
                        event.preventDefault();
                        onViewRadar();
                      }
                    : undefined
                }
                className="inline-flex min-h-8 shrink-0 items-center gap-1.5 rounded-full border border-border/80 bg-card px-2.5 py-1 font-medium text-foreground transition hover:border-cooked/50"
              >
                <CompanyLogo
                  src={feedLogo(item)}
                  domain={item.domain}
                  name={displayLabel}
                  size="xs"
                  shape="circle"
                />
                <span className="max-w-[160px] truncate">{displayLabel}</span>
                <span className="font-mono text-[10px] text-cooked">{originShort}</span>
              </a>
            );
          }

          return (
            <button
              key={chipKey}
              type="button"
              disabled={loading}
              title={safeCompany}
              onClick={() =>
                item.score !== null ? onSelect(item.domain!) : onLookup(item.domain!)
              }
              className="inline-flex min-h-8 shrink-0 items-center gap-1.5 rounded-full border border-border/80 bg-card px-2.5 py-1 font-medium text-foreground transition hover:border-cooked/50 disabled:opacity-50"
            >
              <CompanyLogo
                src={feedLogo(item)}
                domain={item.domain}
                name={displayLabel}
                size="xs"
                shape="circle"
              />
              <span className="max-w-[160px] truncate">{displayLabel}</span>
              <span className="font-mono text-[10px] text-cooked">{originShort}</span>
              {item.score !== null && (
                <span
                  className="font-mono text-[10px] font-bold tabular-nums"
                  style={{ color: heat(item.score) }}
                >
                  · {item.score}% cooked
                </span>
              )}
            </button>
          );
        })}
      </div>

      <a
        href="#feed"
        onClick={
          onViewRadar
            ? (event) => {
                event.preventDefault();
                onViewRadar();
              }
            : undefined
        }
        className="order-2 ml-auto inline-flex min-h-8 items-center gap-1 font-mono text-[11px] font-semibold text-cooked underline-offset-2 hover:underline sm:order-3 sm:ml-0"
      >
        <span>View radar</span>
        <ArrowDown className="size-3" aria-hidden="true" />
      </a>
    </div>
  );
}
