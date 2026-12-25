import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { CompanyRoasts } from "@/components/heat/roasts/company-roasts";
import { Composer } from "@/components/heat/roasts/composer";
import { CrowdMeter } from "@/components/heat/roasts/crowd-meter";
import { RoastFeed } from "@/components/heat/roasts/feed";
import { crowdShare, disagreement, safeLink, timeAgo } from "@/components/heat/roasts/feed-data";
import { HomeRoasts } from "@/components/heat/roasts/home-roasts";
import { RoastCard } from "@/components/heat/roasts/roast-card";
import { ROAST_DISCLAIMER, ROAST_MAX, type Roast } from "@/lib/roasts";
import { SAMPLE_COMPANIES, SAMPLE_ROASTS } from "@/lib/roasts-fixtures";

const api = vi.hoisted(() => ({
  getRoastFeed: vi.fn(),
  getCrowd: vi.fn(),
  getGrill: vi.fn(),
  getMyMarks: vi.fn(),
  postRoast: vi.fn(),
  reactToRoast: vi.fn(),
  reportRoast: vi.fn(),
  deleteRoast: vi.fn(),
  voteOnCompany: vi.fn(),
}));
const roaster = vi.hoisted(() => ({ ready: true, handle: "someone_else" }));

vi.mock("@/lib/roasts.functions", () => api);
vi.mock("@/lib/boomer.functions", () => ({
  getScoredCompanies: async () => ({ companies: [["ibm.com", "IBM", null, 22, 0]] }),
}));
vi.mock("@/hooks/use-roaster", () => ({
  useRoaster: () => ({
    status: roaster.ready ? "ready" : "signed-out",
    me: roaster.ready
      ? { handle: roaster.handle, burns: 0, moderator: false, banned: false }
      : null,
    withRoaster: (action: () => void) => roaster.ready && action(),
    signOut: async () => {},
  }),
}));
vi.mock("@tanstack/react-router", () => ({
  Link: ({ children, className }: { children: ReactNode; className?: string }) => (
    <a href="/somewhere" className={className}>
      {children}
    </a>
  ),
}));

const [oracle, comcast, , ibm, , openai] = SAMPLE_ROASTS as [
  Roast,
  Roast,
  Roast,
  Roast,
  Roast,
  Roast,
];
const show = (ui: ReactNode) =>
  render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: 30_000 } } })}
    >
      {ui}
    </QueryClientProvider>,
  );
const OFF = { enabled: false } as const;
const button = (name: RegExp) => screen.getByRole("button", { name });

beforeEach(() => {
  cleanup();
  vi.resetAllMocks();
  localStorage.clear();
  roaster.ready = true;
  roaster.handle = "someone_else";
  Element.prototype.scrollIntoView = () => {};
  api.getRoastFeed.mockResolvedValue({ enabled: true, roasts: SAMPLE_ROASTS, nextCursor: null });
  api.getCrowd.mockResolvedValue({
    enabled: true,
    crowd: { domain: "ibm.com", cooked: 78, cooking: 22 },
  });
  api.getGrill.mockResolvedValue({ enabled: true, today: null, events: [] });
  api.getMyMarks.mockResolvedValue({ reactions: {}, votes: {} });
});

