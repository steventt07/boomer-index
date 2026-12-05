import { describe, expect, it } from "vitest";
import { buildScore, cadenceScore, filterNews, scoreAgentic, scoreSecurity, scoreVulnerabilities, type CveOfficialRecord } from "@/lib/scoring";

const NOW = Date.UTC(2026, 11, 3);
const src = "https://example.com/a";
const officialCve = (id: string, days: number | null): CveOfficialRecord => ({
  id,
  published: "2026-01-01T00:00:00.000Z",
  sourceUrl: `https://nvd.nist.gov/vuln/detail/${id}`,
  kev: false,
  fixDate: days === null ? null : new Date(Date.UTC(2026, 0, 1 + days)).toISOString(),
  daysToFix: days,
  fixSource: days === null ? null : "timeline",
  fixSourceUrl: days === null ? null : `https://cveawg.mitre.org/api/cve/${id}`,
});

describe("Boomer Index scoring", () => {
  it("security without data makes the result incomplete", () => {
    const r = buildScore({ agentic: { public_api: true, openapi_docs: null, mcp_server: null, sources: [src] } }, [], NOW);
    expect(r.score).toBeNull();
    expect(r.incomplete).toBe(true);
  });

  it("security: base 40, +15/breach, +5 recent, −10 per program item", () => {
    const m = scoreSecurity(
      {
        breaches: [{ date: "2026-01-01", summary: "x", source: src }],
        security_program: { bug_bounty_or_vdp: true, trust_page_url: "https://t.example.com", certifications: ["SOC 2 Type II"], sources: [src] },
      },
      [],
      NOW,
    );
    expect(m.score).toBe(40 + 15 + 5 - 30);
  });

  it("drops breaches without a source URL", () => {
    const m = scoreSecurity({ breaches: [{ date: "2025", summary: "x", source: "" }] }, [], NOW);
    expect(m.noData).toBe(true);
  });

  it("missing non-security weights are redistributed; security stays 60%", () => {
    const r = buildScore(
      {
        breaches: [{ date: "2022-01-01", summary: "x", source: src }],
        agentic: { public_api: true, openapi_docs: true, mcp_server: true, sources: ["https://example.com/api-mcp-openapi"] },
      },
      [],
      NOW,
    );
    const sec = r.metrics.find((m) => m.key === "security")!;
    const ag = r.metrics.find((m) => m.key === "agentic")!;
    expect(sec.usedWeight).toBe(60);
    expect(ag.usedWeight).toBe(40);
    expect(r.score).toBe(Math.round(0.6 * 55 + 0.4 * 0));
  });

  it("all non-security missing → score equals security score", () => {
    const r = buildScore({ breaches: [{ date: "2022-01-01", summary: "x", source: src }] }, [], NOW);
    expect(r.score).toBe(55);
  });

  it("vulnerabilities: share unpatched, +20 if avg fix > 90 days, old CVEs ignored", () => {
    const m = scoreVulnerabilities(
      {
        vulnerabilities: [
          { id: "CVE-2025-1", patched: true, days_to_fix: 100, source: src },
          { id: "CVE-2025-2", patched: false, source: src },
          { id: "CVE-2019-3", patched: false, source: src },
        ],
      },
      NOW,
    );
    expect(m.score).toBe(70);
  });

  it("official records need at least three dated fixes to score alone", () => {
    const m = scoreVulnerabilities({}, NOW, null, [officialCve("CVE-2026-1", 10), officialCve("CVE-2026-2", 20)]);
    expect(m.noData).toBe(true);
    expect(m.explanation).toContain("found 2");
    expect(m.signals.filter((s) => s.text.includes("fixed in"))).toHaveLength(2);
  });

  it("scores three dated official fixes and reports 30-day and median statistics", () => {
    const m = scoreVulnerabilities({}, NOW, null, [officialCve("CVE-2026-1", 10), officialCve("CVE-2026-2", 20), officialCve("CVE-2026-3", 40)]);
    expect(m.score).toBe(0);
    expect(m.explanation).toContain("fixed within 30 days: 2 of 3");
    expect(m.explanation).toContain("median 20 days");
  });

  it("merges official dated fixes with existing research without dropping its signals", () => {
    const r = { vulnerabilities: [{ id: "CVE-2026-0", patched: false, source: src }] };
    const official = [officialCve("CVE-2026-1", 10), officialCve("CVE-2026-2", 20), officialCve("CVE-2026-3", 30)];
    const m = scoreVulnerabilities(r, NOW, null, official);
    expect(m.score).toBe(25);
    expect(m.signals.some((s) => s.text === "CVE-2026-0: not patched" && s.sourceUrl === src)).toBe(true);
  });

  it("excludes a CVE with only a Patch tag and no dated fix", () => {
    const m = scoreVulnerabilities({}, NOW, null, [officialCve("CVE-2026-1", null)]);
    expect(m.noData).toBe(true);
    expect(m.signals.some((s) => s.text === "CVE-2026-1: no dated fix record found")).toBe(true);
  });

  it("agentic formula counts only true claims with a matching source", () => {
    const m = scoreAgentic({
      agentic: {
        public_api: true,
        openapi_docs: true,
        mcp_server: true,
        sources: ["https://example.com/developers/api", "https://example.com/openapi.json", "https://example.com/mcp"],
      },
    });
    expect(m.score).toBe(0);
    expect(m.signals.map((s) => s.sourceUrl)).toEqual([
      "https://example.com/developers/api",
      "https://example.com/openapi.json",
      "https://example.com/mcp",
    ]);
  });

  it("drops agentic claims supported only by an unrelated security page", () => {
    const m = scoreAgentic({
      agentic: {
        public_api: true,
        openapi_docs: false,
        mcp_server: true,
        sources: ["https://linear.app/security/vulnerability"],
      },
    });
    expect(m.score).toBe(100);
    expect(m.signals).toEqual([]);
    expect(m.explanation).toContain("No OpenAPI docs found");
    expect(m.explanation).toContain("Public API and MCP server status unknown");
    expect(m.explanation).not.toContain("Public API and MCP server not found");
  });

  it("returns no agentic data when true claims are unsourced and the rest are unknown", () => {
    const m = scoreAgentic({ agentic: { public_api: true, openapi_docs: null, mcp_server: null, sources: [src] } });
    expect(m.score).toBeNull();
    expect(m.noData).toBe(true);
    expect(m.signals).toEqual([]);
  });

  it("scores explicit agentic negatives as 100 without emitting absence signals", () => {
    const m = scoreAgentic({ agentic: { public_api: false, openapi_docs: false, mcp_server: null, sources: [] } });
    expect(m.score).toBe(100);
    expect(m.signals).toEqual([]);
    expect(m.explanation).toContain("No Public API or OpenAPI docs found");
    expect(m.explanation).toContain("MCP server status unknown");
  });

  it("cadence mapping", () => {
    expect(cadenceScore("Weekly releases")).toBe(20);
    expect(cadenceScore("bi-weekly")).toBe(30);
    expect(cadenceScore("Quarterly")).toBe(65);
    expect(cadenceScore("whenever")).toBeNull();
  });

  it("news needs company name and a breach word", () => {
    const kept = filterNews(
      [
        { title: "Okta hacked again", url: "https://n.example.com/1" },
        { title: "Okta launches product", url: "https://n.example.com/2" },
        { title: "Big data breach elsewhere", url: "https://n.example.com/3" },
      ],
      "Okta",
    );
    expect(kept.map((a) => a.url)).toEqual(["https://n.example.com/1"]);
  });
});

