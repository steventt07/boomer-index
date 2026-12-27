import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { DailyHacksFeed } from "@/components/daily-hacks-feed";
import type { PublicFeedRow } from "@/lib/feeds";
import { feedLogo } from "@/lib/feed-logos";
import { localCompanyIcon } from "@/lib/logos";
import { ALL_INDUSTRIES } from "@/lib/industry-stats";

afterEach(() => {
  cleanup();
});

const items: PublicFeedRow[] = [
  {
    companyName: "DoorDash",
    domain: "doordash.com",
    logo: null,
    headline: "Verified data breach (273.9M accounts exposed; breached 2026-10-22)",
    cveId: null,
    date: "2026-12-07",
    sourceUrl: "https://haveibeenpwned.com/PwnedWebsites#DoorDash2026",
    moreCount: 0,
    score: 38,
    industry: "Consumer",
    kind: "hack",
    sourceLabel: "HIBP Verified",
    rescorePending: true,
  },
  {
    companyName: "Amgen",
    domain: "amgen.com",
    logo: null,
    headline: "SEC Form 8-K (Item 1.05): Material cybersecurity incident disclosed",
    cveId: null,
    date: "2026-12-06",
    sourceUrl: "https://www.sec.gov/Archives/edgar/data/318154/000031815426000119/amgn.htm",
    moreCount: 1,
    score: null,
    industry: "Healthcare",
    kind: "hack",
    sourceLabel: "SEC 8-K",
  },
  {
    companyName: "Cisco",
    domain: "cisco.com",
    logo: null,
    headline: "Cisco IOS XE Command Injection Vulnerability",
    cveId: "CVE-2026-1000",
    date: "2026-12-04",
    sourceUrl: "https://nvd.nist.gov/vuln/detail/CVE-2026-1000",
    moreCount: 0,
    score: 25,
    industry: "Networking",
    kind: "cve",
    sourceLabel: "CISA KEV",
  },
];

