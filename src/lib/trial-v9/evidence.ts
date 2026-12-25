// Private trial input wording and date extraction from a4423cd. These
// helpers feed the historical incident classifier, independently of live copy.
import type { HibpBreachRecord } from "../daily-hacks";
import type { CsafSummary } from "../csaf";
import type { CveOfficialRecord } from "./scoring";
function formatPwnCount(count: number): string {
  if (!Number.isFinite(count) || count <= 0) return "";
  if (count >= 1_000_000_000)
    return `${(count / 1_000_000_000).toFixed(1).replace(/\.0$/, "")}B accounts`;
  if (count >= 1_000_000) return `${(count / 1_000_000).toFixed(1).replace(/\.0$/, "")}M accounts`;
  if (count >= 1_000) return `${(count / 1_000).toFixed(1).replace(/\.0$/, "")}K accounts`;
  return `${count} accounts`;
}

export function formatHibpHeadline(
  record: Pick<HibpBreachRecord, "pwnCount" | "breachDate" | "dataClasses">,
): string {
  const details: string[] = [];
  const count = formatPwnCount(record.pwnCount);
  if (count) details.push(`${count} exposed`);
  if (record.breachDate) details.push(`breached ${record.breachDate}`);
  if (record.dataClasses.length) details.push(record.dataClasses.slice(0, 3).join(", "));
  return details.length ? `Verified data breach (${details.join("; ")})` : "Verified data breach";
}

export function extractHibpBreachDate(headline: string): string | null {
  const match = /\bbreached\s+(\d{4}-\d{2}-\d{2})\b/i.exec(headline);
  return match?.[1] ?? null;
}

export function medianDays(days: number[]): number | null {
  if (!days.length) return null;
  const s = [...days].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  const middle = s[mid];
  if (middle === undefined) return null;
  if (s.length % 2) return middle;
  const previous = s[mid - 1];
  return previous === undefined ? null : (previous + middle) / 2;
}

export function csafSummaryText(summary: CsafSummary, fixes: CveOfficialRecord[]): string {
  const median = medianDays(
    fixes
      .filter((f) => f.fixSource === "csaf-advisory")
      .map((f) => f.daysToFix)
      .filter((d): d is number => typeof d === "number"),
  );
  return `Vendor CSAF feed (${summary.publisher}): ${summary.advisoriesRead} advisories read, ${summary.datedFixes} CVE fixes with dates${median !== null ? `; median ${median} days from CVE publication to advisory` : ""}`;
}
