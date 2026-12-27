import { it, expect } from "vitest";
import { trialReport } from "@/lib/trial-report";
import { SHADOW_METHOD_VERSION } from "@/lib/history";
import { parseGateConfig, runBoomerGate } from "../../scripts/boomer-gate.mjs";

const at = "2026-12-15T10:00:00Z",
  domain = "cedar.test";
const row = {
  domain,
  at,
  industry: null,
  baseline: 86,
  withoutFloor: 28,
  score: 19,
  coverage: 20,
  risk: null,
  oldBlock: true,
  newBlock: false,
  confirmed: 0,
  alert: "review",
  methodVersion: SHADOW_METHOD_VERSION,
  baselineMethod: "v9-ecosystem-signals",
  inputRevision: "a4423cd-v1",
  windowStart: "2026-12-15T00:00:00Z",
};
const data = [{ observations: [row] }];
it("never infers incident truth from an unreviewed score", () => {
  const report = trialReport(data);
  expect(report.changed).toBe(1);
  expect(report.v10FalseBlocks.rate).toBeNull();
  expect(report.urgentRecall.rate).toBeNull();
  expect(report.weeklyTop20[0]?.v10.verifiedMaterial.rate).toBeNull();
});
it("counts absent incidents in independent recall and matches exact observation time", () => {
  const labels = [
    { domain, at, shouldBlock: false, critical: false, direct: false },
    { domain: "missed.test", at, shouldBlock: true, critical: true, direct: true },
  ];
  const report = trialReport(data, labels);
  expect(report.unmatchedLabels).toBe(1);
  expect(report.urgentRecall).toMatchObject({ count: 0, total: 1, rate: 0 });
  expect(report.v9FalseBlocks.count).toBe(1);
  expect(report.v10FalseBlocks.count).toBe(0);
  expect(() => trialReport([...data, ...data], labels)).toThrow(/Duplicate/);
});
it("does not accept an API that silently ignores the requested incident rule", async () => {
  const config = parseGateConfig(
    { INPUT_BLOCK_ACTIVE_CRITICAL: "true", INPUT_DOMAINS: domain },
    [],
  );
  expect(config.blockActiveCritical).toBe(true);
  const result = await runBoomerGate({
    config,
    fetchImpl: async () => Response.json({ ok: true, overallPass: true, policy: {} }),
    errorLog: () => {},
  });
  expect(result.exitCode).toBe(1);
});

it("segregates unversioned observations and excludes data outside the actual 30-day window", () => {
  const report = trialReport([
    {
      observations: [
        row,
        { ...row, inputRevision: null, at: "2026-12-16T00:00:00Z" },
        { ...row, at: "2027-01-14T00:00:00Z" },
      ],
    },
  ]);
  expect(report.n).toBe(1);
  expect(report.excluded).toMatchObject({ count: 2, dates: ["2026-12-16", "2027-01-14"] });
});

it("keeps rows from other methods out of the comparison and preserves their UTC audit dates", () => {
  const observations = [
    row,
    { ...row, at: "2026-12-19T11:00:00.000Z", windowStart: "2026-12-15T01:00:00+01:00" },
    { ...row, methodVersion: undefined, at: "2026-12-22T00:00:00+03:00" },
    { ...row, methodVersion: "other", at: "2026-12-23T12:00:00Z" },
    { ...row, baselineMethod: null, at: "2026-12-24T00:00:00Z" },
  ];
  const original = JSON.stringify(observations);
  expect(trialReport([{ observations }])).toMatchObject({
    n: 2,
    excluded: { count: 3, dates: ["2026-12-21", "2026-12-23", "2026-12-24"] },
  });
  expect(JSON.stringify(observations)).toBe(original);
  expect(() =>
    trialReport([{ observations: [row, { ...row, windowStart: "2026-12-14T23:59:59Z" }] }]),
  ).toThrow("trial window");
});