describe("DailyHacksFeed", () => {
  it("shows a reviewed source-specific mark without assigning an unlinked feed item to a company", () => {
    const record: PublicFeedRow = {
      ...items[2]!,
      companyName: "Vercel",
      domain: null,
      score: null,
      cveId: "CVE-2025-29927",
      sourceUrl: "https://nvd.nist.gov/vuln/detail/CVE-2025-29927",
    };
    const issuer: PublicFeedRow = {
      ...items[1]!,
      companyName: "AGCO CORP /DE",
      domain: null,
      sourceUrl:
        "https://www.sec.gov/Archives/edgar/data/880266/000110465926135257/agco-20261206x8k.htm",
    };
    expect(feedLogo(issuer)).toBe(localCompanyIcon("agcocorp.com"));
    expect(feedLogo({ ...issuer, companyName: "Unrelated" })).toBeNull();
    expect(
      feedLogo({ ...issuer, sourceUrl: issuer.sourceUrl.replace("880266", "8802660") }),
    ).toBeNull();
    expect(feedLogo({ ...record, sourceLabel: "Public news" })).toBeNull();
    expect(feedLogo({ ...record, companyName: "Vercel competitor" })).toBeNull();
    expect(feedLogo({ ...record, sourceUrl: record.sourceUrl + ".example" })).toBeNull();
    expect(feedLogo({ ...record, domain: "different.example" })).toBeNull();
    const onSelect = vi.fn(),
      onLookup = vi.fn();
    const { container } = render(
      <DailyHacksFeed
        items={[record, issuer]}
        onSelect={onSelect}
        onLookup={onLookup}
        loading={false}
        industry={ALL_INDUSTRIES}
        industries={[ALL_INDUSTRIES]}
        onIndustryChange={vi.fn()}
        filterPending={false}
      />,
    );
    expect([...container.querySelectorAll("li img")].map((i) => i.getAttribute("src"))).toEqual([
      localCompanyIcon("vercel.com"),
      localCompanyIcon("agcocorp.com"),
    ]);
    fireEvent.click(screen.getByText("Vercel"));
    expect(onLookup).not.toHaveBeenCalled();
    expect(onSelect).not.toHaveBeenCalled();
    expect(record.domain).toBeNull();
  });

  it("renders radar stats, filters tabs with keyboard navigation, and handles scored/unscored triggers", () => {
    const onSelect = vi.fn();
    const onLookup = vi.fn();

    render(
      <DailyHacksFeed
        items={items}
        stats={{ hacksLast7d: 2, hacksLast90d: 2, cvesLast90d: 1 }}
        lastUpdatedAt="2026-12-08T12:00:00Z"
        onSelect={onSelect}
        onLookup={onLookup}
        loading={false}
        industry={ALL_INDUSTRIES}
        industries={[ALL_INDUSTRIES, "Consumer", "Healthcare", "Networking"]}
        onIndustryChange={vi.fn()}
        filterPending={false}
      />,
    );

    expect(screen.getByText("Daily hacks & live threat radar")).toBeInTheDocument();
    expect(screen.getByText("2 hacks (7d)")).toBeInTheDocument();
    expect(screen.getByText("1 exploited CVEs (90d)")).toBeInTheDocument();
    expect(screen.getByText("HIBP Verified")).toBeInTheDocument();
    expect(screen.getByText("SEC 8-K")).toBeInTheDocument();
    expect(screen.getByText("CISA KEV")).toBeInTheDocument();
    expect(screen.getByText("Refresh queued")).toBeInTheDocument();
    expect(screen.getAllByText("NEW")).toHaveLength(2);

    // Filter to Incident reports tab
    fireEvent.click(screen.getByRole("tab", { name: /Incident reports/i }));
    expect(screen.getByText(/DoorDash/)).toBeInTheDocument();
    expect(screen.getByText(/Amgen/)).toBeInTheDocument();
    expect(screen.queryByText(/CVE-2026-1000/)).not.toBeInTheDocument();

    // Keyboard ArrowRight switches to Exploited CVEs
    const hacksTab = screen.getByRole("tab", { name: /Incident reports/i });
    fireEvent.keyDown(hacksTab, { key: "ArrowRight" });
    expect(screen.getByText(/CVE-2026-1000/)).toBeInTheDocument();
    expect(screen.queryByText(/DoorDash/)).not.toBeInTheDocument();

    // Switch back to All and click scored vs unscored cards
    fireEvent.click(screen.getByRole("tab", { name: /^All/i }));
    fireEvent.click(screen.getByRole("button", { name: /DoorDash, 38% cooked/i }));
    expect(onSelect).toHaveBeenCalledWith("doordash.com");
    fireEvent.click(
      screen.getByRole("button", { name: /Amgen \(amgen\.com\)\. Score company now/i }),
    );
    expect(onLookup).toHaveBeenCalledWith("amgen.com");

    // Source link stays independent of buttons with safe rel attributes
    const hibpLink = screen.getByRole("link", { name: /HIBP/i });
    expect(hibpLink).toHaveAttribute(
      "href",
      "https://haveibeenpwned.com/PwnedWebsites#DoorDash2026",
    );
    expect(hibpLink).toHaveAttribute("rel", "noopener noreferrer");
  });

  it("supports inline radar search filtering and pagination across large feeds", () => {
    const manyItems: PublicFeedRow[] = Array.from({ length: 15 }, (_, index) => ({
      companyName: `Company ${index + 1}`,
      domain: `co-${index + 1}.test`,
      logo: null,
      headline: `Verified breach #${index + 1}`,
      cveId: null,
      date: "2026-12-07",
      sourceUrl: `https://example.com/${index + 1}`,
      moreCount: 0,
      score: 90,
      industry: "Tech",
      kind: "hack",
      sourceLabel: "HIBP Verified",
    }));

    render(
      <DailyHacksFeed
        items={manyItems}
        onSelect={vi.fn()}
        loading={false}
        industry={ALL_INDUSTRIES}
        industries={[ALL_INDUSTRIES, "Tech"]}
        onIndustryChange={vi.fn()}
        filterPending={false}
      />,
    );

    expect(screen.getByText("Company 12")).toBeInTheDocument();
    expect(screen.queryByText("Company 13")).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /Show 3 more \(3 remaining\)/i }));
    expect(screen.getByText("Company 15")).toBeInTheDocument();

    const searchInput = screen.getByLabelText("Filter daily hacks and CVEs");
    fireEvent.change(searchInput, { target: { value: "Company 14" } });
    expect(screen.getByText("Company 14")).toBeInTheDocument();
    expect(screen.queryByText("Company 12")).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Clear radar filter" }));
    expect(screen.getByText("Company 1")).toBeInTheDocument();
  });
});
