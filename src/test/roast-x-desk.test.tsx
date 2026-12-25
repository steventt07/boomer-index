import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { X_HANDLE } from "@/lib/site";
import type { XDesk as Desk, XPost } from "@/lib/roast-x";
import { SAMPLE_ROASTS } from "@/lib/roasts-fixtures";

const api = vi.hoisted(() => ({
  read: vi.fn(),
  queue: vi.fn(),
  unqueue: vi.fn(),
  retry: vi.fn(),
  connect: vi.fn(),
  finish: vi.fn(),
  disconnect: vi.fn(),
  goToX: vi.fn(),
}));
vi.mock("@tanstack/react-router", () => ({
  Link: ({ children }: { children: ReactNode }) => <a href="/roast">{children}</a>,
}));
vi.mock("@tanstack/react-start", () => ({ useServerFn: (fn: unknown) => fn }));
vi.mock("@/lib/roasts.auth", () => ({ ROASTS_DEV: false }));
vi.mock("@/lib/roast-x.functions", () => ({
  getXDesk: api.read,
  queueForX: api.queue,
  unqueueFromX: api.unqueue,
  retryOnX: api.retry,
  connectX: api.connect,
  finishConnectX: api.finish,
  disconnectX: api.disconnect,
}));
vi.mock("@/components/heat/roasts/x-return", async (original) => ({
  ...(await original<typeof import("@/components/heat/roasts/x-return")>()),
  goToX: api.goToX,
}));

import { XDesk } from "@/components/heat/roasts/x-desk";
import { X_RETURN_SCRIPT } from "@/components/heat/roasts/x-return";

const post = (id: string, extra: Partial<XPost>): XPost => ({
  id,
  roastId: "r",
  text: `text ${id}`,
  status: "queued",
  xId: null,
  problem: null,
  createdAt: "2026-12-25T14:00:00Z",
  sentAt: null,
  ...extra,
});
const desk = (extra: Partial<Desk> = {}): Desk => ({
  connection: "on",
  account: "boomerindex",
  perDay: 3,
  nextAt: "2099-12-25T17:40:00Z",
  posts: [],
  picks: [],
  ...extra,
});
const show = (value: Desk) => {
  api.read.mockResolvedValue({ ok: true, desk: value });
  render(
    <QueryClientProvider client={new QueryClient()}>
      <XDesk />
    </QueryClientProvider>,
  );
};
const part = async (title: string) =>
  within((await screen.findByRole("heading", { name: title })).parentElement!);

beforeEach(() => {
  vi.clearAllMocks();
  api.queue.mockResolvedValue({ ok: true });
  api.unqueue.mockResolvedValue({ ok: true });
});
afterEach(cleanup);

describe("Going out on X", () => {
  it("says what is missing, and offers nothing, without the two secrets", async () => {
    show(desk({ connection: "no-secrets", account: null, nextAt: null }));
    expect(await screen.findByText(/X_CLIENT_ID and X_CLIENT_SECRET/)).toBeInTheDocument();
    expect(screen.queryByRole("button")).toBeNull();
    expect(screen.queryByText(/a month/)).toBeNull();
  });

  it("shows the cost, the pace and the next time", async () => {
    show(desk());
    expect(await screen.findByText(/About \$18 a month at 3 a day/)).toBeInTheDocument();
    expect(screen.getByText(/The next one goes out .*Dec 25/)).toBeInTheDocument();
  });

  it("sorts posts into waiting, out and did not work", async () => {
    show(
      desk({
        posts: [
          post("a", {}),
          post("b", { status: "sent", xId: "42", sentAt: "2026-12-25T13:00:00Z" }),
          post("c", { status: "failed", problem: "Out of credit." }),
          post("d", { status: "sending", problem: "X never answered." }),
          post("e", { status: "sending" }),
          post("f", { status: "gone", xId: "43", text: "" }),
        ],
      }),
    );
    expect((await part("Waiting")).getByText("text a")).toBeInTheDocument();
    const failed = await part("Did not work");
    expect(failed.getByText("Out of credit.")).toBeInTheDocument();
    expect(failed.getByText("X never answered.")).toBeInTheDocument();
    const out = await part("Already out");
    expect(out.getByRole("link", { name: /See it on X/ })).toHaveAttribute(
      "href",
      `https://x.com/${X_HANDLE}/status/42`,
    );
    expect(out.getByText(/On its way/)).toBeInTheDocument();
    expect(out.getByText(/Taken down from X/)).toBeInTheDocument();
    expect(out.getByText("A roast that was deleted")).toBeInTheDocument();
  });

  it("queues with one tap and takes back with one", async () => {
    const pick = SAMPLE_ROASTS[0]!;
    show(desk({ picks: [pick], posts: [post("a", {})] }));
    fireEvent.click(await screen.findByRole("button", { name: "Queue for X" }));
    await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent("waiting its turn"));
    expect(api.queue).toHaveBeenCalledWith({ data: { id: pick.id } });
    expect(screen.getByRole("heading", { name: "Going out on X" })).toHaveFocus();
    fireEvent.click(screen.getByRole("button", { name: "Take it back" }));
    await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent("Taken back."));
    expect(api.unqueue).toHaveBeenCalledWith({ data: { id: "a" } });
  });

  it("repeats the server's reason when it says no", async () => {
    api.queue.mockResolvedValue({ ok: false, message: "That roast is gone." });
    show(desk({ picks: [SAMPLE_ROASTS[0]!] }));
    fireEvent.click(await screen.findByRole("button", { name: "Queue for X" }));
    await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent("roast is gone"));
  });
});

