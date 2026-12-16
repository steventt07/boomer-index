import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ResultView } from "@/components/result-view";
import { canonicalSourceUrl, dedupeSourceUrls } from "@/lib/canonical-url";
import { CURRENT_METHOD_VERSION } from "@/lib/history";
import { scoreSecurity, type BoomerResult } from "@/lib/scoring";

vi.mock("@/components/score-history", () => ({
  ScoreHistory: () => <div data-testid="score-history" />,
}));
vi.mock("@/components/subprocessors-card", () => ({
  SubprocessorsCard: () => <div data-testid="subprocessors" />,
}));

afterEach(() => {
  cleanup();
});

const NOW = Date.parse("2026-12-16T12:00:00Z");

describe("canonicalSourceUrl & dedupeSourceUrls", () => {
  it("normalizes scheme, host prefixes, /amp, tracking params, fragments, and trailing slashes", () => {
    const desktop =
      "https://economictimes.indiatimes.com/tech/technology/acme-data-breach/articleshow/12345.cms";
    const mobileAmp =
      "HTTPS://m.economictimes.indiatimes.com/tech/technology/acme-data-breach/articleshow/12345.cms/amp/?utm_source=x&fbclid=y&gclid=z#section";
    const wwwSlash =
      "https://www.economictimes.indiatimes.com/tech/technology/acme-data-breach/articleshow/12345.cms/";

    expect(canonicalSourceUrl(desktop)).toBe(
      "https://economictimes.indiatimes.com/articleshow/12345",
    );
    expect(canonicalSourceUrl(mobileAmp)).toBe(canonicalSourceUrl(desktop));
    expect(canonicalSourceUrl(wwwSlash)).toBe(canonicalSourceUrl(desktop));

    expect(canonicalSourceUrl("https://example.com/news/item?b=2&utm_medium=email&a=1#frag")).toBe(
      "https://example.com/news/item?a=1&b=2",
    );
    expect(
      canonicalSourceUrl("https://mobile.example.com/post?b=2&utm_medium=email&a=1#frag"),
    ).toBe("https://example.com/post?a=1&b=2");
    expect(canonicalSourceUrl("https://amp.example.com/news/item/")).toBe(
      "https://example.com/news/item",
    );
  });

  it("maps mobile/alias publisher hosts and collapses same-publisher articleshow IDs without cross-publisher collisions", () => {
    const etDesktop =
      "https://economictimes.indiatimes.com/industry/tech/acme-breach/articleshow/111357063.cms";
    const etMobile =
      "https://m.economictimes.com/tech/technology/different-slug/articleshow/111357063.cms?from=mdr";
    const etAmp =
      "https://economictimes.com/news/company/corporate-trends/amp_articleshow/111357063.cms";
    const toiSameId =
      "https://timesofindia.indiatimes.com/business/india-business/story/articleshow/111357063.cms";

    expect(canonicalSourceUrl(etMobile)).toBe(canonicalSourceUrl(etDesktop));
    expect(canonicalSourceUrl(etAmp)).toBe(canonicalSourceUrl(etDesktop));
    expect(canonicalSourceUrl(toiSameId)).not.toBe(canonicalSourceUrl(etDesktop));
    expect(dedupeSourceUrls([etMobile, etAmp, etDesktop])).toEqual([etDesktop]);

    expect(canonicalSourceUrl("https://mobile.nytimes.com/2026/10/01/technology/breach.html")).toBe(
      canonicalSourceUrl("https://www.nytimes.com/2026/10/01/technology/breach.html"),
    );
    expect(canonicalSourceUrl("https://m.bbc.co.uk/news/technology-12345")).toBe(
      canonicalSourceUrl("https://www.bbc.com/news/technology-12345"),
    );
    expect(canonicalSourceUrl("https://www.bbc.co.uk/news/technology-12345")).toBe(
      canonicalSourceUrl("https://www.bbc.com/news/technology-12345"),
    );
    expect(canonicalSourceUrl("https://amp.cnn.com/cnn/2026/10/01/tech/story/index.html")).toBe(
      canonicalSourceUrl("https://edition.cnn.com/cnn/2026/10/01/tech/story/index.html"),
    );
    expect(
      dedupeSourceUrls([
        "https://amp.cnn.com/cnn/2026/10/01/tech/story/index.html",
        "https://edition.cnn.com/cnn/2026/10/01/tech/story/index.html",
        "https://www.cnn.com/cnn/2026/10/01/tech/story/index.html",
      ]),
    ).toEqual(["https://www.cnn.com/cnn/2026/10/01/tech/story/index.html"]);

    const sec = scoreSecurity(
      {
        breaches: [
          {
            date: "2026-08-10",
            summary: "Acme data breach",
            source: etMobile,
          },
        ],
      },
      [
        {
          title: "Acme data breach exposes records",
          url: etDesktop,
          published_at: "2026-08-10",
        },
      ],
      NOW,
      [],
      "Acme",
    );
    expect(sec.signals).toHaveLength(1);
    expect(sec.signals[0]?.sourceUrl).toBe(etDesktop);
    expect(sec.signals[0]?.moreSources).toBeUndefined();
  });

  it("prefers clean canonical URL variants and excludes matches across variants", () => {
    const desktop = "https://economictimes.indiatimes.com/tech/acme-breach";
    const mobile = "https://m.economictimes.indiatimes.com/tech/acme-breach?utm_source=feed#top";

    expect(dedupeSourceUrls([mobile, desktop])).toEqual([desktop]);
    expect(dedupeSourceUrls([mobile, "https://other.example/report"], [desktop])).toEqual([
      "https://other.example/report",
    ]);
  });

  it("deduplicates matching desktop + mobile articles in security scoring and ResultView UI", () => {
    const desktop = "https://economictimes.indiatimes.com/tech/acme-breach";
    const mobile = "https://m.economictimes.indiatimes.com/tech/acme-breach/amp?utm_source=social";

    const sec = scoreSecurity(
      {
        breaches: [
          {
            date: "2026-08-10",
            summary: "Acme data breach",
            source: mobile,
          },
        ],
      },
      [
        {
          title: "Acme data breach exposes records",
          url: desktop,
          published_at: "2026-08-10",
        },
      ],
      NOW,
      [],
      "Acme",
    );

    expect(sec.signals).toHaveLength(1);
    expect(sec.signals[0]?.sourceUrl).toBe(desktop);
    expect(sec.signals[0]?.moreSources).toBeUndefined();

    const uiResult: BoomerResult = {
      company: { name: "Acme", domain: "acme.test", logo: null },
      industry: "Tech/Cloud",
      score: 25,
      incomplete: false,
      methodVersion: CURRENT_METHOD_VERSION,
      researchedAt: "2026-12-16T12:00:00Z",
      cached: false,
      missingMetrics: [],
      metrics: [
        {
          key: "security",
          name: "Security posture",
          baseWeight: 40,
          usedWeight: 100,
          score: 25,
          noData: false,
          explanation: "One incident.",
          signals: [
            {
              text: "News: Acme data breach (2026-08-10)",
              sourceUrl: desktop,
              moreSources: [mobile, "https://reuters.example/acme-breach"],
            },
            {
              text: "News: Acme data breach (2026-08-10)",
              sourceUrl: mobile,
            },
          ],
        },
      ],
    };

    const { container } = render(<ResultView r={uiResult} onSelect={vi.fn()} loading={false} />);
    const securityCard = container.querySelector("#metric-security") as HTMLElement;
    expect(securityCard).toBeInTheDocument();
    const etLinks = within(securityCard)
      .getAllByRole("link")
      .filter((el) => el.getAttribute("href")?.includes("economictimes.indiatimes.com"));
    expect(etLinks).toHaveLength(1);
    expect(etLinks[0]).toHaveAttribute("href", desktop);
    expect(screen.getAllByRole("link").some((el) => el.getAttribute("href") === mobile)).toBe(
      false,
    );
    expect(
      within(securityCard).getByRole("link", { name: /reuters\.example/i }),
    ).toBeInTheDocument();
  });
});
