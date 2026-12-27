import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MyAccount } from "@/components/heat/roasts/my-account";
import type { Me } from "@/lib/roasts";

const mocks = vi.hoisted(() => ({
  state: { status: "ready" as string, me: null as unknown },
  withRoaster: vi.fn(),
  signOut: vi.fn(),
  saveIntent: vi.fn(),
  deleteAccount: vi.fn(),
}));
vi.mock("@/hooks/use-roaster", () => ({
  useRoaster: () => ({
    ...mocks.state,
    withRoaster: mocks.withRoaster,
    signOut: mocks.signOut,
  }),
  saveIntent: mocks.saveIntent,
}));
vi.mock("@/lib/roasts.functions", () => ({ deleteAccount: mocks.deleteAccount }));

const show = (over: Partial<Me> | null, status = "ready") => {
  mocks.state = {
    status,
    me: over && { handle: "printer_jam", burns: 1, moderator: false, banned: false, ...over },
  };
  return render(
    <QueryClientProvider client={new QueryClient()}>
      <MyAccount />
    </QueryClientProvider>,
  );
};
const button = (name: string) => screen.getByRole("button", { name });
const open = () => fireEvent.click(button("Delete my account"));
const type = (value: string) =>
  fireEvent.change(screen.getByLabelText(/to be sure/), { target: { value } });

beforeEach(() => {
  vi.clearAllMocks();
  localStorage.clear();
  mocks.signOut.mockResolvedValue(undefined);
  mocks.deleteAccount.mockResolvedValue({ ok: true });
});
afterEach(cleanup);

describe("/account", () => {
  it("asks a visitor to sign in", () => {
    show(null, "signed-out");
    fireEvent.click(button("Sign in"));
    expect(mocks.withRoaster).toHaveBeenCalled();
    expect(screen.queryByText("Delete my account")).toBeNull();
  });

  it("deletes nothing until they typed their name", async () => {
    show({});
    open();
    expect(screen.getByLabelText(/to be sure/)).toHaveFocus();
    fireEvent.click(button("Delete it for good"));
    type("printer");
    fireEvent.click(button("Delete it for good"));
    expect(screen.getByRole("alert")).toHaveTextContent("Type printer_jam to be sure.");
    expect(mocks.deleteAccount).not.toHaveBeenCalled();
    fireEvent.click(button("Keep it"));
    expect(button("Delete my account")).toHaveFocus();
    expect(screen.queryByLabelText(/to be sure/)).toBeNull();
  });

  it("deletes the account, then clears what this browser still holds", async () => {
    localStorage.setItem("boomer-roast-draft:any", "{}");
    localStorage.setItem("boomer-theme", "dark");
    show({});
    open();
    type(" Printer_Jam ");
    fireEvent.click(button("Delete it for good"));
    const title = await screen.findByText("Your account is deleted");
    await waitFor(() => expect(title).toHaveFocus());
    expect(mocks.deleteAccount).toHaveBeenCalledExactlyOnceWith({ data: { name: "printer_jam" } });
    expect(mocks.signOut).toHaveBeenCalled();
    expect(Object.keys(localStorage)).toEqual(["boomer-theme"]);
  });

  it("still says it worked when signing out here fails", async () => {
    mocks.signOut.mockRejectedValue(new Error("offline"));
    show({});
    open();
    type("printer_jam");
    fireEvent.click(button("Delete it for good"));
    expect(await screen.findByText("Your account is deleted")).toBeInTheDocument();
  });

  it("keeps everything and says so when the server can't", async () => {
    show({});
    open();
    type("printer_jam");
    mocks.deleteAccount.mockResolvedValueOnce({ ok: false, message: "Not now." });
    fireEvent.click(button("Delete it for good"));
    await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent("Not now."));
    mocks.deleteAccount.mockRejectedValueOnce(new Error("offline"));
    fireEvent.click(button("Delete it for good"));
    await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent("nothing was deleted"));
    expect(mocks.signOut).not.toHaveBeenCalled();
  });

  it("works for someone who never picked a name, with the safe answer in focus", async () => {
    show({ handle: null });
    open();
    expect(button("Keep it")).toHaveFocus();
    fireEvent.click(button("Delete it for good"));
    expect(await screen.findByText("Your account is deleted")).toBeInTheDocument();
    expect(mocks.deleteAccount).toHaveBeenCalledWith({ data: { name: null } });
  });

  it("warns a moderator, and sends a banned person to us", () => {
    show({ moderator: true });
    expect(screen.getByText("You’re a moderator.")).toBeInTheDocument();
    cleanup();
    show({ banned: true });
    expect(screen.queryByRole("button", { name: "Delete my account" })).toBeNull();
    expect(screen.getByRole("link", { name: "feedback form" })).toHaveAttribute(
      "href",
      "/#feedback-title",
    );
  });
});
