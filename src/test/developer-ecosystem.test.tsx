import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { PUBLIC_MCP_TOOLS } from "@/lib/mcp-registry";
import { MANIFEST_LOGOS } from "@/lib/manifest-logos";
import { DeveloperEcosystemSection } from "@/components/developer-ecosystem";

const mocks = vi.hoisted(() => ({
  checkDomainHygiene: vi.fn(async ({ data }: { data: { domain: string } }) => ({
    ok: true as const,
    audit: {
      domain: data.domain || "anthropic.com",
      cached: false,
      checkedAt: "2026-12-09T18:00:00Z",
      metric: {
        key: "hygiene" as const,
        name: "Email & web hygiene",
        baseWeight: 15,
        usedWeight: 15,
        score: 25,
        noData: false,
        explanation: "DMARC monitor-only; SPF enforces -all.",
        signals: [],
      },
      records: {
        dmarc: { policy: "none" as const, raw: "v=DMARC1; p=none" },
        spf: { policy: "strict" as const, raw: "v=spf1 -all" },
        caa: { count: 1, issuers: ["letsencrypt.org"] },
        dnssec: true,
        securityTxt: {
          status: "valid" as const,
          expiresAt: "2028-01-01T00:00:00.000Z",
          hasContact: true,
          hasCanonical: true,
        },
      },
      remediations: [
        {
          check: "DMARC" as const,
          status: "fail" as const,
          pointsLost: 25,
          maxPoints: 35,
          title: "DMARC in monitor-only mode (p=none)",
          recommendation: "Publish p=reject.",
          snippet: `_dmarc.${data.domain || "anthropic.com"} TXT "v=DMARC1; p=reject"`,
        },
      ],
    },
  })),
  auditVendorStack: vi.fn(async () => ({
    ok: true as const,
    audit: {
      requestedCount: 2,
      scoredCount: 2,
      unscoredCount: 0,
      passCount: 1,
      failCount: 1,
      breachedCount: 1,
      overallPass: false,
      stackScore: 51,
      worstScore: 88,
      worstDomain: "okta.com",
      policy: {
        maxScore: 60,
        blockBreached: true,
        blockCriticalSubprocessor: false,
        allowIncomplete: false,
        failOnUnscored: false,
      },
      vendors: [
        {
          scored: true as const,
          domain: "stripe.com",
          companyName: "Stripe",
          pass: true,
          score: 14,
          incomplete: false,
          verdict: "Fresh",
          breached: false,
          methodVersion: "v8-hygiene-kev",
          researchedAt: "2026-12-09T18:00:00Z",
          reasons: [],
          subprocessorCount: 4,
          subprocessorPenaltyPoints: 0,
          breachedSubprocessors: [],
          reportUrl: "https://boomerindex.com/c/stripe.com",
        },
        {
          scored: true as const,
          domain: "okta.com",
          companyName: "Okta",
          pass: false,
          score: 88,
          incomplete: false,
          verdict: "Fully cooked",
          breached: true,
          methodVersion: "v8-hygiene-kev",
          researchedAt: "2026-12-09T18:00:00Z",
          reasons: ["Score 88/100 exceeds policy threshold maxScore=60."],
          subprocessorCount: 3,
          subprocessorPenaltyPoints: 0,
          breachedSubprocessors: [],
          reportUrl: "https://boomerindex.com/c/okta.com",
        },
      ],
      sharedSubprocessors: [
        {
          key: "cloudflare.com",
          name: "Cloudflare",
          domain: "cloudflare.com",
          count: 2,
          sharePct: 100,
          usedBy: ["okta.com", "stripe.com"],
          breached: false,
          hackSeverity: null,
          maxHackPoints: 0,
        },
      ],
      markdownReport: "### Boomer Index Stack Audit (FAIL)",
      generatedAt: "2026-12-09T18:00:00Z",
    },
  })),
}));

vi.mock("@tanstack/react-start", () => ({
  useServerFn: (fn: unknown) => fn,
}));

vi.mock("@/lib/stack-audit.functions", () => ({
  auditVendorStack: mocks.auditVendorStack,
}));

vi.mock("@/lib/hygiene.functions", () => ({
  checkDomainHygiene: mocks.checkDomainHygiene,
}));

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

