import { z } from "zod";
import { SHADOW_METHOD_VERSION, TRIAL_INPUT_REVISION, BASELINE_METHOD_VERSION } from "./history";
const observation = z.object({
  domain: z.string().min(1),
  at: z.string().datetime({ offset: true }),
  industry: z.string().nullable(),
  baseline: z.number().nullable(),
  withoutFloor: z.number().nullable(),
  score: z.number().nullable(),
  coverage: z.number(),
  risk: z.number().nullable(),
  oldBlock: z.boolean(),
  newBlock: z.boolean(),
  confirmed: z.number(),
  methodVersion: z.string().nullish(),
  baselineMethod: z.string().nullish(),
  inputRevision: z.string().nullish(),
  windowStart: z.string().datetime({ offset: true }).nullish(),
  alert: z.enum(["none", "urgent", "review", "unknown"]),
});
const label = z.object({
  domain: z.string().min(1),
  at: z.string().datetime({ offset: true }),
  shouldBlock: z.boolean(),
  critical: z.boolean(),
  direct: z.boolean(),
  size: z.string().optional(),
  publicAt: z.string().datetime({ offset: true }).optional(),
  alertAt: z.string().datetime({ offset: true }).optional(),
  recoveredAt: z.string().datetime({ offset: true }).optional(),
  clearedAt: z.string().datetime({ offset: true }).optional(),
});
type Observation = z.infer<typeof observation>;
type Label = z.infer<typeof label>;
function key(r: Pick<Observation, "domain" | "at">) {
  return r.domain.toLowerCase() + "|" + Date.parse(r.at);
}
function index<T extends Pick<Observation, "domain" | "at">>(rows: T[]) {
  const m = new Map<string, T>();
  for (const r of rows) {
    if (m.has(key(r))) throw new Error("Duplicate domain and timestamp in review input.");
    m.set(key(r), r);
  }
  return m;
}
function proportion(count: number, total: number) {
  if (total === 0) return { count, total, rate: null, interval95: null };
  const z = 1.96,
    p = count / total,
    den = 1 + (z * z) / total;
  const midpoint = (p + (z * z) / (2 * total)) / den;
  const radius = (z * Math.sqrt((p * (1 - p) + (z * z) / (4 * total)) / total)) / den;
  return {
    count,
    total,
    rate: p,
    interval95: [Math.max(0, midpoint - radius), Math.min(1, midpoint + radius)],
  };
}
function delays(labels: Label[], start: "publicAt" | "recoveredAt", end: "alertAt" | "clearedAt") {
  const hours = labels
    .flatMap((l) =>
      l[start] && l[end] ? [(Date.parse(l[end]) - Date.parse(l[start])) / 3600000] : [],
    )
    .sort((a, b) => a - b);
  if (hours.some((h) => h < 0)) throw new Error("A response timestamp precedes its source.");
  const n = hours.length;
  return {
    n,
    median: n ? (hours[Math.floor((n - 1) / 2)]! + hours[Math.floor(n / 2)]!) / 2 : null,
    p90: hours[Math.ceil(n * 0.9) - 1] ?? null,
  };
}
export function trialReport(data: unknown, reviewData: unknown = []) {
  const all = z
    .array(z.object({ observations: z.array(observation) }))
    .parse(data)
    .flatMap((d) => d.observations)
    .sort((a, b) => Date.parse(a.at) - Date.parse(b.at) || a.domain.localeCompare(b.domain));
  const eligible = (row: Observation) => {
    if (
      row.methodVersion !== SHADOW_METHOD_VERSION ||
      row.inputRevision !== TRIAL_INPUT_REVISION ||
      row.baselineMethod !== BASELINE_METHOD_VERSION ||
      !row.windowStart
    )
      return false;
    const elapsed = Date.parse(row.at) - Date.parse(row.windowStart);
    return elapsed >= 0 && elapsed < 30 * 86_400_000;
  };
  const rows = all.filter(eligible);
  const windows = new Set(rows.map((r) => Date.parse(r.windowStart!)));
  if (windows.size > 1) throw new Error("Review each trial window separately.");
  const excluded = all.filter((r) => !eligible(r));
  const excludedKeys = new Set(excluded.map(key));
  const includedKeys = new Set(rows.map(key));
  const reviews = z
    .array(label)
    .parse(reviewData)
    .filter((r) => !excludedKeys.has(key(r)) || includedKeys.has(key(r)));
  const truth = index(reviews);
  const byKey = index(rows);
  const matched = rows.filter((r) => truth.has(key(r)));
  const critical = reviews.filter((l) => l.critical);
  const flagged = matched.filter((r) => r.confirmed > 0);
  const decisions = (subset: Observation[]) => {
    const labeled = subset.filter((r) => truth.has(key(r)));
    const falseBlocks = (k: "oldBlock" | "newBlock") =>
      proportion(
        labeled.filter((r) => r[k] && !truth.get(key(r))!.shouldBlock).length,
        labeled.length,
      );
    return {
      n: subset.length,
      reviewed: labeled.length,
      changed: subset.filter((r) => r.oldBlock !== r.newBlock).length,
      v9FalseBlocks: falseBlocks("oldBlock"),
      v10FalseBlocks: falseBlocks("newBlock"),
    };
  };
  const groups = (get: (r: Observation) => string) => {
    const map = new Map<string, Observation[]>();
    for (const row of rows) {
      const name = get(row);
      if (!map.has(name)) map.set(name, []);
      map.get(name)!.push(row);
    }
    return Object.fromEntries([...map].map(([k, v]) => [k, decisions(v)]));
  };
  const weeks = new Map<string, Map<string, Observation>>();
  for (const row of rows) {
    const d = new Date(row.at);
    d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7));
    const week = d.toISOString().slice(0, 10);
    if (!weeks.has(week)) weeks.set(week, new Map());
    weeks.get(week)!.set(row.domain, row);
  }
  const weeklyTop20 = [...weeks].map(([week, map]) => {
    const ranked = (field: "baseline" | "withoutFloor" | "score") => {
      const top = [...map.values()]
        .filter((r) => r[field] !== null)
        .sort((a, b) => b[field]! - a[field]! || a.domain.localeCompare(b.domain))
        .slice(0, 20);
      const checked = top.filter((r) => truth.has(key(r)));
      return {
        slots: top.length,
        verifiedMaterial: proportion(
          checked.filter((r) => truth.get(key(r))!.shouldBlock).length,
          checked.length,
        ),
      };
    };
    return { week, v9: ranked("baseline"), noFloor: ranked("withoutFloor"), v10: ranked("score") };
  });
  return {
    version: SHADOW_METHOD_VERSION,
    inputRevision: TRIAL_INPUT_REVISION,
    windowStart: rows[0]?.windowStart ?? null,
    excluded: {
      count: excluded.length,
      dates: [...new Set(excluded.map((r) => new Date(r.at).toISOString().slice(0, 10)))],
      reason: "Missing or mismatched method, input revision or trial window",
    },
    hasEligiblePairs: rows.length > 0,
    from: rows[0]?.at ?? null,
    through: rows.at(-1)?.at ?? null,
    domains: new Set(rows.map((r) => r.domain)).size,
    ...decisions(rows),
    unmatchedLabels: reviews.length - matched.length,
    v10Missing: rows.filter((r) => r.score === null).length,
    securityOnlyAvailable: rows.filter((r) => r.risk !== null).length,
    directPrecision: proportion(
      flagged.filter((r) => truth.get(key(r))!.direct).length,
      flagged.length,
    ),
    v9CriticalBlockRecall: proportion(
      critical.filter((l) => byKey.get(key(l))?.oldBlock).length,
      critical.length,
    ),
    v10CriticalBlockRecall: proportion(
      critical.filter((l) => byKey.get(key(l))?.newBlock).length,
      critical.length,
    ),
    urgentRecall: proportion(
      critical.filter((l) => byKey.get(key(l))?.alert === "urgent").length,
      critical.length,
    ),
    alertDelayHours: delays(reviews, "publicAt", "alertAt"),
    recoveryDelayHours: delays(reviews, "recoveredAt", "clearedAt"),
    industry: groups((r) => r.industry ?? "unknown"),
    coverage: groups((r) => (r.coverage >= 60 ? "60+" : "under 60")),
    companySize: groups((r) => truth.get(key(r))?.size ?? "unknown"),
    weeklyTop20,
    changedDecisions: rows.filter((r) => r.oldBlock !== r.newBlock),
  };
}
