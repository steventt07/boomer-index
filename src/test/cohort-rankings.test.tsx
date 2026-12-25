import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { CohortRankings } from "@/components/cohort-rankings";
import type { CohortData } from "@/lib/cohorts";
import type { Fortune500Data } from "@/lib/fortune500";

afterEach(() => {
  cleanup();
});

const aiLabs: CohortData = {
  key: "ai-labs",
  title: "AI Labs",
  description: "Frontier labs and inference clouds.",
  coverage: { total: 3, scored: 2, incomplete: 0, queued: 1, failed: 0, pending: 0 },
  averageScore: 30,
  rows: [
    {
      rank: 1,
      company: "OpenAI",
      domain: "openai.com",
      meta: "Frontier",
      status: "scored",
      name: "OpenAI",
      logo: null,
      score: 40,
      scoredAt: "2026-12-06T00:00:00Z",
    },
    {
      rank: 2,
      company: "Anthropic",
      domain: "anthropic.com",
      meta: "Frontier",
      status: "scored",
      name: "Anthropic",
      logo: null,
      score: 20,
      scoredAt: "2026-12-06T00:00:00Z",
    },
    {
      rank: 3,
      company: "Mistral AI",
      domain: "mistral.ai",
      meta: "Frontier · Open-Weight",
      status: "queued",
      name: "Mistral AI",
      logo: null,
      score: null,
      scoredAt: null,
    },
  ],
};

const yc: CohortData = {
  key: "yc",
  title: "YC Companies",
  description: "YC alumni cohorts.",
  coverage: { total: 2, scored: 1, incomplete: 0, queued: 0, failed: 0, pending: 1 },
  averageScore: 14,
  rows: [
    {
      rank: 1,
      company: "Stripe",
      domain: "stripe.com",
      meta: "S09",
      status: "scored",
      name: "Stripe",
      logo: null,
      score: 14,
      scoredAt: "2026-12-06T00:00:00Z",
    },
    {
      rank: 36,
      company: "PostHog",
      domain: "posthog.com",
      meta: "W20",
      status: "pending",
      name: "PostHog",
      logo: null,
      score: null,
      scoredAt: null,
    },
  ],
};

const fortune500: Fortune500Data = {
  maxRank: 500,
  coverage: { total: 500, scored: 1, incomplete: 0, queued: 0, failed: 0, pending: 499 },
  rows: [
    {
      rank: 1,
      company: "Amazon",
      domain: "amazon.com",
      status: "scored",
      name: "Amazon",
      logo: null,
      score: 38,
      scoredAt: "2026-12-06T00:00:00Z",
    },
  ],
};

describe("CohortRankings", () => {
  it("switches tabs across AI Labs, YC Companies, and Fortune 500, filters by meta, and wires onSelect/onLookup", () => {
    const onSelect = vi.fn();
    const onLookup = vi.fn();

    render(
      <CohortRankings
        aiLabs={aiLabs}
        yc={yc}
        fortune500={fortune500}
        fortune500Summary={<div data-testid="f500-summary">Summary Card</div>}
        onSelect={onSelect}
        onLookup={onLookup}
        loading={false}
      />,
    );

    expect(screen.getByText("2 of 3 scored")).toBeInTheDocument();
    expect(screen.getByText("avg 30%")).toBeInTheDocument();
    const progressBar = screen.getByTestId("coverage-progress-bar");
    expect(progressBar).toHaveClass("bg-primary");
    expect(progressBar.getAttribute("style") ?? "").not.toContain("gradient-heat");

    fireEvent.click(screen.getByRole("button", { name: /Anthropic/i }));
    expect(onSelect).toHaveBeenCalledWith("anthropic.com");

    fireEvent.click(screen.getByRole("button", { name: /Mistral AI/i }));
    expect(onLookup).toHaveBeenCalledWith("mistral.ai");

    fireEvent.click(screen.getByRole("tab", { name: /YC Companies/i }));
    expect(screen.getByText("1 of 2 scored")).toBeInTheDocument();
    expect(screen.getByText("S09")).toBeInTheDocument();

    const ycFilterInput = screen.getByLabelText("Filter YC Companies");
    expect(ycFilterInput).toHaveClass("text-base", "sm:text-sm");
    fireEvent.change(ycFilterInput, { target: { value: "W20" } });
    fireEvent.click(screen.getByRole("button", { name: /PostHog/i }));
    expect(onLookup).toHaveBeenCalledWith("posthog.com");
    fireEvent.click(screen.getByRole("button", { name: "Clear filter" }));
    expect(ycFilterInput).toHaveValue("");

    fireEvent.click(screen.getByRole("tab", { name: /Fortune 500/i }));
    expect(screen.getByTestId("f500-summary")).toBeInTheDocument();
    expect(screen.getByText("avg 38%")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /Amazon/i }));
    expect(onSelect).toHaveBeenCalledWith("amazon.com");

    // Keyboard Arrow navigation across tabs
    const f500Tab = screen.getByRole("tab", { name: /Fortune 500/i });
    fireEvent.keyDown(f500Tab, { key: "ArrowRight" });
    expect(screen.getByRole("tab", { name: /AI Labs/i })).toHaveAttribute("aria-selected", "true");

    // Status filter switches cleanly to Unscored companies
    fireEvent.click(screen.getByRole("button", { name: "Unscored" }));
    fireEvent.click(screen.getByRole("button", { name: /Mistral AI/i }));
    expect(onLookup).toHaveBeenCalledWith("mistral.ai");

    // Switching back to Scored lets the band histogram filter rows and shows Export CSV
    fireEvent.click(screen.getByRole("button", { name: "Scored" }));
    expect(screen.getByRole("button", { name: "Export AI Labs CSV" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /Frontier \(0–20% cooked\)/i }));
    expect(screen.getByRole("button", { name: /Anthropic/i })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /OpenAI/i })).not.toBeInTheDocument();
  });
});
