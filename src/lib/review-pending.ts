// Pure review-pending and thin-evidence evaluators. Browser-safe: no network, no I/O.
import { canonicalSourceUrl, dedupeSourceUrls } from "./canonical-url";
import { classifyIncident, isIncidentSubject } from "./incidents";
import type { Episode } from "./incident-watch";
import { cookedLevel, type CookedLevel } from "./levels";
import type { BoomerResult } from "./scoring";
import { parseStrictDay, strictDayToUtcMs } from "./strict-date";

const DAY_MS = 86_400_000;
const FIVE_YEARS_MS = 5 * 365 * DAY_MS;
const THREE_YEARS_MS = 3 * 365 * DAY_MS;
const CATALOG_MATCH_WINDOW_MS = 180 * DAY_MS;
const KEV_CATALOG_URL = "https://www.cisa.gov/known-exploited-vulnerabilities-catalog";

export const REVIEW_PENDING_BADGE = "Incident review pending";
export const REVIEW_PENDING_LINE =
  "We've got receipts we haven't finished reading. Score may move once these are reviewed.";
export const THIN_EVIDENCE_TAG = "Thin evidence";
export const THIN_EVIDENCE_MIN_METRICS = 3;
export const KEV_PENDING_MIN_COUNT = 3;

export type ReviewPendingReason = {
  kind: "filing" | "report" | "kev";
  text: string;
  sources: string[];
};

export type ReviewPendingAssessment = {
  pending: boolean;
  reasons: string[];
  details: ReviewPendingReason[];
};

export type ThinEvidenceAssessment = {
  thin: boolean;
  scoredMetrics: number;
  totalMetrics: number;
  message: string | null;
};

const DISPUTED_RE =
  /\b(?:den(?:y|ies|ied)|false claim|no (?:evidence|sign|indication|confirmation)|not breached|refutes?|debunks?)\b/i;

function normalizeUrl(raw: string | undefined | null): string | null {
  if (!raw || typeof raw !== "string") return null;
  try {
    const parsed = new URL(raw.trim());
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return null;
    if (parsed.username || parsed.password) return null;
    return parsed.toString();
  } catch {
    return null;
  }
}

function parseDateInfo(
  raw: string | undefined | null,
  refNow?: number,
): { day: string | null; ms: number | null } {
  const day = parseStrictDay(raw, refNow);
  return {
    day,
    ms: strictDayToUtcMs(day),
  };
}

function resolveReferenceNow(result: BoomerResult, nowMs?: number): number {
  if (typeof nowMs === "number" && Number.isFinite(nowMs)) return nowMs;
  const asOfMs = Date.parse(result.incidentWatch?.asOf ?? "");
  const researchedMs = Date.parse(result.researchedAt ?? "");
  const best = Math.max(
    Number.isFinite(asOfMs) ? asOfMs : 0,
    Number.isFinite(researchedMs) ? researchedMs : 0,
  );
  return best > 0 ? best : Date.now();
}

function withinAge(
  rawDate: string | undefined | null,
  refNow: number,
  windowMs: number,
): { ok: boolean; day: string | null; ms: number | null } {
  const info = parseDateInfo(rawDate, refNow);
  if (info.ms === null) return { ok: true, ...info };
  return { ok: info.ms <= refNow && refNow - info.ms <= windowMs, ...info };
}

function isCoveredByAdjudicated(
  sources: readonly string[],
  itemDay: string | null,
  itemMs: number | null,
  adjudicated: readonly Episode[],
  coveredUrls: ReadonlySet<string>,
): boolean {
  if (sources.some((url) => coveredUrls.has(canonicalSourceUrl(url)))) return true;
  for (const ep of adjudicated) {
    if (ep.basis === "review") {
      if (!itemDay || itemDay <= ep.reviewedOn) return true;
    } else if (ep.basis === "catalog") {
      if (itemMs === null) return true;
      const catalogMs = Date.parse(ep.occurredOn ?? ep.publishedOn);
      if (Number.isFinite(catalogMs) && Math.abs(itemMs - catalogMs) <= CATALOG_MATCH_WINDOW_MS) {
        return true;
      }
    }
  }
  return false;
}