describe("plain helpers", () => {
  it("shows a fixed UTC date until the browser takes over, then time ago", () => {
    const now = Date.UTC(2026, 11, 25, 12, 0);
    expect(timeAgo("2026-12-25T11:59:40Z", 0)).toBe("Dec 25, 2026");
    expect(timeAgo("2026-12-25T11:59:40Z", now)).toBe("just now");
    expect(timeAgo("2026-12-25T11:59:00Z", now)).toBe("1 minute ago");
    expect(timeAgo("2026-12-25T09:00:00Z", now)).toBe("3 hours ago");
    expect(timeAgo("2026-12-23T09:00:00Z", now)).toBe("2 days ago");
    expect(timeAgo("2026-12-01T09:00:00Z", now)).toBe("Dec 1, 2026");
  });
  it("gives no share under the minimum and speaks up only about a real gap", () => {
    expect(crowdShare({ cooked: 3, cooking: 1 })).toBeNull();
    expect(crowdShare({ cooked: 4, cooking: 1 })).toBe(80);
    // One person who disagrees is enough to rule out "100%" and "0%".
    expect(crowdShare({ cooked: 9999, cooking: 1 })).toBe(99);
    expect(crowdShare({ cooked: 1, cooking: 9999 })).toBe(1);
    expect(crowdShare({ cooked: 10, cooking: 0 })).toBe(100);
    expect(disagreement(60, 40)).toBeNull();
    expect(disagreement(78, 34)).toContain("gap");
    expect(disagreement(78, null)).toBeNull();
  });
  it("only lets https links through", () => {
    expect(safeLink("https://a.com/x")).toBe("https://a.com/x");
    for (const bad of ["http://a.com", "javascript:alert(1)", "nope", "", null]) {
      expect(safeLink(bad)).toBeNull();
    }
  });
});

describe("RoastCard", () => {
  it("keeps line breaks and shows markup as text", () => {
    show(<RoastCard roast={{ ...oracle, body: "one\n<b>two</b>" }} full />);
    const body = document.querySelector(".bi-roast-body")!;
    expect(body.textContent).toBe("one\n<b>two</b>");
    expect(body.querySelector("b")).toBeNull();
  });
  it("lets each roast run in its own direction", () => {
    show(<RoastCard roast={{ ...oracle, body: "ما زالوا يرسلون الفاكس." }} />);
    expect(document.querySelector(".bi-roast-body")).toHaveAttribute("dir", "auto");
  });
  it("mentions the old score only when it moved", () => {
    show(<RoastCard roast={ibm} />);
    expect(screen.getByText("Posted at 35% cooked, now 22%.")).toBeInTheDocument();
    cleanup();
    show(<RoastCard roast={oracle} />);
    expect(screen.queryByText(/Posted at/)).toBeNull();
  });
  it("marks visitor links as untrusted", () => {
    show(<RoastCard roast={openai} />);
    const link = screen.getByRole("link", { name: /openai\.com/ });
    expect(link).toHaveAttribute("rel", "ugc nofollow noopener noreferrer");
    expect(link).toHaveAttribute("target", "_blank");
  });
  it("counts a reaction at once and takes it back when the server says no", async () => {
    let answer = (_: unknown) => {};
    api.reactToRoast.mockReturnValue(new Promise((done) => (answer = done)));
    show(<RoastCard roast={oracle} />);
    fireEvent.click(button(/^Burn/));
    await waitFor(() => expect(button(/^Burn/)).toHaveTextContent("215"));
    expect(button(/^Burn/)).toHaveAttribute("aria-pressed", "true");
    answer({ ok: false, message: "Slow down." });
    await screen.findByText("Slow down.");
    expect(button(/^Burn/)).toHaveTextContent("214");
    expect(button(/^Burn/)).toHaveAttribute("aria-pressed", "false");
  });
  it("offers Report on other people's and Delete on your own", async () => {
    api.reportRoast.mockResolvedValue({ ok: true });
    show(<RoastCard roast={oracle} />);
    fireEvent.click(screen.getByText("Spam or an ad"));
    await screen.findByText(/^Reported/);
    expect(api.reportRoast).toHaveBeenCalledWith({ data: { id: oracle.id, reason: "spam" } });
    cleanup();
    roaster.handle = oracle.author.handle;
    api.deleteRoast.mockResolvedValue({ ok: true });
    show(<RoastCard roast={oracle} />);
    expect(screen.queryByText("Spam or an ad")).toBeNull();
    fireEvent.click(screen.getByText("Yes, delete it"));
    await screen.findByText(/^Deleted/);
  });
});

