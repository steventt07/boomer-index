// Pure browser-safe cohort membership badge helpers for company scorecards. No I/O.
import { AI_LABS, YC_COMPANIES } from "./cohorts";
import { FORTUNE_500 } from "./fortune500";

export type CompanyCohortBadge = {
  cohort: "AI Labs" | "YC" | "Fortune 500";
  label: string;
};

const AI_BY_DOMAIN = new Map(AI_LABS.map((row) => [row.domain.toLowerCase(), row]));
const YC_BY_DOMAIN = new Map(YC_COMPANIES.map((row) => [row.domain.toLowerCase(), row]));
const F500_BY_DOMAIN = new Map(FORTUNE_500.map((row) => [row.domain.toLowerCase(), row]));

export function companyCohortBadges(domain: string): CompanyCohortBadge[] {
  const key = domain
    .trim()
    .toLowerCase()
    .replace(/^www\./, "");
  if (!key) return [];

  const badges: CompanyCohortBadge[] = [];
  const ai = AI_BY_DOMAIN.get(key);
  if (ai) badges.push({ cohort: "AI Labs", label: `AI Labs #${ai.rank} · ${ai.meta}` });

  const yc = YC_BY_DOMAIN.get(key);
  if (yc) badges.push({ cohort: "YC", label: `YC #${yc.rank} · ${yc.meta}` });

  const f500 = F500_BY_DOMAIN.get(key);
  if (f500) badges.push({ cohort: "Fortune 500", label: `Fortune 500 #${f500.rank}` });

  return badges;
}
