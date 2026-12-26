// Pure public-metrics provenance, confidence assessment, and canonical source catalog.
// Browser-safe: no network, no filesystem, no server secrets.
import { metricEvidence, evidenceCoverage, type MetricEvidenceState } from "./metric-evidence";
import { CURRENT_METHOD_SHORT } from "./history";
import { assessReviewPending, assessThinEvidence } from "./review-pending";
import { evidenceSummary, type BoomerResult, type MetricKey } from "./scoring";
import { signalSourceTag } from "./signal-tags";

export type EvidenceConfidence = "high" | "moderate" | "limited";

export type EvidenceAssessment = {
  coverage: ReturnType<typeof evidenceCoverage>;
  metricStates: Partial<Record<MetricKey, MetricEvidenceState>>;
  confidence: EvidenceConfidence;
  label: string;
  reason: string;
  scoredMetrics: number;
  totalMetrics: number;
  signalCount: number;
  officialSignalCount: number;
  officialSharePct: number;
  // Coverage describes the score inputs. It cannot confirm an incident.
  incidentEvidence?: { reviewedDirect: number; catalogDirect: number; unconfirmed: number };
  independentSourceCount: number;
  officialSources: string[];
  reviewPending: boolean;
  reviewPendingReasons: string[];
  thinEvidence: boolean;
};

export function assessEvidence(r: BoomerResult): EvidenceAssessment {
  const base = evidenceSummary(r);
  const reviewPending = assessReviewPending(r);
  const thinEvidence = assessThinEvidence(r);
  let officialSignalCount = 0;

  for (const m of r.metrics) {
    for (const s of m.signals) {
      if (signalSourceTag(s, r.company?.domain)?.official) {
        officialSignalCount += 1;
      }
    }
  }

  const officialSharePct =
    base.signalCount > 0 ? Math.round((officialSignalCount / base.signalCount) * 100) : 0;
  const independentSourceCount = base.officialSources.length;

  let confidence: EvidenceConfidence;
  let label: string;
  let reason: string;

  if (r.annualControl) {
    confidence = "limited";
    label = "Limited evidence";
    reason =
      "The issuer describes implemented controls in its annual filing. This source alone earns no program or certification credit.";
  } else if (r.incomplete || base.scoredMetrics <= 1) {
    confidence = "limited";
    label = "Limited public data";
    reason = r.incomplete
      ? "Core Security posture lacks verified public coverage, so the overall score is incomplete."
      : "Only 1 pillar has verifiable public records so far.";
  } else if (base.scoredMetrics >= 4 && independentSourceCount >= 3 && base.signalCount >= 5) {
    confidence = "high";
    label = "High confidence";
    reason = `${base.scoredMetrics}/${base.totalMetrics} pillars backed by ${independentSourceCount} independent official sources (${officialSharePct}% primary-source signals).`;
  } else if (base.scoredMetrics >= 2 && (independentSourceCount >= 1 || base.signalCount >= 3)) {
    confidence = "moderate";
    label = "Moderate confidence";
    reason = `${base.scoredMetrics}/${base.totalMetrics} pillars have observations across ${independentSourceCount} official ${independentSourceCount === 1 ? "source" : "sources"} and ${base.signalCount} cited signals.`;
  } else {
    confidence = "limited";
    label = "Limited public data";
    reason = `Only ${base.scoredMetrics}/${base.totalMetrics} pillars have verifiable public records so far.`;
  }

  return {
    coverage: evidenceCoverage(r.metrics),
    metricStates: Object.fromEntries(r.metrics.map((m) => [m.key, metricEvidence(m)])),
    confidence,
    label,
    reason,
    scoredMetrics: base.scoredMetrics,
    totalMetrics: base.totalMetrics,
    signalCount: base.signalCount,
    officialSignalCount,
    officialSharePct,
    independentSourceCount,
    ...(r.incidentWatch
      ? {
          incidentEvidence: {
            reviewedDirect: r.incidentWatch.incidents.filter(
              (e) => e.basis === "review" && e.role === "direct" && e.finding === "confirmed",
            ).length,
            catalogDirect: r.incidentWatch.incidents.filter(
              (e) => e.basis === "catalog" && e.role === "direct" && e.finding === "confirmed",
            ).length,
            unconfirmed: r.incidentWatch.incidents.filter(
              (e) => e.finding === "reported" || e.finding === "disputed",
            ).length,
          },
        }
      : {}),
    officialSources: base.officialSources,
    reviewPending: reviewPending.pending,
    reviewPendingReasons: reviewPending.reasons,
    thinEvidence: thinEvidence.thin,
  };
}

