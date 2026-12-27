import { describe, expect, it } from "vitest";
import {
  CURRENT_METHOD_VERSION,
  biggestMovers,
  compositeSeries,
  computeChanges,
  deriveRestatedPoints,
  deriveRestatedRows,
  historyRowFromResult,
  historyWeights,
  readHistoryComponents,
  methodShift,
  reconcileLatestPoint,
  scoreHistoryQueryKey,
  snapshotMethod,
  type Annotation,
  type HistoryPoint,
} from "@/lib/history";
import type { BoomerResult, MetricKey } from "@/lib/scoring";

const point = (
  date: string,
  score: number | null,
  methodVersion = CURRENT_METHOD_VERSION,
  restated = false,
): HistoryPoint => ({ date, score, methodVersion, restated });
const annotation: Annotation = {
  key: CURRENT_METHOD_VERSION,
  effectiveAt: "2026-12-05T00:00:00Z",
  title: "CSAF",
  description: "Dated vendor evidence",
  impacts: [],
};

describe("snapshotMethod", () => {
  it("defaults an unrecorded score to the current method without restatement", () => {
    expect(snapshotMethod(null, 40)).toEqual({
      methodVersion: CURRENT_METHOD_VERSION,
      restated: false,
    });
    expect(snapshotMethod(null, null)).toEqual({
      methodVersion: CURRENT_METHOD_VERSION,
      restated: false,
    });
  });
  it("carries the previous method when scores match, including null", () => {
    expect(snapshotMethod({ score: 0, methodVersion: "v0-initial" }, 0)).toEqual({
      methodVersion: "v0-initial",
      restated: false,
    });
    expect(snapshotMethod({ score: null, methodVersion: "v2-dedupe" }, null)).toEqual({
      methodVersion: "v2-dedupe",
      restated: false,
    });
  });
  it("marks changed or newly incomplete scores as restated under the current method", () => {
    for (const [before, after] of [
      [40, 50],
      [40, null],
      [null, 40],
    ]) {
      expect(
        snapshotMethod({ score: before ?? null, methodVersion: "v2-dedupe" }, after ?? null),
      ).toEqual({ methodVersion: CURRENT_METHOD_VERSION, restated: true });
    }
  });
});

describe("historyRowFromResult", () => {
  const keys: MetricKey[] = [
    "toolTiers",
    "security",
    "rateOfChange",
    "hygiene",
    "agentic",
    "deployment",
    "vulnerabilities",
    "reliability",
  ];
  const result: BoomerResult = {
    company: { domain: "example.test", name: "Test fixture", logo: null },
    industry: null,
    score: 42,
    incomplete: false,
    missingMetrics: ["toolTiers"],
    researchedAt: "2026-12-05T00:00:00Z",
    cached: true,
    metrics: keys.map((key, index) => ({
      key,
      name: key,
      baseWeight:
        key === "toolTiers" ? 24 : key === "security" ? 24 : key === "rateOfChange" ? 20 : 6.4,
      usedWeight:
        key === "toolTiers"
          ? 0
          : key === "security"
            ? 40
            : key === "rateOfChange"
              ? 20
              : key === "deployment"
                ? 0
                : 10,
      score: key === "toolTiers" ? null : (index - 1) * 10,
      noData: key === "toolTiers" || key === "deployment",
      explanation: "",
      signals: [],
    })),
  };

  it("mirrors stored scores and every actual weight without rounding or mutating the result", () => {
    const before = structuredClone(result);
    expect(historyRowFromResult(result, "scored", "2026-12-05T00:00:00Z")).toEqual({
      domain: "example.test",
      snapshotDate: "2026-12-05",
      score: 42,
      incomplete: false,
      aiNative: null,
      toolTiers: null,
      security: 0,
      rateOfChange: 10,
      hygiene: 20,
      agentic: 30,
      deployment: null,
      vulnerabilities: 50,
      reliability: 60,
      weights: {
        aiNative: 0,
        toolTiers: 0,
        security: 40,
        rateOfChange: 20,
        hygiene: 10,
        agentic: 10,
        deployment: 0,
        vulnerabilities: 10,
        reliability: 10,
      },
      source: "scored",
      methodVersion: CURRENT_METHOD_VERSION,
      restated: false,
    });
    expect(result).toEqual(before);
    for (const methodVersion of ["v11-ai-native", "v12-ai-first", CURRENT_METHOD_VERSION]) {
      const precise = historyRowFromResult(
        { ...result, methodVersion, score: 2, rawScore: 17.123456 },
        "snapshot",
        "2026-12-26T20:00:00Z",
      );
      expect(historyWeights(precise)).toMatchObject({ _rawScore: 17.123456 });
    }

    // Legacy cached results default missing toolTiers and rateOfChange to null and weight 0.
    const legacy = {
      ...result,
      metrics: result.metrics.filter((m) => m.key !== "toolTiers" && m.key !== "rateOfChange"),
    };
    const legacyRow = historyRowFromResult(legacy, "snapshot", "2026-12-05T00:00:00Z");
    expect(legacyRow.toolTiers).toBeNull();
    expect(legacyRow.weights.toolTiers).toBe(0);
    expect(legacyRow.rateOfChange).toBeNull();
    expect(legacyRow.weights.rateOfChange).toBe(0);
  });
  it("round trips all eight components, preserving zero and leaving older observations unknown", () => {
    const row = historyRowFromResult(result, "scored", result.researchedAt);
    const saved = readHistoryComponents({ ...row, weights: historyWeights(row) });
    for (const key of keys) {
      expect(saved.scores[key]).toBe(row[key]);
      expect(saved.weights[key]).toBe(row.weights[key]);
    }
    const legacy = readHistoryComponents({ ...row, weights: { security: 100 } });
    expect(legacy.scores).toMatchObject({
      toolTiers: null,
      rateOfChange: null,
      hygiene: null,
      security: 0,
    });
    expect(legacy.weights).toMatchObject({ toolTiers: null, security: 100 });
  });
  it("forces incomplete overall scores to null", () => {
    expect(
      historyRowFromResult({ ...result, incomplete: true }, "snapshot", "2026-12-05"),
    ).toMatchObject({ score: null, incomplete: true, source: "snapshot" });
  });
  it("uses the UTC calendar date across offset midnight boundaries", () => {
    expect(historyRowFromResult(result, "seed", "2026-12-05T23:30:00-02:00").snapshotDate).toBe(
      "2026-12-06",
    );
    expect(historyRowFromResult(result, "seed", "2026-12-05T00:30:00+02:00").snapshotDate).toBe(
      "2026-12-04",
    );
  });
  it("honors explicit method and restatement options", () => {
    expect(
      historyRowFromResult(result, "seed", "2026-12-05", { methodVersion: "v2", restated: true }),
    ).toMatchObject({ source: "seed", methodVersion: "v2", restated: true });
  });
});

