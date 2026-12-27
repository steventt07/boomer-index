import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { CompareMetricsGrid } from "@/components/compare-breakdown";
import { buildMarkdownSummary } from "@/lib/share-card";
import { LookupProgress } from "@/components/lookup-progress";
import { ResultView } from "@/components/result-view";
import {
  CURRENT_METHOD_ANNOTATION,
  CURRENT_METHOD_SHORT,
  CURRENT_METHOD_VERSION,
} from "@/lib/history";
import type { BoomerResult } from "@/lib/scoring";
const TOOL_TIERS_NO_DATA_NOTE = "No data. Historical tool tier report.";

vi.mock("@/components/score-history", () => ({
  ScoreHistory: ({
    domain,
    score,
    methodVersion,
    researchedAt,
  }: {
    domain: string;
    score?: number | null;
    methodVersion?: string | null;
    researchedAt?: string | null;
  }) => (
    <div
      data-testid="score-history"
      data-score={score === null || score === undefined ? "" : String(score)}
      data-method={methodVersion ?? ""}
      data-researched-at={researchedAt ?? ""}
    >
      history:{domain}
    </div>
  ),
}));

vi.mock("@/components/subprocessors-card", () => ({
  SubprocessorsCard: ({ domain }: { domain: string }) => (
    <div data-testid="subprocessors">subprocessors:{domain}</div>
  ),
}));

afterEach(() => {
  cleanup();
});

const baseResult: BoomerResult = {
  company: { name: "Acme Cloud", domain: "acme.test", logo: null },
  industry: "Tech/Cloud",
  score: 26,
  incomplete: false,
  methodVersion: CURRENT_METHOD_VERSION,
  rankPool: { methodVersion: CURRENT_METHOD_VERSION, size: 101, asOf: "2026-12-08T12:00:00Z" },
  researchedAt: "2026-12-08T12:00:00Z",
  cached: true,
  missingMetrics: ["Reliability"],
  metrics: [
    {
      key: "security",
      name: "Security posture",
      baseWeight: 45,
      usedWeight: 52.9,
      score: 18,
      noData: false,
      explanation: "Strong disclosure and trust center.",
      breakdown: [
        { label: "Incident history", points: 10, maxPoints: 65, summary: "No recent incidents" },
        {
          label: "Disclosure & bounty",
          points: 0,
          maxPoints: 13,
          summary: "Verified on Disclose.io",
        },
        { label: "Certifications & audits", points: 8, maxPoints: 14, summary: "SOC 2 reported" },
        { label: "Trust transparency", points: 0, maxPoints: 8, summary: "Public trust center" },
      ],
      signals: [
        { text: "Bug bounty policy listed (Disclose.io)", sourceUrl: "https://disclose.io/x" },
        { text: "SEC filing (Form 8-K)", sourceUrl: "https://www.sec.gov/Archives/x" },
        { text: "Trust page 3", sourceUrl: "https://acme.test/trust" },
        { text: "Cert signal 4", sourceUrl: "https://acme.test/soc2" },
        { text: "Signal 5", sourceUrl: "https://acme.test/5" },
        { text: "Signal 6 hidden initially", sourceUrl: "https://acme.test/6" },
        { text: "Signal 7 hidden initially", sourceUrl: "https://acme.test/7" },
      ],
    },
    {
      key: "vulnerabilities",
      name: "Vulnerabilities fixed",
      baseWeight: 15,
      usedWeight: 17.6,
      score: 20,
      noData: false,
      explanation: "All CVEs patched quickly.",
      signals: [],
    },
    {
      key: "deployment",
      name: "Time to deployment",
      baseWeight: 15,
      usedWeight: 17.6,
      score: 10,
      noData: false,
      explanation: "Ships weekly.",
      signals: [],
    },
    {
      key: "reliability",
      name: "Reliability",
      baseWeight: 15,
      usedWeight: 0,
      score: null,
      noData: true,
      explanation: "No status page data.",
      signals: [],
    },
    {
      key: "agentic",
      name: "Agentic readiness",
      baseWeight: 10,
      usedWeight: 11.8,
      score: 35,
      noData: false,
      explanation: "Public API & OpenAPI found.",
      signals: [],
    },
  ],
};

