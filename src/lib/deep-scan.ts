import { unscoredLabel } from "./metric-evidence";
import { CURRENT_METHOD_VERSION } from "./history";
import {
  AGENTIC_CHECKLIST_POINTS,
  applyBreachFloor,
  rawScoreFromMetrics,
  readinessMetric,
  isUrl,
  type BoomerResult,
  type MetricKey,
} from "./scoring";
import { dedupeSourceUrls } from "./canonical-url";

export { isMonetizationEnabled } from "./monetization";

export type ScanCadence = "weekly" | "every_other_day" | "daily";

export type MonitoringPlanQuote = {
  monthlyPriceUsd: number;
  companyCount: number;
  cadence: ScanCadence;
  monthlyCredits: number;
  scansIncluded: number;
  label: string;
};

export type CreditTopupPackId = "single-scan" | "pack-5" | "pack-20";

export type CreditTopupPack = {
  id: CreditTopupPackId;
  name: string;
  priceUsd: number;
  credits: number;
  scansIncluded: number;
  savingsBadge?: string;
  description: string;
};

export const WORK_CREDIT_COSTS = {
  trackingScan: 0,
  hackAlert: 0,
  subprocessorAlert: 0,
  subprocessorRefresh: 25,
  competitorDiff: 50,
  deepScan: 100,
} as const;

export const CADENCE_LABELS: Record<
  ScanCadence,
  { label: string; short: string; intervalDays: number }
> = {
  weekly: { label: "Weekly tracking", short: "Weekly", intervalDays: 7 },
  every_other_day: { label: "Every 2 days", short: "Every 2d", intervalDays: 2 },
  daily: { label: "Daily tracking", short: "Daily", intervalDays: 1 },
};

export function quoteMonitoringPlan(config: {
  companyCount: number;
  cadence: ScanCadence;
}): MonitoringPlanQuote {
  const rawCount = Number.isFinite(config.companyCount) ? config.companyCount : 5;
  const companyCount = Math.max(5, Math.min(100, Math.round(rawCount / 5) * 5));

  let monthlyPriceUsd: number;
  let monthlyCredits: number;
  if (config.cadence === "weekly") {
    monthlyPriceUsd = 39 + companyCount * 2;
    monthlyCredits = 100 + companyCount * 10;
  } else if (config.cadence === "every_other_day") {
    monthlyPriceUsd = 49 + companyCount * 4;
    monthlyCredits = 250 + companyCount * 10;
  } else {
    monthlyPriceUsd = 99 + companyCount * 5;
    monthlyCredits = 450 + companyCount * 15;
  }

  return {
    monthlyPriceUsd,
    companyCount,
    cadence: config.cadence,
    monthlyCredits,
    scansIncluded: Math.floor(monthlyCredits / WORK_CREDIT_COSTS.deepScan),
    label: `${companyCount} companies · ${CADENCE_LABELS[config.cadence].label}`,
  };
}

export const MONITORING_PRESETS: ReadonlyArray<
  MonitoringPlanQuote & { id: string; title: string; badge?: string }
> = [
  {
    id: "starter-monitor",
    title: "Starter Monitor",
    ...quoteMonitoringPlan({ companyCount: 5, cadence: "weekly" }),
  },
  {
    id: "team-monitor",
    title: "Team Monitor",
    badge: "Most popular",
    ...quoteMonitoringPlan({ companyCount: 25, cadence: "every_other_day" }),
  },
  {
    id: "enterprise-radar",
    title: "Enterprise Radar",
    ...quoteMonitoringPlan({ companyCount: 50, cadence: "daily" }),
  },
];

export const CREDIT_TOPUP_PACKS: readonly CreditTopupPack[] = [
  {
    id: "single-scan",
    name: "Single Deep Scan",
    priceUsd: 39,
    credits: 100,
    scansIncluded: 1,
    description: "1 ultra Deep Research dossier · Claim Ledger · Fix Playbook",
  },
  {
    id: "pack-5",
    name: "5-Scan Pack",
    priceUsd: 149,
    credits: 500,
    scansIncluded: 5,
    savingsBadge: "Save 24%",
    description: "$29.80 per Deep Research scan · credits never expire",
  },
  {
    id: "pack-20",
    name: "20-Scan Agency Pack",
    priceUsd: 499,
    credits: 2000,
    scansIncluded: 20,
    savingsBadge: "Save 36%",
    description: "$24.95 per Deep Research scan · credits never expire",
  },
];

