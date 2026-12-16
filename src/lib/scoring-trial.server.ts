import type { BoomerResult } from "./scoring";
import { compareMethods } from "./scoring-v10";
import {
  DAY,
  directlyConfirmed,
  reconcileIncidents,
  watchFor,
  safePublicUrl,
  type IncidentInputs,
  type Report,
  type Episode,
} from "./incident-watch";
import { INCIDENT_REVIEWS } from "./incident-reviews.server";
import { feedOriginLabel, isHackNewerThanLookup, reportRevision } from "./daily-hacks";
import { CURRENT_METHOD_VERSION, SHADOW_METHOD_ANNOTATION, SHADOW_METHOD_VERSION } from "./history";

type Comparison = ReturnType<typeof compareMethods>;
type Observation = Omit<Comparison, "fixes" | "history"> & {
  fixes: Omit<Comparison["fixes"], "details">;
  historyPoints: number;
  evidence: string[];
};
export type TrialStore = {
  annotation: typeof SHADOW_METHOD_ANNOTATION;
  events: Episode[];
  latest: Comparison;
  observations: Observation[];
};
type Stored = BoomerResult & { _trial?: TrialStore; _incidentLedger?: Episode[] };

// A single database clock applies to all workers. No deployment or software upgrade
// can reset the start time. The final observation is retained after the window closes.
export const TRIAL_STATE_ID = "boomer_v10_trial";
export function trialIsActive(start: string | null | undefined, now: number) {
  const elapsed = now - Date.parse(start ?? "");
  return elapsed >= 0 && elapsed < 30 * DAY;
}

// Only publish a score for the exact public lookup it was calculated with. A new
// lookup after the trial can retain a private comparison from an earlier day.
function publicPreview(result: BoomerResult, latest?: Comparison): BoomerResult["scorePreview"] {
  if (
    !latest ||
    latest.methodVersion !== SHADOW_METHOD_VERSION ||
    result.methodVersion !== CURRENT_METHOD_VERSION ||
    latest.baselineMethod !== result.methodVersion ||
    latest.domain !== result.company.domain ||
    latest.at !== result.researchedAt ||
    !Number.isFinite(Date.parse(latest.at)) ||
    latest.baseline !== result.score ||
    (latest.score !== null &&
      (!Number.isInteger(latest.score) || latest.score < 0 || latest.score > 100))
  )
    return undefined;
  return { methodVersion: SHADOW_METHOD_VERSION, score: latest.score };
}

// Always reconstruct the preview here. Never serialize the stored comparison or decisions.
export function presentLookup(
  stored: Stored,
  reports: Report[],
  now: number,
  available = true,
): BoomerResult {
  const {
    _trial,
    _incidentLedger,
    scorePreview: savedPreview,
    reportRevisions,
    pendingBreachAlert: oldAlert,
    ...result
  } = stored;
  const pending = reports.find(
    (h) =>
      safePublicUrl(h.source_url) && isHackNewerThanLookup(h, result.researchedAt, reportRevisions),
  );
  const domain = result.company?.domain;
  if (!domain) return result;
  const preview = publicPreview(result, _trial?.latest);
  const events = reconcileIncidents({
    domain,
    now,
    reports,
    previous: _incidentLedger ?? _trial?.events ?? [],
    reviews: INCIDENT_REVIEWS,
  });
  const watch = watchFor(
    events,
    now,
    available && (!!_incidentLedger || _trial?.latest.at === result.researchedAt),
  );
  if (!available) watch.stale = true;
  // The legacy number is preserved during the experiment. Don't present the v9
  // keyword rule as independent confirmation of a disputed or unreviewed event.
  if (
    result.autoCookedReason &&
    !events.some((e) => directlyConfirmed(e, now) && now - Date.parse(e.occurredOn!) <= 1825 * DAY)
  ) {
    result.autoCookedReason =
      "The v9 five-year incident rule raised this score. Direct impact has not been verified in the incident review.";
    result.metrics = result.metrics.map((m) =>
      m.key === "security"
        ? {
            ...m,
            explanation: m.explanation
              .replace("disclosed incident", "reported incident")
              .replace("Confirmed breach/hack triggers", "The v9 incident rule triggers"),
          }
        : m,
    );
  }
  return {
    ...result,
    ...(preview ? { scorePreview: preview } : {}),
    incidentWatch: watch,
    ...(pending
      ? {
          pendingBreachAlert: {
            headline: pending.headline,
            date: pending.published_on,
            sourceUrl: pending.source_url,
            sourceLabel: feedOriginLabel(pending.product, null, pending.source_url).label,
          },
        }
      : {}),
  };
}
export function attachTrial(
  current: BoomerResult,
  input: IncidentInputs,
  previous: Partial<Stored> | null,
  recording = true,
): Stored {
  const prior = previous?._trial;
  const reportRevisions = [...new Set((input.reports ?? []).map(reportRevision))];
  try {
    const events = reconcileIncidents({
      ...input,
      previous: previous?._incidentLedger ?? prior?.events ?? [],
      reviews: input.reviews ?? INCIDENT_REVIEWS,
    });
    if (!recording) {
      return {
        ...current,
        reportRevisions,
        _incidentLedger: events,
        ...(prior ? { _trial: prior } : {}),
      };
    }
    const latest = compareMethods(
      current,
      input.research ?? {},
      input.official ?? {},
      events,
      input.now,
    );
    const { history, fixes, ...summary } = latest;
    const { details, ...fixStats } = fixes;
    const row: Observation = {
      ...summary,
      fixes: fixStats,
      historyPoints: history.points,
      evidence: events
        .filter((e) => e.finding === "confirmed")
        .map((e) => JSON.stringify([e.id, e.reviewedOn, e.status, e.role, e.impact])),
    };
    // Retain paired observations, never impute historical data from old v9 totals.
    const observations = (prior?.observations ?? []).filter(
      (r) => input.now - Date.parse(r.at) < 31 * DAY && r.at !== current.researchedAt,
    );
    observations.push(row);
    return {
      ...current,
      reportRevisions,
      _trial: {
        annotation: SHADOW_METHOD_ANNOTATION,
        latest,
        events,
        observations: observations.slice(-96),
      },
    };
  } catch {
    console.warn("Scoring trial skipped. Public scoring unaffected.");
    return { ...current, reportRevisions, ...(prior ? { _trial: prior } : {}) };
  }
}
