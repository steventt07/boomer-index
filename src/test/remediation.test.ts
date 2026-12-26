import { describe, expect, it } from "vitest";
import { BASELINE_METHOD_VERSION, CURRENT_METHOD_VERSION } from "@/lib/history";
import { coverageNote, metricEvidence } from "@/lib/metric-evidence";
import { makeCveOfficialRecord, parseCveOrg } from "@/lib/official-records";
import { assessEvidence } from "@/lib/public-metrics";
import {
  buildScore,
  type CveOfficialRecord,
  type OfficialRecords,
  type Research,
} from "@/lib/scoring";
import { attachTrial, presentLookup } from "@/lib/scoring-trial.server";
import { parseGithubRepoAdvisories } from "@/lib/vuln-enrichment";

const domain = "demo.example";
const now = Date.parse("2026-12-16T12:00:00Z");
const research: Research = {
  security_program: { trust_page_url: "https://demo.example/trust" },
  deployment: { release_cadence: "monthly", source: "https://demo.example/releases" },
};
const pub = "2026-11-01";
function record(n: number, overrides: Partial<CveOfficialRecord> = {}): CveOfficialRecord {
  const id = "CVE-2026-" + (2000 + n);
  return {
    id,
    published: pub,
    sourceUrl: "https://nvd.nist.gov/vuln/detail/" + id,
    kev: false,
    fixSource: null,
    fixSourceUrl: null,
    fixDate: null,
    daysToFix: null,
    ...overrides,
  };
}
function calculate(
  cves: CveOfficialRecord[],
  r = research,
  kev: OfficialRecords["kev"] = null,
  recording = true,
) {
  const official = { cves, kev };
  const current = {
    ...buildScore(r, [], now, official, "Demo", domain),
    company: { name: "Demo", domain, logo: null },
    cached: false,
    industry: null,
    researchedAt: new Date(now).toISOString(),
    methodVersion: BASELINE_METHOD_VERSION,
  };
  const saved = attachTrial(current, { domain, now, research: r, official }, null, recording);
  const metric = saved.metrics.find((m) => m.key === "vulnerabilities")!;
  return { saved, metric };
}
const dated = record(1, { releaseOn: "2026-11-13" });
const fixed = record(2, { fixedVersionSource: "https://cveawg.mitre.org/api/cve/CVE-2026-2002" });
const open = record(3, { openOn: "2026-12-15" });

