import { safePublicUrl } from "./incident-watch";
import { parseStrictDay } from "./strict-date";
import {
  WEIGHTS,
  combine,
  fixSpeedPenalty,
  type BoomerResult,
  type CveOfficialRecord,
  type RemediationEvidence,
  type Signal,
} from "./scoring";
import type { remediationStats } from "./scoring-v10";

type Fixes = ReturnType<typeof remediationStats>;

function verifiedVersions(records: readonly CveOfficialRecord[], now: number) {
  const fixed = new Map<string, string>();
  for (const row of records) {
    const url = row.fixedVersionSource;
    if (
      !url ||
      !safePublicUrl(url) ||
      !safePublicUrl(row.sourceUrl) ||
      !parseStrictDay(row.published, now)
    )
      continue;
    const id = row.id.toUpperCase();
    const source = new URL(url);
    const cna = url === "https://cveawg.mitre.org/api/cve/" + id;
    const ghsa =
      source.origin === "https://github.com" &&
      /^\/[^/]+\/[^/]+\/security\/advisories\/GHSA-[a-z0-9]{4}-[a-z0-9]{4}-[a-z0-9]{4}$/i.test(
        source.pathname,
      );
    if (cna || ghsa) fixed.set(id, url);
  }
  return fixed;
}

// Public overlay only. Do not change the paired trial, infer a fix from an
// advisory date, or count an unconfirmed claim as an open issue.
export function withRemediation(
  result: BoomerResult,
  fixes: Fixes,
  records: readonly CveOfficialRecord[],
  now: number,
): BoomerResult {
  const metric = result.metrics.find((m) => m.key === "vulnerabilities");
  if (!metric || metric.score !== null || fixes.score !== null) return result;
  const versions = verifiedVersions(records, now);
  // details are already deduplicated by CVE. An undated status cannot settle
  // conflicting reports or supersede an explicit release.
  const fixed = fixes.details.filter(
    (d) => d.published && !d.open && !d.release && versions.has(d.id),
  );
  const open = fixes.details.filter((d) => d.verifiedOpen && !versions.has(d.id));
  const dated = fixes.details.filter((d) => d.lag !== null);
  const evidence: RemediationEvidence = {
    mode: "insufficient",
    sample: fixes.sample,
    dated: dated.length,
    open: open.length,
    fixedWithoutDate: fixed.length,
    medianDays: fixes.p50,
  };
  let score: number | null = null;
  let explanation: string;
  const added: Signal[] = [];
  // Existing 3+ lag and KEV rules take precedence. A small sample cannot
  // displace a known-exploitation score.
  const timed = dated.length > 0 && fixes.p50 !== null;
  const covered = (timed ? dated.length : fixed.length) + open.length;
  if (covered > 0) {
    const shareOpen = open.length / covered;
    const timingPenalty = fixes.p50 !== null ? fixSpeedPenalty(fixes.p50) : 0;
    score = Math.round(100 * shareOpen + (1 - shareOpen) * timingPenalty);
    evidence.mode = timed ? "limited-lag" : "status-only";
    const vulnBase = WEIGHTS.vulnerabilities;
    // Full base weight (5.6%) is earned at three dated fixes (5.6/3% ≈ 1.87% per dated fix).
    // Status alone can contribute at most 1/3 of base weight (5.6/3% ≈ 1.87%),
    // at 1/6 of base weight per verified issue (5.6/6% ≈ 0.93%).
    // Further discount majority-unknown samples.
    const perDatedCap = vulnBase / 3;
    const maxStatusCap = vulnBase / 3;
    const perStatusCap = vulnBase / 6;
    const cap = timed ? perDatedCap * dated.length : Math.min(maxStatusCap, perStatusCap * covered);
    const weight = cap * Math.min(1, (2 * covered) / fixes.sample);
    evidence.limitedWeight = weight;
    const basis = timed
      ? `${dated.length} dated ${dated.length === 1 ? "fix" : "fixes"}, median ${fixes.p50} days from disclosure, ${open.length} verified open.`
      : `Patch status only. ${fixed.length} confirmed fixed, ${open.length} verified open. This measures the open share. Fix speed is unknown.`;
    explanation = `${basis} ${covered} of ${fixes.sample} sampled records contributed. Reduced weight for limited evidence.`;
    for (const d of timed ? dated : fixed) {
      const sourceUrl = timed ? d.sources.at(-1) : versions.get(d.id);
      if (!sourceUrl) continue;
      added.push({
        text: timed
          ? `${d.id} · Release ${d.release}, disclosed ${d.published}`
          : `${d.id} · Fixed version confirmed, release date unavailable`,
        sourceUrl,
        moreSources: d.sources.filter((url) => url !== sourceUrl),
      });
    }
    for (const d of open) {
      added.push({
        text: `${d.id} · Confirmed open on ${d.open}`,
        sourceUrl: `https://cveawg.mitre.org/api/cve/${d.id}`,
      });
    }
  } else {
    explanation =
      metric.signals.length || fixes.sample
        ? "The sources do not establish a dated fix, a verified fixed version, a recent open issue or qualifying CISA KEV exposure."
        : "No public remediation records were available for this company.";
  }
  // Keep the original dated citation (and any additional sources) when
  // available. Upgrade weak or conflicting display text in place.
  const replaced = new Set<Signal>();
  const signals = added.map((item) => {
    const id = item.text.split(" ")[0]!;
    const prior = metric.signals.find(
      (s) => s.text.startsWith(id + " ") || s.text.startsWith(id + ":"),
    );
    if (!prior) return item;
    replaced.add(prior);
    if (
      evidence.mode === "limited-lag" &&
      (/^CVE-\d+-\d+ fixed \d{4}-/.test(prior.text) ||
        /fix date from (?:GitHub release|vendor CSAF advisory)/i.test(prior.text))
    )
      return prior;
    const extras = [
      ...new Set([
        ...(item.moreSources ?? []),
        prior.sourceUrl,
        prior.evidenceUrl,
        ...(prior.moreSources ?? []),
      ]),
    ].filter((url): url is string => Boolean(url && url !== item.sourceUrl && safePublicUrl(url)));
    return { ...item, moreSources: extras };
  });
  const metrics = result.metrics.map((m) =>
    m === metric
      ? {
          ...m,
          score,
          noData: score === null,
          explanation,
          remediation: evidence,
          signals: [...signals, ...m.signals.filter((s) => !replaced.has(s))],
        }
      : { ...m },
  );
  // Recombine only if this public overlay actually changed a numeric metric.
  if (score !== metric.score) {
    const combined = combine(metrics);
    return {
      ...result,
      ...combined,
      rawScore: combined.incomplete ? null : combined.score,
      metrics,
    };
  }
  return { ...result, metrics };
}
