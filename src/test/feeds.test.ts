import { describe, expect, it } from "vitest";
import {
  autoScoreDailyCap,
  dedupeFeedItems,
  estimateNextLookupMs,
  MAX_ATTEMPTS,
  maxAttemptsReached,
  resolveNewsCompany,
  resolveVendor,
  scoreDrainBudgetMs,
  scoreDrainWorkers,
  type StoredFeedItem,
} from "@/lib/feeds";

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
    const vendors = [
      "Linux",
      "Apache",
      "PHP Group",
      "WordPress",
      "Drupal",
      "OSGeo",
      "ISC",
      "OpenBSD",
      "ProFTPD",
      "UnrealIRCd",
      "Project MONAI",
      "TYPO3",
      "Idunno",
      "GPUStack",
    ];
    for (const vendor of vendors)
      expect(resolveVendor(vendor)).toEqual({ companyName: vendor, domain: null, skipped: true });
  });

  it("maps only allowlisted company domains and never guesses unknown vendors", () => {
    expect(resolveVendor("Cisco")).toEqual({
      companyName: "Cisco",
      domain: "cisco.com",
      skipped: false,
    });
    expect(resolveVendor("Unlisted Example Labs")).toEqual({
      companyName: "Unlisted Example Labs",
      domain: null,
      skipped: false,
    });
  });

  it("keeps news only when a known company and a security word are both in the title", () => {
    expect(resolveNewsCompany("Cisco confirms data breach", [])?.domain).toBe("cisco.com");
    expect(resolveNewsCompany("Cisco announces new laptops", [])).toBeNull();
    expect(resolveNewsCompany("Unknown Company confirms data breach", [])).toBeNull();
  });

  it("dedupes CISA and news by domain, keeping the latest and counting the rest", () => {
    const rows = dedupeFeedItems([
      item({}),
      item({
        cve_id: "CVE-2026-0002",
        headline: "Older CVE",
        published_on: "2026-11-01",
        source_url: "https://nvd.nist.gov/vuln/detail/CVE-2026-0002",
      }),
      item({
        cve_id: null,
        headline: "Latest disclosed breach",
        published_on: "2026-12-03",
        source_url: "https://news.example.com/cisco",
      }),
    ]);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ headline: "Latest disclosed breach", moreCount: 2 });
  });
});

describe("automatic score cap configuration", () => {
  it("defaults to 1000 per UTC day and never exceeds 1000", () => {
    expect(autoScoreDailyCap(undefined)).toBe(1000);
    expect(autoScoreDailyCap("   ")).toBe(1000);
    expect(autoScoreDailyCap("0x10")).toBe(0);
    expect(autoScoreDailyCap("-5")).toBe(0);
    expect(autoScoreDailyCap("abc")).toBe(0);
    expect(autoScoreDailyCap("1200")).toBe(1000);
    expect(autoScoreDailyCap("1000")).toBe(1000);
  });

  it("accepts a non-negative integer override", () => {
    expect(autoScoreDailyCap("600")).toBe(600);
    expect(autoScoreDailyCap("12")).toBe(12);
    expect(autoScoreDailyCap("0")).toBe(0);
    expect(autoScoreDailyCap("1.5")).toBe(0);
  });
});

describe("score drain worker and budget configuration", () => {
  it("clamps SCORE_DRAIN_WORKERS to 1..8 and falls back to 4 on invalid inputs", () => {
    expect(scoreDrainWorkers(undefined)).toBe(4);
    expect(scoreDrainWorkers("")).toBe(4);
    expect(scoreDrainWorkers("   ")).toBe(4);
    expect(scoreDrainWorkers("abc")).toBe(4);
    expect(scoreDrainWorkers("1.5")).toBe(4);
    expect(scoreDrainWorkers("0")).toBe(1);
    expect(scoreDrainWorkers("-2")).toBe(1);
    expect(scoreDrainWorkers("1")).toBe(1);
    expect(scoreDrainWorkers("4")).toBe(4);
    expect(scoreDrainWorkers("8")).toBe(8);
    expect(scoreDrainWorkers("9")).toBe(8);
    expect(scoreDrainWorkers("99")).toBe(8);
  });

  it("clamps SCORE_DRAIN_BUDGET_MS to 30_000..130_000 and defaults to 120_000", () => {
    expect(scoreDrainBudgetMs(undefined)).toBe(120_000);
    expect(scoreDrainBudgetMs("")).toBe(120_000);
    expect(scoreDrainBudgetMs("abc")).toBe(120_000);
    expect(scoreDrainBudgetMs("1.5")).toBe(120_000);
    expect(scoreDrainBudgetMs("10000")).toBe(30_000);
    expect(scoreDrainBudgetMs("60000")).toBe(60_000);
    expect(scoreDrainBudgetMs("200000")).toBe(130_000);
  });

  it("estimates next lookup duration as max(30s, 1.25 * longestObservedMs)", () => {
    expect(estimateNextLookupMs(0)).toBe(30_000);
    expect(estimateNextLookupMs(-100)).toBe(30_000);
    expect(estimateNextLookupMs(Number.NaN)).toBe(30_000);
    expect(estimateNextLookupMs(20_000)).toBe(30_000);
    expect(estimateNextLookupMs(40_000)).toBe(50_000);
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
