import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { ComponentType, ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { feedHead, profileHead, roastHead } from "@/lib/roast-seo";
import { ROAST_DISCLAIMER, STANCE_EXPLAINER, type HeldRoast, type Roast } from "@/lib/roasts";
import { SAMPLE_REPLIES, SAMPLE_ROASTS } from "@/lib/roasts-fixtures";
import { Route as Account } from "@/routes/account";
import { Route as HouseRules } from "@/routes/house-rules";
import { Route as Mod } from "@/routes/mod";
import { Route as One } from "@/routes/roast.$id";
import { Route as Feed } from "@/routes/roasts";
import { Route as Profile } from "@/routes/u.$handle";

const state = vi.hoisted(() => ({
  data: null as unknown,
  me: null as null | { moderator: boolean; handle: string | null },
  getRoast: vi.fn(),
  getRoaster: vi.fn(),
  getRoastFeed: vi.fn(),
  getHeldRoasts: vi.fn(),
  decideRoast: vi.fn(),
}));

vi.mock("@tanstack/react-router", () => ({
  createFileRoute: () => (config: object) => ({ ...config, useLoaderData: () => state.data }),
  Link: ({
    to,
    params,
    children,
    ...rest
  }: {
    to: string;
    params?: Record<string, string>;
    children: ReactNode;
  }) => (
    <a href={to.replace(/\$(\w+)/, (_, key: string) => params?.[key] ?? "")} {...rest}>
      {children}
    </a>
  ),
  notFound: () => new Error("not-found"),
  useRouter: () => ({ invalidate: vi.fn() }),
}));
vi.mock("@tanstack/react-start", () => ({ useServerFn: (fn: unknown) => fn }));
vi.mock("@/lib/roasts.functions", () => ({
  getRoast: state.getRoast,
  getRoaster: state.getRoaster,
  getRoastFeed: state.getRoastFeed,
  getHeldRoasts: state.getHeldRoasts,
  decideRoast: state.decideRoast,
  getMyMarks: vi.fn(async () => ({ reactions: {}, votes: {} })),
}));

// Built by other workers. Only what the pages hand them matters here.
vi.mock("@/components/heat/roasts/account", () => ({
  RoasterProvider: ({ children }: { children: ReactNode }) => children,
  AccountButton: () => <button type="button">Sign in</button>,
}));
vi.mock("@/hooks/use-roaster", async (original) => ({
  ...(await original<typeof import("@/hooks/use-roaster")>()),
  useRoaster: () => ({ status: state.me ? "ready" : "signed-out", me: state.me }),
}));
vi.mock("@/components/heat/roasts/roast-card", () => ({
  RoastCard: ({ roast }: { roast: Roast }) => <article>{roast.body}</article>,
}));
vi.mock("@/components/heat/roasts/feed", () => ({
  RoastFeed: ({ domain, handle }: { domain?: string; handle?: string }) => (
    <div>feed {domain ?? handle ?? "all"}</div>
  ),
}));
vi.mock("@/components/heat/roasts/composer", () => ({
  Composer: ({ parentId }: { parentId?: string }) => <div>composer {parentId ?? "new"}</div>,
}));
vi.mock("@/components/heat/roasts/crowd-meter", () => ({ CrowdMeter: () => <div>meter</div> }));
vi.mock("@/components/heat/roasts/x-desk", () => ({ XDesk: () => <div>x desk</div> }));
vi.mock("@/components/heat/roasts/grill", () => ({ GrillRail: () => <div>grill</div> }));

type Config = {
  staticData: { sitemap: boolean };
  loader: (arg: { params: Record<string, string> }) => Promise<unknown>;
  head: (arg: { loaderData: unknown }) => {
    meta: Record<string, string>[];
    links: Record<string, string>[];
  };
  component: ComponentType;
};
const route = (value: unknown) => value as Config;
const noindex = (head: { meta: Record<string, string>[] }) =>
  head.meta.some((m) => m["name"] === "robots" && m["content"] === "noindex");

const roast = SAMPLE_ROASTS[0]!;
const replies = SAMPLE_REPLIES.slice(0, 2);
const roaster = { handle: "vc_adjacent", burns: 1204, since: "2026-11-01T00:00:00Z", roasts: 12 };

function show(config: unknown, data: unknown) {
  state.data = data;
  const Page = route(config).component;
  return render(
    <QueryClientProvider client={new QueryClient()}>
      <Page />
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  state.me = null;
  vi.clearAllMocks();
});
afterEach(cleanup);

describe("roast pages before roasts are open", () => {
  it.each([
    ["/roasts", Feed],
    ["/roast/$id", One],
    ["/u/$handle", Profile],
    ["/house-rules", HouseRules],
    ["/mod", Mod],
    ["/account", Account],
  ])("%s says so, links home and is not indexed", (_, config) => {
    show(config, { enabled: false });
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("Not open yet");
    expect(screen.getByRole("link", { name: "Go to the home page" })).toHaveAttribute("href", "/");
    expect(noindex(route(config).head({ loaderData: { enabled: false } }))).toBe(true);
  });
});

describe("indexing", () => {
  it("lists only the two fixed public pages in the sitemap", () => {
    expect([Feed, HouseRules, Mod, One, Profile].map((r) => route(r).staticData.sitemap)).toEqual([
      true,
      true,
      false,
      false,
      false,
    ]);
  });

  it("indexes single roasts and profiles from 10 burns", () => {
    const at = (burn: number) => ({ ...roast, reactions: { ...roast.reactions, burn } });
    expect(noindex(roastHead(at(9)))).toBe(true);
    expect(noindex(roastHead(at(10)))).toBe(false);
    expect(noindex(roastHead(null))).toBe(true);
    expect(noindex(profileHead({ handle: "a_b", burns: 9 }))).toBe(true);
    expect(noindex(profileHead({ handle: "a_b", burns: 10 }))).toBe(false);
    expect(noindex(feedHead(true))).toBe(false);
  });

  it("puts a roast with line breaks on one line in its meta tags", () => {
    const head = roastHead({ ...roast, body: "one\ntwo\n\nthree" });
    expect(head.meta).toContainEqual({
      property: "og:title",
      content: "@fax_machine_fan on Oracle: “one two three” | Boomer Index",
    });
  });

  it("says in its meta tags when an agent wrote it", () => {
    const { meta } = roastHead({ ...roast, body: "Beep.", agent: "Claude Code" });
    expect(meta).toContainEqual({
      property: "og:title",
      content: "@fax_machine_fan’s AI agent, Claude Code, on Oracle: “Beep.” | Boomer Index",
    });
    expect(JSON.stringify(meta)).not.toContain("A visitor’s joke");
  });

  it("names the agent in the heading when an agent wrote it", () => {
    show(One, { enabled: true, roast: { ...roast, agent: "Claude Code" }, replies: [] });
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent(
      "@fax_machine_fan’s AI agent, Claude Code, roasts Oracle",
    );
  });

  it("previews a roast with its own picture and no JSON-LD", () => {
    const head = route(One).head({ loaderData: { enabled: true, roast, replies } });
    expect(head.meta).toContainEqual({
      property: "og:image",
      content: `https://boomerindex.com/api/public/og-roast/${roast.id}.png`,
    });
    expect(JSON.stringify(head)).not.toContain("ld+json");
  });
});

describe("loaders", () => {
  it("is not found for a bad id, a missing roast, a bad name or nobody", async () => {
    await expect(route(One).loader({ params: { id: "nope" } })).rejects.toThrow("not-found");
    expect(state.getRoast).not.toHaveBeenCalled();

    state.getRoast.mockResolvedValue({ enabled: true, roast: null, replies: [] });
    await expect(route(One).loader({ params: { id: roast.id } })).rejects.toThrow("not-found");

    await expect(route(Profile).loader({ params: { handle: "a b" } })).rejects.toThrow("not-found");

    state.getRoaster.mockResolvedValue({ enabled: true, roaster: null });
    state.getRoastFeed.mockResolvedValue({ enabled: true, roasts: [], nextCursor: null });
    await expect(route(Profile).loader({ params: { handle: "ghost" } })).rejects.toThrow(
      "not-found",
    );
  });
});

describe("open pages", () => {
  it("shows the feed, the grill and the disclaimer once", () => {
    show(Feed, { enabled: true, roasts: SAMPLE_ROASTS, nextCursor: null });
    expect(screen.getByText("feed all")).toBeInTheDocument();
    expect(screen.getByText("grill")).toBeInTheDocument();
    expect(screen.getByText("composer new")).toBeInTheDocument();
    expect(screen.getAllByText(ROAST_DISCLAIMER)).toHaveLength(1);
    expect(document.body.textContent!.split(STANCE_EXPLAINER)).toHaveLength(2);
  });

  it("shows one roast, its replies, a reply box and more on the company", () => {
    show(One, { enabled: true, roast, replies });
    expect(screen.getByText(roast.body)).toBeInTheDocument();
    for (const reply of replies) expect(screen.getByText(reply.body)).toBeInTheDocument();
    expect(screen.getByText(`composer ${roast.id}`)).toBeInTheDocument();
    expect(screen.getByText("meter")).toBeInTheDocument();
    expect(screen.getByText("feed oracle.com")).toBeInTheDocument();
    expect(screen.getAllByText(ROAST_DISCLAIMER)).toHaveLength(1);
  });

  it("offers no reply box on a reply, only the way up", () => {
    show(One, { enabled: true, roast: replies[0], replies: [] });
    expect(screen.queryByText(/^composer/)).toBeNull();
    expect(screen.getByRole("link", { name: /This is a reply/ })).toHaveAttribute(
      "href",
      `/roast/${roast.id}`,
    );
  });

  it("shows a roaster's name, job title, burns and roasts", () => {
    show(Profile, { enabled: true, roaster, initial: { roasts: [], nextCursor: null } });
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("@vc_adjacent");
    expect(screen.getByText("Chief Roast Officer")).toBeInTheDocument();
    expect(screen.getByText("1,204")).toBeInTheDocument();
    expect(screen.getByText("feed vc_adjacent")).toBeInTheDocument();
  });

  it("explains the three reactions, for anyone who can't hover over them", () => {
    show(HouseRules, { enabled: true });
    expect(screen.getByText(/Burn means “good one”/)).toHaveTextContent(
      "Straight fax means “true”. Cap means “not true”.",
    );
  });

  it("points house rules readers at the feedback form", () => {
    show(HouseRules, { enabled: true });
    expect(screen.getByRole("link", { name: "Open the feedback form" })).toHaveAttribute(
      "href",
      "/#feedback-title",
    );
    expect(screen.getByText("Spam or an ad")).toBeInTheDocument();
  });
});

describe("moderation", () => {
  const held: HeldRoast = {
    ...roast,
    body: "Buy <b>now</b>",
    link: "javascript:alert(1)",
    heldFor: "Looks like an ad",
    reports: { spam: 2 },
  };
  beforeEach(() => {
    state.getHeldRoasts.mockResolvedValue({ ok: true, roasts: [held] });
    state.decideRoast.mockResolvedValue({ ok: true });
  });

  it("is a plain not-found for everyone else, and asks the server nothing", () => {
    state.me = { handle: "a_b", moderator: false };
    show(Mod, { enabled: true });
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("Page not found");
    expect(state.getHeldRoasts).not.toHaveBeenCalled();
    expect(noindex(route(Mod).head({ loaderData: { enabled: true } }))).toBe(true);
  });

  it("lists why a roast was held, as text, without unsafe links", async () => {
    state.me = { handle: "mod", moderator: true };
    show(Mod, { enabled: true });
    expect(await screen.findByText("Looks like an ad")).toBeInTheDocument();
    expect(screen.getByText("Spam or an ad: 2 reported")).toBeInTheDocument();
    expect(screen.getByText("Buy now")).toBeInTheDocument();
    expect(document.querySelector('a[href^="javascript"]')).toBeNull();
  });

  it("keeps the line breaks of a held roast", async () => {
    state.getHeldRoasts.mockResolvedValue({ ok: true, roasts: [{ ...held, body: "one\ntwo" }] });
    state.me = { handle: "mod", moderator: true };
    show(Mod, { enabled: true });
    await screen.findByText("Looks like an ad");
    expect(document.querySelector(".bi-rp-said")!.textContent).toBe("one\ntwo");
  });

  it("puts a roast up", async () => {
    state.me = { handle: "mod", moderator: true };
    show(Mod, { enabled: true });
    fireEvent.click(await screen.findByRole("button", { name: "Put it up" }));
    await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent("Put up."));
    expect(state.decideRoast).toHaveBeenCalledWith({
      data: { id: held.id, status: "live", banAuthor: false },
    });
  });

  it("bans only after a second yes", async () => {
    state.me = { handle: "mod", moderator: true };
    show(Mod, { enabled: true });
    fireEvent.click(await screen.findByRole("button", { name: "Take down and ban" }));
    expect(state.decideRoast).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "Cancel" })).toHaveFocus();
    fireEvent.click(screen.getByRole("button", { name: "Yes, ban them" }));
    await waitFor(() =>
      expect(state.decideRoast).toHaveBeenCalledWith({
        data: { id: held.id, status: "removed", banAuthor: true },
      }),
    );
  });
});
