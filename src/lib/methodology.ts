import { WEIGHTS, AGENTIC_CHECKLIST_POINTS as POINTS } from "./scoring";

export const METHODOLOGY_ROWS = [
  {
    pillar: "Tool tiers",
    weight: `${WEIGHTS.toolTiers}%`,
    sources: "None connected yet",
    rules:
      "Currently No data (used weight 0%) pending a within-category benchmark source. Excluded from scoring and reweighted across the available metrics with the 2× cap.",
  },
  {
    pillar: "Security posture",
    weight: `${WEIGHTS.security}%`,
    sources: "HIBP, SEC EDGAR 8-K Item 1.05, Disclose.io, FedRAMP, Security press, Sub-processors",
    rules:
      "Controls contribute up to 35 points. Confirmed direct incidents contribute up to 65 points. Unverified claims and supplier-only incidents carry no direct history points.",
  },
  {
    pillar: "Rate of change",
    weight: `${WEIGHTS.rateOfChange}%`,
    sources:
      "Changelog feeds/pages, GitHub org releases, context.dev company search (founded_year)",
    rules:
      "Half comes from release frequency and half from founding year. We compare distinct release days over the latest 90 days with the prior 90. Fewer than two days in total scores 100. When the prior period has none, growth scores 10. Otherwise ratios of at least 1.5, 1.1, 0.9 and 0.5 score 10, 30, 50 and 70 respectively. Lower ratios score 90. Founding in 2022 or later scores 15 and earlier dates score 85. Each unknown half scores 100.",
  },
  {
    pillar: "Email & web hygiene",
    weight: `${WEIGHTS.hygiene}%`,
    sources:
      "Cloudflare & Google DoH DNS, RFC 9116 /.well-known/security.txt, optional Cloudflare Radar PQC & mobile PageSpeed",
    rules:
      "Passive check normalized across observed checks: DMARC (35: reject 0, quarantine 10, none 25, missing 35), SPF (25: -all 0, ~all 8, permissive 20, missing 25), security.txt (15: valid 0, incomplete 7, expired 12, missing 15), CAA (15), DNSSEC AD bit (10), plus optional Post-Quantum TLS (10) and Web Speed (10).",
  },
  {
    pillar: "Vulnerabilities fixed",
    weight: `${WEIGHTS.vulnerabilities}%`,
    sources:
      "CISA KEV, Cloudflare Zero Wire, cve.now, NVD (mitre CNA map), CVE.org, OSV.dev, GHSA, CSAF, FIRST EPSS",
    rules: `Three dated fixes establish a normal sample. When more than half lack dates, measured lag blends with the KEV baseline. With fewer fixes, overdue or undated KEVs take precedence. Otherwise, one or two dated fixes receive up to ${(WEIGHTS.vulnerabilities / 3).toFixed(2)}% each. Without dates, verified patch status can contribute up to ${(WEIGHTS.vulnerabilities / 3).toFixed(2)}% in total.`,
  },
  {
    pillar: "Time to deployment",
    weight: `${WEIGHTS.deployment}%`,
    sources: "GitHub org Atom/REST releases, declared changelog feeds/pages",
    rules:
      "Measured median release gap in last 180d (>=3 releases): <=3d 10, <=10d 20, <=21d 30, <=45d 40, <=120d 65, slower 85.",
  },
  {
    pillar: "Reliability",
    weight: `${WEIGHTS.reliability}%`,
    sources: "Declared status-page feeds, availability outage reports",
    rules:
      "Starts at 30. +15 per deduplicated 2y outage (max +60), −15 credit for operating a public status page.",
  },
  {
    pillar: "Agentic readiness",
    weight: `${WEIGHTS.agentic}%`,
    sources:
      "APIs.guru, official MCP Registry, Manufact catalog (display-only score), Is Agentic (Vercel/Ora, apex + developer subdomains), /llms.txt (including SDK/CLI links), verified GitHub repos & company developer/docs hosts",
    rules: `The checklist awards ${POINTS.mcp} for MCP, ${POINTS.publicApi} for a public API, ${POINTS.openApi} for OpenAPI, ${POINTS.sdkOrCli} for an official SDK or CLI, and ${POINTS.llmsTxt} for llms.txt. The score is 100 minus verified points. Unknown items earn no credit. Where an Is Agentic scan exists, it supplies 35% of the metric. Without a checklist or scan the metric has no data.`,
  },
] as const;