describe("RoastFeed", () => {
  it("says so in place when you delete a roast, keeps the focus, and remembers it", async () => {
    roaster.handle = comcast.author.handle;
    api.deleteRoast.mockResolvedValue({ ok: true });
    api.getRoastFeed.mockResolvedValue({
      enabled: true,
      roasts: [oracle, comcast],
      nextCursor: null,
    });
    show(<RoastFeed />);
    fireEvent.click(await screen.findByText("Yes, delete it"));
    await waitFor(() => expect(screen.getByText(/^Deleted/)).toHaveFocus());
    expect(screen.getByText(oracle.body)).toBeInTheDocument();
    fireEvent.click(button(/^New/));
    await screen.findByText(/^Deleted/);
    expect(screen.queryByText(comcast.body)).toBeNull();
  });
  it("leaves out the roast that is already on the page, and itself when that was all", async () => {
    api.getRoastFeed.mockResolvedValue({
      enabled: true,
      roasts: [oracle, comcast],
      nextCursor: null,
    });
    show(<RoastFeed without={oracle.id} />);
    await screen.findByText(comcast.body);
    expect(screen.queryByText(oracle.body)).toBeNull();
    cleanup();
    api.getRoastFeed.mockResolvedValue({ enabled: true, roasts: [oracle], nextCursor: null });
    show(<RoastFeed without={oracle.id} />);
    await waitFor(() => expect(document.querySelector(".bi-feed")).toBeNull());
  });
  it("shows a roast once when two pages both contain it", async () => {
    api.getRoastFeed
      .mockResolvedValueOnce({ enabled: true, roasts: [oracle, comcast], nextCursor: "2" })
      .mockResolvedValueOnce({ enabled: true, roasts: [comcast, ibm], nextCursor: null });
    show(<RoastFeed />);
    fireEvent.click(await screen.findByRole("button", { name: "Load more" }));
    await screen.findByText(ibm.body);
    expect(screen.getAllByRole("article")).toHaveLength(3);
  });
  it("can start with a few roasts and show the rest when asked", async () => {
    const all = SAMPLE_ROASTS.slice(0, 5);
    api.getRoastFeed.mockResolvedValue({ enabled: true, roasts: all, nextCursor: null });
    show(<RoastFeed domain="oracle.com" first={3} />);
    const more = await screen.findByRole("button", { name: "Show more roasts" });
    expect(screen.getAllByRole("article")).toHaveLength(3);
    fireEvent.click(more);
    expect(screen.getAllByRole("article")).toHaveLength(5);
    expect(screen.queryByRole("button", { name: "Show more roasts" })).toBeNull();
  });

  it("uses the first page it was given, and asks again for New", async () => {
    show(<RoastFeed initial={{ roasts: [oracle], nextCursor: null }} />);
    expect(screen.getByText(oracle.body)).toBeInTheDocument();
    expect(api.getRoastFeed).not.toHaveBeenCalled();
    fireEvent.click(button(/^New$/));
    expect(button(/^New$/)).toHaveAttribute("aria-pressed", "true");
    await screen.findByText(comcast.body);
    expect(api.getRoastFeed.mock.calls[0]![0].data.sort).toBe("new");
  });
  it("invites someone to go first when it is empty", async () => {
    show(<RoastFeed initial={{ roasts: [], nextCursor: null }} />);
    expect(button(/Go first/)).toBeInTheDocument();
  });
  it("can be tried again when it fails", async () => {
    api.getRoastFeed.mockRejectedValueOnce(new Error("down"));
    show(<RoastFeed />);
    fireEvent.click(await screen.findByRole("button", { name: "Try again" }));
    await screen.findByText(oracle.body);
  });
});