export type PublicSubprocessorsLike = {
  status: "found" | "not_found" | "pending";
  sourceUrl: string | null;
  summary: string | null;
  totalPenaltyPoints?: number;
  vendors: Array<{
    name: string;
    purpose?: string;
    location?: string;
    linked: null | { domain: string; name: string; score: number | null; incomplete: boolean };
    recentBreach: boolean;
    kev: boolean;
    hackSeverity?: string;
    hackSeverityReason?: string;
    hackPoints?: number;
    hackDate?: string;
    hackSourceUrl?: string;
  }>;
};

export type FixAction = {
  id: string;
  metricKey: MetricKey;
  readinessCheck?: keyof typeof AGENTIC_CHECKLIST_POINTS;
  title: string;
  detail: string;
  metricPointsSaved: number;
  overallPointsSaved: number;
  effort: "quick_win" | "medium" | "strategic";
  category: string;
};

export type FixPlaybook = {
  currentScore: number | null;
  projectedScore: number | null;
  totalPotentialDrop: number;
  breachFloorActive: boolean;
  actions: FixAction[];
};

const clamp = (n: number) => Math.max(0, Math.min(100, n));

function metricBaseRawScore(metric: BoomerResult["metrics"][number]): number {
  if (metric.noData || metric.score === null) return 0;
  return metric.key === "security" ? (metric.rawScore ?? metric.score) : metric.score;
}

function afterReadinessFixes(
  metric: BoomerResult["metrics"][number],
  selected: (keyof typeof AGENTIC_CHECKLIST_POINTS)[],
) {
  if (!metric.agenticChecks || !metric.breakdown || selected.length === 0) return metric.score;
  const checks = { ...metric.agenticChecks };
  for (const key of selected) checks[key] = { ...checks[key], status: "found" };
  return readinessMetric(checks, metric.breakdown, metric.signals).score;
}

export function simulateSelectedFixes(
  result: BoomerResult,
  selectedActionIds: ReadonlySet<string> | ReadonlyArray<string>,
  actions: readonly FixAction[],
): { projectedScore: number | null; delta: number } {
  if (result.incomplete || result.score === null) {
    return { projectedScore: null, delta: 0 };
  }
  const baseScore =
    typeof result.rawScore === "number" && Number.isFinite(result.rawScore)
      ? result.rawScore
      : result.score;
  const selected =
    selectedActionIds instanceof Set ? selectedActionIds : new Set(selectedActionIds);
  const savedByMetric = new Map<MetricKey, number>();
  for (const action of actions) {
    if (!selected.has(action.id)) continue;
    savedByMetric.set(
      action.metricKey,
      (savedByMetric.get(action.metricKey) ?? 0) + Math.max(0, action.metricPointsSaved),
    );
  }

  const avail = result.metrics.filter((m) => !m.noData && m.score !== null && m.usedWeight > 0);
  if (!avail.length) return { projectedScore: baseScore, delta: 0 };

  if (result.metrics.some((m) => m.key === "aiNative")) {
    // Recompute the operating subtotal once for the whole selection. A missing
    // component remains neutral and the optional external scan stays fixed.
    const checklist = actions.flatMap((a) =>
      a.readinessCheck && selected.has(a.id) ? [a.readinessCheck] : [],
    );
    const changed = result.metrics.map((m) => {
      const saved = savedByMetric.get(m.key);
      if (saved === undefined || m.score === null || m.noData) return { ...m };
      const score =
        m.key === "agentic" && checklist.length
          ? afterReadinessFixes(m, checklist)
          : Math.max(0, m.score - saved);
      return { ...m, score };
    });
    const projectedScore = rawScoreFromMetrics(changed, result.methodVersion) ?? baseScore;
    return { projectedScore, delta: Math.max(0, Number((baseScore - projectedScore).toFixed(6))) };
  }

  const secMetric = result.metrics.find((m) => m.key === "security");
  const breachFloor = Boolean(secMetric?.breachFloor || result.autoCookedReason);

  const rawTotal = avail.reduce((acc, m) => {
    const base = metricBaseRawScore(m);
    const saved = Math.min(base, savedByMetric.get(m.key) ?? 0);
    const simulated = Math.max(0, base - saved);
    return acc + (m.usedWeight / 100) * simulated;
  }, 0);

  const projected = breachFloor ? applyBreachFloor(rawTotal) : Math.round(clamp(rawTotal));
  return {
    projectedScore: projected,
    delta: Math.max(0, baseScore - projected),
  };
}