describe("v10.8 public remediation", () => {
  it("limits one or two fixes, keeps the baseline mix and never changes the trial", () => {
    const one = calculate([dated, dated]);
    const two = calculate([dated, record(4, { releaseOn: "2026-11-05" })]);
    expect(one.metric).toMatchObject({
      score: 10,
      noData: false,
      remediation: { mode: "limited-lag", sample: 1, dated: 1, medianDays: 12 },
    });
    expect(one.metric.usedWeight).toBeCloseTo(((5.6 / 3) * 2) / 3, 6);
    expect(two.metric).toMatchObject({ score: 10, remediation: { medianDays: 8 } });
    expect(two.metric.usedWeight).toBeCloseTo((((5.6 * 2) / 3) * 2) / 3, 6);
    expect(one.saved.methodVersion).toBe(CURRENT_METHOD_VERSION);
    expect(one.saved._trial?.latest.fixes.score).toBeNull();
    expect(one.saved._trial?.observations[0]?.fixes.score).toBeNull();
    expect(one.saved.missingMetrics).not.toContain(one.metric.name);
    expect(one.saved.metrics.reduce((sum, m) => sum + m.usedWeight, 0)).toBeCloseTo(
      100 / 3 + ((5.6 / 3) * 2) / 3,
    );
    expect(one.saved.metrics.find((m) => m.key === "deployment")?.usedWeight).toBeCloseTo(
      20 / 3,
      6,
    );
    expect(assessEvidence(one.saved).metricStates.vulnerabilities).toBe("provisional");
    expect(calculate([dated], research, null, false).metric).toEqual(one.metric);
    expect(calculate([dated], {}).saved).toMatchObject({ score: null, incomplete: true });
  });
  it("deduplicates and downweights sparse evidence in a large sample", () => {
    const { metric } = calculate([dated, ...Array.from({ length: 12 }, (_, i) => record(i + 10))]);
    expect(metric.usedWeight).toBeCloseTo(((5.6 / 3) * (2 / 13) * 2) / 3, 6);
    expect(metric.remediation?.sample).toBe(13);
    expect(metric.signals.filter((s) => s.text.includes(dated.id))).toHaveLength(1);
  });
  it("uses the verified open share without inventing a release date or double counting", () => {
    const { metric } = calculate([fixed, fixed, open]);
    expect(metric).toMatchObject({
      score: 50,
      remediation: { mode: "status-only", medianDays: null, open: 1, fixedWithoutDate: 1 },
    });
    expect(metric.usedWeight).toBeCloseTo(((5.6 / 3) * 2) / 3, 6);
    expect(metric.signals.filter((s) => s.text.includes(fixed.id))).toHaveLength(1);
    expect(metric.signals.find((s) => s.text.includes(fixed.id))?.sourceUrl).toBe(
      fixed.fixedVersionSource,
    );
    const singleFixed = calculate([fixed]).metric;
    expect(singleFixed.score).toBe(0);
    expect(singleFixed.usedWeight).toBeCloseTo(((5.6 / 6) * 2) / 3, 6);
    const singleOpen = calculate([open]).metric;
    expect(singleOpen.score).toBe(100);
    expect(singleOpen.usedWeight).toBeCloseTo(((5.6 / 6) * 2) / 3, 6);
    expect(calculate([dated, open]).metric.score).toBe(55);
  });
  it("keeps unknown, stale, conflicting and untrusted evidence unscored", () => {
    const { metric, saved } = calculate(
      [
        record(10, {
          fixSource: "advisory-date",
          fixDate: pub,
          daysToFix: 0,
          fixSourceUrl: "https://demo.example/advisory",
        }),
        record(11, { releaseOn: "2026-11-31" }),
        record(12, { releaseOn: "2027-01-01" }),
        record(13, { openOn: "2026-11-01" }),
        record(14, { fixedVersionSource: fixed.fixedVersionSource! }),
        { ...dated, openOn: "2026-11-16" },
        { ...fixed, openOn: "2026-11-30" },
      ],
      {
        ...research,
        vulnerabilities: [
          {
            id: record(18).id,
            patched: true,
            days_to_fix: 1,
            source: "https://demo.example/issue",
          },
        ],
      },
    );
    expect(metric).toMatchObject({ score: null, noData: true, usedWeight: 0 });
    expect(metricEvidence(metric)).toBe("partial");
    expect(coverageNote(saved.metrics)).toContain("Partial evidence for Vulnerabilities fixed");
    expect(metricEvidence(calculate([]).metric)).toBe("none");
  });
  it("preserves the full-sample and KEV formulas, regardless of small-sample data", () => {
    const { saved, metric } = calculate([
      dated,
      record(2, { releaseOn: pub }),
      record(3, { releaseOn: pub }),
    ]);
    expect(metric.score).toBe(saved._trial?.latest.fixes.score);
    expect(metric.usedWeight).toBeCloseTo(20 / 3, 6);
    const kept = calculate([dated, fixed], research, {
      vendor: "Demo",
      recent: 1,
      total: 1,
      overdue: 1,
      windowDays: 1095,
      cves: [{ id: fixed.id, dateAdded: "2026-10-01", dueDate: "2026-10-21" }],
    });
    expect(kept.metric.score).toBe(47);
    expect(kept.metric.explanation).toContain("KEV exposure");
    expect(kept.saved._trial?.latest.fixes.score).toBeNull();
    expect(kept.metric.remediation).toBeUndefined();
  });
  it("does not relabel or overwrite v10.7 cached results", () => {
    const { saved } = calculate([]);
    const prior = { ...saved, methodVersion: "v10.7-verified-vuln-sources", score: 28 };
    expect(presentLookup(prior, [], now)).toMatchObject({
      score: 28,
      methodVersion: prior.methodVersion,
    });
  });
});

describe("fixed-version evidence", () => {
  const parsed = (value: string) =>
    parseCveOrg(
      {
        cveMetadata: { cveId: fixed.id, state: "PUBLISHED", datePublished: pub },
        containers: { cna: { solutions: [{ value }], datePublic: pub } },
      },
      fixed.id,
    )!;
  it("keeps a CNA's affirmative version separate from the advisory date", () => {
    const cna = parsed("This vulnerability was fixed in version 4.1.2.");
    const row = makeCveOfficialRecord(cna, cna.advisoryFix, false);
    expect(calculate([row]).metric.remediation).toMatchObject({
      mode: "status-only",
      dated: 0,
      medianDays: null,
    });
  });
  it.each([
    "Will be fixed in 4.1.2",
    "Patch pending",
    "Not fixed in 4.1.2",
    "Fixed in 4.1.2. Fix withdrawn.",
    "Upgrade to version 4.1.2",
    "Fixed in 4.1.2?",
  ])("rejects %s", (text) => {
    expect(parsed(text).fixedVersionSource).toBeUndefined();
  });
  it("requires a published fixed version for each GitHub package", () => {
    const ghsa = {
      state: "published",
      cve_id: fixed.id,
      ghsa_id: "GHSA-aaaa-bbbb-cccc",
      published_at: pub,
      html_url: "https://github.com/example/demo/security/advisories/GHSA-aaaa-bbbb-cccc",
    };
    const check = (versions: string[]) =>
      parseGithubRepoAdvisories(
        [{ ...ghsa, vulnerabilities: versions.map((patched_versions) => ({ patched_versions })) }],
        now,
      )[0]?.fixedVersionSource;
    expect(check(["1.2.3"])).toBe(ghsa.html_url);
    expect(check(["1.2.3", "unknown"])).toBeUndefined();
    expect(check(["TBD"])).toBeUndefined();
  });
});
