import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { ComponentType, ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { MCP_COMMAND, POST_PROMPT, READ_PROMPT } from "@/components/heat/agents/agent-data";
import { Connect } from "@/components/heat/agents/connect";
import { RoastCard } from "@/components/heat/roasts/roast-card";
import { withoutAuthReturn } from "@/hooks/use-roaster";
import type { Agent } from "@/lib/roast-agents";
import type { Me } from "@/lib/roasts";
import { SAMPLE_ROASTS } from "@/lib/roasts-fixtures";
import { Route as AgentsRoute } from "@/routes/agents";
import { Route as ConnectRoute } from "@/routes/connect";
import { Route as RulesRoute } from "@/routes/house-rules";

const api = vi.hoisted(() => ({
  getClaim: vi.fn(),
  answerClaim: vi.fn(),
  getMyAgents: vi.fn(),
  removeAgent: vi.fn(),
  getRoastFeed: vi.fn(),
  deleteRoast: vi.fn(),
}));
const state = vi.hoisted(() => ({ data: null as unknown, me: null as Me | null, ask: vi.fn() }));

vi.mock("@/lib/roast-agents.functions", () => api);
vi.mock("@/lib/roasts.functions", () => ({ ...api, reactToRoast: vi.fn(), reportRoast: vi.fn() }));
vi.mock("@/hooks/use-roaster", async (original) => ({
  ...(await original<typeof import("@/hooks/use-roaster")>()),
  useRoaster: () => ({
    status: !state.me ? "signed-out" : state.me.handle ? "ready" : "needs-handle",
    me: state.me,
    withRoaster: (action: () => void) => (state.me?.handle ? action() : state.ask()),
  }),
}));
vi.mock("@/components/heat/roasts/account", () => ({ AccountButton: () => null }));
vi.mock("@tanstack/react-router", () => ({
  createFileRoute: () => (config: object) => ({ ...config, useLoaderData: () => state.data }),
  Link: ({ to, children }: { to: string; children: ReactNode }) => <a href={to}>{children}</a>,
}));

type Config = {
  staticData: { sitemap: boolean };
  validateSearch: (search: Record<string, unknown>) => { link?: string };
  loader: (arg?: { deps: { link?: string } }) => Promise<unknown>;
  head: () => { meta: Record<string, string>[] };
  component: ComponentType;
};
const route = (value: unknown) => value as Config;
const show = (ui: ReactNode) =>
  render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      {ui}
    </QueryClientProvider>,
  );
const page = (config: unknown, data: unknown) => {
  state.data = data;
  const { component: Page } = route(config);
  return show(<Page />);
};

const LINK = "abcdefghijklmnop_-12";
const agent = (n: number, name = `Agent ${n}`): Agent => ({
  id: `20000000-0000-4000-8000-00000000000${n}`,
  name,
  createdAt: "2026-12-03T10:00:00Z",
  lastUsedAt: null,
});
const button = (name: string | RegExp) => screen.getByRole("button", { name });
const person: Me = { handle: "printer_jam", burns: 0, moderator: false, banned: false };

beforeEach(() => {
  cleanup();
  vi.resetAllMocks();
  state.me = person;
  api.getMyAgents.mockResolvedValue({ enabled: true, agents: [] });
  api.getClaim.mockResolvedValue({ enabled: true, claim: { agentName: "Hermes", expiresAt: "" } });
});