describe("ResultView", () => {
  it("distinguishes partial evidence, absent records and scored zero on cached reports", () => {
    const result: BoomerResult = {
      ...baseResult,
      methodVersion: "v10.7-verified-vuln-sources",
      metrics: baseResult.metrics.map((m) =>
        m.key === "deployment"
          ? {
              ...m,
              score: null,
              noData: true,
              usedWeight: 0,
              explanation: "No public release cadence found.",
              signals: [
                {
                  text: "Public changelog / release notes",
                  sourceUrl: "https://acme.test/releases",
                },
              ],
            }
          : m.key === "vulnerabilities"
            ? { ...m, score: 0 }
            : m,
      ),
    };
    render(<ResultView r={result} onSelect={vi.fn()} loading={false} />);
    const card = document.getElementById("metric-deployment")!;
    expect(card).toHaveTextContent("Partial evidence");
    expect(card).toHaveTextContent("three distinct release dates");
    expect(card).toHaveTextContent("1 cited signal");
    expect(card).not.toHaveTextContent("No data");
    expect(within(card).getByRole("link", { name: "acme.test" })).toHaveAttribute(
      "href",
      "https://acme.test/releases",
    );
    expect(document.getElementById("metric-reliability")).toHaveTextContent("No data");
    expect(document.getElementById("metric-vulnerabilities")).not.toHaveTextContent("No data");
    expect(screen.getByText(/Partial evidence for Time to deployment/)).toBeInTheDocument();
    expect(screen.queryByText(/Only Security posture contributes/)).toBeNull();
    expect(buildMarkdownSummary(result)).toContain("Partial evidence");
    const comparison = render(<CompareMetricsGrid primary={result} secondary={baseResult} />);
    expect(comparison.container).toHaveTextContent("Partial evidence");
  });

  it("renders Agentic breakdown check statuses (found, checked none found, and not checked)", () => {
    const result: BoomerResult = {
      ...baseResult,
      metrics: baseResult.metrics.map((m) =>
        m.key === "agentic"
          ? {
              ...m,
              breakdown: [
                {
                  label: "Public API",
                  points: 0,
                  maxPoints: 25,
                  status: "found",
                  sourceUrl: "https://acme.test/api",
                  summary: "Found (APIs.guru)",
                },
                {
                  label: "llms.txt",
                  points: 15,
                  maxPoints: 15,
                  status: "not_found",
                  summary: "Checked, none found",
                },
                {
                  label: "SDK/CLI",
                  points: 15,
                  maxPoints: 15,
                  status: "unknown",
                  summary: "Not checked (counts against score)",
                },
                {
                  label: "Is Agentic",
                  points: 0,
                  maxPoints: 0,
                  status: "not_found",
                  summary: "Checked, none found",
                },
              ],
            }
          : m,
      ),
    };
    render(<ResultView r={result} onSelect={vi.fn()} loading={false} />);
    const card = document.getElementById("metric-agentic")!;
    expect(within(card).getByRole("link", { name: "Public API" })).toHaveAttribute(
      "href",
      "https://acme.test/api",
    );
    expect(card).toHaveTextContent("Checked, none found");
    expect(card).toHaveTextContent("15/15 pts");
    expect(card).toHaveTextContent("Not checked (counts against score)");
    expect(card).toHaveTextContent(
      "We couldn’t verify SDK/CLI. The points above show how this method treats those gaps.",
    );
    expect(card).not.toHaveTextContent("0/0 pts");
  });

  it("labels a scored small sample and keeps its number visible", () => {
    const result: BoomerResult = {
      ...baseResult,
      metrics: baseResult.metrics.map((m) =>
        m.key === "vulnerabilities"
          ? {
              ...m,
              score: 0,
              usedWeight: 2.5,
              remediation: {
                mode: "status-only",
                fixedWithoutDate: 1,
                open: 0,
                dated: 0,
                sample: 1,
                medianDays: null,
                limitedWeight: 2.5,
              },
              explanation: "Patch status only.",
            }
          : m,
      ),
    };
    render(<ResultView r={result} onSelect={vi.fn()} loading={false} />);
    const card = document.getElementById("metric-vulnerabilities")!;
    expect(card).toHaveTextContent("Limited sample");
    expect(card).toHaveTextContent("weight 2.5%");
    expect(within(card).getByText("0%")).toBeInTheDocument();
    expect(buildMarkdownSummary(result)).toContain("0% · Limited sample");
  });
  it("shows the filing date, supporting link and limited-evidence notice", () => {
    const url = "https://www.sec.gov/Archives/edgar/data/1234/000000123426000001/R5.htm";
    const annualControl = {
      url,
      issuer: "Test",
      cik: 1234,
      control: "security awareness training",
      filedOn: "2026-03-02",
      reviewedOn: "2026-12-16",
    };
    render(<ResultView r={{ ...baseResult, annualControl }} onSelect={vi.fn()} loading={false} />);
    const note = screen.getByRole("complementary", { name: "Limited evidence" });
    expect(within(note).getByRole("link", { name: "Form 10-K filed Mar 2, 2026" })).toHaveAttribute(
      "href",
      url,
    );
    expect(note).toHaveTextContent("no credit");
  });
  it("labels the live v13 method without a preview", () => {
    render(<ResultView r={baseResult} onSelect={vi.fn()} loading={false} />);
    expect(screen.getByRole("link", { name: /^v13\s/i }).getAttribute("href")).toBe("/docs#v13");
    expect(screen.queryByText("v10 preview")).toBeNull();
  });

  it("shows the review date and safe references on neutral AI cards without counting signals", () => {
    const r: BoomerResult = {
      ...baseResult,
      metrics: [
        ...baseResult.metrics.filter((m) => m.key !== "aiNative"),
        {
          key: "aiNative",
          name: "AI-native work",
          score: null,
          noData: true,
          usedWeight: 0,
          baseWeight: 60,
          explanation: "The announcement is a proposal.",
          signals: [],
          neutralAiReview: {
            reviewedOn: "2026-12-27",
            sources: ["https://example.org/proposal", "javascript:alert(1)"],
          },
        },
      ],
    };
    render(<ResultView r={r} onSelect={vi.fn()} loading={false} />);
    const card = screen.getByText("The announcement is a proposal.").closest("article")!;
    expect(card).toHaveTextContent("Checked Dec 27, 2026");
    expect(card).toHaveTextContent("Reviewed, neutral");
    expect(card).toHaveTextContent("60% of the score held neutral at 50");
    expect(card).not.toHaveTextContent("No public sources");
    expect(within(card).getByRole("link")).toHaveAttribute("href", "https://example.org/proposal");
  });

  it("replaces Fresh level with Incident review pending badge and reasons when unreviewed receipts exist", () => {
    const pendingFresh: BoomerResult = {
      ...baseResult,
      score: 12,
      incidentWatch: {
        level: "review",
        asOf: "2026-12-16",
        stale: false,
        incidents: [
          {
            id: "https://www.sec.gov/Archives/edgar/data/1/1-8k.htm",
            domain: "acme.test",
            service: "acme.test",
            sources: ["https://www.sec.gov/Archives/edgar/data/1/1-8k.htm"],
            occurredOn: null,
            publishedOn: "2026-11-10",
            reviewedOn: "2026-12-16",
            firstSeen: "2026-11-10",
            basis: "filing",
            role: "unclear",
            finding: "reported",
            status: "unknown",
            impact: null,
            headline: "Material incident",
          },
        ],
      },
    };
    render(<ResultView r={pendingFresh} onSelect={vi.fn()} loading={false} />);
    expect(screen.getByText("12%")).toBeInTheDocument();
    expect(screen.queryByText(/^Fresh$/)).not.toBeInTheDocument();
    expect(screen.queryByText(/🚀|Frontier/)).not.toBeInTheDocument();
    expect(document.querySelector('[data-level-artwork="fresh"]')).toBeNull();
    expect(screen.getAllByText("Incident review pending").length).toBeGreaterThanOrEqual(1);
    expect(
      screen.getByText(
        "We've got receipts we haven't finished reading. Score may move once these are reviewed.",
      ),
    ).toBeInTheDocument();
    const pendingAside = screen.getByRole("complementary", { name: "Incident review pending" });
    expect(pendingAside).toHaveTextContent("1 SEC 8-K Item 1.05 filing, not reviewed yet");
    expect(within(pendingAside).getByRole("link", { name: /Source/i })).toHaveAttribute(
      "href",
      "https://www.sec.gov/Archives/edgar/data/1/1-8k.htm",
    );
  });

  it("shows Thin evidence badge and exact notice when fewer than 3 metrics have data", () => {
    const thinResult: BoomerResult = {
      ...baseResult,
      metrics: baseResult.metrics.map((m, idx) =>
        idx < 2 ? m : { ...m, score: null, noData: true, usedWeight: 0 },
      ),
    };
    render(<ResultView r={thinResult} onSelect={vi.fn()} loading={false} />);
    expect(screen.getByText("Thin evidence")).toBeInTheDocument();
    expect(
      screen.getByText(
        "Thin evidence: only 2 of 8 metrics had public data. Take this one with a grain of salt.",
      ),
    ).toBeInTheDocument();
  });
  it("renders 5-metric overview links, v4 badge, signal tags, collapsible signal lists, and toolbar callbacks", () => {
    const onSelect = vi.fn();
    const onClear = vi.fn();
    const onCompare = vi.fn();

    render(
      <ResultView
        r={baseResult}
        onSelect={onSelect}
        loading={false}
        onClear={onClear}
        onCompare={onCompare}
      />,
    );

    expect(screen.getByText("26%")).toBeInTheDocument();
    expect(screen.getByText(CURRENT_METHOD_SHORT)).toBeInTheDocument();
    expect(screen.getByText("cached")).toBeInTheDocument();
    expect(screen.getByText("Moderate confidence")).toBeInTheDocument();
    expect(screen.getByText(/Verified via SEC · Disclose\.io/i)).toBeInTheDocument();

    const toastedArtwork = document.querySelector('[data-level-artwork="toasted"]');
    expect(toastedArtwork).toBeInTheDocument();
    expect(
      toastedArtwork?.querySelector('img[src="/levels/plugged-in-light.png"]'),
    ).toBeInTheDocument();
    expect(
      toastedArtwork?.querySelector('img[src="/levels/plugged-in-dark.png"]'),
    ).toBeInTheDocument();

    // Overview metric links jump straight to each metric card
    const securityLink = screen.getByRole("link", { name: /^Security\b/i });
    expect(securityLink).toHaveAttribute("href", "#metric-security");
    expect(screen.getByRole("link", { name: /Vulns/i })).toHaveAttribute(
      "href",
      "#metric-vulnerabilities",
    );
    expect(screen.getByRole("link", { name: /Reliability/i })).toHaveAttribute(
      "href",
      "#metric-reliability",
    );

    // Official source tags render
    expect(screen.getByText("Disclose.io")).toBeInTheDocument();
    expect(screen.getByText("SEC 8-K")).toBeInTheDocument();

    // Signals past 5 are collapsed until expanded
    expect(screen.queryByText("Signal 6 hidden initially")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Show 2 more signals" }));
    expect(screen.getByText("Signal 6 hidden initially")).toBeInTheDocument();
    expect(screen.getByText("Signal 7 hidden initially")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Show fewer signals" }));
    expect(screen.queryByText("Signal 6 hidden initially")).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /Compare Acme Cloud/i }));
    expect(onCompare).toHaveBeenCalledTimes(1);
    expect(
      screen.queryByRole("button", { name: `Refresh to ${CURRENT_METHOD_SHORT}` }),
    ).not.toBeInTheDocument();

    // Share button opens scorecard modal with PNG/SVG/Markdown/README export actions
    fireEvent.click(screen.getByRole("button", { name: /Share Acme Cloud scorecard/i }));
    expect(screen.getByText("Share Acme Cloud scorecard")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Download PNG" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Download SVG" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Copy Markdown" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Copy SVG badge" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Copy live README badge" })).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    fireEvent.click(screen.getByRole("button", { name: "Close company report" }));
    expect(onClear).toHaveBeenCalledTimes(1);
  });

  it(`shows pre-${CURRENT_METHOD_SHORT} queued badge and Refresh to ${CURRENT_METHOD_SHORT} trigger when methodVersion is older or absent`, () => {
    const onRefreshStale = vi.fn();
    const { methodVersion: _omitted, ...legacyResult } = baseResult;
    render(
      <ResultView
        r={legacyResult}
        onSelect={vi.fn()}
        loading={false}
        onClear={vi.fn()}
        onRefreshStale={onRefreshStale}
      />,
    );
    expect(
      screen.getByText(`pre-${CURRENT_METHOD_SHORT} · queued for refresh`),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: `Refresh to ${CURRENT_METHOD_SHORT}` }));
    expect(onRefreshStale).toHaveBeenCalledWith("acme.test");
  });

  it("keeps a critical incident visible above a low score and exposes its evidence", () => {
    const incidentWatch: NonNullable<BoomerResult["incidentWatch"]> = {
      level: "urgent",
      asOf: "2026-12-15",
      stale: true,
      incidents: [
        {
          id: "review-1",
          domain: "acme.test",
          service: "Acme Cloud",
          sources: ["https://acme.test/notice"],
          occurredOn: "2026-12-03",
          publishedOn: "2026-12-05",
          reviewedOn: "2026-12-05",
          firstSeen: "2026-12-05",
          basis: "review",
          role: "direct",
          finding: "confirmed",
          status: "active",
          impact: "critical",
        },
      ],
    };
    render(<ResultView r={{ ...baseResult, incidentWatch }} onSelect={vi.fn()} loading={false} />);
    expect(screen.getByText("Active critical incident")).toBeInTheDocument();
    expect(screen.getByText("Evidence needs an update")).toBeInTheDocument();
    fireEvent.click(screen.getByText("View 1 record and sources"));
    expect(screen.getByRole("link", { name: "Source 1" })).toHaveAttribute(
      "href",
      "https://acme.test/notice",
    );
  });

  it("renders pendingBreachAlert banner with source link and Rescore now button", () => {
    const onRescore = vi.fn();
    const withAlert: BoomerResult = {
      ...baseResult,
      pendingBreachAlert: {
        headline: "Verified data breach (1M accounts exposed; breached 2026-12-08)",
        date: "2026-12-08",
        sourceUrl: "https://haveibeenpwned.com/PwnedWebsites#Acme2026",
        sourceLabel: "HIBP Verified",
      },
    };
    render(
      <ResultView
        r={withAlert}
        onSelect={vi.fn()}
        loading={false}
        onClear={vi.fn()}
        onRefreshStale={onRescore}
      />,
    );
    expect(screen.getByText(/New incident report/i)).toBeInTheDocument();
    expect(screen.getByText(/HIBP Verified/i)).toBeInTheDocument();
    const pendingAlert = screen.getByRole("status");
    expect(within(pendingAlert).getByRole("link", { name: /Source/i })).toHaveAttribute(
      "href",
      "https://haveibeenpwned.com/PwnedWebsites#Acme2026",
    );
    fireEvent.click(screen.getByRole("button", { name: "Rescore now" }));
    expect(onRescore).toHaveBeenCalledWith("acme.test");
  });

  it("renders the automatic Fully cooked breach floor callout and Security raw subtotal", () => {
    const breached: BoomerResult = {
      ...baseResult,
      score: 88,
      autoCookedReason:
        "Confirmed security breach or hack in the last 5 years — automatically scored Fully cooked (81–100).",
      metrics: baseResult.metrics.map((m) =>
        m.key === "security" ? { ...m, score: 88, breachFloor: true, rawScore: 35 } : m,
      ),
    };
    render(<ResultView r={breached} onSelect={vi.fn()} loading={false} onClear={vi.fn()} />);
    expect(
      screen.getByText(/Confirmed security breach or hack in the last 5 years/i),
    ).toBeInTheDocument();
    expect(screen.getByText(/Sub-pillar subtotal:/i)).toBeInTheDocument();
    expect(screen.getByText("35/100")).toBeInTheDocument();

    const cookedArtwork = document.querySelector('[data-level-artwork="cooked"]');
    expect(cookedArtwork).toBeInTheDocument();
    expect(cookedArtwork?.querySelector('img[src="/levels/boomer-light.png"]')).toBeInTheDocument();
    expect(cookedArtwork?.querySelector('img[src="/levels/boomer-dark.png"]')).toBeInTheDocument();
  });

  it("renders cohort membership badges and Official vs All evidence filter toggle on MetricCard", () => {
    const openAiResult: BoomerResult = {
      ...baseResult,
      company: { name: "OpenAI", domain: "openai.com", logo: null },
    };
    render(<ResultView r={openAiResult} onSelect={vi.fn()} loading={false} onClear={vi.fn()} />);

    expect(screen.getByText(/AI Labs #1 · Frontier/)).toBeInTheDocument();
    expect(screen.getByText("Trust page 3")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Official (2)" }));
    expect(screen.getByText(/Bug bounty policy listed/)).toBeInTheDocument();
    expect(screen.getByText(/SEC filing \(Form 8-K\)/)).toBeInTheDocument();
    expect(screen.queryByText("Trust page 3")).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "All (7)" }));
    expect(screen.getByText("Trust page 3")).toBeInTheDocument();
  });

  it("opens the overflow actions menu and suppresses StickyReportBar when inDrawer is true", () => {
    const onAddToStack = vi.fn();
    let ioCallback: IntersectionObserverCallback | null = null;
    class FakeIntersectionObserver {
      constructor(cb: IntersectionObserverCallback) {
        ioCallback = cb;
      }
      observe = vi.fn();
      disconnect = vi.fn();
      unobserve = vi.fn();
    }
    vi.stubGlobal("IntersectionObserver", FakeIntersectionObserver);

    try {
      const { rerender } = render(
        <ResultView
          r={baseResult}
          onSelect={vi.fn()}
          loading={false}
          onClear={vi.fn()}
          onAddToStack={onAddToStack}
        />,
      );

      const initialShareButtons = screen.getAllByRole("button", {
        name: /Share Acme Cloud scorecard/i,
      }).length;
      expect(initialShareButtons).toBe(1);

      act(() => {
        ioCallback?.(
          [
            {
              isIntersecting: false,
              boundingClientRect: { top: -40 } as DOMRectReadOnly,
            } as IntersectionObserverEntry,
          ],
          {} as IntersectionObserver,
        );
      });

      expect(screen.getAllByRole("button", { name: /Share Acme Cloud scorecard/i }).length).toBe(2);

      rerender(
        <ResultView
          r={baseResult}
          onSelect={vi.fn()}
          loading={false}
          onClear={vi.fn()}
          onAddToStack={onAddToStack}
          inDrawer
        />,
      );

      expect(screen.getAllByRole("button", { name: /Share Acme Cloud scorecard/i }).length).toBe(1);

      const moreButton = screen.getByRole("button", { name: "More report actions" });
      fireEvent.keyDown(moreButton, { key: "Enter" });

      expect(screen.getByRole("menuitem", { name: /Copy link/i })).toBeInTheDocument();
      expect(screen.getByRole("menuitem", { name: /Open full page/i })).toHaveAttribute(
        "href",
        "/c/acme.test",
      );
      fireEvent.click(screen.getByRole("menuitem", { name: /Audit stack/i }));
      expect(onAddToStack).toHaveBeenCalledWith("acme.test");
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("omits the close button on standalone pages without onClear", () => {
    render(<ResultView r={baseResult} onSelect={vi.fn()} loading={false} />);
    expect(screen.queryByRole("button", { name: "Close company report" })).not.toBeInTheDocument();
  });

  it("renders external cross-check tool links for the active domain", () => {
    render(<ResultView r={baseResult} onSelect={vi.fn()} loading={false} />);
    const strip = screen.getByRole("region", { name: "Cross-check with external tools" });
    expect(strip).toBeInTheDocument();
    expect(within(strip).getByRole("link", { name: "Is Agentic" })).toHaveAttribute(
      "href",
      "https://is-agentic.com/scan/acme.test",
    );
    expect(within(strip).getByRole("link", { name: "PageSpeed" })).toHaveAttribute(
      "href",
      "https://pagespeed.web.dev/analysis?url=https%3A%2F%2Facme.test",
    );
    expect(within(strip).getByRole("link", { name: "Manufact" })).toHaveAttribute(
      "href",
      "https://manufact.com/mcp-catalog",
    );
    expect(within(strip).getByRole("link", { name: "Zero Wire CVEs" })).toHaveAttribute(
      "href",
      "https://radar.cloudflare.com/zero-wire/cves#insights",
    );
    expect(within(strip).getByRole("link", { name: "cve.now" })).toHaveAttribute(
      "href",
      "https://cve.now",
    );
    expect(within(strip).getByRole("link", { name: "Post-Quantum" })).toHaveAttribute(
      "href",
      "https://radar.cloudflare.com/post-quantum",
    );
    expect(within(strip).getByRole("link", { name: "Jam" })).toHaveAttribute(
      "href",
      "https://spreadjam.com",
    );
    expect(within(strip).getByRole("link", { name: "Factory" })).toHaveAttribute(
      "href",
      "https://factory.ai",
    );
    expect(within(strip).getByRole("link", { name: "React Doctor" })).toHaveAttribute(
      "href",
      "https://react.doctor",
    );
  });

  it("passes score, methodVersion, and researchedAt into ScoreHistory and omits score when incomplete", () => {
    const { rerender } = render(<ResultView r={baseResult} onSelect={vi.fn()} loading={false} />);
    const historyEl = screen.getByTestId("score-history");
    expect(historyEl).toHaveAttribute("data-score", "26");
    expect(historyEl).toHaveAttribute("data-method", CURRENT_METHOD_VERSION);
    expect(historyEl).toHaveAttribute("data-researched-at", "2026-12-08T12:00:00Z");

    rerender(
      <ResultView
        r={{ ...baseResult, score: 26, incomplete: true }}
        onSelect={vi.fn()}
        loading={false}
      />,
    );
    expect(screen.getByTestId("score-history")).toHaveAttribute("data-score", "");
  });

  it("renders FedRAMP Authorized without duplicating the FedRAMP badge prefix", () => {
    const slackResult: BoomerResult = {
      ...baseResult,
      company: { name: "Slack", domain: "slack.com", logo: null },
      metrics: [
        {
          key: "security",
          name: "Security posture",
          baseWeight: 40,
          usedWeight: 100,
          score: 15,
          noData: false,
          explanation: "FedRAMP Authorized.",
          signals: [
            {
              text: "FedRAMP Authorized (Moderate · 2 offerings)",
              sourceUrl: "https://marketplace.fedramp.gov/products/F123",
            },
          ],
        },
      ],
    };

    render(<ResultView r={slackResult} onSelect={vi.fn()} loading={false} />);
    const fedrampBadge = screen.getByText("FedRAMP");
    const row = fedrampBadge.closest("li");
    expect(row?.textContent).toContain("FedRAMP Authorized (Moderate · 2 offerings)");
    expect(row?.textContent).not.toContain("FedRAMPFedRAMP");
  });

  it("derives the rendered methodology label and note strictly from CURRENT_METHOD_VERSION", () => {
    render(
      <ResultView
        r={{ ...baseResult, methodVersion: CURRENT_METHOD_VERSION }}
        onSelect={vi.fn()}
        loading={false}
      />,
    );
    expect(screen.getByRole("link", { name: CURRENT_METHOD_ANNOTATION.title })).toHaveAttribute(
      "href",
      "/docs#v13",
    );
    expect(screen.getByText(CURRENT_METHOD_SHORT)).toBeInTheDocument();
    expect(screen.getByText(CURRENT_METHOD_SHORT)).toHaveAttribute(
      "title",
      `Scored under the current ${CURRENT_METHOD_VERSION} methodology`,
    );
    expect(
      screen.getByText((_, node) =>
        Boolean(
          node?.tagName === "P" &&
          node.textContent?.includes(CURRENT_METHOD_ANNOTATION.description),
        ),
      ),
    ).toBeInTheDocument();
    expect(document.body.textContent).not.toMatch(/v10\.[345]\b/i);
  });

  it("renders Tool tiers as No data with weight 0% (base 24%), lists it in the missing-data note, shows Refresh to v13 for older cached methods, and updates progress copy to 8 metrics", () => {
    const withToolTiers: BoomerResult = {
      ...baseResult,
      missingMetrics: ["Reliability", "Tool tiers"],
      metrics: [
        ...baseResult.metrics,
        {
          key: "toolTiers",
          name: "Tool tiers",
          baseWeight: 24,
          usedWeight: 0,
          score: null,
          noData: true,
          explanation: TOOL_TIERS_NO_DATA_NOTE,
          signals: [],
        },
      ],
    };

    const onRefreshStale = vi.fn();
    render(
      <ResultView
        r={{ ...withToolTiers, methodVersion: "v10.9.4-unknown-hurts" }}
        onSelect={vi.fn()}
        loading={false}
        onRefreshStale={onRefreshStale}
      />,
    );

    const ttLink = screen.getByRole("link", { name: /^Tool tiers\b/i });
    expect(ttLink).toHaveAttribute("href", "#metric-toolTiers");
    const ttCard = document.getElementById("metric-toolTiers");
    expect(ttCard).toBeInTheDocument();
    expect(ttCard).toHaveTextContent("weight 0% (base 24%)");
    expect(ttCard).toHaveTextContent("No data");
    expect(ttCard).toHaveTextContent(TOOL_TIERS_NO_DATA_NOTE);
    expect(screen.getByText(/No data for .*Tool tiers/i)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Refresh to v13" }));
    expect(onRefreshStale).toHaveBeenCalledWith("acme.test");

    cleanup();
    render(
      <ResultView
        r={{ ...withToolTiers, methodVersion: "v10.9.3-tool-tiers" }}
        onSelect={vi.fn()}
        loading={false}
        onRefreshStale={onRefreshStale}
      />,
    );
    expect(screen.getByRole("button", { name: "Refresh to v13" })).toBeInTheDocument();

    cleanup();
    render(<LookupProgress mode="fresh" label="Acme Cloud" />);
    expect(
      screen.getByText("Scoring 8 metrics & verifying every public source URL"),
    ).toBeInTheDocument();
  });

  it("labels trust.okta.com links as Vendor advisory and cve.org links as CVE record", () => {
    const oktaResult: BoomerResult = {
      ...baseResult,
      company: { name: "Okta", domain: "okta.com", logo: null },
      metrics: [
        {
          key: "security",
          name: "Security posture",
          baseWeight: 40,
          usedWeight: 72.7,
          score: 12,
          noData: false,
          explanation: "Trust center verified.",
          signals: [{ text: "Public trust / security page", sourceUrl: "https://trust.okta.com/" }],
        },
        {
          key: "vulnerabilities",
          name: "Vulnerabilities fixed",
          baseWeight: 15,
          usedWeight: 27.3,
          score: 10,
          noData: false,
          explanation: "Fixes documented.",
          signals: [
            {
              text: "CVE-2024-0980 fixed 2024-03-26 (vendor advisory)",
              sourceUrl:
                "https://trust.okta.com/security-advisories/okta-verify-windows-auto-update-arbitrary-code-execution-cve-2024-0980/",
              sourceLabel: "Vendor advisory",
              evidenceUrl: "https://www.cve.org/CVERecord?id=CVE-2024-0980",
              evidenceLabel: "CVE record",
            },
            {
              // Legacy stored v10.5 shape where cve.org mistakenly received evidenceLabel: "Vendor advisory"
              text: "CVE-2023-0093 fixed 2023-05-10 (vendor advisory)",
              sourceUrl: "https://trust.okta.com/security-advisories/okta-ad-agent-cve-2023-0093/",
              evidenceUrl: "https://www.cve.org/CVERecord?id=CVE-2023-0093",
              evidenceLabel: "Vendor advisory",
            },
          ],
        },
      ],
    };

    render(<ResultView r={oktaResult} onSelect={vi.fn()} loading={false} />);
    const vulnCard = document.getElementById("metric-vulnerabilities");
    expect(vulnCard).toBeTruthy();

    const vendorLinks = within(vulnCard!).getAllByRole("link", { name: "Vendor advisory" });
    expect(vendorLinks).toHaveLength(2);
    expect(vendorLinks[0]).toHaveAttribute(
      "href",
      "https://trust.okta.com/security-advisories/okta-verify-windows-auto-update-arbitrary-code-execution-cve-2024-0980/",
    );

    const cveLinks = within(vulnCard!).getAllByRole("link", { name: "CVE record" });
    expect(cveLinks).toHaveLength(2);
    expect(cveLinks[0]).toHaveAttribute("href", "https://www.cve.org/CVERecord?id=CVE-2024-0980");
    expect(cveLinks[1]).toHaveAttribute("href", "https://www.cve.org/CVERecord?id=CVE-2023-0093");
  });
});