describe("computeChanges", () => {
  it("returns no baselines for empty, null-only, or one-point histories", () => {
    for (const points of [[], [point("2026-12-05", null)], [point("2026-12-05", 40)]]) {
      expect(computeChanges(points)).toEqual({ d1: null, w1: null, m1: null, all: null });
    }
  });
  it("uses exact 1, 7 and 30 day baselines, with positive meaning more cooked", () => {
    expect(
      computeChanges([
        point("2026-11-05", 10),
        point("2026-11-28", 30),
        point("2026-12-04", 50),
        point("2026-12-05", 40),
      ]),
    ).toEqual({
      d1: { delta: -10, from: "2026-12-04" },
      w1: { delta: 10, from: "2026-11-28" },
      m1: { delta: 30, from: "2026-11-05" },
      all: { delta: 30, from: "2026-11-05" },
    });
  });
  it("picks the latest baseline on or before the target, never a younger point", () => {
    expect(
      computeChanges([
        point("2026-11-20", 10),
        point("2026-11-27", 20),
        point("2026-11-29", 30),
        point("2026-12-05", 40),
      ]),
    ).toEqual({
      d1: { delta: 10, from: "2026-11-29" },
      w1: { delta: 20, from: "2026-11-27" },
      m1: null,
      all: { delta: 30, from: "2026-11-20" },
    });
  });
  it("skips null scores at the start, baseline and end and does not mutate input", () => {
    const points = [
      point("2026-11-01", null),
      point("2026-11-27", 20),
      point("2026-11-28", null),
      point("2026-12-05", 40),
      point("2026-12-06", null),
    ];
    const before = structuredClone(points);
    expect(computeChanges(points).w1).toEqual({ delta: 20, from: "2026-11-27" });
    expect(computeChanges(points).all).toEqual({ delta: 20, from: "2026-11-27" });
    expect(points).toEqual(before);
  });
});

describe("methodShift", () => {
  it("selects the latest method's annotation when versions differ", () => {
    expect(
      methodShift([point("2026-11-28", 10, "v2"), point("2026-12-05", 20)], "2026-11-28", [
        { ...annotation, key: "v2" },
        annotation,
      ]),
    ).toEqual(annotation);
  });
  it("flags a restated latest point even with the same method", () => {
    expect(
      methodShift(
        [
          point("2026-11-28", 10),
          point("2026-12-05", 20, CURRENT_METHOD_VERSION, true),
          point("2026-12-06", null),
        ],
        "2026-11-28",
        [annotation],
      ),
    ).toEqual(annotation);
  });
  it("returns null without a shift, matching annotation, baseline, or scored latest", () => {
    const points = [point("2026-11-28", 10), point("2026-12-05", 20)];
    expect(methodShift(points, "2026-11-28", [annotation])).toBeNull();
    expect(
      methodShift(
        [point("2026-11-28", 10, "v2"), points[1] ?? point("2026-12-05", 20)],
        "2026-11-28",
        [],
      ),
    ).toBeNull();
    expect(methodShift(points, "2026-11-01", [annotation])).toBeNull();
    expect(methodShift([point("2026-12-05", null)], "2026-12-05", [annotation])).toBeNull();
  });
});