export function computeFixPlaybook(
  result: BoomerResult,
  subprocessors?: PublicSubprocessorsLike | null,
): FixPlaybook {
  const candidates: Array<Omit<FixAction, "overallPointsSaved">> = [];
  const byKey = new Map(result.metrics.map((m) => [m.key, m]));
  const sec = byKey.get("security");
  const hygiene = byKey.get("hygiene");
  const agentic = byKey.get("agentic");
  const reliability = byKey.get("reliability");
  const vulns = byKey.get("vulnerabilities");
  const deployment = byKey.get("deployment");

  if (sec && !sec.noData && sec.score !== null) {
    const breakdown = sec.breakdown ?? [];
    const disclosure = breakdown.find((b) => b.label === "Disclosure & bounty");
    if (disclosure && disclosure.points > 0) {
      candidates.push({
        id: "sec-disclosure",
        metricKey: "security",
        category: "Security posture",
        effort: "quick_win",
        metricPointsSaved: disclosure.points,
        title:
          disclosure.points >= 13
            ? "Publish a VDP & safe-harbor bounty program (Disclose.io)"
            : "Upgrade VDP to verified paid bug bounty or full safe harbor",
        detail: `Recover all ${disclosure.points} pts under Disclosure & bounty by registering a public VDP or bug bounty policy with clear safe harbor.`,
      });
    }

    const trust = breakdown.find((b) => b.label === "Trust transparency");
    if (trust && trust.points > 0) {
      candidates.push({
        id: "sec-trust-page",
        metricKey: "security",
        category: "Security posture",
        effort: "quick_win",
        metricPointsSaved: trust.points,
        title: "Launch a public Trust / Security Center",
        detail: `Linking a dedicated trust portal removes ${trust.points} pts from Trust transparency.`,
      });
    }

    const certs = breakdown.find((b) => b.label === "Certifications & audits");
    if (certs && certs.points > 0) {
      candidates.push({
        id: "sec-certs",
        metricKey: "security",
        category: "Security posture",
        effort: "strategic",
        metricPointsSaved: certs.points,
        title: "Publish SOC 2 Type II, ISO 27001, or FedRAMP attestation",
        detail: `Closing the remaining audit gap removes up to ${certs.points} pts under Certifications & audits.`,
      });
    }

    const sub = breakdown.find((b) => b.label === "Sub-processor hacks");
    if (sub && sub.points > 0) {
      const impacted = (subprocessors?.vendors ?? [])
        .filter((v) => (v.hackPoints ?? 0) > 0)
        .map((v) => `${v.name} (+${v.hackPoints} pts)`)
        .slice(0, 3);
      candidates.push({
        id: "sec-subprocessors",
        metricKey: "security",
        category: "Supply chain",
        effort: "medium",
        metricPointsSaved: sub.points,
        title: "Isolate or rotate breached sub-processors",
        detail: impacted.length
          ? `Replacing or mitigating breached vendors (${impacted.join(", ")}) eliminates ${sub.points} contagion pts.`
          : `Remediation across breached sub-processors removes ${sub.points} pts of contagion exposure.`,
      });
    }
  }

  if (agentic && !agentic.noData && agentic.score !== null && agentic.score > 0) {
    const current = byKey.has("aiNative") && agentic.agenticChecks && agentic.breakdown;
    const potential = (key: keyof typeof AGENTIC_CHECKLIST_POINTS) =>
      current
        ? Math.max(0, agentic.score! - (afterReadinessFixes(agentic, [key]) ?? agentic.score!))
        : AGENTIC_CHECKLIST_POINTS[key];
    const sigText = agentic.signals.map((s) => s.text.toLowerCase()).join(" | ");
    if (current ? agentic.agenticChecks?.mcp.status !== "found" : !sigText.includes("mcp server")) {
      candidates.push({
        id: "agentic-mcp",
        metricKey: "agentic",
        category: "Agentic readiness",
        effort: "medium",
        readinessCheck: "mcp",
        metricPointsSaved: potential("mcp"),
        title: "Ship & register an official MCP server",
        detail: `Registering an MCP endpoint in the official MCP Registry could reduce the readiness penalty by ${potential("mcp")} points.`,
      });
    }
    if (
      current
        ? agentic.agenticChecks?.publicApi.status !== "found"
        : !sigText.includes("public api")
    ) {
      candidates.push({
        id: "agentic-api",
        metricKey: "agentic",
        category: "Agentic readiness",
        effort: "strategic",
        readinessCheck: "publicApi",
        metricPointsSaved: potential("publicApi"),
        title: "Publish documented public API reference",
        detail: `Documenting a public developer API could reduce the readiness penalty by ${potential("publicApi")} points.`,
      });
    }
    if (
      current
        ? agentic.agenticChecks?.openApi.status !== "found"
        : !sigText.includes("openapi docs")
    ) {
      candidates.push({
        id: "agentic-openapi",
        metricKey: "agentic",
        category: "Agentic readiness",
        effort: "quick_win",
        readinessCheck: "openApi",
        metricPointsSaved: potential("openApi"),
        title: "Publish machine-readable OpenAPI spec (APIs.guru)",
        detail: `Hosting a public OpenAPI YAML/JSON spec could reduce the readiness penalty by ${potential("openApi")} points.`,
      });
    }
    if (
      current ? agentic.agenticChecks?.llmsTxt.status !== "found" : !sigText.includes("llms.txt")
    ) {
      candidates.push({
        id: "agentic-llms-txt",
        metricKey: "agentic",
        category: "Agentic readiness",
        effort: "quick_win",
        readinessCheck: "llmsTxt",
        metricPointsSaved: potential("llmsTxt"),
        title: "Publish /llms.txt on apex or developer docs host",
        detail: `Publishing a valid Markdown llms.txt index could reduce the readiness penalty by ${potential("llmsTxt")} points.`,
      });
    }
    if (
      current ? agentic.agenticChecks?.sdkOrCli.status !== "found" : !sigText.includes("sdk/cli")
    ) {
      candidates.push({
        id: "agentic-sdk-cli",
        metricKey: "agentic",
        category: "Agentic readiness",
        effort: "medium",
        readinessCheck: "sdkOrCli",
        metricPointsSaved: potential("sdkOrCli"),
        title: "Publish an official SDK or CLI",
        detail: `Shipping an official SDK or CLI repo or package could reduce the readiness penalty by ${potential("sdkOrCli")} points.`,
      });
    }
  }

  if (reliability && !reliability.noData && reliability.score !== null) {
    const hasStatus = reliability.signals.some((s) => /Public status page/i.test(s.text));
    if (!hasStatus && reliability.score > 0) {
      candidates.push({
        id: "rel-status-page",
        metricKey: "reliability",
        category: "Reliability",
        effort: "quick_win",
        metricPointsSaved: Math.min(reliability.score, 15),
        title: "Publish a public status page with Atom/JSON history feed",
        detail:
          "Declaring an official status feed earns the -15 pt Reliability transparency credit.",
      });
    }
  }

  if (hygiene && !hygiene.noData && hygiene.score !== null) {
    const breakdown = hygiene.breakdown ?? [];
    const dmarc = breakdown.find((b) => b.label === "DMARC");
    if (dmarc && dmarc.points > 0) {
      candidates.push({
        id: "hygiene-dmarc",
        metricKey: "hygiene",
        category: "Email & web hygiene",
        effort: "quick_win",
        metricPointsSaved: dmarc.points,
        title: "Enforce strict DMARC policy (p=reject)",
        detail: `Recover ${dmarc.points} Hygiene pts by publishing v=DMARC1; p=reject on _dmarc.${result.company.domain}.`,
      });
    }
    const spf = breakdown.find((b) => b.label === "SPF");
    if (spf && spf.points > 0) {
      candidates.push({
        id: "hygiene-spf",
        metricKey: "hygiene",
        category: "Email & web hygiene",
        effort: "quick_win",
        metricPointsSaved: spf.points,
        title: "Harden SPF TXT record with -all",
        detail: `Recover ${spf.points} Hygiene pts by replacing ~all/+all with hard-fail -all in v=spf1.`,
      });
    }
    const secTxt = breakdown.find((b) => b.label === "security.txt");
    if (secTxt && secTxt.points > 0) {
      candidates.push({
        id: "hygiene-security-txt",
        metricKey: "hygiene",
        category: "Email & web hygiene",
        effort: "quick_win",
        metricPointsSaved: secTxt.points,
        title: "Publish valid RFC 9116 /.well-known/security.txt",
        detail: `Recover ${secTxt.points} Hygiene pts by serving Contact and future Expires fields at /.well-known/security.txt.`,
      });
    }
    const caa = breakdown.find((b) => b.label === "CAA");
    if (caa && caa.points > 0) {
      candidates.push({
        id: "hygiene-caa",
        metricKey: "hygiene",
        category: "Email & web hygiene",
        effort: "quick_win",
        metricPointsSaved: caa.points,
        title: "Add DNS CAA records restricting certificate issuance",
        detail: `Recover ${caa.points} Hygiene pts by adding CAA issue records for your authorized Certificate Authorities.`,
      });
    }
  }

  if (vulns && !vulns.noData && vulns.score !== null && vulns.score > 10) {
    const hasUnpatched = vulns.signals.some((s) => /not patched/i.test(s.text));
    candidates.push({
      id: "vuln-remediation",
      metricKey: "vulnerabilities",
      category: "Vulnerabilities",
      effort: "medium",
      metricPointsSaved: hasUnpatched
        ? Math.round(vulns.score * 0.7)
        : Math.max(0, vulns.score - 10),
      title: hasUnpatched
        ? "Close unpatched CVEs & publish dated advisories"
        : "Accelerate median CVE fix turnaround under 30 days",
      detail:
        "Publishing dated CSAF/GHSA/CVE.org fix timelines lowers the vulnerability fix-speed curve.",
    });
  }

  if (deployment && !deployment.noData && deployment.score !== null && deployment.score > 20) {
    candidates.push({
      id: "deploy-cadence",
      metricKey: "deployment",
      category: "Time to deployment",
      effort: "strategic",
      metricPointsSaved: deployment.score - 20,
      title: "Publish weekly release notes via changelog Atom feed or GitHub",
      detail:
        "Sustaining <=10 day median gaps between dated releases brings Deployment down to 20 pts.",
    });
  }

  const placeholderActions: FixAction[] = candidates.map((c) => ({ ...c, overallPointsSaved: 0 }));
  const actions: FixAction[] = placeholderActions
    .map((action) => {
      const sim = simulateSelectedFixes(result, [action.id], placeholderActions);
      return {
        ...action,
        overallPointsSaved: sim.delta,
      };
    })
    .sort(
      (a, b) =>
        b.overallPointsSaved - a.overallPointsSaved ||
        b.metricPointsSaved - a.metricPointsSaved ||
        a.title.localeCompare(b.title),
    );

  const allSim = simulateSelectedFixes(
    result,
    actions.map((a) => a.id),
    actions,
  );
  const breachFloorActive = Boolean(sec?.breachFloor || result.autoCookedReason);

  return {
    currentScore:
      typeof result.rawScore === "number" && Number.isFinite(result.rawScore)
        ? result.rawScore
        : result.score,
    projectedScore: allSim.projectedScore,
    totalPotentialDrop: allSim.delta,
    breachFloorActive,
    actions,
  };
}

