import { describe, it, expect } from "vitest";
import {
  buildScore,
  filterNews,
  type BoomerResult,
  type OfficialRecords,
  type Research,
} from "@/lib/scoring";
import { compareMethods, remediationStats } from "@/lib/scoring-v10";
import { reconcileIncidents, watchFor, DAY, type IncidentReview } from "@/lib/incident-watch";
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
      alert: "review",
      confirmed: 0,
      changed: true,
      methodVersion: SHADOW_METHOD_VERSION,
    });
    expect(current).toEqual(before);
    const out = presentLookup(JSON.parse(JSON.stringify(stored)), [], now);
    expect(out.incidentWatch?.level).toBe("review");
    expect(out.score).toBe(19);
    expect(out.methodVersion).toBe(CURRENT_METHOD_VERSION);
    expect(out.legacyIncidentFlag).toBe(true);
    expect(out.autoCookedReason).toBeUndefined();
    expect(out.metrics.some((m) => m.breachFloor || m.rawScore !== undefined)).toBe(false);
    expect(out.metrics.map((m) => ({ key: m.key, score: m.score, weight: m.usedWeight }))).toEqual(
      stored._trial?.latest.metrics,
    );
    expect(evaluateTrustPolicy(out, null, parseTrustPolicyParams({})).pass).toBe(true);
    expect(
      evaluateTrustPolicy(out, null, parseTrustPolicyParams({ blockBreached: true })).pass,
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
        { ...current, _trial: { ...trial, latest: { ...trial.latest, ...patch } } },
        [],
        now,
      );
    expect(read({})).toEqual(presentLookup(saved, [], now));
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
    expect(compare([notice])).toMatchObject({ score: 41, alert: "urgent", newBlock: true });
    expect(compare([{ ...notice, role: "supplier" }])).toMatchObject({
      score: 19,
      alert: "review",
    });
    expect(compare([{ ...notice, impact: "limited", status: "resolved" }])).toMatchObject({
      score: 23,
      alert: "none",
    });
    expect(compare([{ ...notice, occurredOn: date(365), status: "resolved" }]).history.points).toBe(
      27.5,
    );
    expect(compare([{ ...notice, occurredOn: date(1460), status: "resolved" }]).score).toBe(20);
    expect(compare([{ ...notice, occurredOn: date(1826) }])).toMatchObject({
      score: 19,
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
  it("replays cached evidence, preserves distinct same-day revisions, and bounds retention", () => {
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
    expect(c._trial?.observations).toHaveLength(1);
    expect(c._trial?.observations[0]?.at).toBe(new Date(later).toISOString());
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
    return makeCveOfficialRecord(parsed, parsed.timelineFix, true);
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
  it("a passed agency deadline cannot create a vendor penalty", () => {
    const kev = {
      vendor: "Cedar",
      total: 1,
      recent: 1,
      overdue: 1,
      cves: [{ id: fixes[0]!.id, dateAdded: date(15), dueDate: date(2) }],
      windowDays: 1095,
    };
    expect(remediationStats({}, { ...official, kev }, now)).toMatchObject({
      score: 0,
      kevReview: 0,
    });
    expect(remediationStats({}, { kev }, now)).toMatchObject({
      score: null,
      kevReview: 1,
      open: 0,
    });
  });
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
