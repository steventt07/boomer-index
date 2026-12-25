import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { DailyHacksBanner } from "@/components/daily-hacks-banner";
import { HistoryLineChart } from "@/components/history-chart";
import { ShareModal } from "@/components/share-modal";
import { UnifiedLeaderboard } from "@/components/unified-leaderboard";
import { companyCohortBadges } from "@/lib/company-badges";
import type { PublicFeedRow } from "@/lib/feeds";
import { historyChart } from "@/lib/history-chart";
import { ALL_INDUSTRIES } from "@/lib/industry-stats";
import type { LeaderboardData } from "@/lib/leaderboard";
import { clearRecentSearches, readRecentSearches, recordRecentSearch } from "@/lib/recent-searches";
import type { BoomerResult } from "@/lib/scoring";

afterEach(() => {
  cleanup();
  clearRecentSearches();
  vi.restoreAllMocks();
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

describe("mobile ergonomics", () => {
  it("supports touch/pointer scrubbing on HistoryLineChart", () => {
    const chart = historyChart(
      [
        { date: "2026-12-01", score: 42, methodVersion: "v7-subprocessor-hacks", restated: false },
        { date: "2026-12-08", score: 25, methodVersion: "v7-subprocessor-hacks", restated: false },
      ],
      [],
    )!;
    render(<HistoryLineChart chart={chart} ariaLabel="Score history chart" />);

    const svg = screen.getByRole("img", { name: "Score history chart" });
    vi.spyOn(svg, "getBoundingClientRect").mockReturnValue({
      left: 0,
      top: 0,
      right: 300,
      bottom: 120,
      width: 300,
      height: 120,
      x: 0,
      y: 0,
      toJSON: () => ({}),
    });

    const downEvent = Object.assign(new MouseEvent("pointerdown", { bubbles: true, clientX: 5 }), {
      pointerType: "touch",
    });
    fireEvent(svg, downEvent);
    expect(screen.getByText(/Dec 1, 2026 · 42/)).toBeInTheDocument();

    const moveEvent = Object.assign(
      new MouseEvent("pointermove", { bubbles: true, clientX: 295 }),
      { pointerType: "touch" },
    );
    fireEvent(svg, moveEvent);
    expect(screen.getByText(/Dec 8, 2026 · 25/)).toBeInTheDocument();
  });

  it("renders separate line segments and Method changed markers for restated points", () => {
    const chart = historyChart(
      [
        { date: "2026-12-13", score: 82, methodVersion: "v9-ecosystem-signals", restated: false },
        { date: "2026-12-14", score: 80, methodVersion: "v9-ecosystem-signals", restated: false },
        { date: "2026-12-15", score: 22, methodVersion: "v10-incident-response", restated: false },
        { date: "2026-12-16", score: 20, methodVersion: "v10-incident-response", restated: false },
      ],
      [],
    )!;
    const { container } = render(
      <HistoryLineChart chart={chart} ariaLabel="Restated score history chart" />,
    );
    expect(screen.getByText("Method changed")).toBeInTheDocument();
    expect(container.querySelectorAll('path[fill="none"]')).toHaveLength(2);
  });

  it("shows native Share via device action in ShareModal only when navigator.share is available", async () => {
    const sampleResult: BoomerResult = {
      company: { name: "Acme Cloud", domain: "acme.test", logo: null },
      industry: "Tech/Cloud",
      score: 26,
      incomplete: false,
      methodVersion: "v7-subprocessor-hacks",
      researchedAt: "2026-12-08T12:00:00Z",
      cached: true,
      missingMetrics: [],
      metrics: [
        {
          key: "security",
          name: "Security posture",
          baseWeight: 40,
          usedWeight: 40,
          score: 18,
          noData: false,
          explanation: "Clean.",
          signals: [],
        },
        {
          key: "hygiene",
          name: "Email & web hygiene",
          baseWeight: 15,
          usedWeight: 15,
          score: 10,
          noData: false,
          explanation: "Clean.",
          signals: [],
        },
        {
          key: "agentic",
          name: "Agentic readiness",
          baseWeight: 10,
          usedWeight: 10,
          score: 30,
          noData: false,
          explanation: "OpenAPI.",
          signals: [],
        },
      ],
    };
    const originalShare = navigator.share;

    try {
      Object.defineProperty(navigator, "share", {
        configurable: true,
        writable: true,
        value: undefined,
      });
      render(<ShareModal result={sampleResult} open={true} onOpenChange={vi.fn()} />);
      expect(screen.queryByRole("button", { name: /Share via device/i })).not.toBeInTheDocument();
      cleanup();

      const shareMock = vi.fn(async () => undefined);
      Object.defineProperty(navigator, "share", {
        configurable: true,
        writable: true,
        value: shareMock,
      });
      render(<ShareModal result={sampleResult} open={true} onOpenChange={vi.fn()} />);

      const nativeBtn = await waitFor(() =>
        screen.getByRole("button", { name: /Share via device/i }),
      );
      fireEvent.click(nativeBtn);
      await waitFor(() => {
        expect(shareMock).toHaveBeenCalledWith(
          expect.objectContaining({
            title: "Acme Cloud on the Boomer Index",
            text: "Acme Cloud's tech is 26 raw points (Earlier method) on the Boomer Index. Lower is better. Public facts, with sources: boomerindex.com/c/acme.test",
            url: expect.stringContaining("/c/acme.test"),
          }),
        );
      });
    } finally {
      Object.defineProperty(navigator, "share", {
        configurable: true,
        writable: true,
        value: originalShare,
      });
    }
  });
});
