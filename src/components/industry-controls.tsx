import { industryFilterSchema } from "@/lib/industry-filter";
import { Loader2 } from "lucide-react";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { ALL_INDUSTRIES, type IndustryAverage, type IndustryFilter } from "@/lib/industry-stats";
import { heat } from "@/lib/levels";
import { sanitizeText } from "@/lib/safe-text";

export function IndustryFilterControl({
  value,
  options,
  onChange,
  label,
  pending = false,
}: {
  value: IndustryFilter;
  options: string[];
  onChange: (value: IndustryFilter) => void;
  label: string;
  pending?: boolean;
}) {
  return (
    <Select
      value={value}
      disabled={pending}
      onValueChange={(industry) => {
        const parsed = industryFilterSchema.safeParse({ industry });
        if (parsed.success) onChange(parsed.data.industry);
      }}
    >
      <SelectTrigger
        aria-label={label}
        aria-busy={pending}
        className="h-11 w-full gap-2 bg-card sm:w-72"
      >
        <div className="flex min-w-0 flex-1 items-center gap-2">
          <span className="shrink-0 text-muted-foreground">Industry:</span>
          <SelectValue className="truncate" />
        </div>
        {pending && (
          <Loader2
            aria-hidden="true"
            className="size-4 shrink-0 animate-spin motion-reduce:animate-none"
          />
        )}
      </SelectTrigger>
      <SelectContent className="motion-reduce:animate-none">
        <SelectItem className="min-h-11" value={ALL_INDUSTRIES}>
          All industries
        </SelectItem>
        {options.map((industry) => (
          <SelectItem className="min-h-11" key={industry} value={industry}>
            {sanitizeText(industry, 100)}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

export function IndustryAverages({
  groups,
  onSelectIndustry,
  activeIndustry = ALL_INDUSTRIES,
}: {
  groups: IndustryAverage[];
  onSelectIndustry?: (industry: IndustryFilter) => void;
  activeIndustry?: IndustryFilter;
}) {
  const count = groups.reduce((sum, group) => sum + group.count, 0);

  return (
    <section className="mt-5" aria-labelledby="industry-averages-title">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h3 id="industry-averages-title" className="font-display text-lg font-bold">
          Average score by industry{" "}
          <span className="text-sm font-normal text-muted-foreground">({count} companies)</span>
        </h3>
        {onSelectIndustry && activeIndustry !== ALL_INDUSTRIES && (
          <button
            type="button"
            onClick={() => onSelectIndustry(ALL_INDUSTRIES)}
            className="inline-flex min-h-9 items-center text-xs font-medium text-ember underline-offset-2 hover:underline"
          >
            Reset to all industries
          </button>
        )}
      </div>
      {groups.length === 0 ? (
        <p className="mt-3 text-sm text-muted-foreground">No complete company scores yet.</p>
      ) : (
        <div className="mt-3 overflow-hidden rounded-xl border border-border bg-card">
          <table className="w-full text-left text-sm">
            <thead className="border-b border-border bg-muted/40 text-xs text-muted-foreground">
              <tr>
                <th className="px-3 py-2.5 font-medium sm:px-4">Industry</th>
                <th className="px-2.5 py-2.5 text-right font-medium sm:px-3">Average</th>
                <th className="px-3 py-2.5 text-right font-medium sm:px-4">Companies</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {groups.map((group) => {
                const parsed = industryFilterSchema.safeParse({ industry: group.industry });
                const selectable = Boolean(onSelectIndustry && parsed.success);
                const selected = activeIndustry === group.industry;
                const pct = Math.max(4, Math.min(100, Math.round(group.average)));
                return (
                  <tr
                    key={group.industry}
                    className={
                      selected ? "bg-muted/70" : selectable ? "hover:bg-muted/40" : undefined
                    }
                  >
                    <td className="px-3 py-2 sm:px-4">
                      {selectable && parsed.success ? (
                        <button
                          type="button"
                          onClick={() => onSelectIndustry!(parsed.data.industry)}
                          className="inline-flex min-h-10 items-center py-1 text-left font-medium text-foreground underline-offset-2 hover:text-ember hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ember"
                        >
                          {sanitizeText(group.industry, 100)}
                        </button>
                      ) : (
                        sanitizeText(group.industry, 100)
                      )}
                    </td>
                    <td className="px-2.5 py-2.5 text-right sm:px-3">
                      <div className="inline-flex items-center justify-end gap-2 sm:gap-2.5">
                        <span className="inline-block h-1.5 w-10 overflow-hidden rounded-full bg-muted sm:w-20">
                          <span
                            className="block h-full rounded-full"
                            style={{
                              width: `${pct}%`,
                              backgroundColor: heat(group.average),
                            }}
                          />
                        </span>
                        <span
                          className="font-mono font-semibold tabular-nums"
                          style={{ color: heat(group.average) }}
                        >
                          {group.average.toFixed(1)}%
                        </span>
                      </div>
                    </td>
                    <td className="px-3 py-2.5 text-right font-mono tabular-nums text-muted-foreground sm:px-4">
                      {group.count}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      <p className="mt-3 text-xs text-muted-foreground">
        Averages come from companies people looked up here, not a sample of the whole industry.
      </p>
    </section>
  );
}