export function assessReviewPending(result: BoomerResult, nowMs?: number): ReviewPendingAssessment {
  const refNow = resolveReferenceNow(result, nowMs);
  const domain = (result.company?.domain ?? "").trim().toLowerCase();
  const companyName = (result.company?.name ?? "").trim();
  const episodes = result.incidentWatch?.incidents ?? [];

  const adjudicated = episodes.filter(
    (e) =>
      (!domain || e.domain === domain) &&
      (e.basis === "review" || e.basis === "catalog") &&
      e.finding !== "rejected",
  );
  const coveredUrls = new Set<string>();
  for (const ep of adjudicated) {
    for (const s of ep.sources ?? []) {
      const clean = normalizeUrl(s);
      if (clean) coveredUrls.add(canonicalSourceUrl(clean));
    }
  }

  const filingByKey = new Map<string, string>();
  const reportByKey = new Map<string, string>();

  const addFiling = (key: string, url: string) => {
    const canon = url ? canonicalSourceUrl(url) : key;
    if (!filingByKey.has(canon)) filingByKey.set(canon, url);
  };
  const addReport = (key: string, url: string) => {
    const canon = url ? canonicalSourceUrl(url) : key;
    if (!reportByKey.has(canon)) reportByKey.set(canon, url);
  };

  for (const e of episodes) {
    if (domain && e.domain !== domain) continue;
    if (
      e.basis === "review" ||
      e.basis === "catalog" ||
      e.basis === "supplier" ||
      e.role === "supplier" ||
      e.finding === "rejected"
    ) {
      continue;
    }
    const urls = (e.sources ?? []).map(normalizeUrl).filter((u): u is string => u !== null);
    const primaryUrl = urls[0] ?? normalizeUrl(e.id) ?? "";
    const dateCandidate = e.publishedOn || e.firstSeen;
    if (e.basis === "filing") {
      const age = withinAge(dateCandidate, refNow, FIVE_YEARS_MS);
      if (!age.ok) continue;
      if (isCoveredByAdjudicated(urls, age.day, age.ms, adjudicated, coveredUrls)) continue;
      addFiling(primaryUrl || `episode:${e.id}`, primaryUrl);
    } else if (e.basis === "report") {
      if (e.finding === "disputed") continue;
      const headline = e.headline ?? "";
      if (headline && /^Sub-processor hack\b/i.test(headline)) continue;
      if (headline && classifyIncident(headline) === "availability") continue;
      const age = withinAge(dateCandidate, refNow, THREE_YEARS_MS);
      if (!age.ok) continue;
      if (isCoveredByAdjudicated(urls, age.day, age.ms, adjudicated, coveredUrls)) continue;
      addReport(primaryUrl || `episode:${e.id}`, primaryUrl);
    }
  }

  const securityMetric = result.metrics.find((m) => m.key === "security");
  for (const signal of securityMetric?.signals ?? []) {
    const text = signal.text ?? "";
    if (/^Sub-processor hack\b/i.test(text) || /^SEC Form 10-K\b/i.test(text)) continue;

    const cleanPrimary = normalizeUrl(signal.sourceUrl);
    const urls = [cleanPrimary, ...(signal.moreSources ?? []).map(normalizeUrl)].filter(
      (u): u is string => u !== null,
    );
    const primaryUrl = urls[0] ?? "";

    const secMatch = /^SEC filing\s+8-K(?:\/A)?\s*(?:\(([^)]+)\))?.*Item\s+1\.05\b/i.exec(text);
    if (secMatch) {
      const age = withinAge(secMatch[1], refNow, FIVE_YEARS_MS);
      if (!age.ok) continue;
      if (isCoveredByAdjudicated(urls, age.day, age.ms, adjudicated, coveredUrls)) continue;
      addFiling(primaryUrl || `signal:${text}`, primaryUrl);
      continue;
    }

    const disclosedMatch = /^Disclosed incident(?:\s*\(([^)]+)\))?:\s*(.+)$/i.exec(text);
    if (disclosedMatch) {
      const summary = disclosedMatch[2] ?? "";
      if (classifyIncident(summary) !== "security") continue;
      const age = withinAge(disclosedMatch[1], refNow, THREE_YEARS_MS);
      if (!age.ok) continue;
      if (isCoveredByAdjudicated(urls, age.day, age.ms, adjudicated, coveredUrls)) continue;
      addReport(primaryUrl || `signal:${text}`, primaryUrl);
      continue;
    }

    const newsMatch =
      /^News:\s*(.+?)(?:\s*\((\d{4}(?:-\d{2}(?:-\d{2})?)?|date unknown)\))?(?:\s*·\s*\d+\s*sources)?$/i.exec(
        text,
      );
    if (newsMatch) {
      const title = newsMatch[1]?.trim() ?? "";
      if (!title || DISPUTED_RE.test(title)) continue;
      if (classifyIncident(title) !== "security") continue;
      const shortName = companyName
        .replace(/,?\s+\b(?:Inc\.?|Corp\.?|Corporation|LLC|Ltd\.?|L\.P\.?|PLC|Co\.?)$/i, "")
        .trim();
      const subjectOk =
        !companyName ||
        isIncidentSubject(title, companyName) ||
        (shortName.length >= 2 && shortName !== companyName && isIncidentSubject(title, shortName));
      if (!subjectOk) continue;
      const age = withinAge(newsMatch[2], refNow, THREE_YEARS_MS);
      if (!age.ok) continue;
      if (isCoveredByAdjudicated(urls, age.day, age.ms, adjudicated, coveredUrls)) continue;
      addReport(primaryUrl || `signal:${text}`, primaryUrl);
    }
  }

  if (!result.incidentWatch && result.pendingBreachAlert) {
    const alert = result.pendingBreachAlert;
    const alertUrl = normalizeUrl(alert.sourceUrl) ?? "";
    const age = withinAge(alert.date, refNow, THREE_YEARS_MS);
    if (
      age.ok &&
      classifyIncident(alert.headline) === "security" &&
      !DISPUTED_RE.test(alert.headline)
    ) {
      if (alert.sourceLabel === "SEC 8-K") {
        addFiling(alertUrl || `alert:${alert.headline}`, alertUrl);
      } else {
        addReport(alertUrl || `alert:${alert.headline}`, alertUrl);
      }
    }
  }

  const details: ReviewPendingReason[] = [];
  const filingUrls = dedupeSourceUrls([...filingByKey.values()].filter(Boolean));
  if (filingByKey.size > 0) {
    const n = filingByKey.size;
    details.push({
      kind: "filing",
      text:
        n === 1
          ? "1 SEC 8-K Item 1.05 filing, not reviewed yet"
          : `${n} SEC 8-K Item 1.05 filings, not reviewed yet`,
      sources: filingUrls.slice(0, 5),
    });
  }

  const reportUrls = dedupeSourceUrls([...reportByKey.values()].filter(Boolean));
  if (reportByKey.size > 0) {
    const n = reportByKey.size;
    details.push({
      kind: "report",
      text:
        n === 1
          ? "1 reported security incident, not reviewed yet"
          : `${n} reported security incidents, not reviewed yet`,
      sources: reportUrls.slice(0, 5),
    });
  }

  const vulnMetric = result.metrics.find((m) => m.key === "vulnerabilities");
  if (vulnMetric) {
    let pastDueUndated = 0;
    let undatedOnly = 0;
    const vulnSignals = vulnMetric.signals ?? [];

    const pastDueSignal = vulnSignals
      .map((s) =>
        /^CISA KEV:\s*(\d+)\s+CVEs?\s+past due date,\s*(\d+)\s+with a dated fix/i.exec(s.text),
      )
      .find((m): m is RegExpExecArray => m !== null);
    const undatedSignal = vulnSignals
      .map((s) =>
        /^CISA KEV:\s*(\d+)\s+CVEs?\s+with no dated fix,\s*(\d+)\s+with a dated fix/i.exec(s.text),
      )
      .find((m): m is RegExpExecArray => m !== null);

    if (pastDueSignal) {
      pastDueUndated = Number(pastDueSignal[1]);
    } else if (undatedSignal) {
      undatedOnly = Number(undatedSignal[1]);
    } else {
      const listSignal = vulnSignals
        .map((s) => /^CISA KEV lists\s+(\d+)\s+.+?\(([^)]*)\)\s*$/i.exec(s.text))
        .find((m): m is RegExpExecArray => m !== null);
      if (listSignal) {
        const totalKev = Number(listSignal[1]);
        const overdueMatch = /;\s*(\d+)\s+past CISA due date/i.exec(listSignal[2] ?? "");
        const overdueKev = overdueMatch ? Number(overdueMatch[1]) : 0;
        const officialCountMatch =
          /Official dated fixes: fixed within 30 days:\s*\d+\s+of\s+(\d+)/i.exec(
            vulnMetric.explanation ?? "",
          );
        const datedCveSignals = vulnSignals.filter((s) =>
          /^CVE-\d{4}-\d+(?::\s*fixed in \d+ days|\s+fixed\s+\d{4}-\d{2}-\d{2})/i.test(s.text),
        ).length;
        const knownDated = officialCountMatch ? Number(officialCountMatch[1]) : datedCveSignals;
        if (overdueKev > 0) {
          pastDueUndated = Math.max(0, overdueKev - knownDated);
        } else {
          undatedOnly = Math.max(0, totalKev - knownDated);
        }
      }
    }

    const cveUrls = dedupeSourceUrls(
      vulnSignals
        .filter((s) => /^CVE-\d{4}-\d+\b/i.test(s.text))
        .map((s) => normalizeUrl(s.sourceUrl))
        .filter((u): u is string => u !== null),
    ).slice(0, 3);

    if (pastDueUndated >= KEV_PENDING_MIN_COUNT) {
      details.push({
        kind: "kev",
        text: `${pastDueUndated} CISA KEVs past due, no dated fix found`,
        sources: [KEV_CATALOG_URL, ...cveUrls],
      });
    } else if (undatedOnly >= KEV_PENDING_MIN_COUNT) {
      details.push({
        kind: "kev",
        text: `${undatedOnly} CISA KEVs with no dated fix found`,
        sources: [KEV_CATALOG_URL, ...cveUrls],
      });
    }
  }

  return {
    pending: details.length > 0,
    reasons: details.map((d) => d.text),
    details,
  };
}

