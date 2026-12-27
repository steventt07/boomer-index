import { describe, it, expect } from "vitest";
import {
  buildScore,
  filterNews,
  WEIGHTS,
  type BoomerResult,
  type OfficialRecords,
  type Research,
} from "@/lib/scoring";
import { INCIDENT_REVIEWS } from "@/lib/incident-reviews.server";
import { compareMethods, incidentHistory, publicV10, remediationStats } from "@/lib/scoring-v10";
import {
  reconcileIncidents,
  directlyConfirmed,
  watchFor,
  DAY,
  type IncidentReview,
} from "@/lib/incident-watch";
import { attachTrial, presentLookup, trialIsActive } from "@/lib/scoring-trial.server";
import {
  BASELINE_METHOD_VERSION,
  CURRENT_METHOD_VERSION,
  SHADOW_METHOD_VERSION,
  snapshotMethod,
} from "@/lib/history";
import { parseCveOrg, makeCveOfficialRecord } from "@/lib/official-records";
import { evaluateTrustPolicy, parseTrustPolicyParams } from "@/lib/trust-policy";
import { evaluateStackAudit, parseStackAuditPolicy } from "@/lib/stack-audit";
import { assessReviewPending } from "@/lib/review-pending";

const day = "2026-12-15",
  now = Date.parse(day),
  domain = "cedar.example";
const date = (age: number) => new Date(now - age * DAY).toISOString().slice(0, 10);
const src = "https://cedar.example/notice";
const r: Research = {
  security_program: {
    trust_page_url: src,
    bug_bounty_or_vdp: true,
    sources: [src],
    certifications: ["SOC 2"],
  },
  deployment: { release_cadence: "monthly", source: src },
  agentic: {
    public_api: true,
    public_api_url: src + "/api",
    openapi_docs: true,
    openapi_url: src + "/openapi",
    mcp_server: false,
    sources: [src],
  },
  reliability: { status_page_url: src + "/status" },
};
const fixes = [2, 6, 18].map((n, i) => ({
  id: "CVE-2026-9800" + i,
  published: date(80),
  sourceUrl: src,
  fixSourceUrl: src + "/fix" + i,
  fixDate: date(80 - n),
  fixSource: "github-release" as const,
  daysToFix: n,
  kev: false,
}));
const official: OfficialRecords = {
  hygiene: {
    dmarc: { policy: "quarantine", raw: null },
    spf: { policy: "soft", raw: null },
    caa: { count: 1, issuers: [] },
    dnssec: false,
    securityTxt: { status: "valid", expiresAt: "2027-01-01", hasContact: true, hasCanonical: true },
  },
  cves: fixes,
};
const notice: IncidentReview = {
  domain,
  id: "event-A",
  service: "Hosted application",
  finding: "confirmed",
  role: "direct",
  status: "active",
  occurredOn: date(1),
  publishedOn: date(1),
  reviewedOn: day,
  sources: [src],
  impact: "critical",
};
function fixture(title?: string) {
  const news = filterNews(
    title ? [{ title, url: "https://report.example/a", published_at: date(1) }] : [],
    "Cedar",
  );
  const current: BoomerResult = {
    ...buildScore(r, news, now, official, "Cedar", domain),
    company: { name: "Cedar", domain, logo: null },
    cached: false,
    industry: null,
    researchedAt: new Date(now).toISOString(),
    methodVersion: BASELINE_METHOD_VERSION,
  };
  return { current, news };
}
const compare = (reviews: IncidentReview[]) =>
  compareMethods(fixture().current, r, official, reconcileIncidents({ domain, now, reviews }), now);