describe("Composer", () => {
  const open = () => fireEvent.click(button(/Roast a company/));
  const type = (value: string) =>
    fireEvent.change(screen.getByLabelText("Your roast"), { target: { value } });

  it("posts with Ctrl+Enter and closes", async () => {
    api.postRoast.mockResolvedValue({ ok: true, roast: ibm, held: false });
    const onPosted = vi.fn();
    show(<Composer company={SAMPLE_COMPANIES.ibm} onPosted={onPosted} />);
    open();
    type("line one\nline two");
    fireEvent.click(screen.getByLabelText("Cooked"));
    fireEvent.keyDown(screen.getByLabelText("Your roast"), { key: "Enter", ctrlKey: true });
    await waitFor(() => expect(onPosted).toHaveBeenCalledWith(ibm));
    expect(api.postRoast).toHaveBeenCalledWith({
      data: {
        domain: "ibm.com",
        parentId: null,
        flair: "hot-take",
        stance: "cooked",
        body: "line one\nline two",
        link: null,
      },
    });
    expect(screen.queryByLabelText("Your roast")).toBeNull();
    expect(localStorage).toHaveLength(0);
  });
  it("says a person will look first when a post is held", async () => {
    api.postRoast.mockResolvedValue({ ok: true, roast: ibm, held: true });
    const onPosted = vi.fn();
    show(<Composer company={SAMPLE_COMPANIES.ibm} onPosted={onPosted} />);
    open();
    type("hm");
    fireEvent.click(button(/Post it/));
    await screen.findByText(/A person will look at it first/);
    expect(onPosted).not.toHaveBeenCalled();
  });
  it("shows the server's reason and keeps the words", async () => {
    api.postRoast.mockResolvedValue({ ok: false, message: "Companies only." });
    show(<Composer company={SAMPLE_COMPANIES.ibm} />);
    open();
    type("my words");
    fireEvent.click(button(/Post it/));
    expect(await screen.findByRole("alert")).toHaveTextContent("Companies only.");
    expect(screen.getByLabelText("Your roast")).toHaveValue("my words");
  });
  it("brings the draft back after signing in on another page", async () => {
    roaster.ready = false;
    show(<Composer company={SAMPLE_COMPANIES.ibm} />);
    open();
    type("still here");
    fireEvent.click(button(/Post it/));
    expect(api.postRoast).not.toHaveBeenCalled();
    cleanup();
    roaster.ready = true;
    show(<Composer company={SAMPLE_COMPANIES.ibm} />);
    expect(await screen.findByLabelText("Your roast")).toHaveValue("still here");
  });
  it("keeps the keyboard where it was after posting and after changing your mind", async () => {
    api.postRoast.mockResolvedValue({ ok: true, held: true, roast: ibm });
    show(<Composer company={SAMPLE_COMPANIES.ibm} />);
    fireEvent.click(button(/^Roast/));
    fireEvent.click(button(/^Never mind/));
    await waitFor(() => expect(button(/^Roast/)).toHaveFocus());
    fireEvent.click(button(/^Roast/));
    fireEvent.change(screen.getByLabelText("Your roast"), { target: { value: "Beige." } });
    fireEvent.click(button(/^Post it/));
    await screen.findByText(/^Sent/);
    await waitFor(() => expect(button(/^Roast/)).toHaveFocus());
  });
  it("tells someone back from signing in that it is not posted yet, once", async () => {
    const scroll = vi.fn();
    Element.prototype.scrollIntoView = scroll;
    roaster.ready = false;
    show(<Composer company={SAMPLE_COMPANIES.ibm} />);
    fireEvent.click(button(/^Roast/));
    fireEvent.change(screen.getByLabelText("Your roast"), { target: { value: "Beige." } });
    fireEvent.click(button(/^Post it/));
    cleanup();
    scroll.mockClear();
    roaster.ready = true;
    show(<Composer company={SAMPLE_COMPANIES.ibm} />);
    expect(await screen.findByText(/^Not posted yet/)).toBeInTheDocument();
    expect(screen.getByLabelText("Your roast")).toHaveValue("Beige.");
    await waitFor(() => expect(scroll).toHaveBeenCalled());
    cleanup();
    show(<Composer company={SAMPLE_COMPANIES.ibm} />);
    expect(await screen.findByText("Unfinished: Beige.")).toBeInTheDocument();
    expect(screen.queryByText(/^Not posted yet/)).toBeNull();
  });
  it("asks for a link only for Receipts, and counts near the limit", () => {
    show(<Composer company={SAMPLE_COMPANIES.ibm} />);
    open();
    expect(screen.queryByLabelText("The receipt")).toBeNull();
    fireEvent.click(screen.getByLabelText("Receipts"));
    expect(screen.getByLabelText("The receipt")).toBeInTheDocument();
    type("x".repeat(ROAST_MAX - 10));
    expect(screen.getByText("10 left")).toBeInTheDocument();
    type("x".repeat(ROAST_MAX + 3));
    fireEvent.click(button(/Post it/));
    expect(screen.getByRole("alert")).toHaveTextContent("Too long by 3");
    expect(api.postRoast).not.toHaveBeenCalled();
  });
  it("picks a company by keyboard", async () => {
    show(<Composer />);
    open();
    const field = screen.getByRole("combobox", { name: "To" });
    fireEvent.change(field, { target: { value: "ib" } });
    await screen.findByRole("option", { name: /IBM/ });
    fireEvent.keyDown(field, { key: "Enter" });
    expect(screen.getByText("To IBM")).toBeInTheDocument();
  });
});

