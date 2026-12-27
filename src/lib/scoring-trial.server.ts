import { trialComparison } from "./trial-v9/compare";
import { withRemediation } from "./remediation";
import { withReviewedControls } from "./control-review.server";
import type { BoomerResult } from "./scoring";
import { compareMethods, publicV10 } from "./scoring-v10";
import {
  DAY,
  reconcileIncidents,
  watchFor,
  safePublicUrl,
  type IncidentInputs,
  type Report,
  type Episode,
} from "./incident-watch";
import { INCIDENT_REVIEWS } from "./incident-reviews.server";
import { feedOriginLabel, isHackNewerThanLookup, reportRevision } from "./daily-hacks";
import {
  BASELINE_METHOD_VERSION,
  CURRENT_METHOD_VERSION,
  PREVIOUS_METHOD_VERSION,
  SHADOW_METHOD_ANNOTATION,
  SHADOW_METHOD_VERSION,
} from "./history";

type Comparison = ReturnType<typeof trialComparison>["latest"];
type Observation = Omit<Comparison, "fixes" | "history"> & {
  fixes: Omit<Comparison["fixes"], "details">;
  historyPoints: number;
  windowStart: string | null;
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

// A deployment may encounter old rows while the catalog is being restated.
// Use only an exact pair, never an old number relabeled as a v10 observation.
function fromBaseline(result: BoomerResult, latest?: Comparison) {
  const matches =
    latest?.methodVersion === SHADOW_METHOD_VERSION &&
    result.methodVersion === BASELINE_METHOD_VERSION &&
    latest.baselineMethod === result.methodVersion &&
    latest.domain === result.company.domain &&
    latest.at === result.researchedAt &&
    latest.baseline === result.score &&
    Number.isFinite(Date.parse(latest.at)) &&
    (latest.score === null ||
      (Number.isInteger(latest.score) && latest.score >= 0 && latest.score <= 100));
  if (matches) return publicV10(result, latest);
  // An unpaired stored score cannot be presented under any newer method.
  const { methodVersion: _unapplied, ...empty } = publicV10(result);
  return result.methodVersion ? { ...empty, methodVersion: result.methodVersion } : empty;
}

export function presentLookup(
  stored: Stored,
  reports: Report[],
  now: number,
  available = true,
  // A current-method analysis projection reads only these two trial fields.
  trialIncidents?: { events: Episode[] | null; at: string | null },
): BoomerResult {
  const {
    _trial,
    _incidentLedger,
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
  const isStoredV10 =
    result.methodVersion === CURRENT_METHOD_VERSION ||
    result.methodVersion === PREVIOUS_METHOD_VERSION ||
    result.methodVersion === "v11-ai-native" ||
    result.methodVersion === "v10.10-rank-rate-of-change" ||
    result.methodVersion === SHADOW_METHOD_VERSION ||
    result.methodVersion === "v10.1-documented-controls" ||
    result.methodVersion === "v10.1-review-pending" ||
    result.methodVersion === "v10.2-review-pending" ||
    result.methodVersion === "v10.3-vendor-advisories" ||
    result.methodVersion === "v10.4-discovery-floor" ||
    result.methodVersion === "v10.5-vendor-fix-dates" ||
    result.methodVersion === "v10.6-stable-evidence" ||
    result.methodVersion === "v10.7-verified-vuln-sources" ||
    result.methodVersion === "v10.8-partial-evidence" ||
    result.methodVersion === "v10.9-ai-forward" ||
    result.methodVersion === "v10.9.1-ai-forward" ||
    result.methodVersion === "v10.9.2-weights" ||
    result.methodVersion === "v10.9.3-tool-tiers" ||
    result.methodVersion === "v10.9.4-unknown-hurts";
  const migrated =
    !isStoredV10 && Array.isArray(result.metrics) ? fromBaseline(result, _trial?.latest) : result;
  const published = withReviewedControls(migrated, now, false, false);
  const events = reconcileIncidents({
    domain,
    now,
    reports,
    previous: _incidentLedger ?? _trial?.events ?? trialIncidents?.events ?? [],
    reviews: INCIDENT_REVIEWS,
  });
  const watch = watchFor(
    events,
    now,
    available &&
      (!!_incidentLedger || (_trial?.latest.at ?? trialIncidents?.at) === result.researchedAt),
  );
  if (!available) watch.stale = true;
  return {
    ...published,
    incidentWatch: watch,
    ...(!available ? { feedUnavailable: true } : {}),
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
  historicalInput: IncidentInputs = input,
  windowStart: string | null = null,
): Stored {
  const prior = previous?._trial;
  const reportRevisions = [...new Set((input.reports ?? []).map(reportRevision))];
  try {
    const events = reconcileIncidents({
      ...input,
      previous: previous?._incidentLedger ?? prior?.events ?? [],
      reviews: input.reviews ?? INCIDENT_REVIEWS,
    });
    const live = compareMethods(
      current,
      input.research ?? {},
      input.official ?? {},
      events,
      input.now,
    );
    const reviewed = withReviewedControls(
      publicV10(current, live),
      input.now,
      previous?.incomplete === true || Boolean(previous?.annualControl),
    );
    const publishedRaw = withRemediation(
      reviewed,
      live.fixes,
      input.official?.cves ?? [],
      input.now,
    );
    const published = {
      ...publishedRaw,
      rawScore: publishedRaw.incomplete ? null : publishedRaw.score,
    };
    if (!recording) {
      return {
        ...published,
        reportRevisions,
        _incidentLedger: events,
        ...(prior ? { _trial: prior } : {}),
      };
    }
    let pair: ReturnType<typeof trialComparison>;
    try {
      pair = trialComparison(current, {
        ...historicalInput,
        previous: prior?.events ?? [],
        reviews: historicalInput.reviews ?? INCIDENT_REVIEWS,
      });
    } catch {
      console.warn("Private scoring observation unavailable. Public score unaffected.");
      return {
        ...published,
        reportRevisions,
        _incidentLedger: events,
        ...(prior ? { _trial: prior } : {}),
      };
    }
    const { latest, events: trialEvents } = pair;
    const { history, fixes, ...summary } = latest;
    const { details, ...fixStats } = fixes;
    const row: Observation = {
      ...summary,
      fixes: fixStats,
      windowStart,
      historyPoints: history.points,
      evidence: trialEvents
        .filter((e) => e.finding === "confirmed")
        .map((e) => JSON.stringify([e.id, e.reviewedOn, e.status, e.role, e.impact])),
    };
    // Retain paired observations, never impute historical data from old v9 totals.
    const observations = (prior?.observations ?? []).filter(
      (r) => r.at !== current.researchedAt || r.inputRevision !== latest.inputRevision,
    );
    observations.push(row);
    return {
      ...published,
      reportRevisions,
      _incidentLedger: events,
      _trial: {
        annotation: SHADOW_METHOD_ANNOTATION,
        latest,
        events: trialEvents,
        observations,
      },
    };
  } catch {
    throw new Error("Unable to calculate the score from this evidence.");
  }
}