describe("paired scoring", () => {
  it.each(["v10.10-rank-rate-of-change", "v11-ai-native", "v12-ai-first"])(
    "keeps saved %s scores under their own method during rollout",
    (methodVersion) => {
      const { current } = fixture();
      const stored = { ...current, methodVersion, score: 28.123456, rawScore: 28.123456 };
      expect(presentLookup(stored, [], now)).toMatchObject({
        methodVersion,
        score: 28.123456,
        rawScore: 28.123456,
      });
    },
  );
  it.each([
    "Cedar denies data breach",
    "Cedar investigates alleged data breach",
    "Cedar data breach?",
  ])("keeps %s under review", (title) => {
    const { current, news } = fixture(title);
    const before = structuredClone(current);
    const stored = attachTrial(current, { domain, now, news, research: r, official }, null);
    expect(stored._trial?.latest).toMatchObject({
      baseline: 86,
      withoutFloor: 28,
      score: 19,
      inputRevision: "a4423cd-v1",
      alert: "review",
      confirmed: 0,
      changed: true,
      methodVersion: SHADOW_METHOD_VERSION,
    });
    expect(current).toEqual(before);
    const out = presentLookup(JSON.parse(JSON.stringify(stored)), [], now);
    expect(out.incidentWatch?.level).toBe("review");
    expect(out.score).toBe(38.8);
    expect(out.methodVersion).toBe(CURRENT_METHOD_VERSION);
    expect(out.legacyIncidentFlag).toBe(true);
    expect(out.autoCookedReason).toBeUndefined();
    expect(out.metrics.find((m) => m.key === "aiNative")).toMatchObject({
      key: "aiNative",
      name: "AI-native work",
      baseWeight: 60,
      usedWeight: 0,
      score: null,
      noData: true,
    });
    expect(out.missingMetrics).toContain("AI-native work");
    expect(out.metrics.some((m) => m.breachFloor || m.rawScore !== undefined)).toBe(false);
    expect(stored._trial?.latest.metrics.map((m) => m.key)).toEqual([
      "security",
      "hygiene",
      "vulnerabilities",
      "deployment",
      "reliability",
      "agentic",
    ]);
    expect(out.metrics).toHaveLength(8);
    expect(out.metrics.map((m) => ({ key: m.key, score: m.score, weight: m.usedWeight }))).toEqual(
      compareMethods(current, r, official, stored._incidentLedger ?? [], now).metrics,
    );
    const ranked = {
      ...out,
      rankPool: {
        asOf: new Date().toISOString(),
        size: 101,
        methodVersion: CURRENT_METHOD_VERSION,
      },
    };
    expect(evaluateTrustPolicy(ranked, null, parseTrustPolicyParams({})).pass).toBe(true);
    expect(
      evaluateTrustPolicy(ranked, null, parseTrustPolicyParams({ blockBreached: true })).pass,
    ).toBe(false);
    expect(JSON.stringify(out)).not.toMatch(
      /_trial|_incidentLedger|reportRevisions|withoutFloor|newBlock|oldBlock|observations|baselineMethod/,
    );
  });
  it("restates only a matching v9 pair and refuses to substitute a stale observation", () => {
    const { current } = fixture();
    const saved = attachTrial(current, { domain, now, research: r, official }, null);
    const trial = saved._trial!;
    const read = (patch: Partial<typeof trial.latest>) =>
      presentLookup(
        {
          ...current,
          score: trial.latest.baseline,
          _trial: { ...trial, latest: { ...trial.latest, ...patch } },
        },
        [],
        now,
      );
    expect(read({})).toMatchObject({
      methodVersion: SHADOW_METHOD_VERSION,
      score: trial.latest.score,
    });
    expect(presentLookup(saved, [], now)).toMatchObject({
      methodVersion: CURRENT_METHOD_VERSION,
      score: 38.8,
    });
    expect(read({ score: 0 }).score).toBe(0);
    expect(read({ score: null })).toMatchObject({ score: null, incomplete: true });
    for (const patch of [
      { domain: "other.example" },
      { at: new Date(now - DAY).toISOString() },
      { baselineMethod: "old" },
      { baseline: 101 },
      { score: 101 },
    ]) {
      expect(read(patch)).toMatchObject({ score: null, incomplete: true });
    }
    const unknown = presentLookup(current, [], now);
    expect(unknown.score).toBeNull();
    expect(evaluateTrustPolicy(unknown, null, parseTrustPolicyParams({})).pass).toBe(false);
    expect(
      snapshotMethod(
        { score: 19, methodVersion: BASELINE_METHOD_VERSION },
        19,
        CURRENT_METHOD_VERSION,
      ),
    ).toEqual({ methodVersion: CURRENT_METHOD_VERSION, restated: true });
  });
  it("has no floor and decays by occurrence date, with no points for suppliers", () => {
    expect(compare([notice])).toMatchObject({ score: 47.6, alert: "urgent", newBlock: true });
    expect(compare([{ ...notice, role: "supplier" }])).toMatchObject({
      score: 38.8,
      alert: "review",
    });
    expect(compare([{ ...notice, impact: "limited", status: "resolved" }])).toMatchObject({
      score: 40.4,
      alert: "none",
    });
    expect(compare([{ ...notice, occurredOn: date(365), status: "resolved" }]).history.points).toBe(
      27.5,
    );
    expect(compare([{ ...notice, occurredOn: date(1460), status: "resolved" }]).score).toBe(39.2);
    expect(compare([{ ...notice, occurredOn: date(1826) }])).toMatchObject({
      score: 38.8,
      alert: "urgent",
    });
    expect(compare([notice, notice]).history.items).toHaveLength(1);
    expect(
      compare([notice, { ...notice, id: "separate", sources: [src + "/two"] }]).history.points,
    ).toBe(65);
  });
  it("a new status replaces an episode without adding history or clearing it by silence", () => {
    const prior = reconcileIncidents({ domain, now, reviews: [notice] });
    const later = now + 12 * DAY;
    const held = reconcileIncidents({
      domain,
      now: later,
      previous: prior,
      news: [{ title: "Cedar denies breach", url: src }],
    });
    expect(watchFor(held, later)).toMatchObject({ level: "urgent", stale: true });
    const closed = {
      ...notice,
      status: "resolved" as const,
      reviewedOn: date(-10),
      containedOn: day,
      recoveredOn: date(-8),
      sources: [src + "/postmortem"],
    };
    const updated = reconcileIncidents({ domain, now: later, previous: held, reviews: [closed] });
    expect(updated).toHaveLength(1);
    expect(updated[0]?.sources).toEqual([src + "/postmortem", src]);
    expect(watchFor(updated, later).level).toBe("none");
    expect(compareMethods(fixture().current, r, official, updated, later).response).toMatchObject({
      disclosure: 0,
      containment: 1,
      recovery: 9,
    });
    expect(reconcileIncidents({ domain, now, previous: prior, reviews: [closed] })).toEqual(prior);
  });
  it("does not infer confirmation from missing, invalid or future dates, borrowed identity or a filing", () => {
    for (const change of [
      { occurredOn: null },
      { occurredOn: date(-1) },
      { occurredOn: "2026-02-31" },
      { domain: "other.test" },
      { sources: ["javascript:invalid"] },
      { impact: null },
    ]) {
      const result = compare([{ ...notice, ...change }]);
      expect(result.history.points).toBe(0);
      expect(result.alert).not.toBe("urgent");
    }
    const e = reconcileIncidents({
      domain,
      now,
      official: { sec: [{ form: "8-K", filedAt: day, sourceUrl: src }] },
    });
    expect(e[0]).toMatchObject({ basis: "filing", role: "unclear", finding: "reported" });
  });
  it("only accepts a verified catalog record for its own domain, with no active status inference", () => {
    const record = {
      name: "Cedar",
      title: "Cedar",
      domain,
      breachDate: date(30),
      addedDate: day,
      pwnCount: 500,
      dataClasses: ["Email addresses"],
      sourceUrl: "https://haveibeenpwned.com/PwnedWebsites#Cedar",
    };
    expect(
      reconcileIncidents({ domain, now, verified: [{ ...record, domain: "other.example" }] }),
    ).toEqual([]);
    const e = reconcileIncidents({
      domain,
      now,
      verified: [record],
      research: { breaches: [{ summary: "Incident", source: record.sourceUrl }] },
    });
    expect(e).toHaveLength(1);
    expect(e[0]).toMatchObject({ finding: "confirmed", status: "unknown", occurredOn: date(30) });
    expect(watchFor(e, now).level).toBe("review");
  });
  it("holds active critical incidents by default unless explicitly disabled", () => {
    const result = {
      ...fixture().current,
      methodVersion: CURRENT_METHOD_VERSION,
      rankPool: {
        asOf: new Date().toISOString(),
        size: 101,
        methodVersion: CURRENT_METHOD_VERSION,
      },
      incidentWatch: watchFor(reconcileIncidents({ domain, now, reviews: [notice] }), now),
    };
    expect(evaluateTrustPolicy(result, null, parseTrustPolicyParams({})).pass).toBe(false);
    expect(
      evaluateTrustPolicy(result, null, parseTrustPolicyParams({ blockActiveCritical: false }))
        .pass,
    ).toBe(true);
    const settings = { maxScore: 100, blockBreached: false, blockActiveCritical: "true" };
    expect(evaluateTrustPolicy(result, null, parseTrustPolicyParams(settings)).pass).toBe(false);
    expect(
      evaluateStackAudit(
        [{ domain, result, subprocessors: null }],
        parseStackAuditPolicy(settings),
        "https://example.test",
      ).overallPass,
    ).toBe(false);
  });
  it("replays cached evidence, preserves distinct same-day revisions, and retains the original observations", () => {
    const { current } = fixture();
    const row = { headline: "Cedar investigates breach", source_url: src, published_on: day };
    const input = { now, domain, official, research: r, reports: [row] };
    const a = attachTrial(current, input, null);
    expect(presentLookup(a, [row], now).pendingBreachAlert).toBeUndefined();
    expect(
      presentLookup(a, [{ ...row, headline: "Cedar denies data breach" }], now).pendingBreachAlert,
    ).toBeDefined();
    const b = attachTrial(current, input, a);
    expect(b._trial?.observations).toHaveLength(1);
    const later = now + 32 * DAY;
    const c = attachTrial(
      { ...current, researchedAt: new Date(later).toISOString() },
      { ...input, now: later },
      b,
    );
    expect(c._trial?.observations).toHaveLength(2);
    expect(c._trial?.observations[0]).toEqual(a._trial?.observations[0]);
    expect(c._trial?.observations[1]?.at).toBe(new Date(later).toISOString());
  });
  it("insufficient data does not imply a clean rating", () => {
    const only = { ...fixture().current, ...buildScore({}, [], now) };
    expect(compareMethods(only, {}, {}, [], now)).toMatchObject({
      score: null,
      risk: null,
      newBlock: true,
    });
  });
});
describe("release evidence", () => {
  function record(value: string) {
    const id = "CVE-2026-1000";
    const parsed = parseCveOrg(
      {
        cveMetadata: { state: "PUBLISHED", cveId: id, datePublished: date(15) },
        containers: { cna: { timeline: [{ time: date(4), value }] } },
      },
      id,
    )!;
    return makeCveOfficialRecord(parsed, parsed.timelineFix, false);
  }
  it.each([
    "No fix available yet",
    "Patch not released",
    "Fix planned",
    "Patch will be released",
    "Patch released?",
    "Update under investigation",
  ])("excludes %s", (text) => {
    const stats = remediationStats({}, { cves: [record(text)] }, now);
    expect(stats.dated).toBe(0);
    expect(stats.score).toBeNull();
    expect(stats.open).toBe(text === "No fix available yet" ? 1 : 0);
  });
  it("requires three independent dated CVEs, reports tail lag and exposes unknown coverage", () => {
    const stats = remediationStats(
      { vulnerabilities: [{ id: "CVE-2026-1010", source: src, patched: true }] },
      { cves: [...fixes, fixes[0]!, record("Patch released")] },
      now,
      domain,
    );
    expect(stats).toMatchObject({
      dated: 4,
      p50: 8.5,
      p90: 18,
      unknown: 1,
      unknownPct: 20,
      sample: 5,
      score: 10,
    });
    expect(remediationStats({}, { cves: [fixes[0]!, fixes[0]!, fixes[1]!] }, now).score).toBeNull();
  });
  it("scores Ivanti-like overdue/undated KEVs without silent reweighting, blends Microsoft-like mostly-unknown lags, keeps no-KEV <3 dated as noData, and keeps each observed share fixed", () => {
    const ivantiKevs = Array.from({ length: 26 }, (_, i) => ({
      id: `CVE-2024-${1000 + i}`,
      dateAdded: date(120 + i),
      dueDate: date(30 + i),
    }));
    const ivantiOfficial: OfficialRecords = {
      kev: {
        vendor: "Ivanti",
        total: 26,
        recent: 10,
        overdue: 26,
        cves: ivantiKevs,
        windowDays: 1095,
      },
      cves: ivantiKevs.slice(0, 2).map((c) => ({
        id: c.id,
        published: c.dateAdded,
        sourceUrl: `https://nvd.nist.gov/vuln/detail/${c.id}`,
        fixDate: null,
        daysToFix: null,
        fixSource: null,
        fixSourceUrl: null,
        kev: true,
      })),
    };
    const ivantiBaseline: BoomerResult = {
      ...buildScore(r, [], now, ivantiOfficial, "Ivanti", "ivanti.com"),
      company: { name: "Ivanti", domain: "ivanti.com", logo: null },
      cached: false,
      industry: null,
      researchedAt: new Date(now).toISOString(),
      methodVersion: BASELINE_METHOD_VERSION,
    };
    const ivantiPair = compareMethods(ivantiBaseline, r, ivantiOfficial, [], now);
    expect(ivantiPair.fixes).toMatchObject({
      mode: "kev-only",
      dated: 0,
      kevOverdue: 26,
      kevOverdueUndated: 26,
      score: 60,
    });
    const ivantiPublic = publicV10(ivantiBaseline, ivantiPair);
    const ivantiVuln = ivantiPublic.metrics.find((m) => m.key === "vulnerabilities")!;
    expect(ivantiVuln.noData).toBe(false);
    expect(ivantiVuln.score).toBe(60);
    expect(ivantiVuln.explanation).toBe("Fewer than 3 dated fixes; scored from CISA KEV exposure");
    expect(ivantiVuln.signals).toEqual(
      expect.arrayContaining([
        {
          text: "CISA KEV: 26 CVEs past CISA due date; 0 have a dated vendor fix, 26 do not",
          sourceUrl: "https://www.cisa.gov/known-exploited-vulnerabilities-catalog",
        },
        expect.objectContaining({
          text: `${ivantiKevs[0]!.id}: no dated fix record found`,
        }),
      ]),
    );
    expect(ivantiVuln.usedWeight).toBe(ivantiVuln.baseWeight);
    expect(ivantiPublic.metrics.reduce((sum, m) => sum + m.usedWeight, 0)).toBeCloseTo(32);

    // Microsoft-like: 25 dated (p50 = 0), 146 total sample (121 unknown > 50%), 120 KEVs
    const msftDated = Array.from({ length: 25 }, (_, i) => ({
      id: `CVE-2025-${2000 + i}`,
      published: date(60),
      fixDate: date(60),
      fixSource: "csaf-advisory" as const,
      fixSourceUrl: `https://msrc.microsoft.com/update-guide/vulnerability/CVE-2025-${2000 + i}`,
      sourceUrl: `https://nvd.nist.gov/vuln/detail/CVE-2025-${2000 + i}`,
      daysToFix: 0,
      kev: false,
    }));
    const msftKevs = Array.from({ length: 120 }, (_, i) => ({
      id: `CVE-2025-${3000 + i}`,
      dateAdded: date(90),
      dueDate: date(10),
    }));
    const msftUnknownCves = [
      ...msftKevs.map((k) => ({
        id: k.id,
        published: k.dateAdded,
        sourceUrl: `https://nvd.nist.gov/vuln/detail/${k.id}`,
        fixDate: null,
        daysToFix: null,
        fixSource: null,
        fixSourceUrl: null,
        kev: true,
      })),
      {
        id: "CVE-2025-9999",
        published: date(40),
        sourceUrl: "https://nvd.nist.gov/vuln/detail/CVE-2025-9999",
        fixDate: null,
        daysToFix: null,
        fixSource: null,
        fixSourceUrl: null,
        kev: false,
      },
    ];
    const msftOfficial: OfficialRecords = {
      kev: {
        vendor: "Microsoft",
        total: 120,
        recent: 12,
        overdue: 120,
        cves: msftKevs,
        windowDays: 1095,
      },
      cves: [...msftDated, ...msftUnknownCves],
    };
    const msftBaseline: BoomerResult = {
      ...buildScore(r, [], now, msftOfficial, "Microsoft", "microsoft.com"),
      company: { name: "Microsoft", domain: "microsoft.com", logo: null },
      cached: false,
      industry: null,
      researchedAt: new Date(now).toISOString(),
      methodVersion: BASELINE_METHOD_VERSION,
    };
    const msftPair = compareMethods(msftBaseline, r, msftOfficial, [], now);
    expect(msftPair.fixes).toMatchObject({
      mode: "blended",
      dated: 25,
      sample: 146,
      p50: 0,
      unknown: 121,
      unknownPct: 83,
      score: 50,
    });
    const msftPublic = publicV10(msftBaseline, msftPair);
    const msftVuln = msftPublic.metrics.find((m) => m.key === "vulnerabilities")!;
    expect(msftVuln.score).toBe(50);
    expect(
      msftVuln.signals.some(
        (s) =>
          s.text ===
          "Only 25 of 146 recent CVEs have a dated fix; the rest are scored from KEV exposure",
      ),
    ).toBe(true);

    // The candidate has no KEV or fix evidence. Other weights stay fixed.
    expect(remediationStats({}, { cves: [] }, now).score).toBeNull();
    expect(remediationStats({}, { cves: fixes.slice(0, 2) }, now).score).toBeNull();
    const noKevPair = compareMethods(
      { ...fixture().current, ...buildScore({ security_program: r.security_program }, [], now) },
      { security_program: r.security_program },
      {},
      [],
      now,
    );
    expect(noKevPair.metrics.find((m) => m.key === "vulnerabilities")?.score).toBeNull();
    for (const m of noKevPair.metrics) {
      expect(m.weight).toBe(m.score === null || m.key === "toolTiers" ? 0 : WEIGHTS[m.key]);
    }
    expect(noKevPair.metrics.reduce((s, m) => s + m.weight, 0)).toBeCloseTo(16);
  });

  it("reports identical KEV totals (5 overdue, 1 dated fix, 4 without) across v10 stats, signals, and review-pending while dropping third-party PoC sources", () => {
    const gitlabKevs = [
      { id: "CVE-2023-7028", dateAdded: date(695), dueDate: date(674) },
      { id: "CVE-2023-2825", dateAdded: date(800), dueDate: date(779) },
      { id: "CVE-2021-22205", dateAdded: date(750), dueDate: date(729) },
      { id: "CVE-2024-0402", dateAdded: date(500), dueDate: date(479) },
      { id: "CVE-2023-4998", dateAdded: date(450), dueDate: date(429) },
    ];
    const gitlabOfficial: OfficialRecords = {
      kev: {
        vendor: "GitLab",
        total: 5,
        recent: 0,
        overdue: 5,
        cves: gitlabKevs,
        windowDays: 1095,
      },
      cves: [
        {
          id: "CVE-2023-7028",
          published: date(700),
          sourceUrl: "https://www.cve.org/CVERecord?id=CVE-2023-7028",
          kev: true,
          fixDate: date(699),
          daysToFix: 1,
          fixSource: "vendor-advisory",
          fixSourceUrl: "https://about.gitlab.com/releases/2024/01/11/critical-security-release/",
        },
        ...gitlabKevs.slice(1).map((k) => ({
          id: k.id,
          published: k.dateAdded,
          sourceUrl: `https://nvd.nist.gov/vuln/detail/${k.id}`,
          kev: true,
          fixDate: null,
          daysToFix: null,
          fixSource: null,
          fixSourceUrl: null,
        })),
      ],
    };
    const gitlabResearch: Research = {
      ...r,
      vulnerabilities: [
        {
          id: "CVE-2023-2825",
          patched: true,
          source: "https://github.com/Occamsec/CVE-2023-2825",
        },
      ],
    };

    const baseline: BoomerResult = {
      ...buildScore(gitlabResearch, [], now, gitlabOfficial, "GitLab", "gitlab.com"),
      company: { name: "GitLab", domain: "gitlab.com", logo: null },
      cached: false,
      industry: null,
      researchedAt: new Date(now).toISOString(),
      methodVersion: BASELINE_METHOD_VERSION,
    };
    const pair = compareMethods(baseline, gitlabResearch, gitlabOfficial, [], now);
    expect(pair.fixes).toMatchObject({
      mode: "kev-only",
      score: 60,
      kevTotal: 5,
      kevOverdue: 5,
      kevOverdueDated: 1,
      kevOverdueUndated: 4,
      kevDated: 1,
      kevReview: 4,
      kevRemediatedBeforeDue: 1,
    });

    const v10Result = publicV10(baseline, pair);
    const vulnMetric = v10Result.metrics.find((m) => m.key === "vulnerabilities")!;
    expect(vulnMetric.score).toBe(60);
    expect(vulnMetric.kevSummary).toEqual({
      total: 5,
      recent: 0,
      overdue: 5,
      overdueDated: 1,
      overdueUndated: 4,
      dated: 1,
      undated: 4,
      remediatedBeforeDue: 1,
      vendor: "GitLab",
    });
    expect(vulnMetric.signals.map((s) => s.text)).toEqual(
      expect.arrayContaining([
        "CISA KEV: 5 CVEs past CISA due date; 1 has a dated vendor fix, 4 do not",
        "CISA KEV lists 5 GitLab CVEs added in the last 3 years (0 in the last 12 months; 5 past CISA due date)",
      ]),
    );
    expect(JSON.stringify(vulnMetric.signals)).not.toContain("Occamsec");

    const pending = assessReviewPending(v10Result, now);
    expect(pending.pending).toBe(true);
    expect(pending.reasons).toEqual([
      "5 CISA KEVs past CISA due date; 1 has a dated vendor fix, 4 do not",
    ]);

    const lateFixStats = remediationStats(
      gitlabResearch,
      {
        ...gitlabOfficial,
        cves: gitlabOfficial.cves!.map((c) =>
          c.id === "CVE-2023-7028" ? { ...c, fixDate: date(670), daysToFix: 30 } : c,
        ),
      },
      now,
      "gitlab.com",
    );
    expect(lateFixStats.kevRemediatedBeforeDue).toBe(0);
    expect(lateFixStats.kevOverdueDated).toBe(1);
    expect(lateFixStats.kevOverdueUndated).toBe(4);
  });
});

