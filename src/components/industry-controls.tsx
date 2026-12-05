import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { ALL_INDUSTRIES, industryFilterSchema, type IndustryAverage, type IndustryFilter } from "@/lib/industry-stats";
import { Loader2 } from "lucide-react";

export function IndustryFilterControl({ value, options, onChange, label, pending = false }: {
  value: IndustryFilter; options: string[]; onChange: (value: IndustryFilter) => void; label: string; pending?: boolean;
}) {
  return (
    <Select value={value} disabled={pending} onValueChange={(industry) => {
      const parsed = industryFilterSchema.safeParse({ industry });
      if (parsed.success) onChange(parsed.data.industry);
    }}>
      <SelectTrigger aria-label={label} aria-busy={pending} className="h-11 w-full gap-2 bg-card sm:w-72">
        <div className="flex min-w-0 flex-1 items-center gap-2"><span className="shrink-0 text-muted-foreground">Industry:</span><SelectValue className="truncate" /></div>
        {pending && <Loader2 aria-hidden="true" className="size-4 shrink-0 animate-spin motion-reduce:animate-none" />}
      </SelectTrigger>
      <SelectContent className="motion-reduce:animate-none">
        <SelectItem className="min-h-11" value={ALL_INDUSTRIES}>All industries</SelectItem>
        {options.map((industry) => <SelectItem className="min-h-11" key={industry} value={industry}>{industry}</SelectItem>)}
      </SelectContent>
    </Select>
  );
}

export function IndustryAverages({ groups }: { groups: IndustryAverage[] }) {
  const count = groups.reduce((sum, group) => sum + group.count, 0);
  return (
    <section className="mt-6" aria-labelledby="industry-averages-title">
      <h3 id="industry-averages-title" className="text-lg font-semibold">Average score by industry <span className="text-sm font-normal text-muted-foreground">({count} companies)</span></h3>
      {groups.length === 0 ? <p className="mt-3 text-sm text-muted-foreground">No complete company scores yet.</p> : (
        <table className="mt-3 w-full text-left text-sm">
          <thead className="border-b border-border text-xs text-muted-foreground">
            <tr><th className="py-2 font-medium">Industry</th><th className="py-2 text-right font-medium">Average score</th><th className="py-2 pl-3 text-right font-medium">Companies</th></tr>
          </thead>
          <tbody className="divide-y divide-border">
            {groups.map((group) => (
              <tr key={group.industry}>
                <td className="py-2 pr-2">{group.industry}</td>
                <td className="py-2 text-right font-mono tabular-nums">{group.average.toFixed(1)}</td>
                <td className="py-2 pl-3 text-right font-mono tabular-nums">{group.count}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      <p className="mt-3 text-xs text-muted-foreground">Averages come from companies people looked up here, not a sample of the whole industry.</p>
    </section>
  );
}