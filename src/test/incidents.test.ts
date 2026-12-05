import { describe, expect, it } from "vitest";
import { classifyIncident, isIncidentSubject } from "@/lib/incidents";
import { buildScore } from "@/lib/scoring";

const reject: Array<[string, string]> = [
  ["Apple", "Apple cyber team probes Tata Electronics data breach incident, may recommend security changes"],
  ["GitHub", "SAP confirms security incident after reported GitHub breach"],
  ["GitHub", "SAP confirms hackers breached GitHub, stealing source code"],
  ["GitHub", "Breaking news about GitHub's systems breach"],
  ["Apple", "Apple Security Team probes Tata Electronics data breach"],
  ["Apple", "Foxconn hit by ransomware attack, hackers claim theft of 8TB data linked to Apple, Nvidia- Moneycontrol.com"],
  ["Apple", "How is Apple affected by a data breach at Tata Electronics?"],
  ["Apple", "Apple supplier Tata Electronics tightens internal controls after data breach"],
  ["Apple", "Exclusive: Data breach at stalkerware SpyX affects close to 2 million, including thousands of Apple users"],
  ["GitHub", "1Password customer data stolen after employee GitHub account breach"],
  ["GitHub", "What We Missed: 1Password Breached Via GitHub Account"],
  ["GitHub", "Red Hat confirms security incident after hackers claim GitHub breach"],
  ["GitLab", "Red Hat confirms security incident after hackers breach GitLab instance"],
  ["Okta", "Cloudflare Falls Victim to Okta Breach, Atlassian Systems Cracked"],
  ["Okta", "1Password discloses security incident linked to Okta breach"],
  ["Atlassian", "Cloudflare Falls Victim to Okta Breach, Atlassian Systems Cracked"],
  ["Ivanti", "UK domain giant Nominet confirms cybersecurity incident linked to Ivanti VPN hacks"],
  ["LiteLLM", "Mercor says it was hit by cyberattack tied to compromise of open-source LiteLLM project"],
  ["Meta", "Meta Pauses Work With Mercor After Data Breach Puts AI Industry Secrets at Risk"],
  ["Siemens", "Siemens Energy confirms data breach after MOVEit data-theft attack"],
  ["IBM", "Missouri warns that health info was stolen in IBM MOVEit data breach"],
];
const accept: Array<[string, string]> = [
  ["GitHub", "Hackers breach GitHub, steal source code"],
  ["GitHub", "Hackers reportedly breach GitHub, steal source code"],
  ["Apple", "Apple Security breach exposes customer data"],
  ["Cloudflare", "Cloudflare Falls Victim to Okta Breach, Atlassian Systems Cracked"],
  ["Okta", "Okta says hackers breached its support system and viewed customer files"],
  ["Okta", "Okta Says 366 Customers Impacted via Third-Party Breach"],
  ["AT&T", "AT&T says a data breach leaked millions of customers information online"],
  ["GitHub", "GitHub says a data breach impacted 3,800 internal repositories."],
  ["Amazon", "Amazon confirms employee data stolen after hacker claims MOVEit breach"],
  ["Siemens", "Siemens and UCLA Say Data Compromised in MOVEit Data Breach"],
  ["SAP", "SAP hit by cyberattack, says no sign of customer data being breached"],
  ["JPMorganChase", "JPMorganChase Says Vendor Cyberattack Exposed Customer Data"],
];

describe("isIncidentSubject", () => {
  it.each(reject)("rejects %s in: %s", (name, title) => expect(isIncidentSubject(title, name)).toBe(false));
  it.each(accept)("accepts %s in: %s", (name, title) => expect(isIncidentSubject(title, name)).toBe(true));
  it.each(["probes", "investigates", "examines", "reviews", "audits", "pauses", "suspends", "halts", "drops", "ends", "blocks", "sues", "blames", "responds to", "reacts to"])("rejects action on another party: %s", (action) => {
    expect(isIncidentSubject(`Apple ${action} Tata Electronics after data breach`, "Apple")).toBe(false);
  });
  it.each(["team", "researchers", "chief", "executive", "feature", "update", "patch"])("rejects non-company subject: %s", (word) => {
    expect(isIncidentSubject(`Apple ${word} reports data breach`, "Apple")).toBe(false);
  });
});

describe("classifyIncident", () => {
  it.each([
    "GitHub availability report: June 2023",
    "Leaked screenshots show Amazon blaming the big AWS outage on sudden, surging traffic",
    "Cloudflare down: Cloudflare crash hits X and ChatGPT — is your data safe? was it a breach?",
    "IBM Cloud: utility grid outage impacting the FRA05 data center",
  ])("availability: %s", (t) => expect(classifyIncident(t)).toBe("availability"));
  it.each([
    "N-able says recent security breach led to major service outage",
    "Ransomware attack on UnitedHealth Group subsidiary Change Healthcare causes widespread service disruption",
  ])("security: %s", (t) => expect(classifyIncident(t)).toBe("security"));

  it("moves availability reports from Security to Reliability without duplicates", () => {
    const now = Date.UTC(2026, 11, 5);
    const src = "https://github.blog/availability-report-june-2023";
    const recent = "https://example.com/outage-2026";
    const r = buildScore({
      breaches: [
        { date: "2023-07-12", summary: "GitHub availability report: June 2023", source: src },
        { date: "2026-03-01", summary: "Major outage and service disruption", source: recent },
      ],
      reliability: { status_page_url: "https://www.githubstatus.com", notable_outages: [{ date: "2026-03-01", summary: "same", source: recent }] },
    }, [], now);
    const sec = r.metrics.find((m) => m.key === "security")!;
    const rel = r.metrics.find((m) => m.key === "reliability")!;
    expect(sec.noData).toBe(true);
    expect(rel.signals.filter((s) => s.sourceUrl === recent)).toHaveLength(1);
    // 2023 outage is older than 24 months: does not change the score (30 + 15 - 15).
    expect(rel.score).toBe(30);
  });
});
