import { describe, expect, it } from "vitest";
import { buildCsafFixes, cveIdsToLookUp, latestIndexEntries, medianDays, parseAdvisory, parseIndexEntries, parseProviderMetadata, parseRolieEntries } from "../lib/csaf";

const NOW = Date.UTC(2026, 11, 5);
const adv = (id: string, release: string, cves: Array<[string, boolean]>) => {
  const advisory = parseAdvisory(
    {
      document: { tracking: { id, initial_release_date: release } },
      vulnerabilities: cves.map(([cve, fixed]) => ({ cve, product_status: fixed ? { fixed: ["p1"] } : { known_affected: ["p1"] } })),
    },
    `https://vendor.example/csaf/2026/${id}.json`,
  );
  if (!advisory) throw new Error("Expected a valid CSAF advisory fixture");
  return advisory;
};

describe("CSAF provider metadata and indexes", () => {
  it("accepts valid v2 metadata and keeps only https URLs", () => {
    const meta = parseProviderMetadata({
      metadata_version: "2.0",
      publisher: { name: "Vendor PSIRT" },
      distributions: [{ directory_url: "https://vendor.example/.well-known/csaf" }, { directory_url: "http://insecure.example/csaf/" }, { rolie: { feeds: [{ url: "https://vendor.example/feed.json" }] } }],
    });
    expect(meta).toEqual({ publisher: "Vendor PSIRT", directories: ["https://vendor.example/.well-known/csaf/"], rolieFeeds: ["https://vendor.example/feed.json"] });
  });
  it("rejects HTML, empty and non-CSAF JSON", () => {
    expect(parseProviderMetadata(null)).toBeNull();
    expect(parseProviderMetadata({})).toBeNull();
    expect(parseProviderMetadata({ metadata_version: "2.0", publisher: { name: "X" }, distributions: [] })).toBeNull();
  });
  it("reads changes.csv and index.txt, same origin only, and sorts newest first", () => {
    const entries = parseIndexEntries(
      ['"2025/a.json","2025-03-01T00:00:00Z"', '"2026/b.json","2026-01-01T00:00:00Z"', '"2026/c.json","2026-02-01T00:00:00Z"', '"https://evil.example/x.json","2026-05-01T00:00:00Z"', '"../up.json","2026-05-01T00:00:00Z"', "2026/d.json"].join("\n"),
      "https://vendor.example/csaf/",
    );
    expect(entries.map((e) => e.url)).toEqual(["https://vendor.example/csaf/2025/a.json", "https://vendor.example/csaf/2026/b.json", "https://vendor.example/csaf/2026/c.json", "https://vendor.example/csaf/2026/d.json"]);
    expect(latestIndexEntries(entries, 2).map((e) => e.url)).toEqual(["https://vendor.example/csaf/2026/c.json", "https://vendor.example/csaf/2026/b.json"]);
  });
  it("reads ROLIE feed self links on the feed's own origin, newest published first", () => {
    const feed = { feed: { entry: [
      { published: "2026-01-01T00:00:00Z", link: [{ rel: "self", href: "https://vendor.example/a.json" }] },
      { published: "2026-03-01T00:00:00Z", link: [{ rel: "self", href: "https://vendor.example/b.json" }] },
      { published: "2026-04-01T00:00:00Z", link: [{ rel: "self", href: "https://other.example/c.json" }] },
    ] } };
    expect(parseRolieEntries(feed, "https://vendor.example/feed.json").map((e) => e.url)).toEqual(["https://vendor.example/b.json", "https://vendor.example/a.json"]);
  });
});

describe("CSAF advisories to days-to-fix", () => {
  it("only counts CVEs with a listed fix and a CVE.org publish date", () => {
    const a = adv("A1", "2026-06-10T00:00:00Z", [["CVE-2026-0001", true], ["CVE-2026-0002", false], ["CVE-2026-0003", true]]);
    const published = new Map([["CVE-2026-0001", "2026-05-01T00:00:00Z"], ["CVE-2026-0002", "2026-05-01T00:00:00Z"]]);
    const { fixes } = buildCsafFixes([a], published, NOW);
    expect(fixes.map((f) => [f.id, f.daysToFix])).toEqual([["CVE-2026-0001", 40]]);
    expect(fixes[0]).toMatchObject({ fixSource: "csaf-advisory", fixSourceUrl: "https://vendor.example/csaf/2026/A1.json", sourceUrl: "https://www.cve.org/CVERecord?id=CVE-2026-0001" });
  });
  it("uses 0 days when the CVE was published on or after the advisory", () => {
    const a = adv("A2", "2026-06-10T00:00:00Z", [["CVE-2026-0010", true]]);
    expect(buildCsafFixes([a], new Map([["CVE-2026-0010", "2026-06-12T00:00:00Z"]]), NOW).fixes[0]?.daysToFix).toBe(0);
  });
  it("ignores advisories older than 3 years and keeps the earliest advisory per CVE", () => {
    const old = adv("OLD", "2022-01-01T00:00:00Z", [["CVE-2022-0001", true]]);
    const first = adv("F", "2026-02-01T00:00:00Z", [["CVE-2026-0020", true]]);
    const later = adv("L", "2026-03-01T00:00:00Z", [["CVE-2026-0020", true]]);
    const published = new Map([["CVE-2022-0001", "2021-12-01T00:00:00Z"], ["CVE-2026-0020", "2026-01-01T00:00:00Z"]]);
    const { fixes } = buildCsafFixes([old, later, first], published, NOW);
    expect(fixes.map((f) => [f.id, f.daysToFix, f.fixSourceUrl])).toEqual([["CVE-2026-0020", 31, "https://vendor.example/csaf/2026/F.json"]]);
    expect(cveIdsToLookUp([old, first], NOW)).toEqual(["CVE-2026-0020"]);
  });
  it("rejects documents without a release date or vulnerabilities and caps CVE lookups", () => {
    expect(parseAdvisory({ document: { tracking: {} }, vulnerabilities: [] }, "https://v.example/x.json")).toBeNull();
    expect(parseAdvisory({ document: { tracking: { initial_release_date: "2026-01-01T00:00:00Z" } } }, "https://v.example/x.json")).toBeNull();
    const many = adv("M", "2026-06-01T00:00:00Z", Array.from({ length: 60 }, (_, i) => [`CVE-2026-${String(1000 + i)}`, true] as [string, boolean]));
    expect(cveIdsToLookUp([many], NOW)).toHaveLength(40);
  });
  it("computes medians", () => {
    expect(medianDays([])).toBeNull();
    expect(medianDays([5, 1, 3])).toBe(3);
    expect(medianDays([1, 2, 3, 10])).toBe(2.5);
  });
});