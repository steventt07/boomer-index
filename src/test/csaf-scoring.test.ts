import { describe, expect, it } from "vitest";
import { buildScore, scoreVulnerabilities, WEIGHTS, type CveOfficialRecord } from "../lib/scoring";
import type { CsafSummary } from "../lib/csaf";

const NOW = Date.UTC(2026, 11, 5);
const records: CveOfficialRecord[] = [0, 10, 20].map((days, index) => ({
  id: `CVE-2026-${1000 + index}`,
  published: "2026-01-01T00:00:00.000Z",
  sourceUrl: `https://www.cve.org/CVERecord?id=CVE-2026-${1000 + index}`,
  kev: false,
  fixDate: new Date(Date.UTC(2026, 0, 1 + days)).toISOString(),
  daysToFix: days,
  fixSource: "csaf-advisory",
  fixSourceUrl: `https://vendor.example/csaf/2026/A${index}.json`,
}));
const summary: CsafSummary = {
  providerUrl: "https://vendor.example/.well-known/csaf/provider-metadata.json",
  publisher: "Vendor PSIRT",
  advisoriesRead: 3,
  datedFixes: 3,
  advisoryUrls: records.flatMap((record) => (record.fixSourceUrl ? [record.fixSourceUrl] : [])),
};

describe("CSAF vulnerability scoring hook", () => {
  it("scores three dated fixes but keeps two incomplete while showing sourced evidence for both", () => {
    const complete = buildScore({}, [], NOW, { cves: records, csaf: summary }).metrics.find(
      (metric) => metric.key === "vulnerabilities",
    );
    expect(complete?.noData).toBe(false);
    expect(complete?.score).toBe(10);
    expect(
      complete?.signals.find((signal) => signal.text.startsWith("Vendor CSAF feed (")),
    ).toMatchObject({
      sourceUrl: summary.providerUrl,
      moreSources: summary.advisoryUrls,
    });
    const fewer = records.slice(0, 2);
    const incomplete = scoreVulnerabilities({}, NOW, null, fewer, null, {
      ...summary,
      datedFixes: 2,
    });
    expect(incomplete.noData).toBe(true);
    expect(incomplete.score).toBeNull();
    expect(
      incomplete.signals.find((signal) => signal.text.startsWith("Vendor CSAF feed ("))?.sourceUrl,
    ).toBe(summary.providerUrl);
    expect(WEIGHTS).toEqual({
      aiNative: 100 / 3,
      security: 80 / 3,
      rateOfChange: 10 / 3,
      agentic: 20 / 3,
      hygiene: 10,
      deployment: 20 / 3,
      vulnerabilities: 20 / 3,
      reliability: 20 / 3,
    });
  });

  it("omits the summary without CSAF records and omits empty additional source lists", () => {
    expect(scoreVulnerabilities({}, NOW, null, [], null, summary).signals).toEqual([]);
    const metric = scoreVulnerabilities({}, NOW, null, records, null, {
      ...summary,
      advisoryUrls: [],
    });
    const signal = metric.signals.find((item) => item.sourceUrl === summary.providerUrl);
    expect(signal).toBeDefined();
    expect(signal).not.toHaveProperty("moreSources");
  });

  it("places CSAF evidence after KEV/NVD and before individual fixes without changing other metrics", () => {
    const kev = { vendor: "Vendor", total: 1, recent: 1, cves: [], windowDays: 1095 };
    const nvd = { total: 0, cves: [], windowDays: 120 };
    const withCsaf = buildScore({}, [], NOW, { cves: records, csaf: summary, kev, nvd });
    const withoutCsaf = buildScore({}, [], NOW, { cves: records, kev, nvd });
    const metric = withCsaf.metrics.find((item) => item.key === "vulnerabilities");
    expect(metric?.signals.slice(0, 4).map((signal) => signal.sourceUrl)).toEqual([
      "https://www.cisa.gov/known-exploited-vulnerabilities-catalog",
      "https://nvd.nist.gov/vuln/search",
      summary.providerUrl,
      records[0]?.sourceUrl,
    ]);
    expect(withCsaf.metrics.filter((item) => item.key !== "vulnerabilities")).toEqual(
      withoutCsaf.metrics.filter((item) => item.key !== "vulnerabilities"),
    );
    expect(metric?.score).toBe(
      withoutCsaf.metrics.find((item) => item.key === "vulnerabilities")?.score,
    );
  });
});
