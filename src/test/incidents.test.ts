import { describe, expect, it } from "vitest";
import { classifyIncident, groupIncidents, isIncidentSubject, type IncidentItem } from "@/lib/incidents";
import { buildScore, filterNews, scoreSecurity } from "@/lib/scoring";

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
    expect(r.autoCookedReason).toBeUndefined();
    expect(rel.signals.filter((s) => s.sourceUrl === recent)).toHaveLength(1);
    // 2023 outage is older than 24 months: does not change the score (30 + 15 - 15).
    expect(rel.score).toBe(30);

    // Availability outages moved to Reliability do NOT trigger the breach floor even when Security is scored.
    const withSecurityProgram = buildScore({
      breaches: [{ date: "2026-03-01", summary: "Major outage and service disruption", source: recent }],
      security_program: { trust_page_url: "https://www.github.com/security", sources: ["https://www.github.com/security"] },
    }, [], now);
    expect(withSecurityProgram.metrics.find((m) => m.key === "security")?.breachFloor).toBeUndefined();
    expect(withSecurityProgram.autoCookedReason).toBeUndefined();
    expect(withSecurityProgram.score).toBeLessThan(81);
  });
});

const repositoryIncident = (date: string | null, url = "https://theverge.com/breach"): IncidentItem => ({
  kind: "breach", date, title: "GitHub says a data breach impacted 3,800 internal repositories", url,
});
const repositoryNews = (date: string | null): IncidentItem => ({
  kind: "news", date, title: "GitHub says hackers stole data from thousands of internal repositories | TechCrunch", url: "https://techcrunch.com/breach",
});

