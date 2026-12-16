import { describe, expect, it } from "vitest";
import {
  compositeHistoryModel,
  impactsLine,
  moversPresentation,
  newestAnnotations,
} from "@/lib/leaderboard-history";
import { changeBadge } from "@/lib/history-chart";
import type { Annotation } from "@/lib/history";

const annotation = (key: string, effectiveAt: string): Annotation => ({
  key,
  effectiveAt,
  title: key,
  description: "",
  impacts: [],
});

describe("composite history presentation", () => {
  it("reuses exact 1D/1W/1M/All baselines with one-decimal changes and the existing red badge", () => {
    const model = compositeHistoryModel(
      [
        { date: "2026-12-05", average: 44.3, n: 12 },
        { date: "2026-11-05", average: 40.1, n: 8 },
        { date: "2026-11-28", average: 41.2, n: 10 },
        { date: "2026-12-04", average: 43.2, n: 11 },
      ],
      [],
    );
    expect(model?.latest).toEqual({ date: "2026-12-05", average: 44.3, n: 12 });
    expect(model?.changes).toEqual({
      d1: { delta: 1.1, from: "2026-12-04" },
      w1: { delta: 3.1, from: "2026-11-28" },
      m1: { delta: 4.2, from: "2026-11-05" },
      all: { delta: 4.2, from: "2026-11-05" },
    });
    expect(changeBadge(model?.changes.d1?.delta ?? null)).toEqual({
      text: "▲ +1.1",
      colorClass: "text-cooked",
      title: "1.1 points more cooked",
    });
    expect(model?.chart?.colorClass).toBe("text-cooked");
    expect(model?.started).toBeNull();
  });
  it("never extrapolates a young composite, draws one dot, and reuses the muted unknown badge", () => {
    const model = compositeHistoryModel([{ date: "2026-12-05", average: 41.1, n: 88 }], []);
    expect(model?.changes).toEqual({ d1: null, w1: null, m1: null, all: null });
    expect(model?.chart?.path).toBeNull();
    expect(model?.chart?.dots).toHaveLength(1);
    expect(model?.started).toBe("2026-12-05");
    expect(changeBadge(model?.changes.w1?.delta ?? null)).toEqual({
      text: "—",
      colorClass: "text-muted-foreground",
      title: "Not enough history yet",
    });
    expect(compositeHistoryModel([], [])).toBeNull();
  });
  it("picks the latest baseline on or before the target and uses green for a lower average", () => {
    const model = compositeHistoryModel(
      [
        { date: "2026-11-26", average: 42.5, n: 4 },
        { date: "2026-11-27", average: 42.2, n: 5 },
        { date: "2026-11-29", average: 41.8, n: 6 },
        { date: "2026-12-05", average: 41.1, n: 8 },
      ],
      [
        annotation("before", "2026-11-25T12:00:00Z"),
        annotation("within", "2026-12-01T00:00:00Z"),
        annotation("after", "2026-12-06T00:00:00Z"),
      ],
    );
    expect(model?.changes.w1).toEqual({ delta: -1.1, from: "2026-11-27" });
    expect(model?.changes.d1).toEqual({ delta: -0.7, from: "2026-11-29" });
    expect(model?.changes.m1).toBeNull();
    expect(changeBadge(model?.changes.w1?.delta ?? null).colorClass).toBe("text-fresh");
    expect(model?.chart?.colorClass).toBe("text-fresh");
    expect(model?.chart?.markers.map((marker) => marker.annotation.key)).toEqual(["within"]);
  });
  it("breaks the composite chart line and emits a Method changed marker on restated composite dates", () => {
    const model = compositeHistoryModel(
      [
        { date: "2026-12-13", average: 44.0, n: 100 },
        { date: "2026-12-14", average: 43.8, n: 100 },
        { date: "2026-12-15", average: 35.2, n: 100, restated: true },
        { date: "2026-12-16", average: 35.1, n: 100 },
      ],
      [],
    );
    expect(model?.chart?.segments).toHaveLength(2);
    expect(model?.chart?.restatedBreaks).toEqual([
      expect.objectContaining({ date: "2026-12-15", label: "Method changed" }),
    ]);
  });
});

describe("global mover selection", () => {
  it("has no invented items before a seven-day baseline exists", () => {
    expect(moversPresentation([])).toEqual({
      items: [],
      emptyMessage: "Biggest movers appear once companies have 7 days of history.",
    });
  });
  it("shows at most five server-selected movers without changing their order or method flags", () => {
    const movers = Array.from({ length: 7 }, (_, index) => ({
      domain: `vendor${index}.example`,
      delta: 20 - index,
      methodChange: index === 1,
    }));
    const result = moversPresentation(movers);
    expect(result.items).toEqual(movers.slice(0, 5));
    expect(result.items).toHaveLength(5);
    expect(result.items[1]?.methodChange).toBe(true);
    expect(result.emptyMessage).toBeNull();
    expect(movers).toHaveLength(7);
  });
});

describe("stored methodology presentation", () => {
  it("keeps exact recorded impact values and truncates only after six", () => {
    expect(impactsLine([])).toBeNull();
    expect(impactsLine([{ domain: "github.com", before: 46, after: 37 }])).toBe(
      "Affected scores: github.com 46→37",
    );
    const impacts = Array.from({ length: 8 }, (_, index) => ({
      domain: `vendor${index}.example`,
      before: 46 + index,
      after: 37 + index,
    }));
    expect(impactsLine(impacts)).toBe(
      "Affected scores: vendor0.example 46→37, vendor1.example 47→38, vendor2.example 48→39, vendor3.example 49→40, vendor4.example 50→41, vendor5.example 51→42, +2 more",
    );
    expect(impactsLine(impacts.slice(0, 6))).not.toContain("more");
  });
  it("sorts updates newest first by actual time without changing the saved array", () => {
    const old = annotation("older", "2026-12-01T00:00:00Z");
    const latest = annotation("latest", "2026-12-05T01:00:00Z");
    const middle = annotation("middle", "2026-12-05T01:30:00+01:00");
    const input = [old, latest, middle];
    expect(newestAnnotations(input)).toEqual([latest, middle, old]);
    expect(input).toEqual([old, latest, middle]);
  });
});