export type ClaimLedgerItem = {
  claim: string;
  category:
    | "aiNative"
    | "toolTiers"
    | "security"
    | "rateOfChange"
    | "hygiene"
    | "subprocessors"
    | "vulnerabilities"
    | "deployment"
    | "reliability"
    | "agentic";
  status: "verified" | "gap" | "risk";
  impact: string;
  sources: string[];
};

export type DeepScanDossier = {
  headline: string;
  verdict: string;
  keyFindings: string[];
  claimLedger: ClaimLedgerItem[];
  subprocessorAnalysis: {
    summary: string;
    criticalVendors: string[];
    recommendedActions: string[];
  };
  prioritizedFixes: Array<{
    title: string;
    rationale: string;
    estimatedImpact: string;
    owner: string;
  }>;
  generatedAt: string;
  mode: "ultra" | "preview";
};

export type DeepScanReport = {
  domain: string;
  companyName: string;
  score: number | null;
  methodVersion: string;
  researchedAt: string;
  peerAverage: number | null;
  industry: string | null;
  playbook: FixPlaybook;
  dossier: DeepScanDossier;
};

const CATEGORIES = new Set([
  "aiNative",
  "toolTiers",
  "security",
  "rateOfChange",
  "hygiene",
  "subprocessors",
  "vulnerabilities",
  "deployment",
  "reliability",
  "agentic",
]);
const STATUSES = new Set(["verified", "gap", "risk"]);