describe("compositeSeries", () => {
  it("averages only non-null scores per date, rounds to one decimal, sorts, and never carries forward", () => {
    expect(
      compositeSeries([
        { date: "2026-12-05", score: 0 },
        { date: "2026-12-05", score: 10 },
        { date: "2026-12-05", score: 10 },
        { date: "2026-12-05", score: null },
        { date: "2026-12-03", score: 40 },
        { date: "2026-12-04", score: null },
      ]),
    ).toEqual([
      { date: "2026-12-03", average: 40, n: 1 },
      { date: "2026-12-05", average: 6.7, n: 3 },
    ]);
    expect(compositeSeries([])).toEqual([]);
  });
});

describe("biggestMovers", () => {
  const histories = {
    young: [point("2026-12-01", 10), point("2026-12-05", 50)],
    falling: [point("2026-11-27", 90), point("2026-11-29", 60), point("2026-12-05", 40)],
    changed: [point("2026-11-28", 10, "v2"), point("2026-12-05", 40)],
    restated: [point("2026-11-28", 10), point("2026-12-05", 30, CURRENT_METHOD_VERSION, true)],
    unchanged: [point("2026-11-28", 40), point("2026-12-05", 40)],
    unavailable: [point("2026-11-28", null), point("2026-12-05", 40)],
  };
  it("skips young, null-only baseline and zero-delta histories; sorts absolute changes and flags method changes", () => {
    expect(biggestMovers(histories)).toEqual([
      { domain: "falling", delta: -50, from: "2026-11-27", to: "2026-12-05", methodChange: false },
      { domain: "changed", delta: 30, from: "2026-11-28", to: "2026-12-05", methodChange: true },
      { domain: "restated", delta: 20, from: "2026-11-28", to: "2026-12-05", methodChange: true },
    ]);
  });
  it("honors custom windows and limits and ignores a trailing null latest point", () => {
    expect(biggestMovers(histories, 7, 1)).toEqual([
      { domain: "falling", delta: -50, from: "2026-11-27", to: "2026-12-05", methodChange: false },
    ]);
    expect(biggestMovers({ young: [...histories.young, point("2026-12-06", null)] }, 1)).toEqual([
      { domain: "young", delta: 40, from: "2026-12-01", to: "2026-12-05", methodChange: false },
    ]);
    expect(biggestMovers(histories, 30)).toEqual([]);
    expect(biggestMovers({}, 7)).toEqual([]);
  });
});

describe("restatement derivation across method shifts", () => {
  it("derives restated=true on the first point with a new methodVersion even when stored as false", () => {
    const points = [
      point("2026-12-16", 19, "v10-incident-response", false),
      point("2026-12-14", 82, "v9-ecosystem-signals", false),
      point("2026-12-15", 19, "v10-incident-response", false),
    ];
    expect(deriveRestatedPoints(points)).toEqual([
      point("2026-12-14", 82, "v9-ecosystem-signals", false),
      point("2026-12-15", 19, "v10-incident-response", true),
      point("2026-12-16", 19, "v10-incident-response", false),
    ]);
  });
  it("derives per-domain restatements on stored rows and propagates restated to compositeSeries", () => {
    const rows = deriveRestatedRows([
      { domain: "a.test", snapshot_date: "2026-12-14", method_version: "v9", restated: false },
      { domain: "a.test", snapshot_date: "2026-12-15", method_version: "v10", restated: false },
      { domain: "b.test", snapshot_date: "2026-12-15", method_version: "v9", restated: false },
    ]);
    expect(rows.map((r) => r.restated)).toEqual([false, true, false]);
    expect(
      compositeSeries([
        { date: "2026-12-14", score: 80, restated: false },
        { date: "2026-12-15", score: 20, restated: true },
        { date: "2026-12-15", score: 40, restated: false },
      ]),
    ).toEqual([
      { date: "2026-12-14", average: 80, n: 1 },
      { date: "2026-12-15", average: 30, n: 2, restated: true },
    ]);
  });
});