describe("connecting X", () => {
  const status = () => screen.getByRole("status");
  const comeBack = (search: string) => {
    window.history.replaceState({ key: "k" }, "", `/mod${search}`);
    new Function(X_RETURN_SCRIPT)();
  };
  afterEach(() => {
    delete window.__xReturn;
    window.history.replaceState(null, "", "/");
  });

  it("sends the moderator to X", async () => {
    const url = "https://x.com/i/oauth2/authorize?state=s";
    api.connect.mockResolvedValue({ ok: true, url });
    show(desk({ connection: "off", account: null, nextAt: null }));
    fireEvent.click(await screen.findByRole("button", { name: "Connect X" }));
    await waitFor(() => expect(api.goToX).toHaveBeenCalledWith(url));
  });

  it("asks to connect again, and still shows what is waiting", async () => {
    show(desk({ connection: "again", nextAt: null, posts: [post("a", {})] }));
    expect(await screen.findByText(/X signed us out of @boomerindex/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Connect X again" })).toBeInTheDocument();
    expect((await part("Waiting")).getByText("text a")).toBeInTheDocument();
    expect(screen.queryByText("Good ones to send")).toBeNull();
  });

  it("takes the answer out of the address at once, and finishes with it once", async () => {
    api.finish.mockResolvedValue({ ok: true, account: "boomerindex" });
    comeBack("?state=the-state&code=the-code&keep=1#x-desk");
    expect(window.location.href).toMatch(/\/mod\?keep=1#x-desk$/);
    expect(window.history.state).toEqual({ key: "k" });
    show(desk());
    await waitFor(() => expect(status()).toHaveTextContent("Connected as @boomerindex."));
    expect(api.finish.mock.calls).toEqual([[{ data: { state: "the-state", code: "the-code" } }]]);
    expect(window.__xReturn).toBeUndefined();
  });

  it("repeats why it did not work", async () => {
    api.finish.mockResolvedValue({ ok: false, message: "That sign-in is too old." });
    comeBack("?state=s&code=c");
    show(desk({ connection: "off", account: null }));
    await waitFor(() => expect(status()).toHaveTextContent("too old"));
  });

  it.each([
    ["access_denied", "You said no on X, so nothing was connected."],
    ["server_error", "X could not connect the account. Try again."],
  ])("explains %s in plain words", async (error, words) => {
    comeBack(`?error=${error}&state=s`);
    expect(window.location.search).toBe("");
    show(desk({ connection: "off", account: null }));
    await waitFor(() => expect(status()).toHaveTextContent(words));
    expect(api.finish).not.toHaveBeenCalled();
  });

  it.each(["?error=access_denied&error_code=x", "?code=supabase", "?state=s", ""])(
    "leaves %j alone, because it is not from X",
    (search) => {
      comeBack(search);
      expect(window.location.search).toBe(search);
      expect(window.__xReturn).toBeUndefined();
    },
  );

  it("disconnects only after a second yes", async () => {
    api.disconnect.mockResolvedValue({ ok: true, confirmed: false });
    show(desk());
    fireEvent.click(await screen.findByRole("button", { name: "Disconnect" }));
    expect(api.disconnect).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "Cancel" })).toHaveFocus();
    fireEvent.click(screen.getByRole("button", { name: "Yes, disconnect" }));
    await waitFor(() => expect(status()).toHaveTextContent("X did not confirm"));
    expect(api.disconnect).toHaveBeenCalledTimes(1);
  });

  it("offers another try only for what X refused", async () => {
    api.retry.mockResolvedValue({ ok: true });
    const now = new Date().toISOString();
    show(
      desk({
        posts: [
          post("refused", { status: "failed", problem: "Out of credit." }),
          post("silent", { status: "sending", problem: "X never answered." }),
          post("old", {
            status: "failed",
            problem: "No.",
            roastId: null,
            createdAt: "2026-01-05T14:00:00Z",
          }),
          post("own", { status: "failed", problem: "No.", roastId: null, createdAt: now }),
        ],
      }),
    );
    const buttons = await screen.findAllByRole("button", { name: "Try again" });
    expect(buttons.map((b) => b.closest("li")!.textContent)).toEqual([
      expect.stringContaining("text refused"),
      expect.stringContaining("text own"),
    ]);
    fireEvent.click(buttons[0]!);
    await waitFor(() => expect(status()).toHaveTextContent("back in line"));
    expect(api.retry).toHaveBeenCalledWith({ data: { id: "refused" } });
  });
});
