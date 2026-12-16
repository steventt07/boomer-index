import type { IncidentReview } from "./incident-watch";

// Append reviewed, public notices here. Keep the same ID for subsequent updates.
// See SCORING-TRIAL.md for required evidence and examples.
// Note: Ivanti is intentionally omitted; CISA AA24-060B covers customer exploitation
// of Ivanti appliances rather than a confirmed direct Ivanti breach (handled via KEV).
export const INCIDENT_REVIEWS: readonly IncidentReview[] = [
  {
    id: "okta-2023-10-support-system",
    domain: "okta.com",
    service: "Customer support case management system",
    sources: [
      "https://sec.okta.com/articles/2023/11/unauthorized-access-oktas-support-case-management-system-root-cause/",
      "https://sec.okta.com/articles/harfiles/",
    ],
    occurredOn: "2023-09-28",
    publishedOn: "2023-10-20",
    reviewedOn: "2026-12-16",
    containedOn: "2023-10-17",
    role: "direct",
    finding: "confirmed",
    status: "resolved",
    impact: "serious",
  },
  {
    id: "beyondtrust-2024-12-remote-support-saas",
    domain: "beyondtrust.com",
    service: "Remote Support SaaS",
    sources: ["https://www.beyondtrust.com/remote-support-saas-service-security-investigation"],
    occurredOn: "2024-12-05",
    publishedOn: "2024-12-09",
    reviewedOn: "2026-12-16",
    containedOn: "2024-12-15",
    role: "direct",
    finding: "confirmed",
    status: "resolved",
    impact: "serious",
  },
  {
    id: "unitedhealth-2024-02-change-healthcare",
    domain: "unitedhealthgroup.com",
    service: "Change Healthcare IT systems",
    sources: [
      "https://www.sec.gov/Archives/edgar/data/731766/000073176624000045/unh-20240221.htm",
      "https://www.sec.gov/Archives/edgar/data/731766/000073176624000150/unh-20240221.htm",
    ],
    occurredOn: "2024-02-21",
    publishedOn: "2024-02-22",
    reviewedOn: "2026-12-16",
    role: "direct",
    finding: "confirmed",
    status: "contained",
    impact: "critical",
  },
  {
    id: "snowflake-2024-unc5537-customer-instances",
    domain: "snowflake.com",
    service: "Customer Snowflake instances (credential theft campaign)",
    sources: [
      "https://cloud.google.com/blog/topics/threat-intelligence/unc5537-snowflake-data-theft-extortion",
    ],
    occurredOn: null,
    publishedOn: "2024-06-10",
    reviewedOn: "2026-12-16",
    role: "unclear",
    finding: "disputed",
    status: "unknown",
    impact: null,
  },
];