describe("seeded incident reviews register", () => {
  it("validates Okta, BeyondTrust, and UnitedHealth as direct confirmed incidents adding points, gives Snowflake 0 points, and omits Ivanti", () => {
    const checkNow = Date.parse("2026-12-16T18:00:00Z");
    // A thrown-out report may be listed; an Ivanti breach may not.
    expect(
      INCIDENT_REVIEWS.some(
        (entry) => entry.domain === "ivanti.com" && entry.finding !== "rejected",
      ),
    ).toBe(false);

    for (const domainName of ["okta.com", "beyondtrust.com", "unitedhealthgroup.com"]) {
      const events = reconcileIncidents({
        domain: domainName,
        now: checkNow,
        reviews: INCIDENT_REVIEWS,
      });
      expect(events).toHaveLength(1);
      expect(events[0]?.basis).toBe("review");
      expect(directlyConfirmed(events[0]!, checkNow)).toBe(true);
      const hist = incidentHistory(events, checkNow);
      expect(hist.confirmed).toBe(1);
      expect(hist.points).toBeGreaterThan(0);
    }

    const snowflakeEvents = reconcileIncidents({
      domain: "snowflake.com",
      now: checkNow,
      reviews: INCIDENT_REVIEWS,
    });
    expect(snowflakeEvents).toHaveLength(1);
    expect(snowflakeEvents[0]?.finding).toBe("disputed");
    const snowflakeHist = incidentHistory(snowflakeEvents, checkNow);
    expect(snowflakeHist.confirmed).toBe(0);
    expect(snowflakeHist.points).toBe(0);
  });
});

