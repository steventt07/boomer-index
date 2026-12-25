// Pure helpers for the AI summary of sourced security signals across scored
// Fortune 500 companies. Browser-safe: no server imports.
import type { BoomerResult, Signal } from "./scoring";

export type SummaryTheme = { title: string; summary: string; sources: string[] };
export type SecuritySummary = {
  headline: string;
  themes: SummaryTheme[];
  companyCount: number;
  signalCount: number;
  generatedAt: string;
};
export type SecuritySummaryState = {
  summary: SecuritySummary | null;
  stale: boolean;
  companyCount: number;
};

export type CompanySignals = { company: string; domain: string; signals: Signal[] };

const MAX_SIGNALS_PER_COMPANY = 12;

const isHttp = (url: string) => /^https?:\/\//i.test(url);

// Takes only the security metric's sourced signals from complete saved results.
export function collectSecuritySignals(results: BoomerResult[]): CompanySignals[] {
  const out: CompanySignals[] = [];
  for (const r of results) {
    if (r.incomplete || r.score === null) continue;
    const security = r.metrics.find((m) => m.key === "security");
    const signals = (security?.signals ?? [])
      .filter((s) => s.text?.trim() && isHttp(s.sourceUrl))
      .slice(0, MAX_SIGNALS_PER_COMPANY);
    if (signals.length) out.push({ company: r.company.name, domain: r.company.domain, signals });
  }
  return out.sort((a, b) => a.domain.localeCompare(b.domain));
}

// Changes whenever the set of summarized companies or their signals changes.
export function summaryFingerprint(input: CompanySignals[]): string {
  return JSON.stringify(
    input.map(({ company, domain, signals }) => [
      company,
      domain,
      signals.map(({ text, sourceUrl }) => [text, sourceUrl]),
    ]),
  );
}

// Keeps only sources the model was given; drops any theme left with none.
export function sanitizeThemes(raw: unknown, allowedSources: Set<string>): SummaryTheme[] {
  if (!Array.isArray(raw)) return [];
  const themes: SummaryTheme[] = [];
  for (const t of raw) {
    if (!t || typeof t !== "object") continue;
    const { title, summary, sources } = t as Record<string, unknown>;
    if (typeof title !== "string" || typeof summary !== "string" || !Array.isArray(sources))
      continue;
    const kept = [
      ...new Set(
        sources.filter((s): s is string => typeof s === "string" && allowedSources.has(s)),
      ),
    ];
    if (!kept.length || !title.trim() || !summary.trim()) continue;
    themes.push({ title: title.trim(), summary: summary.trim(), sources: kept.slice(0, 6) });
  }
  return themes.slice(0, 6);
}