export function sanitizeDeepDossier(
  raw: unknown,
  allowedUrls: ReadonlySet<string>,
  nowIso = new Date().toISOString(),
  mode: "ultra" | "preview" = "ultra",
): DeepScanDossier | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const obj = raw as Record<string, unknown>;
  const headline = typeof obj["headline"] === "string" ? obj["headline"].trim() : "";
  const verdict = typeof obj["verdict"] === "string" ? obj["verdict"].trim() : "";
  if (!headline || !verdict) return null;

  const keyFindings = Array.isArray(obj["keyFindings"])
    ? obj["keyFindings"]
        .filter((f): f is string => typeof f === "string" && f.trim().length > 0)
        .map((f) => f.trim())
        .slice(0, 8)
    : [];

  const claimLedger: ClaimLedgerItem[] = [];
  if (Array.isArray(obj["claimLedger"])) {
    for (const item of obj["claimLedger"]) {
      if (!item || typeof item !== "object" || Array.isArray(item)) continue;
      const row = item as Record<string, unknown>;
      const claim = typeof row["claim"] === "string" ? row["claim"].trim() : "";
      const category = typeof row["category"] === "string" ? row["category"] : "";
      const status = typeof row["status"] === "string" ? row["status"] : "";
      const impact = typeof row["impact"] === "string" ? row["impact"].trim() : "";
      const rawSources = Array.isArray(row["sources"]) ? row["sources"] : [];
      const sources = rawSources
        .filter((u): u is string => typeof u === "string" && isUrl(u) && allowedUrls.has(u.trim()))
        .map((u) => u.trim());
      if (!claim || !impact || !sources.length) continue;
      if (!CATEGORIES.has(category) || !STATUSES.has(status)) continue;
      claimLedger.push({
        claim,
        category: category as ClaimLedgerItem["category"],
        status: status as ClaimLedgerItem["status"],
        impact,
        sources: [...new Set(sources)].slice(0, 5),
      });
    }
  }

  const rawSub =
    obj["subprocessorAnalysis"] &&
    typeof obj["subprocessorAnalysis"] === "object" &&
    !Array.isArray(obj["subprocessorAnalysis"])
      ? (obj["subprocessorAnalysis"] as Record<string, unknown>)
      : {};
  const subSummary =
    typeof rawSub["summary"] === "string" && rawSub["summary"].trim()
      ? rawSub["summary"].trim()
      : "No public sub-processor risk narrative returned.";
  const criticalVendors = Array.isArray(rawSub["criticalVendors"])
    ? rawSub["criticalVendors"]
        .filter((v): v is string => typeof v === "string" && v.trim().length > 0)
        .map((v) => v.trim())
    : [];
  const recommendedActions = Array.isArray(rawSub["recommendedActions"])
    ? rawSub["recommendedActions"]
        .filter((a): a is string => typeof a === "string" && a.trim().length > 0)
        .map((a) => a.trim())
    : [];

  const prioritizedFixes: DeepScanDossier["prioritizedFixes"] = [];
  if (Array.isArray(obj["prioritizedFixes"])) {
    for (const fix of obj["prioritizedFixes"]) {
      if (!fix || typeof fix !== "object" || Array.isArray(fix)) continue;
      const row = fix as Record<string, unknown>;
      const title = typeof row["title"] === "string" ? row["title"].trim() : "";
      const rationale = typeof row["rationale"] === "string" ? row["rationale"].trim() : "";
      const estimatedImpact =
        typeof row["estimatedImpact"] === "string" ? row["estimatedImpact"].trim() : "";
      const owner = typeof row["owner"] === "string" ? row["owner"].trim() : "Security";
      if (!title || !rationale) continue;
      prioritizedFixes.push({
        title,
        rationale,
        estimatedImpact: estimatedImpact || "Improves posture",
        owner,
      });
    }
  }

  return {
    headline,
    verdict,
    keyFindings,
    claimLedger,
    subprocessorAnalysis: {
      summary: subSummary,
      criticalVendors,
      recommendedActions,
    },
    prioritizedFixes: prioritizedFixes.slice(0, 8),
    generatedAt: nowIso,
    mode,
  };
}