describe("groupIncidents", () => {
  it("groups the two May 20 GitHub repository headlines and keeps both URLs", () => {
    const groups = groupIncidents([repositoryIncident("2026-05-20"), repositoryNews("2026-05-20")], "GitHub");
    expect(groups).toHaveLength(1);
    expect(groups[0]?.map((item) => item.url)).toEqual(["https://theverge.com/breach", "https://techcrunch.com/breach"]);
  });

  it("keeps different GitHub incidents 200 days apart separate", () => {
    const later = { ...repositoryNews("2026-12-06"), title: "GitHub hackers stole customer access tokens" };
    expect(groupIncidents([repositoryIncident("2026-05-20"), later], "GitHub")).toHaveLength(2);
  });

  it("keeps same-topic titles 60 days apart separate", () => {
    expect(groupIncidents([repositoryIncident("2026-05-20"), repositoryNews("2026-07-19")], "GitHub")).toHaveLength(2);
  });

  it("includes the 30-day boundary but excludes day 31", () => {
    expect(groupIncidents([repositoryIncident("2026-05-20"), repositoryNews("2026-06-19")], "GitHub")).toHaveLength(1);
    expect(groupIncidents([repositoryIncident("2026-05-20"), repositoryNews("2026-06-20")], "GitHub")).toHaveLength(2);
  });

  it.each([null, "2026", "2026-05", "May 2026", "invalid"])("handles partial or missing dates conservatively: %s", (date) => {
    // Shared words with Jaccard 2/6 now qualify even without a date range.
    expect(groupIncidents([repositoryIncident(date), repositoryNews("2026-05-20")], "GitHub")).toHaveLength(1);
    expect(groupIncidents([repositoryIncident(date), { ...repositoryIncident("2026-12-01"), url: "https://example.com/second" }], "GitHub")).toHaveLength(date === "2026-05" ? 2 : 1);
  });

  it("accepts parseable full dates and places the earliest dated item first", () => {
    const later = repositoryNews("2026-05-21T12:30:00Z");
    const earlier = repositoryIncident("May 20, 2026");
    const items = [later, earlier];
    expect(groupIncidents(items, "GitHub")).toEqual([[earlier, later]]);
    expect(items).toEqual([later, earlier]);
  });

  it("groups transitively while preserving group and remaining item order", () => {
    const a = repositoryIncident("2026-05-20");
    const b = repositoryNews("2026-06-10");
    const c = repositoryIncident("2026-07-01", "https://example.com/third");
    const other = { ...repositoryIncident("2025-01-01"), title: "GitHub customer payment records stolen" };
    expect(groupIncidents([a, other, c, b], "GitHub")).toEqual([[a, c, b], [other]]);
  });

  it("does not group on company-name and generic words alone", () => {
    const first = { ...repositoryIncident(null), title: "GitHub says data breach" };
    const second = { ...repositoryNews(null), title: "GitHub confirms security incident" };
    expect(groupIncidents([first, second], "GitHub")).toHaveLength(2);
    expect(groupIncidents([], "GitHub")).toEqual([]);
  });

  it("uses the 0.25 dated Jaccard threshold even with only one shared word", () => {
    const first = { ...repositoryIncident("2026-05-20"), title: "GitHub breach repositories tokens" };
    const second = { ...repositoryNews("2026-05-25"), title: "GitHub breach repositories source" };
    expect(groupIncidents([first, second], "GitHub")).toHaveLength(1);
  });

  it("groups news on April 19 and April 21 without shared content words", () => {
    const first = { ...repositoryNews("2026-04-19"), title: "GitHub breach payment records" };
    const second = { ...repositoryNews("2026-04-21"), title: "GitHub hackers stole source tokens", url: "https://example.com/tokens" };
    expect(groupIncidents([first, second], "GitHub")).toEqual([[first, second]]);
    expect(groupIncidents([first, { ...second, date: "2026-04-22" }], "GitHub")).toHaveLength(1);
    expect(groupIncidents([first, { ...second, date: "2026-04-23" }], "GitHub")).toHaveLength(2);
  });

  it.each(["2022-10", "2022-10-??"])("groups a breach dated %s with matching October 20 news", (date) => {
    expect(groupIncidents([repositoryIncident(date), repositoryNews("2022-10-20")], "GitHub")).toHaveLength(1);
    expect(groupIncidents([repositoryIncident(date), repositoryNews("2022-12-01")], "GitHub")).toHaveLength(2);
  });

  it("uses whole-year ranges and calendar month ends, including leap years", () => {
    expect(groupIncidents([repositoryIncident("2022"), repositoryNews("2022-12-31")], "GitHub")).toHaveLength(1);
    expect(groupIncidents([repositoryIncident("2022"), repositoryNews("2023-01-30")], "GitHub")).toHaveLength(1);
    expect(groupIncidents([repositoryIncident("2022"), repositoryNews("2023-01-31")], "GitHub")).toHaveLength(2);
    expect(groupIncidents([repositoryIncident("2024-02-??"), repositoryNews("2024-03-30")], "GitHub")).toHaveLength(1);
    expect(groupIncidents([repositoryIncident("2024-02-??"), repositoryNews("2024-03-31")], "GitHub")).toHaveLength(2);
  });

  it("uses the first date of an explicit date span as a single day", () => {
    expect(groupIncidents([repositoryIncident("2023-09-28 to 2023-10-17"), repositoryNews("2023-09-29")], "GitHub")).toHaveLength(1);
    expect(groupIncidents([repositoryIncident("2023-09-28 to 2023-10-17"), repositoryNews("2023-10-29")], "GitHub")).toHaveLength(2);
  });

  it("does not give partial dates the no-word-match three-day shortcut", () => {
    const first = { ...repositoryIncident("2026-04-??"), title: "GitHub payment records breach" };
    const second = { ...repositoryNews("2026-04-21"), title: "GitHub source tokens stolen" };
    expect(groupIncidents([first, second], "GitHub")).toHaveLength(2);
  });

  it("requires shared words plus 0.25 Jaccard, or 0.5 Jaccard, for unknown ranges", () => {
    const first = { ...repositoryIncident(null), title: "GitHub breach tokens repositories alpha bravo charlie delta echo" };
    const second = { ...repositoryNews("2026-05-20"), title: "GitHub breach tokens repositories foxtrot golf hotel india juliet" };
    expect(groupIncidents([first, second], "GitHub")).toHaveLength(2);
    expect(groupIncidents([{ ...first, title: "GitHub breach tokens" }, { ...second, title: "GitHub breach tokens repositories" }], "GitHub")).toHaveLength(1);
  });
});

