import { WEIGHTS, LIMITED_FIX_BASIS, AGENTIC_CHECKLIST_POINTS as POINTS } from "./scoring";

const weight = (n: number) => Number(n.toFixed(2)) + "%";
export const METHODOLOGY_ROWS = [
  {
    pillar: "AI-native work",
    weight: weight(WEIGHTS.aiNative),
    sources:
      "Epoch AI ECI, product documentation, company disclosures, interviews and deployment case studies",
    rules:
      "Take the larger of model and discounted product credit. Each of six documented internal practices closes 1/24 of the remaining gap to 100. The penalty is 50 minus half the credit. A missing review stays neutral.",
  },
  {
    pillar: "Security posture",
    weight: weight(WEIGHTS.security),
    sources: "HIBP, SEC EDGAR 8-K Item 1.05, Disclose.io, FedRAMP, Security press, Sub-processors",
    rules:
      "Controls contribute up to 35 points. Confirmed direct incidents contribute up to 65 points. Unverified claims and supplier-only incidents carry no direct history points.",
  },
  {
    pillar: "Rate of change",
    weight: weight(WEIGHTS.rateOfChange),
    sources: "Changelogs and verified GitHub releases",
    rules:
      "Let R and P be distinct UTC release days in the latest and previous 90 days. With at least two days total, use 50 − 40 × (R − P) / (R + P + 6). Otherwise use 50.",
  },
  {
    pillar: "Email & web hygiene",
    weight: weight(WEIGHTS.hygiene),
    sources:
      "Cloudflare & Google DoH DNS, RFC 9116 /.well-known/security.txt, optional Cloudflare Radar PQC & mobile PageSpeed",
    rules:
      "Passive check normalized across observed checks: DMARC (35: reject 0, quarantine 10, none 25, missing 35), SPF (25: -all 0, ~all 8, permissive 20, missing 25), security.txt (15: valid 0, incomplete 7, expired 12, missing 15), CAA (15), DNSSEC AD bit (10), plus optional Post-Quantum TLS (10) and Web Speed (10).",
  },
  {
    pillar: "Vulnerabilities fixed",
    weight: weight(WEIGHTS.vulnerabilities),
    sources:
      "CISA KEV, Cloudflare Zero Wire, cve.now, NVD (mitre CNA map), CVE.org, OSV.dev, GHSA, CSAF, FIRST EPSS",
    rules: `Three dated fixes establish a normal sample. When more than half lack dates, measured lag blends with the KEV baseline. With fewer fixes, overdue or undated KEVs take precedence. Otherwise, one or two dated fixes receive operating weights of up to ${(LIMITED_FIX_BASIS / 3).toFixed(2)}% each. Without dates, verified patch status can contribute up to ${(LIMITED_FIX_BASIS / 3).toFixed(2)}% in total.`,
  },
  {
    pillar: "Time to deployment",
    weight: weight(WEIGHTS.deployment),
    sources: "GitHub org Atom/REST releases, declared changelog feeds/pages",
    rules:
      "Measured median release gap in last 180d (>=3 releases): <=3d 10, <=10d 20, <=21d 30, <=45d 40, <=120d 65, slower 85.",
  },
  {
    pillar: "Reliability",
    weight: weight(WEIGHTS.reliability),
    sources: "Declared status-page feeds, availability outage reports",
    rules:
      "Starts at 30. +15 per deduplicated 2y outage (max +60), −15 credit for operating a public status page.",
  },
  {
    pillar: "Agentic readiness",
    weight: weight(WEIGHTS.agentic),
    sources:
      "APIs.guru, official MCP Registry, Manufact catalog (display-only score), Is Agentic (Vercel/Ora, apex + developer subdomains), /llms.txt (including SDK/CLI links), verified GitHub repos & company developer/docs hosts",
    rules: `The checklist awards ${POINTS.mcp} for MCP, ${POINTS.publicApi} for a public API, ${POINTS.openApi} for OpenAPI, ${POINTS.sdkOrCli} for an official SDK or CLI, and ${POINTS.llmsTxt} for llms.txt. A found item adds no penalty. Verified absence adds its full weight and unknowns add half. Where an Is Agentic scan exists, it supplies 35% of the metric. Without a checklist or scan the metric has no data.`,
  },
] as const;
