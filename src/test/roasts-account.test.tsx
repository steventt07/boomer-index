import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { MIN_AGE } from "@/lib/legal-age";
import { AccountButton, RoasterProvider } from "@/components/heat/roasts/account";
import {
  mayBeSignedIn,
  readAuthReturn,
  saveIntent,
  takeIntent,
  useRoaster,
  withoutAuthReturn,
  type RoasterIntent,
} from "@/hooks/use-roaster";
import { HANDLE_RE, type Me } from "@/lib/roasts";

type Listener = (event: string, session: { user: { id: string } } | null) => void;
const mocks = vi.hoisted(() => ({
  dev: false,
  session: null as { user: { id: string } } | null,
  listeners: new Set<unknown>(),
  loaded: vi.fn(),
  oauth: vi.fn(),
  otp: vi.fn(),
  signOut: vi.fn(),
  getMe: vi.fn(),
  getRoaster: vi.fn(),
  claimHandle: vi.fn(),
  voteOnCompany: vi.fn(),
}));

vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    get auth() {
      mocks.loaded();
      return {
        onAuthStateChange: (listener: Listener) => {
          mocks.listeners.add(listener);
          queueMicrotask(() => listener("INITIAL_SESSION", mocks.session));
          return {
            data: { subscription: { unsubscribe: () => mocks.listeners.delete(listener) } },
          };
        },
        signInWithOAuth: mocks.oauth,
        signInWithOtp: mocks.otp,
        signOut: mocks.signOut,
      };
    },
  },
}));
vi.mock("@/lib/roasts.auth", () => ({
  DEV_USER_ID: "dev",
  get ROASTS_DEV() {
    return mocks.dev;
  },
}));
vi.mock("@/lib/roasts.functions", () => ({
  getMe: mocks.getMe,
  getRoaster: mocks.getRoaster,
  claimHandle: mocks.claimHandle,
  reactToRoast: vi.fn(),
  reportRoast: vi.fn(),
  voteOnCompany: mocks.voteOnCompany,
}));

const me = (over: Partial<Me> = {}) => ({
  enabled: true,
  me: { handle: "printer_jam", burns: 12, moderator: false, banned: false, ...over },
});
const signInElsewhere = () =>
  act(async () => {
    for (const listener of mocks.listeners) {
      (listener as Listener)("SIGNED_IN", { user: { id: "u1" } });
    }
  });
const intent: RoasterIntent = { kind: "vote", domain: "ibm.com", stance: "cooked" };

const ran = vi.fn();
function Page() {
  const { withRoaster } = useRoaster();
  return (
    <>
      <AccountButton />
      <button onClick={() => withRoaster(ran, intent)}>Cooked</button>
    </>
  );
}
const show = () =>
  render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <RoasterProvider>
        <Page />
      </RoasterProvider>
    </QueryClientProvider>,
  );

// The dialog loads when it is first opened. Loading it here keeps that wait out of the tests.
beforeAll(() => import("@/components/heat/roasts/account-dialog"), 60_000);
beforeEach(() => {
  vi.clearAllMocks();
  mocks.dev = false;
  mocks.session = null;
  mocks.listeners.clear();
  mocks.getRoaster.mockResolvedValue({ enabled: true, roaster: null });
  mocks.getMe.mockResolvedValue(me());
  mocks.oauth.mockResolvedValue({ error: null });
  mocks.otp.mockResolvedValue({ error: null });
  mocks.signOut.mockResolvedValue({ error: null });
  localStorage.clear();
  sessionStorage.clear();
  window.history.replaceState(null, "", "/");
});
afterEach(cleanup);