export type PublicSignalCategory = "regulatory" | "threats" | "breaches" | "hygiene" | "ecosystem";

export type PublicSignalCategoryInfo = {
  id: PublicSignalCategory;
  title: string;
  summary: string;
};

export const PUBLIC_SIGNAL_CATEGORIES: readonly PublicSignalCategoryInfo[] = [
  {
    id: "regulatory",
    title: "Government & Regulatory",
    summary: "Mandatory filings, federal authorizations, and active exploitation mandates.",
  },
  {
    id: "threats",
    title: "Live Threat & Fix Telemetry",
    summary: "Real-time CVE exploitation feeds, EPSS probabilities, and dated fix timelines.",
  },
  {
    id: "breaches",
    title: "Breach & Disclosure Verification",
    summary: "Verified breach registries, Safe Harbor bounty programs, and security press.",
  },
  {
    id: "hygiene",
    title: "Passive DNS, Crypto & Web",
    summary: "Zero-intrusion DNS-over-HTTPS, security.txt, post-quantum TLS, and speed audits.",
  },
  {
    id: "ecosystem",
    title: "Engineering & Agentic Registries",
    summary:
      "Public release velocity, status page uptime feeds, OpenAPI specs, and MCP directories.",
  },
] as const;

export type PublicSignalSourceSpec = {
  id: string;
  name: string;
  category: PublicSignalCategory;
  pillar: MetricKey | "cross-pillar";
  url: string;
  zeroProbing: true;
  liveFreeCheck: boolean;
  description: string;
};

