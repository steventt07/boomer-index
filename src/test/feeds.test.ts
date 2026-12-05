import { describe, expect, it } from "vitest";
import { autoScoreDailyCap, dedupeFeedItems, MAX_ATTEMPTS, maxAttemptsReached, resolveNewsCompany, resolveVendor, type StoredFeedItem } from "@/lib/feeds";

const item = (overrides: Partial<StoredFeedItem>): StoredFeedItem => ({
  company_name: "Cisco",
  domain: "cisco.com",
  headline: "A public vulnerability",
  cve_id: "CVE-2026-0001",
  published_on: "2026-12-01",
  source_url: "https://nvd.nist.gov/vuln/detail/CVE-2026-0001",
  ...overrides,
});

describe("public feed mapping", () => {
  it("skips every explicitly excluded project or foundation vendor", () => {
    const vendors = ["Linux", "Apache", "PHP Group", "WordPress", "Drupal", "OSGeo", "ISC", "OpenBSD", "ProFTPD", "UnrealIRCd", "Project MONAI", "TYPO3", "Idunno", "GPUStack"];
    for (const vendor of vendors) expect(resolveVendor(vendor)).toEqual({ companyName: vendor, domain: null, skipped: true });
  });

  it("maps only allowlisted company domains and never guesses unknown vendors", () => {
    expect(resolveVendor("Cisco")).toEqual({ companyName: "Cisco", domain: "cisco.com", skipped: false });
    expect(resolveVendor("Unlisted Example Labs")).toEqual({ companyName: "Unlisted Example Labs", domain: null, skipped: false });
  });

  it("keeps news only when a known company and a security word are both in the title", () => {
    expect(resolveNewsCompany("Cisco confirms data breach", [])?.domain).toBe("cisco.com");
    expect(resolveNewsCompany("Cisco announces new laptops", [])).toBeNull();
    expect(resolveNewsCompany("Unknown Company confirms data breach", [])).toBeNull();
  });

  it("dedupes CISA and news by domain, keeping the latest and counting the rest", () => {
    const rows = dedupeFeedItems([
      item({}),
      item({ cve_id: "CVE-2026-0002", headline: "Older CVE", published_on: "2026-11-01", source_url: "https://nvd.nist.gov/vuln/detail/CVE-2026-0002" }),
      item({ cve_id: null, headline: "Latest disclosed breach", published_on: "2026-12-03", source_url: "https://news.example.com/cisco" }),
    ]);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ headline: "Latest disclosed breach", moreCount: 2 });
  });
});

describe("automatic score cap configuration", () => {
  it("defaults to 100 per UTC day and never exceeds 100", () => {
    expect(autoScoreDailyCap(undefined)).toBe(100);
    expect(autoScoreDailyCap("abc")).toBe(100);
    expect(autoScoreDailyCap("600")).toBe(100);
  });

  it("accepts a non-negative integer override", () => {
    expect(autoScoreDailyCap("12")).toBe(12);
    expect(autoScoreDailyCap("0")).toBe(0);
    expect(autoScoreDailyCap("1.5")).toBe(100);
  });
});

describe("automatic score attempt limit", () => {
  it("allows attempts one and two, then stops at three", () => {
    expect(MAX_ATTEMPTS).toBe(3);
    expect(maxAttemptsReached(0)).toBe(false);
    expect(maxAttemptsReached(1)).toBe(false);
    expect(maxAttemptsReached(2)).toBe(false);
    expect(maxAttemptsReached(3)).toBe(true);
    expect(maxAttemptsReached(19)).toBe(true);
  });
});