describe("security incident grouping integration", () => {
  it("counts research and filtered news about one event once with deduplicated extra URLs", () => {
    const breach = repositoryIncident("2026-05-20");
    const news = repositoryNews("2026-05-20");
    const result = scoreSecurity(
      { breaches: [{ date: breach.date, summary: breach.title, source: breach.url }] },
      filterNews([
        { title: news.title, url: news.url, published_at: news.date },
        { title: news.title, url: breach.url, published_at: news.date },
      ], "GitHub"),
      Date.UTC(2026, 11, 5), [], "GitHub",
    );
    expect(result.score).toBe(92);
    expect(result.explanation).toContain("1 disclosed incident in 5 years");
    expect(result.signals).toEqual([{
      text: `Disclosed incident (2026-05-20): ${breach.title} · 3 sources`,
      sourceUrl: breach.url, moreSources: [news.url],
    }]);
  });

  it("uses the earliest news source when it predates research and keeps SEC originals as a floor", () => {
    const breach = repositoryIncident("2026-05-21");
    const news = repositoryNews("2026-05-20");
    const result = scoreSecurity(
      { breaches: [{ date: breach.date, summary: breach.title, source: breach.url }] },
      [{ title: news.title, url: news.url, published_at: news.date }],
      Date.UTC(2026, 11, 5),
      [
        { form: "8-K", filedAt: "2026-05-20", sourceUrl: "https://sec.gov/first" },
        { form: "8-K", filedAt: "2026-08-01", sourceUrl: "https://sec.gov/second" },
        { form: "8-K/A", filedAt: "2026-08-02", sourceUrl: "https://sec.gov/amendment" },
      ], "GitHub",
    );
    expect(result.score).toBe(97);
    expect(result.explanation).toContain("2 disclosed incidents");
    expect(result.signals[0]).toEqual({
      text: `News: ${news.title} (2026-05-20) · 2 sources`, sourceUrl: news.url, moreSources: [breach.url],
    });
  });

  it("passes the company name through buildScore and leaves other metrics identical", () => {
    const research = { breaches: [{ date: "2026-05-20", summary: "GitHub breach repositories tokens", source: "https://example.com/one" }] };
    const news = [{ title: "GitHub breach tokens payments invoices balances", url: "https://example.com/two", published_at: "2026-05-25" }];
    const withName = buildScore(research, news, Date.UTC(2026, 11, 5), {}, "GitHub");
    const withoutName = buildScore(research, news, Date.UTC(2026, 11, 5));
    expect(withName.metrics.find((metric) => metric.key === "security")?.score).toBe(92);
    expect(withoutName.metrics.find((metric) => metric.key === "security")?.score).toBe(92);
    expect(withName.metrics.find((metric) => metric.key === "security")?.signals).toHaveLength(2);
    expect(withoutName.metrics.find((metric) => metric.key === "security")?.signals).toHaveLength(1);
    expect(withName.metrics.filter((metric) => metric.key !== "security")).toEqual(withoutName.metrics.filter((metric) => metric.key !== "security"));
  });

  it("counts one breach-only group and one unrelated news-only group as one, not two", () => {
    const breach = repositoryIncident("2026-01-10");
    const news = { ...repositoryNews("2026-08-01"), title: "GitHub hackers stole payment credentials" };
    const result = scoreSecurity(
      { breaches: [{ date: breach.date, summary: breach.title, source: breach.url }] },
      [{ title: news.title, published_at: news.date, url: news.url }],
      Date.UTC(2026, 11, 5), [], "GitHub",
    );
    expect(result.score).toBe(92);
    expect(result.explanation).toContain("1 disclosed incident in 5 years");
    expect(result.signals).toHaveLength(2);
    expect(result.signals.map((signal) => signal.sourceUrl)).toEqual([breach.url, news.url]);
  });
});