export function buildPreviewDossier(
  result: BoomerResult,
  subprocessors?: PublicSubprocessorsLike | null,
  peerAverage: number | null = null,
): DeepScanReport {
  const playbook = computeFixPlaybook(result, subprocessors);
  const claimLedger: ClaimLedgerItem[] = [];
  for (const metric of result.metrics) {
    const category: ClaimLedgerItem["category"] = metric.key;
    for (const sig of metric.signals.slice(0, 4)) {
      if (!isUrl(sig.sourceUrl)) continue;
      const isRisk =
        /^(?:Disclosed incident\b|News:|SEC filing\b|Sub-processor hack\b)/i.test(sig.text) ||
        /not patched|CISA KEV/i.test(sig.text);
      const isSub = /^Sub-processor hack\b/i.test(sig.text);
      claimLedger.push({
        claim: sig.text,
        category: isSub ? "subprocessors" : category,
        status: isRisk ? "risk" : "verified",
        impact: `${metric.name} (${metric.score !== null ? `${metric.score}/100` : unscoredLabel(metric)})`,
        sources: dedupeSourceUrls([sig.sourceUrl, ...(sig.moreSources ?? []).filter(isUrl)]).slice(
          0,
          3,
        ),
      });
    }
  }

  const breachedVendors = (subprocessors?.vendors ?? []).filter((v) => (v.hackPoints ?? 0) > 0);
  const scoreText =
    result.score !== null
      ? `${result.score}% cooked`
      : "Incomplete (insufficient public security data)";
  const peerLine =
    peerAverage !== null && result.score !== null
      ? ` Industry peer average sits at ${peerAverage}% cooked.`
      : "";
  const breachLine = result.autoCookedReason
    ? ` ${result.autoCookedReason}`
    : breachedVendors.length > 0
      ? ` Lists ${breachedVendors.length} recently breached sub-processor${breachedVendors.length === 1 ? "" : "s"} contributing +${subprocessors?.totalPenaltyPoints ?? 0} Security pts.`
      : "";

  const dossier: DeepScanDossier = {
    headline: `${result.company.name} scores ${scoreText}${playbook.totalPotentialDrop > 0 ? ` — ${playbook.totalPotentialDrop} pts recoverable via ${playbook.actions.length} documented fixes` : ""}`,
    verdict: `Deterministic signal synthesis from ${claimLedger.length} public citations under ${result.methodVersion ?? "current methodology"}.${peerLine}${breachLine}`,
    keyFindings: [
      ...result.metrics
        .filter((m) => !m.noData && m.score !== null)
        .map((m) => `${m.name}: ${m.score}/100 (${Math.round(m.usedWeight)}% effective weight)`),
      ...(subprocessors?.summary ? [`Supply chain: ${subprocessors.summary}`] : []),
    ],
    claimLedger,
    subprocessorAnalysis: {
      summary:
        subprocessors?.status === "found"
          ? (subprocessors.summary ?? "Public sub-processor list verified.")
          : subprocessors?.status === "not_found"
            ? "No public sub-processor list discovered (stays neutral +0 pts)."
            : "Sub-processor list queued/pending verification.",
      criticalVendors: breachedVendors.map(
        (v) =>
          `${v.name} — ${v.hackSeverity ?? "hack"} (${v.hackSeverityReason ?? "disclosed incident"}, +${v.hackPoints ?? 0} pts)`,
      ),
      recommendedActions: breachedVendors.length
        ? [
            "Request post-incident attestation & token-rotation proof from impacted sub-processors.",
            "Minimize PII scope shared with affected vendors or qualify secondary backups.",
          ]
        : ["Keep public sub-processor list machine-readable with vendor purposes and regions."],
    },
    prioritizedFixes: playbook.actions.map((a) => ({
      title: a.title,
      rationale: a.detail,
      estimatedImpact: `-${a.overallPointsSaved} overall pts (-${a.metricPointsSaved} ${a.category} pts)`,
      owner: a.metricKey === "agentic" || a.metricKey === "deployment" ? "Engineering" : "Security",
    })),
    generatedAt: result.researchedAt,
    mode: "preview",
  };

  return {
    domain: result.company.domain,
    companyName: result.company.name,
    score: result.score,
    methodVersion: result.methodVersion ?? CURRENT_METHOD_VERSION,
    researchedAt: result.researchedAt,
    peerAverage,
    industry: result.industry,
    playbook,
    dossier,
  };
}