describe("CrowdMeter", () => {
  it("keeps the two numbers in separate sentences and points out the gap", async () => {
    show(<CrowdMeter company={{ ...SAMPLE_COMPANIES.ibm, score: 34 }} />);
    expect(await screen.findByText("78% cooked.")).toBeInTheDocument();
    expect(screen.getByText("We say 34%.")).toBeInTheDocument();
    expect(screen.getByText(/quite a gap/)).toBeInTheDocument();
  });
  it("invites the first vote instead of counting to zero", async () => {
    api.getCrowd.mockResolvedValue({
      enabled: true,
      crowd: { domain: "ibm.com", cooked: 0, cooking: 0 },
    });
    show(<CrowdMeter company={SAMPLE_COMPANIES.ibm} />);
    expect(await screen.findByText("One tap to go first.")).toBeInTheDocument();
  });
  it("shows no percentage with too few votes, and takes back a failed call", async () => {
    api.getCrowd.mockResolvedValue({
      enabled: true,
      crowd: { domain: "ibm.com", cooked: 1, cooking: 1 },
    });
    api.voteOnCompany.mockRejectedValue(new Error("down"));
    show(<CrowdMeter company={SAMPLE_COMPANIES.ibm} />);
    expect(await screen.findByText("Too few votes yet.")).toBeInTheDocument();
    expect(screen.queryByText(/% cooked/)).toBeNull();
    await waitFor(() => expect(api.getMyMarks).toHaveBeenCalled());
    fireEvent.click(button(/^Cooked/));
    await screen.findByText(/didn’t go through/);
    expect(button(/^Cooked/)).toHaveAttribute("aria-pressed", "false");
  });
});

describe("the sections", () => {
  it("render nothing at all while roasts are off", async () => {
    for (const read of [api.getRoastFeed, api.getCrowd, api.getGrill]) {
      read.mockResolvedValue({ enabled: false });
    }
    const { container } = show(
      <>
        <HomeRoasts initial={{ feed: OFF, grill: OFF }} />
        <CompanyRoasts company={SAMPLE_COMPANIES.ibm} initial={{ feed: OFF, crowd: OFF }} />
        <RoastFeed handle="x_y_z" />
      </>,
    );
    await waitFor(() => expect(container).toBeEmptyDOMElement());
  });
  it("show the disclaimer once, and Roast it opens the composer on that company", async () => {
    const grill = {
      enabled: true as const,
      today: { company: SAMPLE_COMPANIES.comcast, prompt: "Discuss." },
      events: [],
    };
    api.getGrill.mockResolvedValue(grill);
    const feed = { enabled: true as const, roasts: SAMPLE_ROASTS, nextCursor: null };
    show(<HomeRoasts initial={{ feed, grill }} />);
    const rail = await screen.findByRole("complementary", { name: "On the grill today" });
    expect(screen.getAllByText(ROAST_DISCLAIMER)).toHaveLength(1);
    fireEvent.click(within(rail).getByRole("button", { name: /Roast it/ }));
    expect(screen.getByLabelText("Your roast")).toBeInTheDocument();
    expect(screen.getAllByText("To Comcast").length).toBeGreaterThan(1);
  });
});