import { changelogDates, measuredCadence, scoreDeployment } from "@/lib/scoring";

describe("changelog-measured time to deployment", () => {
  const NOW = Date.parse("2026-12-03T00:00:00Z");
  const page = (markdown: string) => ({ url: "https://example.com/changelog", markdown });

  it("reads ISO and written dates, ignores ones older than 180 days or in the future", () => {
    const d = changelogDates("2026-11-20 · Nov 13, 2026 · 6 November 2026 · 2025-01-01 · 2027-05-05", NOW);
    expect(d.map((t) => new Date(t).toISOString().slice(0, 10))).toEqual(["2026-11-06", "2026-11-13", "2026-11-20"]);
  });

  it("maps the median gap to the fixed buckets", () => {
    const days = (...ds: string[]) => ds.map((s) => Date.parse(s));
    expect(measuredCadence(days("2026-11-01", "2026-11-03", "2026-11-05"))!.score).toBe(10);
    expect(measuredCadence(days("2026-10-01", "2026-10-08", "2026-10-15"))!.score).toBe(20);
    expect(measuredCadence(days("2026-08-01", "2026-09-01", "2026-10-01"))!.score).toBe(40);
    expect(measuredCadence(days("2026-06-10", "2026-08-10", "2026-11-10"))!.score).toBe(65);
    expect(measuredCadence(days("2026-11-01", "2026-11-08"))).toBeNull();
  });

  it("a measured changelog wins over the described cadence", () => {
    const r = { deployment: { changelog_url: "https://example.com/changelog", release_cadence: "quarterly", source: "https://example.com/about" } };
    const m = scoreDeployment(r, page("2026-11-20\n2026-11-13\n2026-11-06\n2026-10-30"), NOW);
    expect(m.score).toBe(20);
    expect(m.signals.some((s) => s.text.startsWith("Changelog: 4 dated releases"))).toBe(true);
  });

  it("falls back to the described cadence when too few dates are found", () => {
    const r = { deployment: { changelog_url: "https://example.com/changelog", release_cadence: "quarterly", source: "https://example.com/about" } };
    expect(scoreDeployment(r, page("Released 2026-11-20"), NOW).score).toBe(65);
  });

  it("unions GitHub releases with changelog dates to reach the measured threshold", () => {
    const github = {
      org: "example",
      orgUrl: "https://github.com/example",
      repos: [{ name: "app", url: "https://github.com/example/app/releases", releaseCount: 2, latest: "2026-11-15T00:00:00.000Z" }],
      dates: ["2026-11-08T00:00:00.000Z", "2026-11-15T00:00:00.000Z"],
      windowDays: 180,
    };
    const m = scoreDeployment({}, page("Released 2026-11-01"), NOW, github);
    expect(m.score).toBe(20);
    expect(m.noData).toBe(false);
    expect(m.signals.some((s) => s.text === "GitHub org example: 2 releases across 1 repos in the last 180 days (latest 2026-11-15)")).toBe(true);
    expect(m.signals.some((s) => s.sourceUrl === "https://github.com/example/app/releases")).toBe(true);
  });

  it("keeps distinct same-day GitHub releases when measuring cadence", () => {
    const github = {
      org: "example",
      orgUrl: "https://github.com/example",
      repos: [{ name: "app", url: "https://github.com/example/app/releases", releaseCount: 3, latest: "2026-11-01T12:00:00.000Z" }],
      dates: ["2026-11-01T10:00:00.000Z", "2026-11-01T11:00:00.000Z", "2026-11-01T12:00:00.000Z"],
      windowDays: 180,
    };
    expect(scoreDeployment({}, null, NOW, github).score).toBe(10);
  });

  it("marks a full ten-entry Atom feed as 10+ and the total as at least", () => {
    const github = {
      org: "example",
      orgUrl: "https://github.com/example",
      repos: [{ name: "app", url: "https://github.com/example/app/releases", releaseCount: 10, latest: "2026-11-10T00:00:00.000Z" }],
      dates: Array.from({ length: 10 }, (_, index) => `2026-11-${String(index + 1).padStart(2, "0")}T00:00:00.000Z`),
      windowDays: 180,
    };
    const signals = scoreDeployment({}, null, NOW, github).signals;
    expect(signals[0]?.text).toContain("at least 10 releases");
    expect(signals[1]?.text).toContain("app: 10+ releases");
  });

  it("leaves deployment behavior unchanged when GitHub data is null", () => {
    const withoutGithub = scoreDeployment({}, null, NOW, null);
    expect(withoutGithub.noData).toBe(true);
    expect(withoutGithub.signals).toEqual([]);
    expect(withoutGithub.explanation).toBe("No public release cadence found.");
  });
});