describe("sign-in answers in the address", () => {
  it("reads expired links, cancelled sign-ins and successes, and ignores the rest", () => {
    const at = (rest: string) => readAuthReturn(`https://x.test/roasts${rest}`);
    expect(at("#error=access_denied&error_code=otp_expired")?.problem).toMatch(/expired/);
    expect(at("?error=access_denied&error_description=no")?.problem).toMatch(/cancelled/);
    expect(at("?error=server_error&error_code=500")?.problem).toMatch(/didn’t work/);
    expect(at("#access_token=t")).toEqual({ problem: null });
    expect(at("?error=1")).toBeNull();
    expect(at("#rankings")).toBeNull();
  });

  it("cleans the address without losing the page", () => {
    expect(withoutAuthReturn("https://x.test/r?a=1&error=b&error_code=c#error=b")).toBe(
      "https://x.test/r?a=1",
    );
    expect(withoutAuthReturn("https://x.test/r?a=1#feed")).toBe("https://x.test/r?a=1#feed");
  });
});

describe("saved intent", () => {
  it("is handed out once, and not after an hour", () => {
    saveIntent(intent);
    expect(takeIntent()).toEqual(intent);
    expect(takeIntent()).toBeNull();
    saveIntent(intent);
    const later = vi.spyOn(Date, "now").mockReturnValue(Date.now() + 61 * 60_000);
    expect(takeIntent()).toBeNull();
    later.mockRestore();
  });

  it("survives broken storage", () => {
    sessionStorage.setItem("roaster-intent", "{nope");
    expect(takeIntent()).toBeNull();
  });
});

