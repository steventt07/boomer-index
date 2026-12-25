import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DeepResearchSection } from "@/components/deep-research-section";
import { DeepScanModal } from "@/components/deep-scan-modal";
import type { BoomerResult } from "@/lib/scoring";

const mocks = vi.hoisted(() => ({
  sendFeedback: vi.fn(async () => ({ ok: true })),
  getSubprocessors: vi.fn(async () => ({
    status: "found" as const,
    sourceUrl: "https://acme.test/subprocessors",
    fetchedAt: "2026-12-08T00:00:00Z",
    summary:
      "Relies on 3 sub-processors; 1 had breaches in the last 24 months; +14 Security posture pts",
    usedByCount: 2,
    totalPenaltyPoints: 14,
    vendors: [
      {
        name: "Okta",
        purpose: "Identity",
        linked: { domain: "okta.com", name: "Okta", score: 88, incomplete: false },
        recentBreach: true,
        kev: false,
        hackSeverity: "critical" as const,
        hackSeverityReason: "SEC 8-K material breach",
        hackPoints: 14,
        hackDate: "2026-11-15",
        hackSourceUrl: "https://www.sec.gov/Archives/edgar/data/1/8k.htm",
      },
    ],
  })),
}));

vi.mock("@tanstack/react-start", () => ({
  useServerFn: (fn: unknown) => fn,
}));

vi.mock("@/lib/feedback.functions", () => ({
  sendFeedback: mocks.sendFeedback,
}));

vi.mock("@/lib/subprocessors.functions", () => ({
  getSubprocessors: mocks.getSubprocessors,
}));

const sampleResult: BoomerResult = {
  company: { name: "Acme Cloud", domain: "acme.test", logo: null },
  industry: "Tech/Cloud",
  score: 48,
  incomplete: false,
  methodVersion: "v7-subprocessor-hacks",
  researchedAt: "2026-12-08T12:00:00Z",
  cached: true,
  missingMetrics: [],
  metrics: [
    {
      key: "security",
      name: "Security posture",
      baseWeight: 45,
      usedWeight: 45,
      score: 49,
      noData: false,
      explanation: "",
      breakdown: [
        { label: "Incident history", points: 0, maxPoints: 65, summary: "0 incidents" },
        { label: "Disclosure & bounty", points: 13, maxPoints: 13, summary: "None verified" },
        { label: "Certifications & audits", points: 14, maxPoints: 14, summary: "None found" },
        { label: "Trust transparency", points: 8, maxPoints: 8, summary: "No public trust page" },
        {
          label: "Sub-processor hacks",
          points: 14,
          maxPoints: 25,
          summary: "1 breached vendor (Okta: critical)",
        },
      ],
      signals: [
        {
          text: "Sub-processor hack (critical, +14 pts): Okta (2026-11-15) — SEC 8-K",
          sourceUrl: "https://www.sec.gov/Archives/edgar/data/1/8k.htm",
        },
      ],
    },
    {
      key: "vulnerabilities",
      name: "Vulnerabilities fixed",
      baseWeight: 15,
      usedWeight: 15,
      score: 10,
      noData: false,
      explanation: "",
      signals: [],
    },
    {
      key: "deployment",
      name: "Time to deployment",
      baseWeight: 15,
      usedWeight: 15,
      score: 20,
      noData: false,
      explanation: "",
      signals: [],
    },
    {
      key: "reliability",
      name: "Reliability",
      baseWeight: 15,
      usedWeight: 15,
      score: 30,
      noData: false,
      explanation: "",
      signals: [],
    },
    {
      key: "agentic",
      name: "Agentic readiness",
      baseWeight: 10,
      usedWeight: 10,
      score: 65,
      noData: false,
      explanation: "",
      signals: [{ text: "Public API: found", sourceUrl: "https://acme.test/developers" }],
    },
  ],
};

function withQuery(ui: React.ReactElement) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={qc}>{ui}</QueryClientProvider>);
}

beforeEach(() => {
  vi.clearAllMocks();
});

afterEach(() => {
  vi.unstubAllGlobals();
  cleanup();
});