export function renderDeepDossierMarkdown(report: DeepScanReport): string {
  const lines: string[] = [];
  lines.push(`# Boomer Index Deep Research Dossier: ${report.companyName} (${report.domain})`);
  lines.push("");
  lines.push(
    `- **Score:** ${report.score !== null ? `${report.score}% cooked` : "Incomplete"}` +
      (report.industry ? ` · **Industry:** ${report.industry}` : "") +
      (report.peerAverage !== null ? ` · **Peer Avg:** ${report.peerAverage}% cooked` : ""),
  );
  lines.push(
    `- **Methodology:** \`${report.methodVersion}\` · **Scan Mode:** \`${report.dossier.mode}\``,
  );
  lines.push(`- **Researched:** ${report.researchedAt}`);
  lines.push("");
  lines.push(`## Executive Verdict`);
  lines.push("");
  lines.push(`**${report.dossier.headline}**`);
  lines.push("");
  lines.push(report.dossier.verdict);
  lines.push("");

  if (report.playbook.actions.length > 0) {
    lines.push("## Ranked Fix Playbook");
    lines.push("");
    lines.push(
      `Projected score with all ${report.playbook.actions.length} fixes: **${report.playbook.projectedScore !== null ? `${report.playbook.projectedScore}/100 raw points` : "N/A"}** (−${report.playbook.totalPotentialDrop} pts).`,
    );
    lines.push("");
    lines.push("| Fix | Effort | Est. Score Drop | Details |");
    lines.push("| --- | --- | --- | --- |");
    for (const action of report.playbook.actions) {
      lines.push(
        `| ${action.title} | ${action.effort.replace("_", " ")} | −${action.overallPointsSaved} overall (−${action.metricPointsSaved} ${action.category}) | ${action.detail} |`,
      );
    }
    lines.push("");
  }

  lines.push("## Sub-processor Blast Radius");
  lines.push("");
  lines.push(report.dossier.subprocessorAnalysis.summary);
  if (report.dossier.subprocessorAnalysis.criticalVendors.length > 0) {
    lines.push("");
    for (const vendor of report.dossier.subprocessorAnalysis.criticalVendors) {
      lines.push(`- ${vendor}`);
    }
  }
  lines.push("");

  if (report.dossier.claimLedger.length > 0) {
    lines.push("## Source-to-Claim Ledger");
    lines.push("");
    for (const item of report.dossier.claimLedger) {
      const cites = item.sources.map((u) => `<${u}>`).join(", ");
      lines.push(
        `- **[${item.status.toUpperCase()} · ${item.category}]** ${item.claim} — *${item.impact}* (${cites})`,
      );
    }
    lines.push("");
  }

  lines.push("---");
  lines.push(
    "*Generated by Boomer Index (`https://boomerindex.com`). Public signals only; not a penetration test.*",
  );
  return lines.join("\n");
}