export const PUBLIC_SIGNAL_SOURCES: readonly PublicSignalSourceSpec[] = [
  {
    id: "sec-edgar",
    name: "SEC EDGAR 8-K Item 1.05",
    category: "regulatory",
    pillar: "security",
    url: "https://www.sec.gov/edgar/searchedgar/companysearch",
    zeroProbing: true,
    liveFreeCheck: false,
    description: "Mandatory public-company material cybersecurity incident filings.",
  },
  {
    id: "cisa-kev",
    name: "CISA KEV Catalog",
    category: "regulatory",
    pillar: "vulnerabilities",
    url: "https://www.cisa.gov/known-exploited-vulnerabilities-catalog",
    zeroProbing: true,
    liveFreeCheck: false,
    description: "Known Exploited Vulnerabilities with remediation due dates.",
  },
  {
    id: "fedramp",
    name: "FedRAMP Marketplace",
    category: "regulatory",
    pillar: "security",
    url: "https://marketplace.fedramp.gov",
    zeroProbing: true,
    liveFreeCheck: false,
    description: "Official federal cloud security authorization status.",
  },
  {
    id: "nvd",
    name: "NVD (MITRE CNA Map)",
    category: "regulatory",
    pillar: "vulnerabilities",
    url: "https://nvd.nist.gov",
    zeroProbing: true,
    liveFreeCheck: false,
    description: "Exact-vendor CVE records scoped to verified CNA identifiers.",
  },
  {
    id: "cloudflare-zero-wire",
    name: "Cloudflare Radar Zero Wire",
    category: "threats",
    pillar: "vulnerabilities",
    url: "https://radar.cloudflare.com/zero-wire/cves#insights",
    zeroProbing: true,
    liveFreeCheck: false,
    description: "Real-time exploited & high-signal CVE intelligence stream.",
  },
  {
    id: "cve-now",
    name: "cve.now Feed",
    category: "threats",
    pillar: "vulnerabilities",
    url: "https://cve.now",
    zeroProbing: true,
    liveFreeCheck: false,
    description: "Structured live feed of newly active KEV and critical CVEs.",
  },
  {
    id: "cve-org",
    name: "CVE.org Timelines",
    category: "threats",
    pillar: "vulnerabilities",
    url: "https://www.cve.org",
    zeroProbing: true,
    liveFreeCheck: false,
    description: "Primary CNA publication and dated vendor patch timestamps.",
  },
  {
    id: "osv-dev",
    name: "OSV.dev",
    category: "threats",
    pillar: "vulnerabilities",
    url: "https://osv.dev",
    zeroProbing: true,
    liveFreeCheck: false,
    description: "Open-source vulnerability database with fixed commit/version dates.",
  },
  {
    id: "ghsa",
    name: "GitHub Security Advisories",
    category: "threats",
    pillar: "vulnerabilities",
    url: "https://github.com/advisories",
    zeroProbing: true,
    liveFreeCheck: false,
    description: "Published maintainer security advisories and patch releases.",
  },
  {
    id: "first-epss",
    name: "FIRST EPSS",
    category: "threats",
    pillar: "vulnerabilities",
    url: "https://www.first.org/epss",
    zeroProbing: true,
    liveFreeCheck: false,
    description: "Exploit Prediction Scoring System prioritization percentiles.",
  },
  {
    id: "vendor-csaf",
    name: "Vendor CSAF Feeds",
    category: "threats",
    pillar: "vulnerabilities",
    url: "https://csaf.io",
    zeroProbing: true,
    liveFreeCheck: false,
    description: "Machine-readable Common Security Advisory Framework releases.",
  },
  {
    id: "hibp",
    name: "Have I Been Pwned",
    category: "breaches",
    pillar: "security",
    url: "https://haveibeenpwned.com/PwnedWebsites",
    zeroProbing: true,
    liveFreeCheck: false,
    description: "Verified historical and newly disclosed public data breaches.",
  },
  {
    id: "disclose-io",
    name: "Disclose.io",
    category: "breaches",
    pillar: "security",
    url: "https://disclose.io",
    zeroProbing: true,
    liveFreeCheck: false,
    description: "Verified vulnerability disclosure policies, bounties, and Safe Harbor.",
  },
  {
    id: "security-press",
    name: "Curated Security Press RSS",
    category: "breaches",
    pillar: "security",
    url: "https://www.bleepingcomputer.com",
    zeroProbing: true,
    liveFreeCheck: false,
    description: "Subject-filtered security journalism deduplicated per incident.",
  },
  {
    id: "doh-dns",
    name: "Cloudflare & Google DoH DNS",
    category: "hygiene",
    pillar: "hygiene",
    url: "https://cloudflare-dns.com",
    zeroProbing: true,
    liveFreeCheck: true,
    description: "Passive DMARC, SPF, CAA, and DNSSEC AD bit resolution checks.",
  },
  {
    id: "security-txt",
    name: "RFC 9116 security.txt",
    category: "hygiene",
    pillar: "hygiene",
    url: "https://securitytxt.org",
    zeroProbing: true,
    liveFreeCheck: true,
    description: "Standardized /.well-known/security.txt contact and expiry check.",
  },
  {
    id: "cloudflare-pqc",
    name: "Cloudflare Radar Post-Quantum TLS",
    category: "hygiene",
    pillar: "hygiene",
    url: "https://radar.cloudflare.com/post-quantum",
    zeroProbing: true,
    liveFreeCheck: false,
    description: "Optional Cloudflare Radar verification of ML-KEM / post-quantum key exchange.",
  },
  {
    id: "pagespeed",
    name: "Google PageSpeed Insights",
    category: "hygiene",
    pillar: "hygiene",
    url: "https://pagespeed.web.dev",
    zeroProbing: true,
    liveFreeCheck: false,
    description: "Optional mobile Core Web Vitals and Lighthouse performance telemetry.",
  },
  {
    id: "github-releases",
    name: "GitHub Org Releases",
    category: "ecosystem",
    pillar: "deployment",
    url: "https://github.com",
    zeroProbing: true,
    liveFreeCheck: false,
    description: "Public repository release tags verified via exact domain ownership.",
  },
  {
    id: "changelog-feeds",
    name: "Public Changelog Feeds",
    category: "ecosystem",
    pillar: "deployment",
    url: "https://validator.w3.org/feed/",
    zeroProbing: true,
    liveFreeCheck: false,
    description: "Declared Atom/RSS release feeds and dated changelog entries.",
  },
  {
    id: "status-feeds",
    name: "Public Status Page Feeds",
    category: "ecosystem",
    pillar: "reliability",
    url: "https://www.statuspage.io",
    zeroProbing: true,
    liveFreeCheck: false,
    description: "Declared uptime RSS/Atom incident timelines over a 2-year window.",
  },
  {
    id: "epoch-eci",
    name: "Epoch AI Capabilities Index",
    category: "ecosystem",
    pillar: "aiNative",
    url: "https://epoch.ai/eci",
    zeroProbing: true,
    liveFreeCheck: false,
    description: "Dated model benchmark snapshot for named developers, adapted under CC BY 4.0.",
  },
  {
    id: "is-agentic",
    name: "Is Agentic (Vercel / Ora)",
    category: "ecosystem",
    pillar: "agentic",
    url: "https://is-agentic.com",
    zeroProbing: true,
    liveFreeCheck: true,
    description: "Public AI-agent readiness rubric blended 65/35 with checklist signals.",
  },
  {
    id: "manufact-mcp",
    name: "Manufact MCP Catalog",
    category: "ecosystem",
    pillar: "agentic",
    url: "https://manufact.com/mcp-catalog",
    zeroProbing: true,
    liveFreeCheck: true,
    description: "Public MCP server directory and readiness verification.",
  },
  {
    id: "mcp-registry",
    name: "Official MCP Registry",
    category: "ecosystem",
    pillar: "agentic",
    url: "https://registry.modelcontextprotocol.io",
    zeroProbing: true,
    liveFreeCheck: true,
    description: "Canonical Model Context Protocol server registry.",
  },
  {
    id: "apis-guru",
    name: "APIs.guru OpenAPI Directory",
    category: "ecosystem",
    pillar: "agentic",
    url: "https://apis.guru",
    zeroProbing: true,
    liveFreeCheck: true,
    description: "Public catalog of machine-readable OpenAPI / Swagger specifications.",
  },
  {
    id: "llms-txt",
    name: "llms.txt Index",
    category: "ecosystem",
    pillar: "agentic",
    url: "https://llmstxt.org",
    zeroProbing: true,
    liveFreeCheck: true,
    description: "Published /llms.txt Markdown files on apex and same-domain developer hosts.",
  },
] as const;

export const PUBLIC_SOURCE_COUNT = PUBLIC_SIGNAL_SOURCES.length;

export const PUBLIC_METRICS_GUARANTEES = [
  {
    id: "cited-urls",
    title: "Every signal cites a public URL",
    detail:
      "Unscored metrics with citations show Partial evidence. Metrics without evidence show No data. Unobserved portions stay neutral. Security evidence is required.",
  },
  {
    id: "evidence-limits",
    title: "Vendor-reported results receive less credit",
    detail:
      "We use public records and first-party accounts. For AI products, vendor measurements carry less weight than customer-published results. Companies that publish more can be easier to assess.",
  },
  {
    id: "zero-probing",
    title: "Zero intrusive probing",
    detail:
      "Only passive DNS-over-HTTPS, standard /.well-known/security.txt, and public read-only APIs/feeds — no port scans or fuzzing.",
  },
  {
    id: "deterministic-open",
    title: "Deterministic & open-source",
    detail: `Versioned ${CURRENT_METHOD_SHORT} scoring and issuer evidence reviews are open source so teams can audit every weight, curve, and CI gate deterministically.`,
  },
] as const;