describe("DeepResearchSection (Spreadjam pricing & Work Credits)", () => {
  it("updates monthly price dynamically across presets, slider, and cadence toggles and submits reservation", async () => {
    const network = vi.fn();
    vi.stubGlobal("fetch", network);
    const onPreview = vi.fn();
    withQuery(
      <DeepResearchSection
        activeCompanyName="Acme Cloud"
        activeDomain="acme.test"
        onPreviewDossier={onPreview}
      />,
    );

    const liveQuote = screen.getByTestId("live-plan-quote");
    expect(within(liveQuote).getByText("$149")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /Starter Monitor/i }));
    expect(within(liveQuote).getByText("$49")).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText(/Monitored companies/i), { target: { value: "50" } });
    fireEvent.click(screen.getByRole("button", { name: /Daily tracking/i }));
    expect(within(liveQuote).getByText("$349")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /Preview Acme Cloud Dossier/i }));
    expect(onPreview).toHaveBeenCalledWith("acme.test");
    expect(mocks.sendFeedback).not.toHaveBeenCalled();
    expect(network).not.toHaveBeenCalled();
    expect(screen.getByText(/Pricing preview · reservations only/)).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /Reserve monitoring for 50 companies/i }));
    fireEvent.change(screen.getByLabelText(/Work email/i), { target: { value: "sec@acme.test" } });
    fireEvent.click(screen.getByRole("button", { name: /Reserve & Notify Me/i }));

    await waitFor(() => {
      expect(mocks.sendFeedback).toHaveBeenCalledWith({
        data: expect.objectContaining({
          email: "sec@acme.test",
          message: expect.stringContaining("[Deep Research Plan]"),
        }),
      });
    });
    expect(
      await screen.findByText(/monitoring plan & credit reservation has been logged/i),
    ).toBeInTheDocument();
  });
});

describe("DeepScanModal", () => {
  it("runs Fix Playbook simulation, hides pricing in default foundation mode, and submits Early Access request", async () => {
    const printSpy = vi.spyOn(window, "print").mockImplementation(() => undefined);
    withQuery(
      <DeepScanModal
        result={sampleResult}
        open={true}
        onOpenChange={vi.fn()}
        monetizationEnabled={false}
      />,
    );

    expect(await screen.findByText(/Acme Cloud \(acme\.test\)/)).toBeInTheDocument();
    expect(screen.getByText("Ultra Deep Scans · Early Access")).toBeInTheDocument();
    expect(screen.queryByText(/\$39/)).not.toBeInTheDocument();
    expect(screen.queryByText(/Lovable/i)).not.toBeInTheDocument();

    // Wait for subprocessor blast radius query to populate
    await waitFor(() =>
      expect(mocks.getSubprocessors).toHaveBeenCalledWith({ data: { domain: "acme.test" } }),
    );

    // Unchecking the Trust Center fix adjusts the simulated score upward from full-fix minimum
    const trustCheckbox = screen.getByRole("checkbox", {
      name: /Launch a public Trust \/ Security Center/i,
    });
    expect(trustCheckbox).toHaveAttribute("aria-checked", "true");
    fireEvent.click(trustCheckbox);
    expect(trustCheckbox).toHaveAttribute("aria-checked", "false");

    fireEvent.click(screen.getByRole("tab", { name: /Sub-processor Blast Radius/i }));
    expect(await screen.findByText(/Okta — critical/i)).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /Print \/ PDF/i }));
    expect(printSpy).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole("button", { name: /Join Early Access/i }));
    expect(screen.getByText(/We save your email and company domain/)).toHaveTextContent("30 days");
    fireEvent.change(screen.getByLabelText(/Work email for Deep Research early access/i), {
      target: { value: "ciso@acme.test" },
    });
    fireEvent.click(screen.getByRole("button", { name: /Submit Request/i }));
    await waitFor(() => {
      expect(mocks.sendFeedback).toHaveBeenCalledWith({
        data: expect.objectContaining({
          email: "ciso@acme.test",
          message: expect.stringContaining("[Deep Research Request]"),
        }),
      });
    });

    printSpy.mockRestore();
  });

  it("displays Work Credit pricing without internal copy when monetization is enabled", async () => {
    withQuery(
      <DeepScanModal
        result={sampleResult}
        open={true}
        onOpenChange={vi.fn()}
        monetizationEnabled={true}
      />,
    );

    expect(
      await screen.findByText(/100 Work Credits \(proposed \$39 per scan\)/),
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Request Ultra access/i })).toBeInTheDocument();
    expect(screen.queryByText(/Lovable/i)).not.toBeInTheDocument();
  });
});
