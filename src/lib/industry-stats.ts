import { z } from "zod";
import { INDUSTRY_CATEGORIES, UNCATEGORIZED_LABEL, type IndustryCategory } from "./industry";

export const ALL_INDUSTRIES = "all";
export type IndustryFilter = IndustryCategory | typeof UNCATEGORIZED_LABEL | typeof ALL_INDUSTRIES;
export const industryFilterSchema = z.object({
  industry: z.enum([ALL_INDUSTRIES, ...INDUSTRY_CATEGORIES, UNCATEGORIZED_LABEL]).default(ALL_INDUSTRIES),
}).default({ industry: ALL_INDUSTRIES });

export type IndustryScoreRow = { industry?: string | null; score: number | null; incomplete: boolean | null };
export type IndustryAverage = { industry: string; average: number; count: number };

export function isCompleteScore(row: IndustryScoreRow): boolean {
  return row.incomplete === false && typeof row.score === "number" && Number.isFinite(row.score);
}

export function matchesIndustry(industry: string | null | undefined, filter: IndustryFilter): boolean {
  return filter === ALL_INDUSTRIES || (industry ?? UNCATEGORIZED_LABEL) === filter;
}

export function feedIndustry(row: IndustryScoreRow | undefined): string | null {
  return row && isCompleteScore(row) ? row.industry ?? null : null;
}

export function availableIndustries(labels: Iterable<string>): string[] {
  const present = new Set(labels);
  return [...INDUSTRY_CATEGORIES, UNCATEGORIZED_LABEL].filter((label) => present.has(label));
}

export function groupIndustryAverages(rows: IndustryScoreRow[]): IndustryAverage[] {
  const groups = new Map<string, { sum: number; count: number }>();
  for (const row of rows) {
    if (!isCompleteScore(row) || row.score === null) continue;
    const industry = row.industry ?? UNCATEGORIZED_LABEL;
    const group = groups.get(industry) ?? { sum: 0, count: 0 };
    group.sum += row.score;
    group.count += 1;
    groups.set(industry, group);
  }
  return [...groups].map(([industry, group]) => ({ industry, average: group.sum / group.count, count: group.count }))
    .sort((a, b) => a.average - b.average || a.industry.localeCompare(b.industry));
}