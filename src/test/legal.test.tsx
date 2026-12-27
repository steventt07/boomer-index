import { cleanup, render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { LegalText } from "@/components/heat/legal";
import { legalMarkdown, pageAtMarkdown } from "@/lib/agent-pages";
import {
  ADDRESS_DAYS,
  legalPieces,
  NOT_OPEN_NOTE,
  PRIVACY,
  TERMS,
  type LegalPage,
} from "@/lib/legal";
import { legalHead } from "@/lib/roast-seo";
import { AGENT_POSTS_PER_DAY, AGENTS_PER_PERSON } from "@/lib/roasts";
import { Route as Privacy } from "@/routes/privacy";
import { Route as Terms } from "@/routes/terms";

vi.mock("@tanstack/react-router", () => ({
  createFileRoute: () => (options: object) => options,
  Link: ({ to, children }: { to: string; children: ReactNode }) => <a href={to}>{children}</a>,
}));
vi.mock("@/lib/roasts.functions", () => ({
  getRoastFeed: vi.fn().mockRejectedValue(new Error("no database")),
}));
vi.mock("@/components/heat/roasts/page-shell", () => ({
  RoastShell: ({ children }: { children: ReactNode }) => <main>{children}</main>,
}));
afterEach(cleanup);

const lines = (page: LegalPage) => page.parts.flatMap((part) => part.blocks.flat());
const links = (page: LegalPage) =>
  lines(page).flatMap((line) => legalPieces(line).filter((p) => typeof p !== "string"));

describe.each([PRIVACY, TERMS])("$path", (page) => {
  it("shows every part once, with working links and no leftover markup", () => {
    const { container } = render(<LegalText page={page} open />);
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent(page.title);
    expect(screen.getAllByRole("heading", { level: 2 }).map((h) => h.textContent)).toEqual(
      page.parts.map((part) => part.title),
    );
    expect(new Set(page.parts.map((part) => part.id)).size).toBe(page.parts.length);
    expect(container.textContent).not.toMatch(/\]\(|\bnull\b|undefined/);
    expect(screen.getAllByRole("link")).toHaveLength(links(page).length);
    for (const link of links(page)) expect(link.href).toMatch(/^(\/|https:\/\/|mailto:)/);
  });

  it("says which parts wait until people can sign in", () => {
    const waiting = page.parts.filter((part) => part.accounts).length;
    expect(waiting).toBeGreaterThan(0);
    const { rerender } = render(<LegalText page={page} open={false} />);
    expect(screen.getAllByText(NOT_OPEN_NOTE)).toHaveLength(waiting);
    rerender(<LegalText page={page} open />);
    expect(screen.queryByText(NOT_OPEN_NOTE)).toBeNull();
  });

  it("has the same words as plain text, with full addresses", () => {
    const text = legalMarkdown(page, true);
    for (const part of page.parts) expect(text).toContain(`## ${part.title}`);
    expect(text).not.toContain("](/");
    expect(text).not.toContain("—");
    expect(legalMarkdown(page, false)).toContain(NOT_OPEN_NOTE);
    expect(pageAtMarkdown(`${page.path}.md`)).toEqual({ kind: page.path.slice(1) });
  });

  it("can be found by search engines", () => {
    const head = legalHead(page);
    expect(head.links).toEqual([{ rel: "canonical", href: `https://boomerindex.com${page.path}` }]);
    expect(head.meta.some((m) => "name" in m && m.name === "robots")).toBe(false);
  });
});

it("shows both pages even when we can't tell whether roasts are open", async () => {
  for (const route of [Privacy, Terms] as unknown as {
    staticData: { sitemap: boolean };
    loader(): Promise<unknown>;
  }[]) {
    expect(route.staticData.sitemap).toBe(true);
    expect(await route.loader()).toEqual({ enabled: false });
  }
});

it("quotes the real limits for agents", () => {
  const account = TERMS.parts
    .find((part) => part.id === "account")!
    .blocks.flat()
    .join(" ");
  expect(account).toContain(`you can have ${AGENTS_PER_PERSON}`);
  expect(account).toContain(`post ${AGENT_POSTS_PER_DAY} times a day`);
});

it("gives the same number of days everywhere it mentions saved addresses", () => {
  const days = lines(PRIVACY).flatMap((line) => line.match(/\d+ days/g) ?? []);
  expect(days).toEqual(Array(3).fill(`${ADDRESS_DAYS} days`));
});