describe("reconcileLatestPoint", () => {
  it("replaces a stale same-day point in the Okta rescore case and marks the method change restated", () => {
    const stored: HistoryPoint[] = [
      point("2026-12-12", 86, "v9-ecosystem-signals", false),
      point("2026-12-13", 86, "v9-ecosystem-signals", false),
      point("2026-12-14", 86, "v9-ecosystem-signals", false),
      point("2026-12-15", 86, "v9-ecosystem-signals", false),
      point("2026-12-16", 87, "v9-ecosystem-signals", false),
    ];
    const snapshot = structuredClone(stored);
    const reconciled = reconcileLatestPoint(stored, {
      score: 18,
      methodVersion: "v10.2-review-pending",
      researchedAt: "2026-12-16T17:36:00Z",
    });

    expect(stored).toEqual(snapshot);
    expect(reconciled).toEqual([
      point("2026-12-12", 86, "v9-ecosystem-signals", false),
      point("2026-12-13", 86, "v9-ecosystem-signals", false),
      point("2026-12-14", 86, "v9-ecosystem-signals", false),
      point("2026-12-15", 86, "v9-ecosystem-signals", false),
      point("2026-12-16", 18, "v10.2-review-pending", true),
    ]);
    expect(computeChanges(reconciled)).toEqual({
      d1: { delta: -68, from: "2026-12-15" },
      w1: null,
      m1: null,
      all: { delta: -68, from: "2026-12-12" },
    });
  });

  it("appends a newer current score using its UTC date and tracks method shifts", () => {
    const existing = [point("2026-12-15", 86, "v9-ecosystem-signals", false)];

    expect(
      reconcileLatestPoint(existing, {
        score: 18,
        methodVersion: "v10.2-review-pending",
        researchedAt: "2026-12-16T23:30:00-02:00",
      }),
    ).toEqual([
      point("2026-12-15", 86, "v9-ecosystem-signals", false),
      point("2026-12-17", 18, "v10.2-review-pending", true),
    ]);

    expect(
      reconcileLatestPoint(existing, {
        score: 84,
        methodVersion: "v9-ecosystem-signals",
        researchedAt: "2026-12-16T12:00:00Z",
      }),
    ).toEqual([
      point("2026-12-15", 86, "v9-ecosystem-signals", false),
      point("2026-12-16", 84, "v9-ecosystem-signals", false),
    ]);

    expect(
      reconcileLatestPoint([], {
        score: 0,
        methodVersion: "v10.2-review-pending",
        researchedAt: "2026-12-16T12:00:00Z",
      }),
    ).toEqual([point("2026-12-16", 0, "v10.2-review-pending", false)]);
  });

  it("reconciles same-day score or method changes without inventing a restatement on identical methods", () => {
    expect(
      reconcileLatestPoint(
        [
          point("2026-12-15", 50, "v9-ecosystem-signals"),
          point("2026-12-16", 52, "v9-ecosystem-signals"),
        ],
        { score: 0, methodVersion: "v9-ecosystem-signals", researchedAt: "2026-12-16T12:00:00Z" },
      ),
    ).toEqual([
      point("2026-12-15", 50, "v9-ecosystem-signals", false),
      point("2026-12-16", 0, "v9-ecosystem-signals", false),
    ]);

    expect(
      reconcileLatestPoint(
        [
          point("2026-12-15", 50, "v9-ecosystem-signals"),
          point("2026-12-16", 50, "v9-ecosystem-signals"),
        ],
        { score: 50, methodVersion: "v10.2-review-pending", researchedAt: "2026-12-16T12:00:00Z" },
      ),
    ).toEqual([
      point("2026-12-15", 50, "v9-ecosystem-signals", false),
      point("2026-12-16", 50, "v10.2-review-pending", true),
    ]);
  });

  it("leaves points unchanged when current is null, incomplete, invalidly dated, or older than latest", () => {
    const stored = [
      point("2026-12-15", 86, "v9-ecosystem-signals", false),
      point("2026-12-16", 18, "v10.2-review-pending", true),
    ];
    for (const current of [
      null,
      undefined,
      { score: null, researchedAt: "2026-12-16T12:00:00Z" },
      { score: 10, incomplete: true, researchedAt: "2026-12-16T12:00:00Z" },
      { score: 10, researchedAt: "not-a-date" },
      { score: 10, researchedAt: "2026-12-14T12:00:00Z" },
    ]) {
      const reconciled = reconcileLatestPoint(stored, current);
      expect(reconciled).toEqual(stored);
      expect(reconciled).not.toBe(stored);
    }
  });

  it("includes researchedAt, score, and methodVersion in scoreHistoryQueryKey", () => {
    expect(
      scoreHistoryQueryKey("okta.com", {
        score: 87,
        methodVersion: "v9-ecosystem-signals",
        researchedAt: "2026-12-16T10:00:00Z",
      }),
    ).not.toEqual(
      scoreHistoryQueryKey("okta.com", {
        score: 18,
        methodVersion: "v10.2-review-pending",
        researchedAt: "2026-12-16T17:36:00Z",
      }),
    );
  });
});