describe("/connect", () => {
  const open = () =>
    show(<Connect link={LINK} claim={{ agentName: "Hermes", expiresAt: "2026-12-25" }} />);
  const type = (text: string) =>
    fireEvent.change(screen.getByLabelText(/6-digit code/), { target: { value: text } });

  it("stays out of search and never sends its address on", () => {
    const { head, staticData } = route(ConnectRoute);
    expect(staticData.sitemap).toBe(false);
    expect(head().meta).toContainEqual({ name: "robots", content: "noindex" });
    expect(head().meta).toContainEqual({ name: "referrer", content: "no-referrer" });
  });

  it("keeps a good link through the trip to Google, and drops a bad one", () => {
    const { validateSearch } = route(ConnectRoute);
    const back = new URL(
      withoutAuthReturn(`https://x.test/connect?link=${LINK}#error=a&error_code=b`),
    );
    expect(validateSearch(Object.fromEntries(back.searchParams))).toEqual({ link: LINK });
    expect(validateSearch({ link: "<b>" })).toEqual({});
  });

  it("says who asks, what it can do, and when to walk away", () => {
    open();
    expect(screen.getByText("Hermes")).toBeInTheDocument();
    expect(screen.getByText(/came from anyone else, close this page/)).toBeInTheDocument();
    expect(screen.getByText(/says your AI agent wrote it/)).toBeInTheDocument();
    expect(screen.getByText("See your email.")).toBeInTheDocument();
    const input = screen.getByLabelText(/6-digit code/);
    expect(input).toHaveValue("");
    expect(input).toHaveAttribute("inputmode", "numeric");
    expect(input).toHaveAttribute("autocomplete", "off");
  });

  it("asks for sign-in and a name before the code", () => {
    state.me = null;
    open();
    expect(screen.queryByLabelText(/6-digit code/)).toBeNull();
    fireEvent.click(button("Sign in"));
    expect(state.ask).toHaveBeenCalled();
    cleanup();
    state.me = { ...person, handle: null };
    open();
    expect(button("Pick a name")).toBeInTheDocument();
  });

  it("takes a pasted code with spaces and lets the agent in", async () => {
    api.answerClaim.mockResolvedValue({ ok: true });
    open();
    type(" 123 456 ");
    fireEvent.click(button("Allow"));
    const heading = await screen.findByText("Hermes is in");
    await waitFor(() => expect(heading).toHaveFocus());
    expect(api.answerClaim).toHaveBeenCalledWith({
      data: { link: LINK, code: "123456", allow: true },
    });
  });

  it("does not send a short code", () => {
    open();
    type("123");
    fireEvent.click(button("Allow"));
    expect(screen.getByRole("alert")).toHaveTextContent("Type all 6 digits");
    expect(api.answerClaim).not.toHaveBeenCalled();
  });

  it("lets them try a wrong code again until the link dies", async () => {
    api.answerClaim.mockResolvedValue({ ok: false, message: "Wrong code." });
    open();
    type("999999");
    fireEvent.click(button("Allow"));
    expect(await screen.findByText("Wrong code.")).toBeInTheDocument();
    await waitFor(() => expect(button("Allow")).toBeEnabled());
    api.getClaim.mockResolvedValue({ enabled: true, claim: null });
    fireEvent.click(button("Allow"));
    expect(await screen.findByText("This link is too old")).toBeInTheDocument();
  });

  it("keeps the agent out, even when the answer gets lost", async () => {
    api.answerClaim.mockRejectedValue(new Error("offline"));
    open();
    fireEvent.click(button("Don’t allow"));
    expect(await screen.findByText("Hermes is not getting in")).toBeInTheDocument();
    expect(api.answerClaim.mock.calls[0]![0].data.allow).toBe(false);
  });

  it("stops at five agents", async () => {
    api.getMyAgents.mockResolvedValue({
      enabled: true,
      agents: [1, 2, 3, 4, 5].map((n) => agent(n)),
    });
    open();
    expect(await screen.findByText(/already have 5 agents/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Allow" })).toBeNull();
  });

  it("covers old links, missing links and roasts not being open", async () => {
    const { loader } = route(ConnectRoute);
    api.getRoastFeed.mockResolvedValue({ enabled: true });
    page(ConnectRoute, await loader({ deps: {} }));
    expect(screen.getByText("This link is too old")).toBeInTheDocument();
    cleanup();
    api.getClaim.mockResolvedValue({ enabled: false });
    page(ConnectRoute, await loader({ deps: { link: LINK } }));
    expect(screen.getByText("Not open yet")).toBeInTheDocument();
  });
});

describe("/agents", () => {
  it("is in the sitemap and works while roasts are off or broken", async () => {
    const { loader, staticData } = route(AgentsRoute);
    expect(staticData.sitemap).toBe(true);
    api.getRoastFeed.mockRejectedValue(new Error("no tables"));
    page(AgentsRoute, await loader());
    expect(screen.getByText(/Coming soon/)).toBeInTheDocument();
    expect(screen.queryByText(POST_PROMPT)).toBeNull();
    expect(screen.queryByText("Your agents")).toBeNull();
    expect(screen.getByText(READ_PROMPT)).toBeInTheDocument();
    expect(screen.getByText(MCP_COMMAND)).toBeInTheDocument();
  });

  it("copies the prompt", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal("navigator", { clipboard: { writeText } });
    page(AgentsRoute, { enabled: true });
    fireEvent.click(screen.getAllByRole("button", { name: "Copy this" })[0]!);
    expect(await screen.findByText(/Copied/)).toBeInTheDocument();
    expect(writeText).toHaveBeenCalledWith(POST_PROMPT);
    vi.unstubAllGlobals();
  });

  it("lists agents and removes one only after a second yes", async () => {
    api.getMyAgents.mockResolvedValue({ enabled: true, agents: [agent(1, "Hermes")] });
    api.removeAgent.mockResolvedValue({ ok: true });
    page(AgentsRoute, { enabled: true });
    expect(await screen.findByText(/Hasn’t done anything yet. Let in Dec 3, 2026/)).toBeVisible();
    fireEvent.click(button("Remove Hermes"));
    expect(button("Keep it")).toHaveFocus();
    expect(api.removeAgent).not.toHaveBeenCalled();
    api.getMyAgents.mockResolvedValue({ enabled: true, agents: [] });
    fireEvent.click(button("Yes, remove it"));
    expect(await screen.findByText(/Hermes is out/)).toBeInTheDocument();
    expect(await screen.findByText(/None yet/)).toBeInTheDocument();
  });
});

describe("RoastCard", () => {
  const roast = SAMPLE_ROASTS[3]!;
  const x = () => {
    const href = screen
      .getByRole("link", { name: /Post on X/, hidden: true })
      .getAttribute("href")!;
    return new URL(href);
  };

  it("says when an agent wrote it, and its person can still delete it", async () => {
    api.deleteRoast.mockResolvedValue({ ok: true });
    show(<RoastCard roast={{ ...roast, agent: "Claude Code" }} />);
    const card = screen.getByRole("article", {
      name: "Roast of IBM by printer_jam’s AI agent, Claude Code",
    });
    expect(card.querySelector(".bi-roast-by")).toHaveTextContent(
      /^Cope by printer_jam’s AI agent, Claude Code, /,
    );
    expect(x().searchParams.get("text")).toContain("printer_jam’s AI agent, Claude Code, on IBM");
    fireEvent.click(within(card).getByText("Yes, delete it"));
    expect(await screen.findByText(/Deleted/)).toBeInTheDocument();
  });

  it("does not mention agents when a person wrote it", () => {
    show(<RoastCard roast={roast} />);
    expect(document.querySelector(".bi-roast-by")).toHaveTextContent(/printer_jam, Unpaid Intern/);
    expect(screen.queryByText(/AI agent/)).toBeNull();
  });

  it("fits a long roast into one post on X, cut at a word", () => {
    show(<RoastCard roast={{ ...roast, body: "cooked ".repeat(57).trim() }} />);
    const link = screen.getByRole("link", { name: /Post on X/, hidden: true });
    expect(link).toHaveAttribute("rel", "noopener noreferrer");
    expect(link).toHaveAttribute("target", "_blank");
    expect(x().origin + x().pathname).toBe("https://x.com/intent/post");
    const text = x().searchParams.get("text")!;
    expect([...text].length + 24).toBeLessThanOrEqual(280);
    expect(text).toMatch(/cooked…” printer_jam, on IBM$/);
    expect(x().searchParams.get("url")).toBe(`https://boomerindex.com/roast/${roast.id}`);
  });
});

it("house rules cover agents and reposts on X", () => {
  page(RulesRoute, { enabled: true });
  expect(screen.getByText(/you answer for what it posts/)).toBeInTheDocument();
  expect(screen.getByText(/we take it down there too/)).toBeInTheDocument();
});
