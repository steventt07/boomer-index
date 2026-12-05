import { describe, expect, it } from "vitest";
import { acceptsGithubOrg, githubOrgCandidates, parseGithubReleases, parseNvd, parseSecIncidents, secCik, nvdSources, selectGithubRepos, type GithubRepoJson } from "@/lib/official-records";
import { scoreSecurity, scoreVulnerabilities, type NvdRecords, type Research } from "@/lib/scoring";

const NOW = Date.parse("2026-12-03T00:00:00Z");
const nvd = (cves: Array<[string, boolean]>): NvdRecords => ({
  total: cves.length,
  windowDays: 120,
  cves: cves.map(([id, patchListed]) => ({ id, published: "2026-10-01T00:00:00", patchListed, sourceUrl: `https://nvd.nist.gov/vuln/detail/${id}` })),
});

describe("conservative matching", () => {
  it("only maps listed domains; unknown companies get no records", () => {
    expect(nvdSources("cisco.com")).toEqual(["psirt@cisco.com"]);
    expect(nvdSources("example.com")).toEqual([]);
    expect(secCik("walmart.com")).toBe(104169);
    expect(secCik("example.com")).toBeNull();
  });
});

describe("parseSecIncidents", () => {
  const json = {
    filings: {
      recent: {
        form: ["8-K", "8-K", "8-K/A", "10-K", "8-K"],
        items: ["1.05,9.01", "2.02", "1.05", "", "1.05"],
        filingDate: ["2024-02-22", "2024-03-01", "2024-03-10", "2024-02-01", "2019-01-01"],
        accessionNumber: ["0000731766-24-000001", "a", "0000731766-24-000002", "b", "c"],
        primaryDocument: ["d.htm", "x.htm", "e.htm", "y.htm", "z.htm"],
      },
    },
  };
  it("keeps only 8-K / 8-K/A with Item 1.05 inside 5 years, linked to the filing", () => {
    const out = parseSecIncidents(json, 731766, NOW);
    expect(out.map((f) => f.form)).toEqual(["8-K", "8-K/A"]);
    expect(out[0]!.sourceUrl).toBe("https://www.sec.gov/Archives/edgar/data/731766/000073176624000001/d.htm");
  });
});

describe("SEC filings in security posture", () => {
  const sec = [
    { form: "8-K", filedAt: "2026-02-01", sourceUrl: "https://www.sec.gov/a" },
    { form: "8-K/A", filedAt: "2026-03-01", sourceUrl: "https://www.sec.gov/b" },
  ];
  it("counts each original 8-K as one incident (amendments don't add), with the recency bump", () => {
    const m = scoreSecurity({}, [], NOW, sec);
    expect(m.noData).toBe(false);
    expect(m.score).toBe(40 + 15 + 5);
    expect(m.signals).toHaveLength(2);
  });
  it("takes the max with web-research breaches, not the sum", () => {
    const r: Research = { breaches: [{ date: "2020-01-01", summary: "x", source: "https://news.example.com/1" }, { date: "2020-02-01", summary: "y", source: "https://news.example.com/2" }] };
    expect(scoreSecurity(r, [], NOW, sec).score).toBe(40 + 30 + 5);
  });
  it("no filings means no new evidence", () => {
    expect(scoreSecurity({}, [], NOW, []).noData).toBe(true);
  });
});

describe("NVD in vulnerabilities fixed", () => {
  it("counts a CVE with a patch reference as patched", () => {
    const m = scoreVulnerabilities({}, NOW, nvd([["CVE-2026-1", true], ["CVE-2026-2", true]]));
    expect(m.score).toBe(0);
  });
  it("never treats a missing patch reference as unpatched", () => {
    const m = scoreVulnerabilities({}, NOW, nvd([["CVE-2026-1", false]]));
    expect(m.noData).toBe(true);
    expect(m.signals).toHaveLength(1);
  });
  it("lets the web-research patch status win for the same CVE", () => {
    const r: Research = { vulnerabilities: [{ id: "CVE-2026-1", patched: false, source: "https://vendor.example.com/1" }] };
    const m = scoreVulnerabilities(r, NOW, nvd([["CVE-2026-1", true], ["CVE-2026-2", true]]));
    expect(m.score).toBe(50);
  });
});

describe("parseNvd", () => {
  it("reads ids, dates and Patch / Vendor Advisory tags", () => {
    const out = parseNvd({ totalResults: 9, vulnerabilities: [
      { cve: { id: "CVE-2026-1", published: "2026-10-01T00:00:00", references: [{ tags: ["Vendor Advisory"] }] } },
      { cve: { id: "CVE-2026-2", published: "2026-10-02T00:00:00", references: [{ tags: ["Third Party Advisory"] }] } },
    ] });
    expect(out.total).toBe(9);
    expect(out.cves.map((c) => c.patchListed)).toEqual([true, false]);
  });
});

describe("GitHub organization matching", () => {
  it("builds at most two candidates from the domain and compact company name", () => {
    expect(githubOrgCandidates("linear.app", "Linear Software")).toEqual(["linear", "linearsoftware"]);
    expect(githubOrgCandidates("abc.xyz", "ABC")).toEqual(["abc"]);
  });

  it("accepts an organization whose blog host is the domain or its subdomain", () => {
    expect(acceptsGithubOrg({ type: "Organization", blog: "https://www.linear.app/about" }, "linear.app")).toBe(true);
    expect(acceptsGithubOrg({ type: "Organization", blog: "developers.linear.app" }, "linear.app")).toBe(true);
  });

  it("accepts an exact email domain match", () => {
    expect(acceptsGithubOrg({ type: "Organization", blog: "https://unrelated.example", email: "team@okta.com" }, "okta.com")).toBe(true);
  });

  it("rejects a mismatched blog and personal accounts even with a matching blog", () => {
    expect(acceptsGithubOrg({ type: "Organization", blog: "https://linear.app.evil.example", is_verified: true }, "linear.app")).toBe(false);
    expect(acceptsGithubOrg({ type: "User", blog: "https://linear.app", is_verified: true }, "linear.app")).toBe(false);
  });
});

describe("GitHub repository and release selection", () => {
  it("keeps only active recently pushed repositories and selects the eight most recent", () => {
    const repos: GithubRepoJson[] = Array.from({ length: 10 }, (_, i) => ({ name: `repo-${i}`, pushed_at: new Date(NOW - i * 86_400_000).toISOString() }));
    repos.push({ name: "fork", fork: true, pushed_at: new Date(NOW).toISOString() });
    repos.push({ name: "archived", archived: true, pushed_at: new Date(NOW).toISOString() });
    repos.push({ name: "old", pushed_at: "2026-01-01T00:00:00Z" });
    expect(selectGithubRepos(repos, NOW)).toEqual(Array.from({ length: 8 }, (_, i) => `repo-${i}`));
  });

  it("excludes drafts and releases outside 180 days, keeping distinct same-day releases", () => {
    const releases = parseGithubReleases([
      { tag_name: "v1", published_at: "2026-11-01T10:00:00Z" },
      { tag_name: "v2", published_at: "2026-11-01T12:00:00Z" },
      { tag_name: "v2", published_at: "2026-11-01T12:00:00Z" },
      { tag_name: "draft", draft: true, published_at: "2026-11-02T00:00:00Z" },
      { tag_name: "old", published_at: "2026-01-01T00:00:00Z" },
      { tag_name: "future", published_at: "2027-01-01T00:00:00Z" },
    ], NOW);
    expect(releases.map((release) => release.tag)).toEqual(["v1", "v2"]);
  });
});
