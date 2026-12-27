import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ThemeToggle } from "@/components/theme-toggle";
import { TopNav } from "@/components/top-nav";

afterEach(() => {
  cleanup();
  document.documentElement.classList.remove("dark");
  localStorage.clear();
  vi.restoreAllMocks();
});

describe("ThemeToggle", () => {
  it("renders a single compact icon button that toggles light and dark mode", () => {
    render(<ThemeToggle />);

    const buttons = screen.getAllByRole("button", { name: "Toggle color theme" });
    expect(buttons).toHaveLength(1);
    expect(screen.queryByRole("radiogroup")).toBeNull();

    const button = buttons[0]!;
    expect(document.documentElement.classList.contains("dark")).toBe(false);

    fireEvent.click(button);
    expect(document.documentElement.classList.contains("dark")).toBe(true);
    expect(localStorage.getItem("boomer-theme")).toBe("dark");

    fireEvent.click(button);
    expect(document.documentElement.classList.contains("dark")).toBe(false);
    expect(localStorage.getItem("boomer-theme")).toBe("light");
  });
});

describe("TopNav", () => {
  it("shows 4 streamlined primary items and groups secondary tools inside the Tools menu", () => {
    const onSelectSection = vi.fn();
    render(
      <TopNav
        onSearchFocus={vi.fn()}
        onOpenPalette={vi.fn()}
        hacksLast7d={5}
        activeSection="rankings"
        onSelectSection={onSelectSection}
      />,
    );

    const desktopNav = screen.getByRole("navigation", { name: "Page sections" });
    expect(within(desktopNav).getByRole("link", { name: "Rankings" })).toHaveAttribute(
      "aria-current",
      "location",
    );
    expect(within(desktopNav).getByRole("link", { name: /Daily Hacks\s*5/i })).toBeInTheDocument();
    expect(within(desktopNav).getByRole("link", { name: "Compare" })).toHaveAttribute(
      "href",
      "/compare",
    );
    expect(
      within(desktopNav).queryByRole("link", { name: /Blast Radius|API & Tools|Docs/i }),
    ).toBeNull();

    const toolsTrigger = within(desktopNav).getByRole("button", { name: /Tools/i });
    fireEvent.keyDown(toolsTrigger, { key: "Enter" });

    expect(screen.getByRole("menuitem", { name: "API & Stack Audit" })).toBeInTheDocument();
    expect(screen.getByRole("menuitem", { name: "API Docs" })).toHaveAttribute("href", "/docs");

    fireEvent.click(screen.getByRole("menuitem", { name: "Blast Radius" }));
    expect(onSelectSection).toHaveBeenCalledWith("supply-chain");
  });

  it("highlights Tools when supply-chain or developers is active and opens command palette", () => {
    const onOpenPalette = vi.fn();
    render(
      <TopNav
        onSearchFocus={vi.fn()}
        onOpenPalette={onOpenPalette}
        activeSection="supply-chain"
        onSelectSection={vi.fn()}
      />,
    );

    const desktopNav = screen.getByRole("navigation", { name: "Page sections" });
    const toolsTrigger = within(desktopNav).getByRole("button", { name: /Tools/i });
    expect(toolsTrigger.className).toContain("bg-muted");

    fireEvent.click(screen.getByRole("button", { name: "Open command search (⌘K or Ctrl+K)" }));
    expect(onOpenPalette).toHaveBeenCalledTimes(1);
  });
});
