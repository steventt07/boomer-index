import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SubprocessorsCard } from "@/components/subprocessors-card";
import type { PublicSubprocessors } from "@/lib/subprocessors.server";

const mocks = vi.hoisted(() => ({
  getSubprocessors: vi.fn<(arg: { data: { domain: string } }) => Promise<PublicSubprocessors>>(),
}));

vi.mock("@tanstack/react-start", () => ({
  useServerFn: (fn: unknown) => fn,
}));

vi.mock("@/lib/subprocessors.functions", () => ({
  getSubprocessors: mocks.getSubprocessors,
}));

function renderCard(domain = "client.example", onSelect = vi.fn(), loading = false) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={queryClient}>
      <SubprocessorsCard domain={domain} onSelect={onSelect} loading={loading} />
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  vi.clearAllMocks();
});

afterEach(() => {
  cleanup();
});

describe("SubprocessorsCard", () => {
  it("renders found context, triggers onSelect for linked vendors, and collapses lists over 12", async () => {
    const onSelect = vi.fn();
    const vendors: PublicSubprocessors["vendors"] = [
      {
        name: "Stripe",
        purpose: "Payments",
        location: "US",
        linked: { domain: "stripe.com", name: "Stripe", score: 25, incomplete: false },
        recentBreach: false,
        kev: false,
      },
      {
        name: "Okta",
        purpose: "Identity",
        linked: {
          domain: "okta.com",
          name: "Okta",
          logo: "https://media.brand.dev/okta.png",
          score: null,
          incomplete: true,
        },
        recentBreach: true,
        kev: true,
        hackSeverity: "critical",
        hackSeverityReason: "SEC 8-K material breach",
        hackPoints: 14,
      },
      ...Array.from({ length: 12 }, (_, i) => ({
        name: i === 1 ? "Drata, Inc." : `Vendor ${String(i + 1).padStart(2, "0")}`,
        purpose: i === 11 ? "Analytics" : "Support",
        linked: null,
        recentBreach: false,
        kev: false,
      })),
    ];
    mocks.getSubprocessors.mockResolvedValue({
      status: "found",
      sourceUrl: "https://www.client.example/subprocessors",
      fetchedAt: "2026-12-05T12:00:00Z",
      summary:
        "Relies on 14 sub-processors; 1 had breaches in the last 24 months; +14 Security posture pts",
      usedByCount: 4,
      totalPenaltyPoints: 14,
      vendors,
    });

    renderCard("client.example", onSelect);

    expect(await screen.findByText("14 supplier risk pts")).toBeInTheDocument();
    expect(screen.getByText("Critical hack · +14 pts")).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: /Okta, incomplete/ }).querySelector("img"),
    ).toHaveAttribute("src", "https://media.brand.dev/okta.png");
    expect(screen.getByText("Vendor 01").closest("li")?.querySelector("img")).toBeNull();
    const drata = screen.getByText("Drata, Inc.").closest("li");
    expect(drata?.querySelector("img")).toHaveAttribute("src", "/company-icons/drata.com.png");
    expect(drata?.querySelector("button,a")).toBeNull();
    expect(
      screen.getByText("Listed as a sub-processor by 4 companies scored here."),
    ).toBeInTheDocument();
    expect(
      screen.getByText(
        "Relies on 14 sub-processors; 1 had breaches in the last 24 months; +14 Security posture pts",
      ),
    ).toBeInTheDocument();

    const sourceLink = screen.getByRole("link", { name: /client\.example/i });
    expect(sourceLink).toHaveAttribute("href", "https://www.client.example/subprocessors");
    expect(sourceLink).toHaveAttribute("target", "_blank");

    expect(screen.getByText("Recent breach (24m)")).toBeInTheDocument();
    expect(screen.getByText("CISA KEV (90d)")).toBeInTheDocument();
    expect(screen.getByText("Incomplete")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /Stripe, 25% cooked, level Plugged In/i }));
    expect(onSelect).toHaveBeenCalledWith("stripe.com");

    expect(screen.queryByText("Vendor 11")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Show all 14 sub-processors" }));
    expect(screen.getByText("Vendor 12")).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText("Filter sub-processors"), {
      target: { value: "Analytics" },
    });
    expect(screen.getByText("Vendor 12")).toBeInTheDocument();
    expect(screen.queryByText("Stripe")).not.toBeInTheDocument();
  });

  it("renders neutral copy for not_found and pending states", async () => {
    mocks.getSubprocessors.mockResolvedValueOnce({
      status: "not_found",
      sourceUrl: null,
      fetchedAt: "2026-12-05T00:00:00Z",
      summary: null,
      usedByCount: 1,
      vendors: [],
    });
    renderCard("none.example");
    expect(await screen.findByText(/No public sub-processor list found\./)).toBeInTheDocument();
    expect(screen.getByText("Dec 5, 2026")).toBeInTheDocument();
    expect(
      screen.getByText("Listed as a sub-processor by 1 company scored here."),
    ).toBeInTheDocument();

    cleanup();
    mocks.getSubprocessors.mockResolvedValueOnce({
      status: "pending",
      sourceUrl: null,
      fetchedAt: null,
      summary: null,
      usedByCount: 0,
      vendors: [],
    });
    renderCard("pending.example");
    expect(
      await screen.findByText("Sub-processor list hasn't been checked yet."),
    ).toBeInTheDocument();
    expect(screen.getByText("Missing list · +0 pts")).toBeInTheDocument();
  });

  it("renders neutral fallback without leaking error details when read rejects", async () => {
    mocks.getSubprocessors.mockRejectedValueOnce(new Error("PRIVATE_ERROR_SECRET"));
    const { container } = renderCard("broken.example");
    expect(
      await screen.findByText("Sub-processor context isn't available right now."),
    ).toBeInTheDocument();
    expect(container.textContent).not.toContain("PRIVATE_ERROR_SECRET");
  });

  it("drops unnamed generic placeholder vendors from the displayed list and handles empty-after-filter cleanly", async () => {
    mocks.getSubprocessors.mockResolvedValueOnce({
      status: "found",
      sourceUrl: "https://acme.example/subprocessors",
      fetchedAt: "2026-12-05T00:00:00Z",
      summary: null,
      usedByCount: 0,
      vendors: [
        { name: "AI Service Provider", linked: null, recentBreach: false, kev: false },
        { name: "Third party", linked: null, recentBreach: false, kev: false },
        { name: "Cloudflare", linked: null, recentBreach: false, kev: false },
      ],
    });
    renderCard("acme.example");
    expect(await screen.findByText("Cloudflare")).toBeInTheDocument();
    expect(screen.queryByText("AI Service Provider")).not.toBeInTheDocument();
    expect(screen.queryByText("Third party")).not.toBeInTheDocument();

    cleanup();
    mocks.getSubprocessors.mockResolvedValueOnce({
      status: "found",
      sourceUrl: "https://onlyplaceholders.example/subprocessors",
      fetchedAt: "2026-12-05T00:00:00Z",
      summary: null,
      usedByCount: 0,
      vendors: [
        { name: "AI Service Provider", linked: null, recentBreach: false, kev: false },
        { name: "TBD", linked: null, recentBreach: false, kev: false },
      ],
    });
    renderCard("onlyplaceholders.example");
    expect(await screen.findByText("No named sub-processors listed.")).toBeInTheDocument();
  });
});
