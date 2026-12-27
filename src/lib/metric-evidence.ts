import type { Metric } from "./scoring";
import { safePublicUrl } from "./plain-url";

export function aiReviewedOn(metric?: Metric) {
  return metric?.aiNative?.reviewedOn ?? metric?.neutralAiReview?.reviewedOn;
}

// A source can explain why a review stayed neutral without being a scoring signal.
export function neutralReviewSources(metric?: Metric) {
  return (metric?.neutralAiReview?.sources ?? []).flatMap((raw) => {
    const url = safePublicUrl(raw);
    return url ? [url] : [];
  });
}

export type MetricEvidenceState = "scored" | "provisional" | "partial" | "none" | "assumed";

export function evidenceCoverage(metrics: readonly Metric[]) {
  const inputs = metrics.map((m) => {
    const counted = !m.noData && m.score !== null;
    const checks =
      m.key === "rateOfChange"
        ? m.breakdown?.slice(0, 2)
        : m.key === "agentic"
          ? m.breakdown
          : undefined;
    const defaults = counted
      ? (checks?.filter((b) => b.status === "unknown").map((b) => b.label) ?? [])
      : [];
    const assumed =
      counted &&
      (m.key === "rateOfChange"
        ? !checks?.length
          ? !m.signals?.length
          : checks.every((b) => b.status === "unknown")
        : m.key === "agentic" &&
          !!checks?.length &&
          checks.every((b) => b.status === "unknown") &&
          !m.signals?.length);
    return {
      key: m.key,
      state: !counted
        ? ("unavailable" as const)
        : assumed
          ? ("assumed" as const)
          : ("observed" as const),
      weight: counted ? m.usedWeight : 0,
      defaults,
    };
  });
  return {
    observed: inputs.filter((x) => x.state === "observed").length,
    assumed: inputs.filter((x) => x.state === "assumed").length,
    unavailable: inputs.filter((x) => x.state === "unavailable").length,
    inputs,
  };
}

// noData remains the legacy "excluded from scoring" flag. Compute on read
// so old reports get honest labels without revising their numbers or dates.
export function metricEvidence(m: Metric): MetricEvidenceState {
  if (evidenceCoverage([m]).assumed) return "assumed";
  if (m.score !== null && !m.noData)
    return m.remediation?.limitedWeight !== undefined ? "provisional" : "scored";
  return m.signals.length || m.remediation?.sample || m.kevSummary?.total ? "partial" : "none";
}

export function unscoredLabel(m?: Metric) {
  if (m?.neutralAiReview) return "Reviewed, neutral";
  return m && metricEvidence(m) === "partial" ? "Partial evidence" : "No data";
}

export function metricExplanation(m: Metric) {
  if (metricEvidence(m) !== "partial") return m.explanation;
  switch (m.key) {
    case "deployment":
      return "Release information was found. Measuring cadence requires three distinct release dates in 180 days or a clear, sourced release frequency.";
    case "vulnerabilities":
      return m.remediation
        ? m.explanation
        : "This saved assessment lacked enough dated fixes or qualifying exposure to score remediation. A patch mention alone cannot establish how quickly it shipped.";
    case "security":
      return "The cited reports do not yet verify a security program, a qualifying control or direct incident impact. The overall score remains incomplete.";
    default:
      return m.explanation;
  }
}

export function coverageNote(metrics: Metric[]) {
  const partial = metrics.filter((m) => metricEvidence(m) === "partial");
  const missing = metrics.filter((m) => !m.neutralAiReview && metricEvidence(m) === "none");
  const names = (rows: Metric[]) => rows.map((m) => m.name).join(", ");
  const lines = [];
  const assumed = metrics.filter((m) => metricEvidence(m) === "assumed");
  if (assumed.length) lines.push("Only defaults were available for " + names(assumed) + ".");
  if (partial.length) lines.push(`Partial evidence for ${names(partial)}.`);
  if (metrics.some((m) => m.neutralAiReview))
    lines.push("The AI review found no qualifying evidence. This component stays at 50.");
  if (missing.length) lines.push(`No data for ${names(missing)}.`);
  if (!lines.length) return null;
  const security = metrics.find((m) => m.key === "security");
  if (!security || security.noData || security.score === null)
    lines.push("The overall score requires a Security posture score.");
  else if (metrics.some((m) => m.key === "aiNative"))
    lines.push(
      "Missing evidence stays at 50 within its allotted weight. It gives other metrics no extra weight.",
    );
  else if (partial.length + missing.length === metrics.length - 1)
    lines.push("Only Security posture contributes to this score.");
  else if (partial.length || missing.length)
    lines.push(
      "Unscored metrics carry no weight. Their weight is redistributed across scored metrics.",
    );
  return lines.join(" ");
}
