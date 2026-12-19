import { describe, expect, it } from "vitest";
import {
  acceptsGithubOrg,
  daysToFix,
  githubFixReference,
  githubOrgCandidates,
  makeCveOfficialRecord,
  parseCveOrg,
  parseGithubFixDate,
  parseGithubReleaseAtom,
  parseKevForDomain,
  parseNvd,
  parseSecIncidents,
  secCik,
  nvdSources,
  selectGithubRepos,
  selectOfficialCveCandidates,
  type CisaKevItem,
  type GithubRepoJson,
} from "@/lib/official-records";
import { scoreSecurity, scoreVulnerabilities, type CveOfficialRecord, type NvdRecords, type Research } from "@/lib/scoring";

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
  it("counts each original 8-K as one incident (amendments don't add), with the recency and materiality bumps", () => {
    const m = scoreSecurity({}, [], NOW, sec);
    expect(m.noData).toBe(false);
    expect(m.score).toBe(93);
    expect(m.signals).toHaveLength(2);
  });
  it("takes the max with web-research breaches, not the sum", () => {
    const r: Research = { breaches: [{ date: "2025-01-01", summary: "x", source: "https://news.example.com/1" }, { date: "2025-02-01", summary: "y", source: "https://news.example.com/2" }] };
    expect(scoreSecurity(r, [], NOW, sec).score).toBe(94);
  });
  it("no filings means no new evidence", () => {
    expect(scoreSecurity({}, [], NOW, []).noData).toBe(true);
  });
});