export function assessThinEvidence(result: Pick<BoomerResult, "metrics">): ThinEvidenceAssessment {
  const metrics = result.metrics ?? [];
  const scoredMetrics = metrics.filter((m) => !m.noData && m.score !== null).length;
  const totalMetrics = Math.max(6, metrics.length);
  const thin = scoredMetrics < THIN_EVIDENCE_MIN_METRICS;
  return {
    thin,
    scoredMetrics,
    totalMetrics,
    message: thin
      ? `Thin evidence: only ${scoredMetrics} of ${totalMetrics} metrics had public data. Take this one with a grain of salt.`
      : null,
  };
}

export function displayVerdict(
  result: BoomerResult,
  review: ReviewPendingAssessment = assessReviewPending(result),
): {
  label: string;
  shortLabel: string;
  pending: boolean;
  level: CookedLevel | null;
} {
  if (result.incomplete || result.score === null) {
    return { label: "Incomplete", shortLabel: "Incomplete", pending: false, level: null };
  }
  const level = cookedLevel(result.score);
  if (review.pending) {
    return {
      label: REVIEW_PENDING_BADGE,
      shortLabel: REVIEW_PENDING_BADGE,
      pending: true,
      level,
    };
  }
  return { label: level.name, shortLabel: level.short, pending: false, level };
}
