import type { Metric } from "./scoring";

export type MetricEvidenceState = "scored" | "provisional" | "partial" | "none";

// noData remains the legacy "excluded from scoring" flag. Compute on read
// so old reports get honest labels without revising their numbers or dates.
export function metricEvidence(m: Metric): MetricEvidenceState {
  if (m.score !== null && !m.noData)
    return m.remediation?.limitedWeight !== undefined ? "provisional" : "scored";
  return m.signals.length || m.remediation?.sample || m.kevSummary?.total ? "partial" : "none";
}

export function unscoredLabel(m?: Metric) {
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
  const missing = metrics.filter((m) => metricEvidence(m) === "none");
  const names = (rows: Metric[]) => rows.map((m) => m.name).join(", ");
  const lines = [];
  if (partial.length) lines.push(`Partial evidence for ${names(partial)}.`);
  if (missing.length) lines.push(`No data for ${names(missing)}.`);
  if (!lines.length) return null;
  const security = metrics.find((m) => m.key === "security");
  if (!security || security.noData || security.score === null)
    lines.push("The overall score requires a Security posture score.");
  else if (partial.length + missing.length === metrics.length - 1)
    lines.push("Only Security posture contributes to this score.");
  else
    lines.push(
      "Unscored metrics carry no weight. Their weight is redistributed across scored metrics.",
    );
  return lines.join(" ");
}
