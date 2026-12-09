import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { DailyHacksBanner } from "@/components/daily-hacks-banner";
import { UnifiedLeaderboard } from "@/components/unified-leaderboard";
import { companyCohortBadges } from "@/lib/company-badges";
import type { PublicFeedRow } from "@/lib/feeds";
import { ALL_INDUSTRIES } from "@/lib/industry-stats";
import type { LeaderboardData } from "@/lib/leaderboard";
import { clearRecentSearches, readRecentSearches, recordRecentSearch } from "@/lib/recent-searches";

afterEach(() => {
  cleanup();
  clearRecentSearches();
});

describe("companyCohortBadges", () => {
  it("resolves AI Labs, YC, Fortune 500, and multi-cohort overlaps while returning empty for unlisted domains", () => {
    const scale = companyCohortBadges("www.scale.com");
    expect(scale.map((b) => b.cohort)).toEqual(["AI Labs", "YC"]);
    expect(scale[0]?.label).toMatch(/^AI Labs #\d+/);
    expect(scale[1]?.label).toMatch(/^YC #\d+/);

    const msft = companyCohortBadges("microsoft.com");
    expect(msft).toEqual([{ cohort: "Fortune 500", label: "Fortune 500 #11" }]);

    expect(companyCohortBadges("unlisted-example.test")).toEqual([]);
  });
});

describe("recent-searches persistence", () => {
  it("deduplicates, promotes most recent to front, caps at 5, and clears cleanly", () => {
    for (let i = 1; i <= 6; i += 1) {
      recordRecentSearch({
        domain: `c${i}.test`,
        name: `Company ${i}`,
        score: i * 10,
        incomplete: false,
      });
    }
    let list = readRecentSearches();
    expect(list).toHaveLength(5);
    expect(list.map((r) => r.domain)).toEqual([
      "c6.test",
      "c5.test",
      "c4.test",
      "c3.test",
      "c2.test",
    ]);

    // Recording an existing domain promotes it back to index 0 with updated score
    recordRecentSearch({
      domain: "c2.test",
      name: "Company 2",
      score: 88,
      incomplete: false,
    });
    list = readRecentSearches();
    expect(list[0]).toEqual({ domain: "c2.test", name: "Company 2", score: 88, incomplete: false });
    expect(list).toHaveLength(5);

    clearRecentSearches();
    expect(readRecentSearches()).toEqual([]);
  });
});

describe("DailyHacksBanner", () => {
  const hackItems: PublicFeedRow[] = [
    {
      companyName: "DoorDash",
      domain: "doordash.com",
      logo: null,
      headline: "Verified data breach",
      cveId: null,
      date: "2026-12-08",
      sourceUrl: "https://haveibeenpwned.com/PwnedWebsites#DoorDash2026",
      moreCount: 0,
      score: 91,
      industry: "Consumer",
      kind: "hack",
      sourceLabel: "HIBP Verified",
    },
    {
      companyName: "Amgen",
      domain: "amgen.com",
      logo: null,
      headline: "SEC 8-K disclosure",
      cveId: null,
      date: "2026-12-07",
      sourceUrl: "https://www.sec.gov/1",
      moreCount: 0,
      score: null,
      industry: "Healthcare",
      kind: "hack",
      sourceLabel: "SEC 8-K",
    },
  ];

  it("hides when only CVE items or no items exist, and routes scored/unscored hack chips properly", () => {
    const cveOnly: PublicFeedRow = {
      ...hackItems[0]!,
      cveId: "CVE-2026-9999",
      kind: "cve",
      sourceLabel: "CISA KEV",
    };
    const { container } = render(
      <DailyHacksBanner
        items={[cveOnly]}
        hacksLast7d={0}
        onSelect={vi.fn()}
        onLookup={vi.fn()}
        loading={false}
      />,
    );
    expect(container.firstChild).toBeNull();
    cleanup();

    const onSelect = vi.fn();
    const onLookup = vi.fn();
    render(
      <DailyHacksBanner
        items={hackItems}
        hacksLast7d={2}
        onSelect={onSelect}
        onLookup={onLookup}
        loading={false}
      />,
    );
    expect(screen.getByText("Daily Hacks Radar")).toBeInTheDocument();
    expect(screen.getByText("2 in 7d")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /View radar/i })).toHaveAttribute("href", "#feed");

    fireEvent.click(screen.getByRole("button", { name: /DoorDash/i }));
    expect(onSelect).toHaveBeenCalledWith("doordash.com");

    fireEvent.click(screen.getByRole("button", { name: /Amgen/i }));
    expect(onLookup).toHaveBeenCalledWith("amgen.com");
  });
});

describe("UnifiedLeaderboard", () => {
  const board: LeaderboardData = {
    leastCooked: [
      {
        domain: "anthropic.com",
        name: "Anthropic",
        logo: null,
        score: 12,
        incomplete: false,
        scoredAt: "2026-12-08T10:00:00Z",
        industry: "AI",
      },
    ],
    mostCooked: [
      {
        domain: "breached.test",
        name: "Breached Corp",
        logo: null,
        score: 94,
        incomplete: false,
        scoredAt: "2026-12-08T10:00:00Z",
        industry: "Tech",
      },
    ],
    recent: [],
    industryAverages: [{ industry: "AI", average: 12, count: 1 }],
    industries: [ALL_INDUSTRIES, "AI", "Tech"],
  };

  it("supports WAI-ARIA keyboard tab navigation, layout switching, and row selection", () => {
    const onSelect = vi.fn();
    render(
      <UnifiedLeaderboard
        board={board}
        industry={ALL_INDUSTRIES}
        pending={false}
        filtered={false}
        onIndustryChange={vi.fn()}
        onSelect={onSelect}
        loading={false}
      />,
    );

    const freshestTab = screen.getByRole("tab", { name: "Freshest" });
    fireEvent.keyDown(freshestTab, { key: "ArrowRight" });
    expect(screen.getByRole("button", { name: /Breached Corp/i })).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "List view" }));
    fireEvent.click(screen.getByRole("button", { name: /Breached Corp/i }));
    expect(onSelect).toHaveBeenCalledWith("breached.test");
  });
});
