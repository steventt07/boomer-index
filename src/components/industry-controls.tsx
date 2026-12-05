import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { ALL_INDUSTRIES, industryFilterSchema, type IndustryAverage, type IndustryFilter } from "@/lib/industry-stats";

export function IndustryFilterControl({ value, options, onChange, label }: {
  value: IndustryFilter; options: string[]; onChange: (value: IndustryFilter) => void; label: string;
}) {
  return (
    <Select value={value} onValueChange={(industry) => {
      const parsed = industryFilterSchema.safeParse({ industry });
      if (parsed.success) onChange(parsed.data.industry);
    }}>
      <SelectTrigger aria-label={label} className="w-full bg-card sm:w-64">
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        <SelectItem value={ALL_INDUSTRIES}>All industries</SelectItem>
        {options.map((industry) => <SelectItem key={industry} value={industry}>{industry}</SelectItem>)}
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