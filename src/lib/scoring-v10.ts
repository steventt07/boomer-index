// Pure, paired experiment. No changes to v9's inputs, weights, or stored history.
import {
  combine,
  fixSpeedPenalty,
  formatKevListingSignal,
  formatKevSummarySignal,
  isAcceptedVulnSourceUrl,
  kevVulnerabilityPenalty,
  scoreHygiene,
  scoreSecurity,
  summarizeKevCounts,
  type BoomerResult,
  type OfficialRecords,
  type Research,
  type Signal,
} from "./scoring";
import {
  DAY,
  dayOf,
  directlyConfirmed,
  validDay,
  safePublicUrl,
  watchFor,
  type Episode,
} from "./incident-watch";
import { SHADOW_METHOD_VERSION } from "./history";

export const UNVERIFIED_CONTROL_POINTS = 13 + 14 + 8;
const points = { limited: 10, serious: 30, critical: 55 };
export const RISK_WEIGHTS = {
  history: 30,
  remediation: 25,
  supplyChain: 15,
  controls: 15,
  response: 10,
  resilience: 5,
};
const days = (a: string, b: string) =>
  Math.max(0, Math.floor((Date.parse(b) - Date.parse(a)) / DAY));
const unique = (values: string[]) => [...new Set(values)];
function median(values: number[]) {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  return (
    (sorted[Math.floor((sorted.length - 1) / 2)]! + sorted[Math.floor(sorted.length / 2)]!) / 2
  );
}
export function remediationStats(r: Research, official: OfficialRecords, now: number, domain = "") {
  type Evidence = {
    published: string[];
    releases: string[];
    open: string[];
    kev: boolean;
    kevOverdue: boolean;
    sources: string[];
  };
  const today = dayOf(now);
  const sample = new Map<string, Evidence>();
  function item(id: string | undefined | null) {
    if (!id || !/^CVE-\d{4}-\d+$/i.test(id)) return;
    const key = id.toUpperCase();
    if (!sample.has(key))
      sample.set(key, {
        published: [],
        releases: [],
        open: [],
        kev: false,
        kevOverdue: false,
        sources: [],
      });
    return sample.get(key)!;
  }
  for (const c of official.kev?.cves ?? []) {
    if (!validDay(c.dateAdded, now)) continue;
    const row = item(c.id);
    if (row) {
      row.kev = true;
      if (
        typeof c.dueDate === "string" &&
        /^\d{4}-\d{2}-\d{2}$/.test(c.dueDate) &&
        Number.isFinite(Date.parse(c.dueDate)) &&
        c.dueDate < today
      ) {
        row.kevOverdue = true;
      }
    }
  }
  for (const v of r.vulnerabilities ?? []) {
    if (
      !v?.source ||
      !safePublicUrl(v.source) ||
      !isAcceptedVulnSourceUrl(v.source, { domain, githubOrg: official.github?.org ?? null })
    ) {
      continue;
    }
    // A boolean web claim is context, never proof of a dated release or outstanding issue.
    const year = Number(v.id?.slice(4, 8));
    if (year >= new Date(now).getUTCFullYear() - 3 && year <= new Date(now).getUTCFullYear())
      item(v.id);
  }
  for (const c of official.cves ?? []) {
    if (!safePublicUrl(c.sourceUrl) || !validDay(c.published?.slice(0, 10), now)) continue;
    const row = item(c.id);
    if (!row) continue;
    row.kev ||= c.kev;
    row.published.push(c.published.slice(0, 10));
    if (validDay(c.openOn, now)) row.open.push(c.openOn);
    if (validDay(c.releaseOn, now)) row.releases.push(c.releaseOn);
    const shipped =
      c.fixSource === "github-release" ||
      c.fixSource === "csaf-advisory" ||
      c.fixSource === "vendor-advisory";
    if (
      shipped &&
      c.fixSourceUrl &&
      safePublicUrl(c.fixSourceUrl) &&
      validDay(c.fixDate?.slice(0, 10), now)
    ) {
      row.releases.push(c.fixDate!.slice(0, 10));
      row.sources.push(c.fixSourceUrl);
    }
    row.sources.push(c.sourceUrl);
  }
  const details = [...sample].map(([id, e]) => {
    const published = e.published.sort()[0] ?? null;
    const release = e.releases.sort()[0] ?? null;
    const open = e.open.sort().at(-1) ?? null;
    const conflict = !!(open && release && open >= release);
    const verifiedOpen = !!(!release && open && now - Date.parse(open) <= 30 * DAY);
    return {
      id,
      published,
      release,
      open,
      kev: e.kev,
      kevOverdue: e.kevOverdue,
      sources: unique(e.sources),
      verifiedOpen,
      lag: published && release && !conflict ? days(published, release) : null,
    };
  });
  const lags = details.flatMap((d) => (d.lag === null ? [] : [d.lag])).sort((a, b) => a - b);
  const openCount = details.filter((d) => d.verifiedOpen).length;
  const unknown = details.length - openCount - lags.length;
  const unknownPct = details.length ? Math.round((100 * unknown) / details.length) : null;
  const p50 = median(lags);
  const p90 = lags[Math.ceil(lags.length * 0.9) - 1] ?? null;
  const share = openCount / (openCount + lags.length || 1);

  const datedKevFixDayById = new Map<string, string>();
  const extraKevIds = new Set<string>();
  for (const d of details) {
    if (!d.kev) continue;
    extraKevIds.add(d.id);
    if (d.lag !== null && d.release !== null) {
      datedKevFixDayById.set(d.id, d.release);
    }
  }
  const kevSummary = summarizeKevCounts(official.kev, datedKevFixDayById, now, extraKevIds);
  const kevDated = kevSummary?.dated ?? 0;
  const kevTotal = kevSummary?.total ?? 0;
  const kevReview = kevSummary?.undated ?? 0;
  const rowOverdueTotal = details.filter((d) => d.kev && d.kevOverdue).length;
  const kevOverdue = kevSummary?.overdue ?? 0;
  const kevOverdueDated = kevSummary?.overdueDated ?? 0;
  const kevOverdueUndated = kevSummary?.overdueUndated ?? 0;
  const kevRemediatedBeforeDue = kevSummary?.remediatedBeforeDue ?? 0;

  const effectiveKev = official.kev
    ? {
        ...official.kev,
        overdue: Math.max(official.kev.overdue ?? 0, rowOverdueTotal),
      }
    : null;
  const kevPenalty = kevVulnerabilityPenalty(effectiveKev);
  const clampScore = (value: number) => Math.max(0, Math.min(100, Math.round(value)));
  const kevScore = clampScore(25 + kevPenalty);

  let score: number | null = null;
  let mode: "lag" | "blended" | "kev-only" | "no-data" = "no-data";
  if (lags.length >= 3 && p50 !== null) {
    const lagScore = Math.round(100 * share + (1 - share) * fixSpeedPenalty(p50));
    if (unknownPct !== null && unknownPct > 50) {
      const known = lags.length / details.length;
      score = clampScore(known * lagScore + (1 - known) * kevScore);
      mode = "blended";
    } else {
      score = lagScore;
      mode = "lag";
    }
  } else if (kevOverdue > 0 || kevReview > 0) {
    score = kevScore;
    mode = "kev-only";
  }

  return {
    score,
    mode,
    sample: details.length,
    dated: lags.length,
    open: openCount,
    unknown,
    unknownPct,
    p50,
    p90,
    kevTotal,
    kevDated,
    kevOverdue,
    kevOverdueDated,
    kevOverdueUndated,
    kevReview,
    kevRemediatedBeforeDue,
    kevSummary,
    kevPenalty,
    details,
  };
}
export function incidentHistory(events: Episode[], now: number) {
  const confirmed = events.filter(
    (e) =>
      !e.scoreHold &&
      directlyConfirmed(e, now) &&
      e.occurredOn &&
      now - Date.parse(e.occurredOn) <= 1825 * DAY,
  );
  const items = confirmed.flatMap((e) => {
    if (!e.impact || !e.occurredOn) return [];
    const age = Math.floor((now - Date.parse(e.occurredOn)) / DAY);
    return [{ id: e.id, age, impact: e.impact, points: points[e.impact] * 2 ** (-age / 365) }];
  });
  return {
    items,
    confirmed: confirmed.length,
    points: Math.min(
      65,
      items.reduce((sum, e) => sum + e.points, 0),
    ),
  };
}

