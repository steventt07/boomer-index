import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { CompanyLogo } from "@/components/company-logo";
import {
  BROKEN_LOGO_URLS,
  DARK_TILE_LOGO_URLS,
  inspectLogoSvg,
  rankBrandLogos,
  resolveDisplayLogo,
  TINY_LOGO_URLS,
} from "@/lib/logos";

afterEach(() => {
  cleanup();
});

describe("logos ranking and hygiene", () => {
  it("prefers light-mode high-res square icons over dark-mode, 16x16 favicons, wide banners, and broken URLs", () => {
    const brokenUrl = [...BROKEN_LOGO_URLS][0]!;
    const tinyUrl = [...TINY_LOGO_URLS][0]!;
    const darkBanner = "https://cdn.example/dark-banner.svg";
    const whiteIcon = "https://cdn.example/white-icon.png";
    const tinyIcon = "https://cdn.example/favicon-16.png";
    const lightIcon = "https://cdn.example/light-icon.png";

    const ranked = rankBrandLogos([
      {
        url: brokenUrl,
        type: "icon",
        mode: "light",
        resolution: { width: 256, height: 256, aspect_ratio: 1 },
      },
      {
        url: tinyUrl,
        type: "icon",
        mode: "light",
        resolution: { width: 16, height: 16, aspect_ratio: 1 },
      },
      {
        url: darkBanner,
        type: "logo",
        mode: "dark",
        resolution: { width: 600, height: 60, aspect_ratio: 10 },
      },
      {
        url: whiteIcon,
        type: "icon",
        mode: "light",
        colors: [{ hex: "#ffffff", name: "White" }],
        resolution: { width: 128, height: 128, aspect_ratio: 1 },
      },
      {
        url: tinyIcon,
        type: "icon",
        mode: "light",
        resolution: { width: 16, height: 16, aspect_ratio: 1 },
      },
      {
        url: lightIcon,
        type: "icon",
        mode: "light",
        colors: [{ hex: "#1f2937", name: "Slate" }],
        resolution: { width: 128, height: 128, aspect_ratio: 1 },
      },
    ]);

    expect(ranked.map((c) => c.url)).toEqual([lightIcon, whiteIcon, tinyIcon, darkBanner, tinyUrl]);
    expect(rankBrandLogos([{ url: lightIcon, type: "icon" }], new Set([lightIcon]))).toEqual([]);
  });

  it("prefers a square icon without a mode hint over a light-mode wordmark", () => {
    const wordmark = "https://cdn.example/wordmark.svg";
    const icon = "https://cdn.example/icon.png";
    const ranked = rankBrandLogos([
      {
        url: wordmark,
        type: "logo",
        mode: "light",
        resolution: { width: 300, height: 100, aspect_ratio: 3 },
      },
      { url: icon, type: "icon", resolution: { width: 128, height: 128, aspect_ratio: 1 } },
    ]);
    expect(ranked.map((c) => c.url)).toEqual([icon, wordmark]);
  });

  it("rejects broken SVG anti-patterns and flags white-only SVGs", () => {
    expect(inspectLogoSvg('<svg><path fill="var(--primary-logo-path)" d="M0 0"/></svg>')).toEqual({
      ok: false,
      reason: "css-var",
    });
    expect(inspectLogoSvg("<svg><style>g:target{display:inline}</style><g/></svg>")).toEqual({
      ok: false,
      reason: "css-target-sprite",
    });
    expect(inspectLogoSvg('<svg><image href="/img/footer.png"/></svg>')).toEqual({
      ok: false,
      reason: "relative-href",
    });
    expect(inspectLogoSvg('<svg><path class="st0" d="M0 0"/></svg>')).toEqual({
      ok: false,
      reason: "missing-style-classes",
    });
    expect(inspectLogoSvg('<svg><g fill="none"><path d="M0 0"/></g></svg>')).toEqual({
      ok: false,
      reason: "fill-none-only",
    });
    const oversized = `<svg><image href="data:image/png;base64,${"A".repeat(260_000)}"/></svg>`;
    expect(inspectLogoSvg(oversized)).toEqual({
      ok: false,
      reason: "oversized-embedded-svg",
    });
    expect(inspectLogoSvg('<svg><path fill="#fff" d="M0 0"/></svg>')).toEqual({
      ok: true,
      whiteOnly: true,
    });
    expect(inspectLogoSvg('<svg><path fill="#e11d48" d="M0 0"/></svg>')).toEqual({
      ok: true,
    });
  });

  it("falls back cleanly from broken lookup logos to repaired brand_logos or null", () => {
    const broken = [...BROKEN_LOGO_URLS][0]!;
    const clean = "https://media.brand.dev/repaired.svg";

    expect(resolveDisplayLogo(broken, clean)).toBe(clean);
    expect(resolveDisplayLogo(broken, broken)).toBeNull();
    expect(resolveDisplayLogo(broken, null)).toBeNull();
    expect(resolveDisplayLogo(clean, null)).toBe(clean);
  });

  it("renders monogram fallback for broken URLs and dark tile class for audited white marks", () => {
    const broken = [...BROKEN_LOGO_URLS][0]!;
    const { container, rerender } = render(<CompanyLogo src={broken} name="Acronis" />);
    expect(container.querySelector("img")).toBeNull();
    expect(screen.getByText("A")).toBeInTheDocument();

    const whiteLogo = [...DARK_TILE_LOGO_URLS][0]!;
    rerender(<CompanyLogo src={whiteLogo} name="ABM Industries" />);
    const whiteImg = container.querySelector("img");
    expect(whiteImg).not.toBeNull();
    expect(whiteImg?.className).toContain("bg-logo-tile-dark");

    rerender(<CompanyLogo src="https://media.brand.dev/normal.png" name="Normal Co" />);
    const lightImg = container.querySelector("img");
    expect(lightImg).not.toBeNull();
    expect(lightImg?.className).toContain("bg-logo-tile");
    expect(lightImg?.className).not.toContain("bg-logo-tile-dark");
  });
});
