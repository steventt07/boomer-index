import { describe, expect, it } from "vitest";
import { sortByScore, sortRecent, toLeaderboardRow, type LeaderboardRow, type StoredLeaderboardRow } from "@/lib/leaderboard";

const stored = (overrides: Partial<StoredLeaderboardRow> = {}): StoredLeaderboardRow => ({
  domain: "example.com",
  name: "Example",
  logo: null,
  score: 25,
  incomplete: false,
  scored_at: "2026-12-03T12:00:00.000Z",
  ...overrides,
});

const row = (score: number | null, scoredAt: string, domain: string): LeaderboardRow => ({
  name: domain,
  domain,
  logo: null,
  score,
  incomplete: score === null,
  scoredAt,
});

describe("leaderboard rules", () => {
  it("keeps a complete numeric score, including zero", () => {
    expect(toLeaderboardRow(stored({ score: 0, incomplete: false }))).toMatchObject({ score: 0, incomplete: false });
  });

  it("never exposes a numeric score for an incomplete result", () => {
    expect(toLeaderboardRow(stored({ score: 42, incomplete: true }))).toMatchObject({ score: null, incomplete: true });
  });

  it("orders least cooked lowest first, breaking ties by most recent", () => {
    const rows = [row(20, "2026-12-01T00:00:00.000Z", "old.com"), row(10, "2026-12-01T00:00:00.000Z", "ten.com"), row(20, "2026-12-03T00:00:00.000Z", "new.com")];
    expect(sortByScore(rows, "asc").map((r) => r.domain)).toEqual(["ten.com", "new.com", "old.com"]);
  });

  it("orders most cooked highest first, breaking ties by most recent", () => {
    const rows = [row(80, "2026-12-01T00:00:00.000Z", "old.com"), row(20, "2026-12-03T00:00:00.000Z", "twenty.com"), row(80, "2026-12-03T00:00:00.000Z", "new.com")];
    expect(sortByScore(rows, "desc").map((r) => r.domain)).toEqual(["new.com", "old.com", "twenty.com"]);
  });

  it("keeps incomplete results in recent and orders newest first", () => {
    const rows = [row(null, "2026-12-03T00:00:00.000Z", "incomplete.com"), row(30, "2026-12-01T00:00:00.000Z", "complete.com")];
    expect(sortRecent(rows).map((r) => r.domain)).toEqual(["incomplete.com", "complete.com"]);
    expect(sortRecent(rows)[0]).toMatchObject({ score: null, incomplete: true });
  });
});