describe("NVD in vulnerabilities fixed", () => {
  it("never treats a Patch reference without a dated fix as scoreable", () => {
    const m = scoreVulnerabilities({}, NOW, nvd([["CVE-2026-1", true], ["CVE-2026-2", true]]));
    expect(m.noData).toBe(true);
    expect(m.signals[0]?.text).toContain("last 120 days (API date-range cap");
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

describe("CISA KEV matching", () => {
  const item = (cveID: string, vendorProject: string, dateAdded: string): CisaKevItem => ({
    cveID,
    vendorProject,
    product: "Product",
    vulnerabilityName: "Vulnerability",
    dateAdded,
  });

  it("uses exact vendor strings and skips ambiguous vendors", () => {
    const items = [item("CVE-2026-1", "Cisco", "2026-01-01"), item("CVE-2026-2", "Cisco Systems", "2026-01-02"), item("CVE-2026-3", "Google", "2026-01-03")];
    expect(parseKevForDomain(items, "cisco.com", NOW)?.cves.map((cve) => cve.id)).toEqual(["CVE-2026-1"]);
    expect(parseKevForDomain(items, "google.com", NOW)).toBeNull();
  });

  it("keeps only CVEs added within 1095 days and reports the last-12-month count", () => {
    const items = [
      item("CVE-2026-1", "Cisco", "2026-01-01"),
      item("CVE-2025-1", "Cisco", "2025-01-01"),
      item("CVE-2023-1", "Cisco", "2023-12-02"),
      item("CVE-2027-1", "Cisco", "2027-01-01"),
    ];
    const result = parseKevForDomain(items, "cisco.com", NOW);
    expect(result?.cves.map((cve) => cve.id)).toEqual(["CVE-2026-1", "CVE-2025-1"]);
    expect(result?.total).toBe(2);
    expect(result?.recent).toBe(1);
  });

  it("checks KEV CVEs newest first, then NVD, capped at 12", () => {
    const kev = parseKevForDomain([item("CVE-2026-1", "Cisco", "2026-01-01"), item("CVE-2026-2", "Cisco", "2026-02-01")], "cisco.com", NOW);
    const manyNvd = nvd(Array.from({ length: 13 }, (_, index) => [`CVE-2026-${index + 10}`, false]));
    const selected = selectOfficialCveCandidates(kev, manyNvd);
    expect(selected).toHaveLength(12);
    expect(selected.slice(0, 2).map((cve) => cve.id)).toEqual(["CVE-2026-2", "CVE-2026-1"]);
    expect(selected.slice(0, 2).every((cve) => cve.kev)).toBe(true);
    expect(selected[2]?.id).toBe("CVE-2026-10");
  });
});

describe("CVE.org dated fix evidence", () => {
  const metadata = { cveId: "CVE-2026-1", state: "PUBLISHED", datePublished: "2026-01-10T00:00:00Z" };

  it("uses a matching CNA timeline entry and its time", () => {
    const parsed = parseCveOrg({
      cveMetadata: metadata,
      containers: { cna: { timeline: [{ time: "2026-01-20T00:00:00Z", value: "Patch released" }] } },
    }, "CVE-2026-1")!;
    const record = makeCveOfficialRecord(parsed, parsed.timelineFix, false);
    expect(record.daysToFix).toBe(10);
    expect(record.fixSource).toBe("timeline");
    expect(record.fixSourceUrl).toBe("https://cveawg.mitre.org/api/cve/CVE-2026-1");
  });

  it("recognizes a tagged GitHub commit and uses its committer date", () => {
    const url = "https://github.com/example/product/commit/abcdef1234567890";
    const parsed = parseCveOrg({
      cveMetadata: metadata,
      containers: { cna: { references: [{ url, tags: ["Patch"] }] } },
    }, "CVE-2026-1")!;
    expect(parsed.githubReferences).toHaveLength(1);
    const reference = parsed.githubReferences[0]!;
    const date = parseGithubFixDate(reference.kind, { commit: { committer: { date: "2026-01-15T00:00:00Z" } } });
    const record = makeCveOfficialRecord(parsed, date ? { date, source: reference.kind, sourceUrl: reference.url } : null, false);
    expect(record.daysToFix).toBe(5);
    expect(record.fixSource).toBe("github-commit");
    expect(record.fixSourceUrl).toBe(url);
  });

  it("supports merged pull requests and published releases", () => {
    expect(githubFixReference("https://github.com/example/product/pull/42")?.kind).toBe("github-pr");
    expect(githubFixReference("https://github.com/example/product/releases/tag/v1.2.3")?.kind).toBe("github-release");
    expect(parseGithubFixDate("github-pr", { merged_at: "2026-01-15T00:00:00Z" })).toBe("2026-01-15T00:00:00.000Z");
    expect(parseGithubFixDate("github-release", { published_at: "2026-01-16T00:00:00Z" })).toBe("2026-01-16T00:00:00.000Z");
  });

  it("uses a solution with datePublic and clamps negative days to zero", () => {
    const parsed = parseCveOrg({
      cveMetadata: metadata,
      containers: { cna: { datePublic: "2026-01-01T00:00:00Z", solutions: [{ value: "Upgrade to the fixed version." }] } },
    }, "CVE-2026-1")!;
    const record = makeCveOfficialRecord(parsed, parsed.advisoryFix, true);
    expect(record.daysToFix).toBe(0);
    expect(record.fixSource).toBe("advisory-date");
    expect(daysToFix("2026-01-10T00:00:00Z", "2026-01-01T00:00:00Z")).toBe(0);
  });

  it("leaves a Patch-tagged non-GitHub reference without a fix date", () => {
    const parsed = parseCveOrg({
      cveMetadata: metadata,
      containers: { cna: { references: [{ url: "https://vendor.example/patch", tags: ["Patch"] }] } },
    }, "CVE-2026-1")!;
    const record = makeCveOfficialRecord(parsed, null, false);
    expect(record.daysToFix).toBeNull();
    expect(record.fixDate).toBeNull();
  });
});

describe("GitHub organization matching", () => {
  it("builds at most two candidates from overrides, domain, and compact company name", () => {
    expect(githubOrgCandidates("linear.app", "Linear Software")).toEqual(["linear", "linearsoftware"]);
    expect(githubOrgCandidates("abc.xyz", "Alphabet")).toEqual(["google", "abc"]);
    expect(githubOrgCandidates("anthropic.com", "Anthropic")).toEqual(["anthropics", "anthropic"]);
    expect(githubOrgCandidates("slack.com", "Slack")).toEqual(["slackapi", "slack"]);
    expect(githubOrgCandidates("x.ai", "xAI")).toEqual(["xai-org", "x"]);
    expect(githubOrgCandidates("cohere.com", "Cohere")).toEqual(["cohere-ai", "cohere"]);
    expect(githubOrgCandidates("deepseek.com", "DeepSeek")).toEqual(["deepseek-ai", "deepseek"]);
    expect(githubOrgCandidates("example.xyz", "Example")).toEqual(["example"]);
  });

  it("accepts an organization whose blog host is the domain or its subdomain or verified alias", () => {
    expect(acceptsGithubOrg({ type: "Organization", blog: "https://www.linear.app/about" }, "linear.app")).toBe(true);
    expect(acceptsGithubOrg({ type: "Organization", blog: "developers.linear.app" }, "linear.app")).toBe(true);
    expect(acceptsGithubOrg({ type: "Organization", blog: "https://www.deepmind.com/" }, "deepmind.google")).toBe(true);
  });

  it("accepts an exact email domain match", () => {
    expect(acceptsGithubOrg({ type: "Organization", blog: "https://unrelated.example", email: "team@okta.com" }, "okta.com")).toBe(true);
  });

  it("rejects a mismatched blog and personal accounts even with a matching blog", () => {
    expect(acceptsGithubOrg({ type: "Organization", blog: "https://linear.app.evil.example", is_verified: true }, "linear.app")).toBe(false);
    expect(acceptsGithubOrg({ type: "User", blog: "https://linear.app", is_verified: true }, "linear.app")).toBe(false);
  });
});

describe("GitHub repository and Atom release selection", () => {
  it("keeps only active recently pushed repositories and selects the five most recent", () => {
    const repos: GithubRepoJson[] = Array.from({ length: 10 }, (_, i) => ({ name: `repo-${i}`, pushed_at: new Date(NOW - i * 86_400_000).toISOString() }));
    repos.push({ name: "fork", fork: true, pushed_at: new Date(NOW).toISOString() });
    repos.push({ name: "archived", archived: true, pushed_at: new Date(NOW).toISOString() });
    repos.push({ name: "old", pushed_at: "2026-01-01T00:00:00Z" });
    expect(selectGithubRepos(repos, NOW)).toEqual(Array.from({ length: 5 }, (_, i) => `repo-${i}`));
  });

  it("parses Atom titles and links, filters the 180-day window, and dedupes by link", () => {
    const xml = `<feed xmlns="http://www.w3.org/2005/Atom">
      <entry><updated>2026-11-01T10:00:00Z</updated><link href="https://github.com/example/app/releases/tag/v1" /><title>v1 &amp; fixes</title></entry>
      <entry><updated>2026-11-01T12:00:00Z</updated><link href="https://github.com/example/app/releases/tag/v2" /><title>v2</title></entry>
      <entry><updated>2026-11-01T12:00:00Z</updated><link href="https://github.com/example/app/releases/tag/v2" /><title>duplicate</title></entry>
      <entry><updated>2026-01-01T00:00:00Z</updated><link href="https://github.com/example/app/releases/tag/old" /><title>old</title></entry>
      <entry><updated>2027-01-01T00:00:00Z</updated><link href="https://github.com/example/app/releases/tag/future" /><title>future</title></entry>
    </feed>`;
    const releases = parseGithubReleaseAtom(xml, NOW);
    expect(releases.map((release) => release.tag)).toEqual(["v1 & fixes", "v2"]);
    expect(releases[1]?.url).toBe("https://github.com/example/app/releases/tag/v2");
  });

  it("returns ten distinct in-window entries so the UI can mark the count 10+", () => {
    const entries = Array.from({ length: 10 }, (_, index) => `<entry><updated>2026-11-${String(index + 1).padStart(2, "0")}T00:00:00Z</updated><link href="https://github.com/example/app/releases/tag/v${index}" /><title>v${index}</title></entry>`).join("");
    const releases = parseGithubReleaseAtom(`<feed>${entries}</feed>`, NOW);
    expect(releases).toHaveLength(10);
  });

  it("skips malformed Atom XML", () => {
    expect(parseGithubReleaseAtom("<feed><entry><updated>2026-11-01T00:00:00Z</updated>", NOW)).toEqual([]);
    expect(parseGithubReleaseAtom("not XML", NOW)).toEqual([]);
  });

  it("deprioritizes meta repositories when at least five product repositories exist", () => {
    const repos: GithubRepoJson[] = [
      { name: ".github", pushed_at: new Date(NOW).toISOString() },
      { name: "docs", pushed_at: new Date(NOW - 1000).toISOString() },
      { name: "website", pushed_at: new Date(NOW - 2000).toISOString() },
      ...Array.from({ length: 5 }, (_, i) => ({
        name: `sdk-${i}`,
        pushed_at: new Date(NOW - (i + 3) * 86_400_000).toISOString(),
      })),
    ];
    expect(selectGithubRepos(repos, NOW)).toEqual(["sdk-0", "sdk-1", "sdk-2", "sdk-3", "sdk-4"]);

    const fewRepos: GithubRepoJson[] = [
      { name: "docs", pushed_at: new Date(NOW).toISOString() },
      { name: "sdk", pushed_at: new Date(NOW - 1000).toISOString() },
    ];
    expect(selectGithubRepos(fewRepos, NOW)).toEqual(["sdk", "docs"]);
  });

  it("tracks CISA KEV overdue count using dueDate", () => {
    const kev = parseKevForDomain(
      [
        {
          cveID: "CVE-2026-1",
          vendorProject: "Cisco",
          product: "IOS",
          vulnerabilityName: "RCE",
          dateAdded: "2026-10-01",
          dueDate: "2026-10-22",
        },
        {
          cveID: "CVE-2026-2",
          vendorProject: "Cisco",
          product: "ASA",
          vulnerabilityName: "Auth bypass",
          dateAdded: "2026-11-25",
          dueDate: "2026-12-20",
        },
      ],
      "cisco.com",
      NOW,
    );
    expect(kev?.total).toBe(2);
    expect(kev?.overdue).toBe(1);
    expect(kev?.cves.map((c) => ({ id: c.id, dueDate: c.dueDate }))).toEqual([
      { id: "CVE-2026-2", dueDate: "2026-12-20" },
      { id: "CVE-2026-1", dueDate: "2026-10-22" },
    ]);
  });
});