describe("AccountButton", () => {
  it("shows nothing while roasts are closed", async () => {
    mocks.getRoaster.mockResolvedValue({ enabled: false });
    show();
    await waitFor(() => expect(mocks.getRoaster).toHaveBeenCalled());
    fireEvent.click(screen.getByText("Cooked"));
    expect(screen.queryByText("Sign in")).toBeNull();
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("does not load the sign-in client for a visitor who never signs in", async () => {
    show();
    await screen.findByText("Sign in");
    expect(mayBeSignedIn()).toBe(false);
    expect(mocks.loaded).not.toHaveBeenCalled();
  });

  it("shows the name menu, the moderator page only to moderators, and signs out", async () => {
    localStorage.setItem("sb-abc-auth-token", "x");
    mocks.session = { user: { id: "u1" } };
    mocks.getMe.mockResolvedValue(me({ moderator: true }));
    show();
    expect(await screen.findByText("Your page")).toHaveAttribute("href", "/u/printer_jam");
    expect(screen.getByText(/Reply Guy, 12 burns/)).toBeInTheDocument();
    expect(screen.getByText("Moderator page")).toHaveAttribute("href", "/mod");
    fireEvent.click(screen.getByText("Sign out"));
    expect(await screen.findByText("Sign in")).toBeInTheDocument();
    expect(mocks.signOut).toHaveBeenCalledWith({ scope: "local" });
  });

  it("acts signed in on a dev server without the sign-in client", async () => {
    mocks.dev = true;
    show();
    expect(await screen.findByText("Your page")).toBeInTheDocument();
    expect(screen.queryByText("Moderator page")).toBeNull();
    expect(mocks.loaded).not.toHaveBeenCalled();
  });
});

describe("withRoaster", () => {
  it("runs straight away when ready", async () => {
    mocks.dev = true;
    show();
    await screen.findByText("Your page");
    fireEvent.click(screen.getByText("Cooked"));
    expect(ran).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("asks for sign-in, then a name, then finishes the job once", async () => {
    mocks.getMe.mockResolvedValue(me({ handle: null }));
    mocks.claimHandle.mockResolvedValue({ ok: true, handle: "fax_machine_fan" });
    show();
    await screen.findByText("Sign in");
    fireEvent.click(screen.getByText("Cooked"));
    await screen.findByText("Sign in to roast");
    await waitFor(() => expect(mocks.listeners.size).toBe(1));
    await signInElsewhere();
    await screen.findByText("Pick a name", { selector: "h2" });
    expect(ran).not.toHaveBeenCalled();
    fireEvent.click(screen.getByText("fax_machine_fan"));
    fireEvent.click(screen.getByText("Use this name"));
    await waitFor(() => expect(ran).toHaveBeenCalledTimes(1));
    expect(mocks.claimHandle).toHaveBeenCalledWith({ data: { handle: "fax_machine_fan" } });
    expect(mocks.voteOnCompany).not.toHaveBeenCalled();
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(sessionStorage.length).toBe(0);
  });

  it("forgets the job and gives focus back on Escape", async () => {
    show();
    await screen.findByText("Sign in");
    const button = screen.getByText("Cooked");
    button.focus();
    fireEvent.click(button);
    expect(sessionStorage.length).toBe(1);
    fireEvent.keyDown(await screen.findByRole("dialog"), { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await waitFor(() => expect(button).toHaveFocus());
    expect(sessionStorage.length).toBe(0);
  });

  it("keeps the job, and no email, for the trip to Google", async () => {
    show();
    await screen.findByText("Sign in");
    fireEvent.click(screen.getByText("Cooked"));
    fireEvent.change(await screen.findByLabelText(/link by email/), {
      target: { value: "me@example.com" },
    });
    fireEvent.click(screen.getByText("Continue with Google"));
    await waitFor(() =>
      expect(mocks.oauth).toHaveBeenCalledWith({
        provider: "google",
        options: { redirectTo: window.location.href },
      }),
    );
    expect(sessionStorage.getItem("roaster-intent")).toContain("ibm.com");
    expect(JSON.stringify({ ...sessionStorage, ...localStorage })).not.toContain("me@example.com");
  });

  it("finishes the job after the trip, exactly once", async () => {
    saveIntent(intent);
    window.history.replaceState(null, "", "/#access_token=t");
    mocks.session = { user: { id: "u1" } };
    mocks.voteOnCompany.mockResolvedValue({ ok: true });
    show();
    expect(await screen.findByText("You’re in, and your call counted.")).toBeInTheDocument();
    expect(mocks.voteOnCompany).toHaveBeenCalledTimes(1);
    expect(mocks.voteOnCompany).toHaveBeenCalledWith({
      data: { domain: "ibm.com", stance: "cooked" },
    });
  });

  it("puts someone back from Google in their unsent letter", async () => {
    window.history.replaceState(null, "", "/#access_token=t");
    mocks.session = { user: { id: "u1" } };
    mocks.getMe.mockResolvedValue(me({ handle: null }));
    mocks.claimHandle.mockResolvedValue({ ok: true, handle: "fax_machine_fan" });
    show();
    const letter = document.createElement("div");
    letter.className = "bi-composer";
    letter.dataset["back"] = "";
    letter.innerHTML = "<textarea></textarea>";
    document.body.append(letter);
    fireEvent.click(await screen.findByText("fax_machine_fan"));
    fireEvent.click(screen.getByText("Use this name"));
    await waitFor(() => expect(letter.querySelector("textarea")).toHaveFocus());
    letter.remove();
  });

  it("forgets the job when they come back without signing in", async () => {
    saveIntent(intent);
    show();
    await screen.findByText("Sign in");
    expect(sessionStorage.length).toBe(0);
  });
});

describe("sign-in dialog", () => {
  const open = async () => {
    show();
    fireEvent.click(await screen.findByText("Sign in"));
    return screen.findByLabelText(/link by email/);
  };

  it("explains an expired link, cleans the address and keeps the job", async () => {
    saveIntent(intent);
    window.history.replaceState(null, "", "/#error=access_denied&error_code=otp_expired");
    show();
    expect(await screen.findByRole("alert")).toHaveTextContent(/expired or was already used/);
    expect(window.location.hash).toBe("");
    expect(sessionStorage.length).toBe(1);
  });

  it("sends a link without repeating the address", async () => {
    fireEvent.change(await open(), { target: { value: " me@example.com " } });
    fireEvent.click(screen.getByText("Send link"));
    expect(await screen.findByText("Check your email")).toBeInTheDocument();
    expect(mocks.otp.mock.calls[0]![0].email).toBe("me@example.com");
    expect(screen.queryByText(/me@example.com/)).toBeNull();
  });

  it("says what signing in means, with everything to read a click away", async () => {
    await open();
    const dialog = screen.getByRole("dialog");
    expect(dialog).toHaveTextContent(`you’re ${MIN_AGE} or older, you agree to the terms`);
    expect([...dialog.querySelectorAll("a")].map((a) => a.getAttribute("href"))).toEqual(
      expect.arrayContaining(["/terms", "/house-rules", "/privacy"]),
    );
  });

  it("starts fresh when it is opened again", async () => {
    fireEvent.change(await open(), { target: { value: "me@example.com" } });
    fireEvent.click(screen.getByText("Send link"));
    await screen.findByText("Check your email");
    fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });
    fireEvent.click(screen.getByText("Cooked"));
    expect(await screen.findByLabelText(/link by email/)).toHaveValue("");
  });

  it("uses its own words for errors", async () => {
    mocks.otp.mockResolvedValue({ error: { status: 429, message: "raw me@example.com" } });
    fireEvent.change(await open(), { target: { value: "me@example.com" } });
    fireEvent.click(screen.getByText("Send link"));
    expect(await screen.findByRole("alert")).toHaveTextContent(/Too many tries/);
    expect(screen.queryByText(/raw/)).toBeNull();
  });
});

describe("name dialog", () => {
  it("leaves the long lists of reserved names on the server", () => {
    const sources = import.meta.glob<string>(
      ["../components/heat/roasts/{account,sign-in,pick-handle}.tsx", "../hooks/use-roaster.ts"],
      { query: "?raw", import: "default", eager: true },
    );
    expect(Object.keys(sources)).toHaveLength(4);
    for (const source of Object.values(sources)) expect(source).not.toContain("roast-rules");
  });

  const open = async () => {
    mocks.dev = true;
    mocks.getMe.mockResolvedValue(me({ handle: null }));
    show();
    fireEvent.click(await screen.findByText("Pick a name"));
    return screen.findByLabelText("Name");
  };

  it("checks the format while typing and tidies spaces and capitals", async () => {
    const input = await open();
    fireEvent.change(input, { target: { value: "Fax Fan" } });
    expect(input).toHaveValue("fax_fan");
    expect(screen.getByText(/Looks good/)).toBeInTheDocument();
    fireEvent.change(input, { target: { value: "ab" } });
    expect(screen.getByText(/3 characters at least/)).toBeInTheDocument();
    fireEvent.change(input, { target: { value: "a".repeat(21) } });
    expect(screen.getByText(/20 characters at most/)).toBeInTheDocument();
    fireEvent.change(input, { target: { value: "fax!" } });
    expect(input).toHaveAttribute("aria-invalid", "true");
    fireEvent.click(screen.getByText("Use this name"));
    expect(mocks.claimHandle).not.toHaveBeenCalled();
  });

  it("only ever suggests names that fit, and shows why the server said no", async () => {
    const input = await open();
    const ideas = () =>
      [...document.querySelectorAll(".bi-ideas button")].map((b) => b.textContent);
    for (let i = 0; i < 40; i++) {
      expect(new Set(ideas()).size).toBe(3);
      for (const idea of ideas()) expect(idea).toMatch(HANDLE_RE);
      fireEvent.click(screen.getByText("More ideas"));
    }
    mocks.claimHandle.mockResolvedValue({ ok: false, message: "Someone has that one." });
    fireEvent.change(input, { target: { value: "taken_name" } });
    fireEvent.click(screen.getByText("Use this name"));
    expect(await screen.findByText("Someone has that one.")).toBeInTheDocument();
    for (const idea of ideas()) expect(idea).toMatch(/^[a-z0-9_]{3,17}_\d\d$/);
  });
});
