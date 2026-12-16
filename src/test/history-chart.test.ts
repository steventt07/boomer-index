import { describe, expect, it } from "vitest";
import { changeBadge, historyChart, historyStartedDate } from "@/lib/history-chart";
import { reconcileLatestPoint, type Annotation, type HistoryPoint } from "@/lib/history";

const point = (date: string, score: number | null): HistoryPoint => ({
  date,
  score,
  methodVersion: "v3-csaf",
  restated: false,
});
const annotation = (key: string, effectiveAt: string): Annotation => ({
  key,
  effectiveAt,
  title: key,
  description: "",
  impacts: [],
});

describe("history chart", () => {
  it("draws one score as a centered dot without a line, on a fixed 0–100 scale", () => {
    const chart = historyChart([point("2026-12-05", 50)], []);
    expect(chart?.path).toBeNull();
    expect(chart?.dots).toEqual([expect.objectContaining({ x: 300, y: 60, score: 50 })]);
    expect(chart?.grid).toEqual([
      { score: 0, y: 112 },
      { score: 50, y: 60 },
      { score: 100, y: 8 },
    ]);
    expect(chart?.colorClass).toBe("text-muted-foreground");
    expect(historyStartedDate([point("2026-12-05", 50)])).toBe("2026-12-05");
  });
  it("uses elapsed time for x positions, skips null scores, and connects recorded scores only", () => {
    const chart = historyChart(
      [
        point("2026-12-01", 100),
        point("2026-12-02", 50),
        point("2026-12-03", null),
        point("2026-12-05", 0),
      ],
      [],
    );
    expect(chart?.path).toBe("M8,8 L154,60 L592,112");
    expect(chart?.dots).toHaveLength(3);
    expect(chart?.colorClass).toBe("text-fresh");
    expect(chart?.allDelta).toBe(-100);
    expect(chart?.ariaLabel).toContain("All change: -100 points, fresher.");
  });
  it("colors the line by overall direction, not just its last segment", () => {
    expect(
      historyChart([point("2026-12-01", 20), point("2026-12-02", 80), point("2026-12-05", 40)], [])
        ?.colorClass,
    ).toBe("text-cooked");
    expect(historyChart([point("2026-12-01", 20), point("2026-12-05", 20)], [])?.colorClass).toBe(
      "text-muted-foreground",
    );
    expect(historyChart([point("2026-12-01", null)], [])).toBeNull();
  });
  it("selects only markers within the scored UTC date range, including its endpoints", () => {
    const chart = historyChart(
      [point("2026-12-01", 40), point("2026-12-05", 50)],
      [
        annotation("before", "2026-11-30T23:59:59Z"),
        annotation("start", "2026-12-01T23:59:59Z"),
        annotation("middle", "2026-12-03T00:00:00Z"),
        annotation("end", "2026-12-05T23:30:00Z"),
        annotation("after", "2026-12-06T00:00:00Z"),
      ],
    );
    expect(
      chart?.markers.map((marker) => ({
        key: marker.annotation.key,
        x: marker.x,
        number: marker.number,
      })),
    ).toEqual([
      { key: "start", x: 8, number: 1 },
      { key: "middle", x: 300, number: 2 },
      { key: "end", x: 592, number: 3 },
    ]);
  });
  it("breaks line segments and marks restated points without connecting v9 to v10 even when stored restated=false", () => {
    const chart = historyChart(
      [
        { date: "2026-12-13", score: 82, methodVersion: "v9-ecosystem-signals", restated: false },
        { date: "2026-12-14", score: 80, methodVersion: "v9-ecosystem-signals", restated: false },
        { date: "2026-12-15", score: 22, methodVersion: "v10-incident-response", restated: false },
        { date: "2026-12-16", score: 20, methodVersion: "v10-incident-response", restated: false },
      ],
      [],
    )!;
    expect(chart.segments).toHaveLength(2);
    expect(chart.segments[0]?.dots).toHaveLength(2);
    expect(chart.segments[1]?.dots).toHaveLength(2);
    expect(chart.dots[2]?.restated).toBe(true);
    expect(chart.restatedBreaks).toEqual([
      expect.objectContaining({
        date: "2026-12-15",
        methodVersion: "v10-incident-response",
        label: "Method changed",
      }),
    ]);

    const singleEach = historyChart(
      [
        { date: "2026-12-14", score: 80, methodVersion: "v9-ecosystem-signals", restated: false },
        { date: "2026-12-15", score: 20, methodVersion: "v10-incident-response", restated: false },
      ],
      [],
    )!;
    expect(singleEach.segments).toHaveLength(2);
    expect(singleEach.path).toBeNull();
  });

  it("reconciles Okta's stale same-day v9 row to current v10.2 with a break and updated ariaLabel", () => {
    const reconciled = reconcileLatestPoint(
      [
        { date: "2026-12-12", score: 86, methodVersion: "v9-ecosystem-signals", restated: false },
        { date: "2026-12-13", score: 86, methodVersion: "v9-ecosystem-signals", restated: false },
        { date: "2026-12-14", score: 86, methodVersion: "v9-ecosystem-signals", restated: false },
        { date: "2026-12-15", score: 86, methodVersion: "v9-ecosystem-signals", restated: false },
        { date: "2026-12-16", score: 87, methodVersion: "v9-ecosystem-signals", restated: false },
      ],
      {
        score: 18,
        methodVersion: "v10.2-review-pending",
        researchedAt: "2026-12-16T17:36:00Z",
      },
    );
    const chart = historyChart(reconciled, [])!;
    expect(chart.latest.score).toBe(18);
    expect(chart.latest.date).toBe("2026-12-16");
    expect(chart.latest.restated).toBe(true);
    expect(chart.segments).toHaveLength(2);
    expect(chart.segments[0]?.dots).toHaveLength(4);
    expect(chart.segments[1]?.dots).toHaveLength(1);
    expect(chart.restatedBreaks).toEqual([
      expect.objectContaining({
        date: "2026-12-16",
        methodVersion: "v10.2-review-pending",
        label: "Method changed",
      }),
    ]);
    expect(chart.ariaLabel).toContain("Latest score 18 out of 100 on 2026-12-16.");
  });
});

describe("history started note", () => {
  it("shows the first recorded date for histories younger than seven days", () => {
    expect(historyStartedDate([point("2026-12-01", null), point("2026-12-07", 40)])).toBe(
      "2026-12-01",
    );
  });
  it("hides the note at seven or more days, regardless of number of points", () => {
    expect(historyStartedDate([point("2026-12-01", 40), point("2026-12-08", 40)])).toBeNull();
    expect(historyStartedDate([point("2026-12-01", 40), point("2026-12-09", 40)])).toBeNull();
    expect(historyStartedDate([])).toBeNull();
  });
});

describe("change badges", () => {
  it("uses a muted em dash when no baseline exists", () => {
    expect(changeBadge(null)).toEqual({
      text: "—",
      colorClass: "text-muted-foreground",
      title: "Not enough history yet",
    });
  });
  it("maps positive changes to red, negative to green, and zero to muted", () => {
    expect(changeBadge(4)).toEqual({
      text: "▲ +4",
      colorClass: "text-cooked",
      title: "4 points more cooked",
    });
    expect(changeBadge(-4)).toEqual({
      text: "▼ -4",
      colorClass: "text-fresh",
      title: "4 points fresher",
    });
    expect(changeBadge(0)).toEqual({
      text: "0",
      colorClass: "text-muted-foreground",
      title: "No score change",
    });
  });
});