function responseStats(episodes: Episode[], now: number) {
  const reviewed = episodes.filter(
    (e) =>
      directlyConfirmed(e, now) &&
      e.basis === "review" &&
      now - Date.parse(e.occurredOn!) <= 1825 * DAY,
  );
  const disclosure = median(reviewed.map((e) => days(e.occurredOn!, e.publishedOn)));
  const containment = median(
    reviewed.flatMap((e) => (e.containedOn ? [days(e.occurredOn!, e.containedOn)] : [])),
  );
  const recovery = median(
    reviewed.flatMap((e) => (e.recoveredOn ? [days(e.occurredOn!, e.recoveredOn)] : [])),
  );
  const lag = median(
    reviewed.flatMap((e) =>
      e.containedOn && e.recoveredOn
        ? [
            Math.max(
              days(e.occurredOn!, e.publishedOn),
              days(e.occurredOn!, e.containedOn),
              days(e.occurredOn!, e.recoveredOn),
            ),
          ]
        : [],
    ),
  );
  return {
    disclosure,
    containment,
    recovery,
    score: lag === null ? null : Math.round((100 * fixSpeedPenalty(lag)) / 60),
  };
}

export function compareMethods(
  current: BoomerResult,
  r: Research,
  official: OfficialRecords,
  episodes: Episode[],
  now: number,
) {
  const history = incidentHistory(episodes, now);
  const response = responseStats(episodes, now);
  const fixes = remediationStats(r, official, now, current.company.domain);
  const controls = scoreSecurity(
    { security_program: r.security_program },
    [],
    now,
    [],
    "",
    official.security ?? null,
  );
  // Keep v9 unknown-control treatment only when there is independent security evidence.
  const security =
    controls.score === null && history.items.length === 0
      ? null
      : Math.round(Math.min(100, (controls.score ?? UNVERIFIED_CONTROL_POINTS) + history.points));
  const unfloored = current.metrics.map((m) => ({
    ...m,
    breachFloor: false,
    score: m.rawScore ?? m.score,
  }));
  const withoutFloor = combine(unfloored).score;
  const candidate = unfloored.map((m) => {
    const score =
      m.key === "security" ? security : m.key === "vulnerabilities" ? fixes.score : m.score;
    return { ...m, score, noData: score === null };
  });
  const overall = combine(candidate);
  const watch = watchFor(episodes, now);
  // Independent security-only trial. Unknown dimensions never silently become 0.
  const hygiene = official.hygiene
    ? scoreHygiene({ ...official.hygiene, webPerformance: null }, current.company.domain).score
    : null;
  const controlScores = [
    controls.score === null ? null : (100 * controls.score) / 35,
    hygiene,
  ].filter((v): v is number => v !== null);
  const supplier = episodes.filter(
    (e) =>
      e.role === "supplier" &&
      e.finding === "confirmed" &&
      e.impact &&
      validDay(e.occurredOn, now) &&
      now - Date.parse(e.occurredOn) <= 1825 * DAY,
  );
  const components = {
    history: history.items.length ? Math.round((100 * history.points) / 65) : null,
    remediation: fixes.score,
    supplyChain: supplier.length
      ? Math.min(
          100,
          Math.round(
            supplier.reduce(
              (sum, e) =>
                sum +
                ((100 * points[e.impact!]) / 55) *
                  2 ** (-(now - Date.parse(e.occurredOn!)) / (365 * DAY)),
              0,
            ),
          ),
        )
      : null,
    controls: controlScores.length
      ? Math.round(controlScores.reduce((a, b) => a + b, 0) / controlScores.length)
      : null,
    response: response.score,
    resilience: current.metrics.find((m) => m.key === "reliability")?.score ?? null,
  };
  let coverage = 0,
    total = 0;
  for (const key of Object.keys(RISK_WEIGHTS) as (keyof typeof RISK_WEIGHTS)[]) {
    const value = components[key];
    if (value === null) continue;
    coverage += RISK_WEIGHTS[key];
    total += value * RISK_WEIGHTS[key];
  }
  const risk = coverage >= 60 && components.controls !== null ? Math.round(total / coverage) : null;
  const oldBlock =
    current.incomplete ||
    current.score === null ||
    current.score > 60 ||
    !!current.autoCookedReason;
  const newBlock =
    overall.incomplete || overall.score === null || overall.score > 60 || watch.level === "urgent";
  return {
    methodVersion: SHADOW_METHOD_VERSION,
    domain: current.company.domain,
    industry: current.industry,
    at: current.researchedAt,
    baseline: current.score,
    baselineMethod: current.methodVersion ?? null,
    withoutFloor,
    score: overall.score,
    oldBlock,
    newBlock,
    changed: oldBlock !== newBlock,
    alert: watch.level,
    confirmed: history.confirmed,
    controlPoints: controls.score,
    history,
    fixes,
    response,
    components,
    risk,
    coverage,
    metrics: candidate.map((m) => ({ key: m.key, score: m.score, weight: m.usedWeight })),
    missing: overall.missingMetrics,
  };
}