it("shows a held review without adding points to the score", () => {
  const at = Date.parse("2026-12-24T18:00:00Z");
  const okta = INCIDENT_REVIEWS.find((entry) => entry.domain === "okta.com")!;
  const points = (scoreHold?: boolean) =>
    incidentHistory(
      reconcileIncidents({
        domain: "okta.com",
        now: at,
        reviews: [{ ...okta, ...(scoreHold ? { scoreHold } : {}) }],
      }),
      at,
    );
  expect(points().points).toBeGreaterThan(0);
  expect(points(true)).toMatchObject({ confirmed: 0, points: 0 });
});

it("stops recording after 30 days, keeps the final comparison, and continues public incident updates", () => {
  expect(trialIsActive(null, now)).toBe(false);
  expect(trialIsActive(date(-1), now)).toBe(false);
  expect(trialIsActive(day, now)).toBe(true);
  expect(trialIsActive(day, now + 30 * DAY - 1)).toBe(true);
  expect(trialIsActive(day, now + 30 * DAY)).toBe(false);
  const { current } = fixture();
  const initial = attachTrial(current, { domain, now, research: r, official }, null, true);
  const later = now + 30 * DAY;
  const final = attachTrial(
    { ...current, researchedAt: new Date(later).toISOString() },
    { domain, now: later, reviews: [notice] },
    initial,
    false,
  );
  expect(final._trial).toEqual(initial._trial);
  expect(final._trial?.observations).toHaveLength(1);
  const projected = presentLookup(final, [], later);
  expect(projected.methodVersion).toBe(CURRENT_METHOD_VERSION);
  expect(projected.score).toBe(final.score);
  expect(projected.score).not.toBe(initial._trial?.latest.score);
  expect(projected.incidentWatch?.level).toBe("urgent");
  expect(projected).not.toHaveProperty("_incidentLedger");
  expect(projected).not.toHaveProperty("_trial");
});

