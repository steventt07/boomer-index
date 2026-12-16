import { describe, expect, it } from "vitest";
import { scoreReliability, scoreSecurity } from "@/lib/scoring";
import { parseStrictDay, strictDayToUtcMs } from "@/lib/strict-date";

const NOW = Date.parse("2026-12-16T12:00:00Z");

describe("parseStrictDay & strictDayToUtcMs", () => {
  it("parses valid calendar days into canonical YYYY-MM-DD", () => {
    expect(parseStrictDay("2026-05-14", NOW)).toBe("2026-05-14");
    expect(parseStrictDay("2026-05-14T18:30:00Z", NOW)).toBe("2026-05-14");
    expect(parseStrictDay("2026/5/4", NOW)).toBe("2026-05-04");
    expect(parseStrictDay("May 14, 2026", NOW)).toBe("2026-05-14");
    expect(parseStrictDay("14 May 2026", NOW)).toBe("2026-05-14");
    expect(parseStrictDay("Thu, 14 May 2026 12:00:00 GMT", NOW)).toBe("2026-05-14");
    expect(parseStrictDay("2026-12-16", NOW)).toBe("2026-12-16");
    expect(strictDayToUtcMs("2026-05-14")).toBe(Date.UTC(2026, 4, 14));
  });

  it("rejects placeholders, partial dates, impossible calendar dates, ranges, and future dates", () => {
    expect(parseStrictDay("2023-10-XX", NOW)).toBeNull();
    expect(parseStrictDay("2023-??-01", NOW)).toBeNull();
    expect(parseStrictDay("TBD", NOW)).toBeNull();
    expect(parseStrictDay("unknown", NOW)).toBeNull();
    expect(parseStrictDay("N/A", NOW)).toBeNull();
    expect(parseStrictDay("2023-10", NOW)).toBeNull();
    expect(parseStrictDay("2023", NOW)).toBeNull();
    expect(parseStrictDay("October 2023", NOW)).toBeNull();
    expect(parseStrictDay("2023-02-30", NOW)).toBeNull();
    expect(parseStrictDay("2024-04-31", NOW)).toBeNull();
    expect(parseStrictDay("2026-12-17", NOW)).toBeNull();
    expect(parseStrictDay("2027-01-01", NOW)).toBeNull();
    expect(parseStrictDay("2026-01-01 to 2026-01-05", NOW)).toBeNull();
    expect(parseStrictDay(null, NOW)).toBeNull();
    expect(strictDayToUtcMs("2023-10-XX")).toBeNull();
  });
});

describe("strict dates in security and reliability scoring", () => {
  it("renders 'date unknown' for placeholder breach dates without treating them as recent", () => {
    const m = scoreSecurity(
      {
        breaches: [
          {
            date: "2023-10-XX",
            summary: "Acme leaked customer records",
            source: "https://breachhistory.com/acme-2023",
          },
        ],
      },
      [],
      NOW,
      [],
      "Acme",
    );

    expect(m.signals[0]?.text).toBe(
      "Disclosed incident (date unknown): Acme leaked customer records",
    );
    expect(m.signals[0]?.text).not.toContain("2023-10-XX");
    // Undated incident uses medium 15-pt weight (not 22-pt recent weight) + 35 no-program = 50 rawScore
    expect(m.rawScore).toBe(50);
    expect(m.breachFloor).toBe(true);

    const recent = scoreSecurity(
      {
        breaches: [
          {
            date: "2026-10-01",
            summary: "Acme leaked customer records",
            source: "https://breachhistory.com/acme-2026",
          },
        ],
      },
      [],
      NOW,
      [],
      "Acme",
    );
    expect(recent.rawScore).toBe(57);
  });

  it("drops future/placeholder outage dates cleanly without inventing dates", () => {
    const m = scoreReliability(
      {
        reliability: {
          status_page_url: "https://status.acme.example/",
          notable_outages: [
            {
              date: "2024-??-01",
              summary: "Placeholder outage",
              source: "https://status.acme.example/incidents/1",
            },
          ],
        },
      },
      NOW,
      null,
      "Acme",
    );

    expect(m.signals).toHaveLength(1);
    expect(m.signals[0]?.text).toBe("Public status page");
    expect(m.score).toBe(15);
  });
});