// Reuse the exact weights and scores that the paired comparison evaluated.
// Old breakdowns include the retired incident floor and KEV penalties.
export function publicV10(
  baseline: BoomerResult,
  pair?: Pick<ReturnType<typeof compareMethods>, "score" | "metrics" | "missing" | "confirmed"> & {
    fixes: Pick<ReturnType<typeof remediationStats>, "sample" | "dated"> &
      Partial<Pick<ReturnType<typeof remediationStats>, "mode" | "kevSummary">>;
  },
): BoomerResult {
  const { autoCookedReason, ...rest } = baseline;
  const metrics = baseline.metrics.map((m) => {
    const item = pair?.metrics.find((v) => v.key === m.key);
    const { rawScore, breachFloor, breakdown, kevSummary: _oldKevSummary, ...base } = m;
    const value = item?.score ?? null;
    const updated = {
      ...base,
      score: value,
      usedWeight: item?.weight ?? 0,
      noData: value === null,
    };
    if (!item) return { ...updated, explanation: "No matching v10 evidence is available." };
    if (m.key === "security") {
      return {
        ...updated,
        signals: m.signals.map((signal) =>
          signal.text.startsWith("Sub-processor hack (")
            ? { ...signal, text: signal.text.replace(/, \+\d+ pts\)/, ")") }
            : signal,
        ),
        explanation:
          value === null
            ? "Insufficient evidence of security controls or confirmed direct impact."
            : "Security controls and confirmed direct incidents determine this score. Incident points halve each year.",
      };
    }
    if (m.key === "vulnerabilities") {
      const KEV_CATALOG_URL = "https://www.cisa.gov/known-exploited-vulnerabilities-catalog";
      const fixes = pair?.fixes;
      const kevSummary = fixes?.kevSummary ?? null;
      const listingText = kevSummary ? formatKevListingSignal(kevSummary) : null;
      const existingSignals = (m.signals ?? []).map((s) =>
        listingText && /^CISA KEV lists\b/i.test(s.text) ? { ...s, text: listingText } : s,
      );
      const existingTexts = new Set(existingSignals.map((s) => s.text));
      const extraSignals: Signal[] = [];
      if (fixes?.mode === "blended") {
        const text = `Only ${fixes.dated} of ${fixes.sample} recent CVEs have a dated fix; the rest are scored from KEV exposure`;
        if (!existingTexts.has(text)) {
          extraSignals.push({ text, sourceUrl: KEV_CATALOG_URL });
        }
      }
      const summaryText = kevSummary ? formatKevSummarySignal(kevSummary) : null;
      if (summaryText && !existingTexts.has(summaryText)) {
        extraSignals.push({ text: summaryText, sourceUrl: KEV_CATALOG_URL });
      }
      const explanation =
        value === null
          ? "At least three dated fixes are required to measure remediation."
          : fixes?.mode === "kev-only"
            ? "Fewer than 3 dated fixes; scored from CISA KEV exposure"
            : fixes?.mode === "blended"
              ? "Verified open issues, dated fix lag, and CISA KEV exposure determine this score."
              : "Verified open issues and median time to a dated fix determine this score.";
      return {
        ...updated,
        ...(kevSummary ? { kevSummary } : {}),
        signals: [...extraSignals, ...existingSignals],
        explanation,
      };
    }
    return breakdown ? { ...updated, breakdown } : updated;
  });
  return {
    ...rest,
    metrics,
    methodVersion: SHADOW_METHOD_VERSION,
    score: pair?.score ?? null,
    rawScore: pair?.score ?? null,
    incomplete: pair?.score == null,
    missingMetrics: pair?.missing ?? metrics.map((m) => m.name),
    legacyIncidentFlag: Boolean(autoCookedReason || baseline.metrics.some((m) => m.breachFloor)),
    confirmedIncident: (pair?.confirmed ?? 0) > 0,
  };
}
