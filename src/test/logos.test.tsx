import { readFileSync, readdirSync } from "node:fs";
import { renderToString } from "react-dom/server";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { CompanyLogo, CompanyLogoDirectory } from "@/components/company-logo";
import { HeatLogo } from "@/components/heat/parts";
import { FALLBACK_ICONS, REVIEWED_ICONS } from "@/lib/logo-replacements";
import { AI_LABS, YC_COMPANIES } from "@/lib/cohorts";
import { FORTUNE_500 } from "@/lib/fortune500";
import { VENDOR_DOMAINS as FEED_VENDORS } from "@/lib/feeds";
import { VENDOR_DOMAINS as SUPPLIERS } from "@/lib/subprocessors";
import { MANIFEST_LOGOS } from "@/lib/manifest-logos";
import { STACK_PRESETS } from "@/lib/stack-audit";
import { COMPARE_PRESETS } from "@/lib/compare-seo";
import {
  BROKEN_LOGO_URLS,
  companyLogoUrl,
  DARK_TILE_LOGO_URLS,
  inspectLogoSvg,
  localCompanyIcon,
  rankBrandLogos,
  resolveDisplayLogo,
  TINY_LOGO_URLS,
} from "@/lib/logos";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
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

describe("company marks across views", () => {
  it("only uses overrides for an exact reviewed domain, even when there is no saved URL", () => {
    const mark = companyLogoUrl(null, " MISTRAL.AI ");
    expect(mark).toMatch(/^\/company-icons\//);
    expect(companyLogoUrl("https://cdn.example/wide.svg", "mistral.ai")).toBe(mark);
    expect(companyLogoUrl(null, "mistral.ai.example")).toBeNull();
    expect(companyLogoUrl(null, "other.mistral.ai")).toBeNull();
    expect(companyLogoUrl(null, "https://mistral.ai/")).toBeNull();
    expect(companyLogoUrl(undefined, "unknown.example")).toBeNull();
    for (const { a, b } of COMPARE_PRESETS) {
      for (const domain of [a, b]) expect(companyLogoUrl(null, domain), domain).toBeTruthy();
    }
  });

  it("keeps every reviewed local asset available and rejects broken URLs", () => {
    for (const [domain, url] of [...REVIEWED_ICONS, ...FALLBACK_ICONS]) {
      if (url.startsWith("/")) expect(localCompanyIcon(domain)).toBe(url);
      else expect(companyLogoUrl(null, domain)).toBe(url);
      expect(BROKEN_LOGO_URLS.has(url)).toBe(false);
      if (url.startsWith("https://media.brand.dev/")) continue;
      expect(url).toMatch(/^\/(?:company-icons\/[a-z0-9.-]+\.(?:png|jpg)|icon-192\.png)$/);
      const bytes = readFileSync("public" + url);
      expect(bytes.length, domain).toBeLessThan(36000);
      const magic = bytes.subarray(0, 4).toString("hex");
      expect(magic, domain).toMatch(/^(89504e47|ffd8ff..)$/);
    }
  });

  it("has a local alternative for every listed organization and records every image source", () => {
    const domains = new Set([...REVIEWED_ICONS.keys(), ...FALLBACK_ICONS.keys()]);
    for (const domain of [
      ...[...FORTUNE_500, ...AI_LABS, ...YC_COMPANIES].map((c) => c.domain),
      ...Object.values(FEED_VENDORS),
      ...Object.values(SUPPLIERS),
      ...COMPARE_PRESETS.flatMap((pair) => [pair.a, pair.b]),
    ])
      expect(domains.has(domain), domain).toBe(true);
    const files = new Set<string>();
    const sources = readFileSync("docs/company-logos.md", "utf8");
    for (const domain of domains) {
      const path = localCompanyIcon(domain);
      expect(path, domain).toBeTruthy();
      if (path?.startsWith("/company-icons/")) {
        expect(sources).toContain(`- [${domain}](https://`);
        files.add(path.split("/").at(-1)!);
      }
    }
    expect([...files].sort()).toEqual(readdirSync("public/company-icons").sort());
  });

  it("ships a fixed inline set of icons for local scans, with no vendor-specific requests", () => {
    for (const { domains } of STACK_PRESETS) {
      for (const domain of domains) expect(MANIFEST_LOGOS.has(domain), domain).toBe(true);
    }
    for (const [domain, src] of MANIFEST_LOGOS) {
      expect(src, domain).toMatch(/^data:image\/(?:png|jpeg);base64,/);
      expect(src.split(",")[1], domain).toBe(
        readFileSync("public" + localCompanyIcon(domain)).toString("base64"),
      );
    }
  });

  it("expands saved host shortcuts without guessing logos for similar domains", () => {
    const { container } = render(
      <CompanyLogoDirectory
        candidates={[{ domain: "b.example", logo: "https://media.brand.dev/b.png" }]}
        wire={[
          ["a.example", "A", "~a.png", 0, 0],
          ["b.example", "B", null, 5, 0],
        ]}
      >
        <CompanyLogo domain="a.example" name="A" size="xs" />
        <CompanyLogo domain="b.example" name="B" />
        <CompanyLogo domain="unknown.a.example" name="Unmapped" />
      </CompanyLogoDirectory>,
    );
    const images = [...container.querySelectorAll("img")];
    expect(images.map((img) => img.src)).toEqual([
      "https://media.brand.dev/a.png",
      "https://media.brand.dev/b.png",
    ]);
    for (const img of images) {
      expect(img).toHaveAttribute("alt", "");
      expect(img).toHaveAttribute("loading", "lazy");
      expect(img).toHaveAttribute("referrerpolicy", "no-referrer");
    }
    expect(screen.getByText("U")).toHaveAttribute("aria-hidden", "true");
  });

  it("falls back on error or an unreadable image and recovers when the company changes", () => {
    const { container, rerender } = render(
      <CompanyLogo src="https://cdn.example/error.png" name=" Example" />,
    );
    fireEvent.error(container.querySelector("img")!);
    expect(screen.getByText("E")).toHaveAttribute("aria-hidden", "true");
    rerender(<CompanyLogo src="https://cdn.example/wide.png" name="Wide" />);
    const wide = container.querySelector("img")!;
    Object.defineProperties(wide, { naturalWidth: { value: 400 }, naturalHeight: { value: 52 } });
    fireEvent.load(wide);
    expect(screen.getByText("W")).toBeInTheDocument();
    rerender(<CompanyLogo domain="openai.com" name="OpenAI" eager />);
    expect(container.querySelector("img")).toHaveAttribute("loading", "eager");
  });

  it("uses the reviewed local fallback once when the saved logo fails", () => {
    const { container } = render(
      <CompanyLogo src="https://media.brand.dev/logo.svg" domain="amazon.com" name="Amazon" />,
    );
    const image = () => container.querySelector("img");
    expect(image()).toHaveAttribute("src", "https://media.brand.dev/logo.svg");
    fireEvent.error(image()!);
    expect(image()).toHaveAttribute("src", localCompanyIcon("amazon.com"));
    fireEvent.error(image()!);
    expect(image()).toBeNull();
    expect(screen.getByText("A")).toHaveAttribute("aria-hidden", "true");
  });

  it.each([
    [0, 0],
    [500, 40],
  ])("recovers when a %i × %i image finished before hydration", (width, height) => {
    const logo = (
      <CompanyLogo
        src="https://media.brand.dev/saved.svg"
        domain="amazon.com"
        name="Amazon"
        eager
      />
    );
    const container = document.body.appendChild(document.createElement("div"));
    container.innerHTML = renderToString(logo);
    Object.defineProperties(container.querySelector("img")!, {
      complete: { value: true },
      naturalWidth: { value: width },
      naturalHeight: { value: height },
    });
    render(logo, { container, hydrate: true });
    expect(container.querySelector("img")).toHaveAttribute("src", localCompanyIcon("amazon.com"));
  });

  it("waits for visibility before using even a domain-only replacement", () => {
    let intersect: (visible: boolean) => void = () => {};
    const disconnect = vi.fn();
    vi.stubGlobal(
      "IntersectionObserver",
      class {
        constructor(callback: (entries: { isIntersecting: boolean }[]) => void) {
          intersect = (visible) => callback([{ isIntersecting: visible }]);
        }
        observe() {}
        disconnect = disconnect;
      },
    );
    const { container } = render(
      <HeatLogo src={null} domain="mistral.ai" name="Mistral AI" score={null} />,
    );
    expect(container.querySelector(".bi-logo-none img")).toBeNull();
    act(() => intersect(false));
    expect(container.querySelector("img")).toBeNull();
    act(() => intersect(true));
    expect(container.querySelector(".bi-logo-none img")).toHaveAttribute(
      "src",
      companyLogoUrl(null, "mistral.ai"),
    );
    expect(disconnect).toHaveBeenCalled();
  });
});