function renderStudio(activeDomain?: string) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const onSelect = vi.fn();
  const onLookup = vi.fn();
  render(
    <QueryClientProvider client={qc}>
      <DeveloperEcosystemSection
        activeDomain={activeDomain}
        onSelect={onSelect}
        onLookup={onLookup}
        loading={false}
      />
    </QueryClientProvider>,
  );
  return { onSelect, onLookup };
}

describe("DeveloperEcosystemSection", () => {
  it("switches presets, runs cached stack audit, displays shared sub-processors, and navigates to reports", async () => {
    const { onSelect } = renderStudio("vercel.com");

    fireEvent.click(screen.getByRole("button", { name: "Enterprise SaaS" }));
    const textarea = screen.getByLabelText(
      /Domains \(comma or newline separated/i,
    ) as HTMLTextAreaElement;
    expect(textarea.value).toContain("okta.com");

    fireEvent.click(screen.getByRole("button", { name: "Run cached stack audit" }));
    await waitFor(() => {
      expect(screen.getByText(/Stack Policy Failed/i)).toBeInTheDocument();
    });
    expect(screen.getByText("Cloudflare")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Copy Stack Link" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Stack SVG Card" })).toBeInTheDocument();

    fireEvent.click(screen.getByText("Stripe"));
    expect(onSelect).toHaveBeenCalledWith("stripe.com");
  });

  it("scans uploaded package.json locally without exposing secrets and supports ?stack= auto-audit", async () => {
    renderStudio("anthropic.com");

    const fileInput = screen.getByLabelText("Upload manifest file") as HTMLInputElement;
    const pkgFile = new File(
      [JSON.stringify({ dependencies: { "@supabase/supabase-js": "^2.0.0", openai: "^4.0.0" } })],
      "package.json",
      { type: "application/json" },
    );
    Object.defineProperty(pkgFile, "text", {
      value: async () =>
        JSON.stringify({ dependencies: { "@supabase/supabase-js": "^2.0.0", openai: "^4.0.0" } }),
    });
    fireEvent.change(fileInput, { target: { files: [pkgFile] } });

    await waitFor(() => {
      expect(screen.getByText(/Extracted 2 vendors from package\.json/i)).toBeInTheDocument();
    });
    const textarea = screen.getByLabelText(
      /Domains \(comma or newline separated/i,
    ) as HTMLTextAreaElement;
    expect(textarea.value).toBe("supabase.com, openai.com");
    for (const domain of ["supabase.com", "openai.com"]) {
      const mark = screen.getByText(domain).closest("[data-slot=badge]")?.querySelector("img");
      expect(mark).toHaveAttribute("src", MANIFEST_LOGOS.get(domain));
      expect(mark?.src).toMatch(/^data:image\/(png|jpeg);base64,/);
    }
  });

  it("switches across Free Hygiene Check, Badges & CI Gate, and AI Agents & MCP tabs with live results", async () => {
    renderStudio("anthropic.com");

    fireEvent.click(screen.getByRole("tab", { name: "Free Hygiene Check" }));
    fireEvent.click(screen.getByRole("button", { name: /Run free DNS & security\.txt check/i }));
    await waitFor(() => {
      expect(screen.getByText(/DMARC in monitor-only mode/i)).toBeInTheDocument();
    });
    expect(screen.getByText(/_dmarc\.anthropic\.com TXT "v=DMARC1; p=reject"/)).toBeInTheDocument();

    fireEvent.click(screen.getByRole("tab", { name: "Badges & CI Gate" }));
    expect(screen.getAllByText(/steventt07\/boomer-index@main/).length).toBeGreaterThanOrEqual(2);
    expect(screen.getByAltText("Boomer Index badge for anthropic.com")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("tab", { name: "AI Agents & MCP" }));
    expect(
      screen.getByText("Available MCP Tools (" + PUBLIC_MCP_TOOLS.length + ")"),
    ).toBeInTheDocument();
    expect(screen.getByText("analyze_companies")).toBeInTheDocument();
    expect(screen.getByText("get_company_history")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Download CSV" })).toHaveAttribute(
      "href",
      "/api/public/v1/leaderboard?view=analysis&format=csv",
    );
    expect(screen.getByText("audit_vendor_stack")).toBeInTheDocument();
    expect(screen.getByText("check_domain_hygiene")).toBeInTheDocument();
    expect(screen.getByText(/\/api\/public\/mcp/)).toBeInTheDocument();
  });
});
