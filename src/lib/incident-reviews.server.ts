import { REVIEWS_2026_12 } from "./incident-reviews-2026-12";
import type { IncidentReview } from "./incident-watch";

// Append reviewed, public notices here. Keep the same ID for subsequent updates.
// See SCORING-TRIAL.md for required evidence and examples.
// Note: Ivanti is intentionally omitted; CISA AA24-060B covers customer exploitation
// of Ivanti appliances rather than a confirmed direct Ivanti breach (handled via KEV).
const FIRST_REVIEWS: readonly IncidentReview[] = [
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

const entry = (id: string) => FIRST_REVIEWS.find((review) => review.id === id)!;

export const INCIDENT_REVIEWS: readonly IncidentReview[] = [
  ...FIRST_REVIEWS,
  // Same episodes as above, with the later reports about them now read.
  {
    ...entry("unitedhealth-2024-02-change-healthcare"),
    reviewedOn: "2026-12-24",
    sources: [
      "https://www.sec.gov/Archives/edgar/data/731766/000073176624000085/unh-20240221.htm",
      "https://www.cnbc.com/2024/02/24/unitedhealth-subsidiary-change-healthcare-down-for-a-fourth-day-following-cyberattack.html",
      "https://www.kaspersky.com/blog/unitedhealth-ransomware-attack/53065/",
      "https://www.unitedhealthgroup.com/newsroom/2024/2024-03-07-uhg-update-change-healthcare-cyberattack.html",
      "https://www.unitedhealthgroup.com/newsroom/2024/2024-03-18-uhg-cyberattack-status-update.html",
      "https://apnews.com/article/change-cyberattack-hospitals-pharmacy-alphv-unitedhealthcare-521347eb9e8490dad695a7824ed11c41",
      "https://www.unitedhealthgroup.com/newsroom/2024/2024-04-22-uhg-updates-on-change-healthcare-cyberattack.html",
      "https://www.latimes.com/business/story/2024-02-23/unitedhealth-blames-nation-state-threat-in-hack-disrupting-pharmacy-orders",
      "https://www.sec.gov/Archives/edgar/data/731766/000073176624000045/unh-20240221.htm",
      "https://www.techtarget.com/cybersecurity/news/366582824/Change-Healthcare-breached-via-Citrix-portal-with-no-MFA",
      "https://techcrunch.com/2024/02/21/change-healthcare-cyberattack/",
      "https://www.hhs.gov/hipaa/for-professionals/special-topics/change-healthcare-cybersecurity-incident-frequently-asked-questions/index.html",
    ],
  },
  {
    ...entry("beyondtrust-2024-12-remote-support-saas"),
    reviewedOn: "2026-12-24",
    sources: [
      "https://www.techtarget.com/cybersecurity/news/366617509/Treasury-Department-breached-through-BeyondTrust-service",
      "https://www.securityweek.com/beyondtrust-patches-critical-vulnerability-discovered-during-security-incident-probe/",
      "https://thehackernews.com/2025/02/beyondtrust-zero-day-breach-exposes-17.html",
      "https://www.techtarget.com/news/Treasury-Department-breached-through-BeyondTrust-service/836788/",
      "https://www.techtarget.com/news/BeyondTrust-SaaS-instances-breached-in-cyberattack/836797/",
      "https://www.techradar.com/pro/security/beyondtrust-says-hackers-hit-its-remote-support-products",
      "https://blog.gitguardian.com/what-happened-in-the-u-s-department-of-the-treasury-breach-a-detailed-summary/",
    ],
  },
  {
    ...entry("snowflake-2024-unc5537-customer-instances"),
    reviewedOn: "2026-12-24",
    sources: [
      "https://theverge.com/2024/6/11/24176080/snowflake-cloud-storage-data-breach-ticketmaster-santander",
      "https://securityweek.com/snowflake-hack-impacts-ticketmaster-other-organizations",
      "https://techcrunch.com/2024/06/07/snowflake-ticketmaster-lendingtree-customer-data-breach",
      "https://www.helpnetsecurity.com/2024/06/01/snowflake-breach-data-theft/",
      "https://www.sec.gov/Archives/edgar/data/1640147/000164014725000052/snow-20250131.htm",
      "https://www.techtarget.com/news/Snowflake-No-evidence-of-platform-breach/837161/",
      "https://www.securityweek.com/snowflake-hack-impacts-ticketmaster-other-organizations/",
      "https://techcrunch.com/2024/06/07/snowflake-ticketmaster-lendingtree-customer-data-breach/",
      "https://cloud.google.com/blog/topics/threat-intelligence/unc5537-snowflake-data-theft-extortion",
    ],
  },
  ...REVIEWS_2026_12,
];