it("preserves already-saved v10.2-review-pending and v10.3-vendor-advisories scorecards when presenting cached results", () => {
  const { current } = fixture();
  const savedV102 = {
    ...current,
    score: 26,
    incomplete: false,
    methodVersion: "v10.2-review-pending",
  };
  const presented = presentLookup(savedV102, [], now);
  expect(presented.score).toBe(26);
  expect(presented.incomplete).toBe(false);
  expect(presented.methodVersion).toBe("v10.2-review-pending");

  const savedV103 = {
    ...current,
    score: 24,
    incomplete: false,
    methodVersion: "v10.3-vendor-advisories",
  };
  const presented103 = presentLookup(savedV103, [], now);
  expect(presented103.score).toBe(24);
  expect(presented103.incomplete).toBe(false);
  expect(presented103.methodVersion).toBe("v10.3-vendor-advisories");

  const savedV104 = {
    ...current,
    score: 21,
    incomplete: false,
    methodVersion: "v10.4-discovery-floor",
  };
  const presented104 = presentLookup(savedV104, [], now);
  expect(presented104.score).toBe(21);
  expect(presented104.incomplete).toBe(false);
  expect(presented104.methodVersion).toBe("v10.4-discovery-floor");

  const savedV105 = {
    ...current,
    score: 19,
    incomplete: false,
    methodVersion: "v10.5-vendor-fix-dates",
  };
  const presented105 = presentLookup(savedV105, [], now);
  expect(presented105.score).toBe(19);
  expect(presented105.incomplete).toBe(false);
  expect(presented105.methodVersion).toBe("v10.5-vendor-fix-dates");

  const savedV106 = {
    ...current,
    score: 18,
    incomplete: false,
    methodVersion: "v10.6-stable-evidence",
  };
  const presented106 = presentLookup(savedV106, [], now);
  expect(presented106.score).toBe(18);
  expect(presented106.incomplete).toBe(false);
  expect(presented106.methodVersion).toBe("v10.6-stable-evidence");

  const savedV108 = {
    ...current,
    score: 17,
    incomplete: false,
    methodVersion: "v10.8-partial-evidence",
  };
  const presented108 = presentLookup(savedV108, [], now);
  expect(presented108.score).toBe(17);
  expect(presented108.incomplete).toBe(false);
  expect(presented108.methodVersion).toBe("v10.8-partial-evidence");

  const savedV109 = {
    ...current,
    score: 16,
    incomplete: false,
    methodVersion: "v10.9-ai-forward",
  };
  const presented109 = presentLookup(savedV109, [], now);
  expect(presented109.score).toBe(16);
  expect(presented109.incomplete).toBe(false);
  expect(presented109.methodVersion).toBe("v10.9-ai-forward");

  const savedV1091 = {
    ...current,
    score: 15,
    incomplete: false,
    methodVersion: "v10.9.1-ai-forward",
  };
  const presented1091 = presentLookup(savedV1091, [], now);
  expect(presented1091.score).toBe(15);
  expect(presented1091.incomplete).toBe(false);
  expect(presented1091.methodVersion).toBe("v10.9.1-ai-forward");

  const savedV1092 = {
    ...current,
    score: 14,
    incomplete: false,
    methodVersion: "v10.9.2-weights",
  };
  const presented1092 = presentLookup(savedV1092, [], now);
  expect(presented1092.score).toBe(14);
  expect(presented1092.incomplete).toBe(false);
  expect(presented1092.methodVersion).toBe("v10.9.2-weights");

  const savedV1093 = {
    ...current,
    score: 13,
    incomplete: false,
    methodVersion: "v10.9.3-tool-tiers",
  };
  const presented1093 = presentLookup(savedV1093, [], now);
  expect(presented1093.score).toBe(13);
  expect(presented1093.incomplete).toBe(false);
  expect(presented1093.methodVersion).toBe("v10.9.3-tool-tiers");
});

it("ignores advisory-date records in v10 remediationStats", () => {
  const stats = remediationStats(
    {},
    {
      cves: [1, 2, 3].map((i) => ({
        id: `CVE-2026-13541${i}`,
        published: date(15),
        sourceUrl: `https://nvd.nist.gov/vuln/detail/CVE-2026-13541${i}`,
        kev: false,
        fixDate: date(15),
        daysToFix: 0,
        fixSource: "advisory-date" as const,
        fixSourceUrl: `https://cveawg.mitre.org/api/cve/CVE-2026-13541${i}`,
      })),
    },
    now,
  );
  expect(stats.dated).toBe(0);
  expect(stats.p50).toBeNull();
  expect(stats.score).toBeNull();
});
