import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ScoreHistory } from "@/components/score-history";
import type { Annotation, HistoryPoint } from "@/lib/history";

type CompanyHistoryPayload = {
  points: HistoryPoint[];
  annotations: Annotation[];
};

const mocks = vi.hoisted(() => ({
  getCompanyHistory: vi.fn<(arg: { data: { domain: string } }) => Promise<CompanyHistoryPayload>>(),
}));

vi.mock("@tanstack/react-start", () => ({
  useServerFn: (fn: unknown) => fn,
}));

vi.mock("@/lib/history.functions", () => ({
  getCompanyHistory: mocks.getCompanyHistory,
}));

function makeQueryClient() {
  return new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
}

beforeEach(() => {
  vi.clearAllMocks();
});

afterEach(() => {
  cleanup();
});

describe("ScoreHistory", () => {
  it("refetches on rescore via query key and reconciles stale same-day server history with the current card", async () => {
    const staleOktaPoints: HistoryPoint[] = [
      { date: "2026-12-12", score: 86, methodVersion: "v9-ecosystem-signals", restated: false },
      { date: "2026-12-13", score: 86, methodVersion: "v9-ecosystem-signals", restated: false },
      { date: "2026-12-14", score: 86, methodVersion: "v9-ecosystem-signals", restated: false },
      { date: "2026-12-15", score: 86, methodVersion: "v9-ecosystem-signals", restated: false },
      { date: "2026-12-16", score: 87, methodVersion: "v9-ecosystem-signals", restated: false },
    ];
    mocks.getCompanyHistory.mockResolvedValue({
      points: staleOktaPoints,
      annotations: [],
    });

    const queryClient = makeQueryClient();
    const { rerender } = render(
      <QueryClientProvider client={queryClient}>
        <ScoreHistory
          domain="okta.com"
          score={87}
          methodVersion="v9-ecosystem-signals"
          researchedAt="2026-12-16T10:00:00Z"
        />
      </QueryClientProvider>,
    );

    const beforeChart = await screen.findByRole("img");
    expect(beforeChart).toHaveAttribute(
      "aria-label",
      expect.stringContaining("Latest score 87 out of 100 on 2026-12-16."),
    );
    expect(screen.getAllByText("▲ +1").length).toBeGreaterThanOrEqual(2);

    // Rerender after refresh rescore while background history write has not yet landed.
    rerender(
      <QueryClientProvider client={queryClient}>
        <ScoreHistory
          domain="okta.com"
          score={18}
          methodVersion="v10.2-review-pending"
          researchedAt="2026-12-16T17:36:00Z"
        />
      </QueryClientProvider>,
    );

    await waitFor(() => {
      expect(mocks.getCompanyHistory).toHaveBeenCalledTimes(2);
    });

    const afterChart = await screen.findByRole("img");
    expect(afterChart).toHaveAttribute(
      "aria-label",
      expect.stringContaining("Latest score 18 out of 100 on 2026-12-16."),
    );
    expect(screen.getAllByText("▼ -68").length).toBeGreaterThanOrEqual(2);
    expect(screen.getByText("Method changed")).toBeInTheDocument();
  });

  it("leaves stored history unchanged when current score is null or incomplete", async () => {
    mocks.getCompanyHistory.mockResolvedValueOnce({
      points: [
        { date: "2026-12-13", score: 86, methodVersion: "v9-ecosystem-signals", restated: false },
        { date: "2026-12-14", score: 86, methodVersion: "v9-ecosystem-signals", restated: false },
        { date: "2026-12-15", score: 86, methodVersion: "v9-ecosystem-signals", restated: false },
      ],
      annotations: [],
    });

    const queryClient = makeQueryClient();
    render(
      <QueryClientProvider client={queryClient}>
        <ScoreHistory
          domain="okta.com"
          score={null}
          methodVersion="v10.2-review-pending"
          researchedAt="2026-12-16T17:36:00Z"
        />
      </QueryClientProvider>,
    );

    const chart = await screen.findByRole("img");
    expect(chart).toHaveAttribute(
      "aria-label",
      expect.stringContaining("Latest score 86 out of 100 on 2026-12-15."),
    );
  });
});
