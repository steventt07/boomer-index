import { createClient } from "@supabase/supabase-js";
import { afterEach, describe, expect, it, vi } from "vitest";
import { forgetOldAddresses } from "@/lib/address-retention.server";

const fetched = vi.hoisted(() => vi.fn<typeof fetch>());
// The real client with a stand-in network, so the exact requests are what gets checked.
vi.mock("@/integrations/supabase/client.server", () => ({
  get supabaseAdmin() {
    return createClient("http://db.test", "key", {
      auth: { persistSession: false },
      global: { fetch: fetched },
    });
  },
}));
afterEach(() => vi.restoreAllMocks());

const NOW = Date.parse("2026-12-31T12:00:00.000Z");
const requests = () =>
  fetched.mock.calls
    .map(([input, init]) => ({
      what: `${init?.method} ${new URL(String(input)).pathname}`,
      where: Object.fromEntries(new URL(String(input)).searchParams),
      body: init?.body ? (JSON.parse(String(init.body)) as unknown) : null,
    }))
    .sort((a, b) => a.what.localeCompare(b.what));

describe("forgetOldAddresses", () => {
  it("only touches what is older than 30 days, and keeps the feedback itself", async () => {
    fetched.mockReset().mockImplementation(async () => new Response(null, { status: 204 }));
    await forgetOldAddresses(NOW);
    const old = "lt.2026-12-01T12:00:00.000Z";
    expect(requests()).toEqual([
      { what: "DELETE /rest/v1/lookup_log", where: { created_at: old }, body: null },
      {
        what: "PATCH /rest/v1/feedback",
        where: { created_at: old, ip: "not.is.null" },
        body: { ip: null },
      },
    ]);
  });

  it.each([
    ["refuses", async () => Response.json({ message: "203.0.113.9" }, { status: 400 })],
    ["is unreachable", () => Promise.reject(new Error("203.0.113.9"))],
  ])("carries on when the database %s, without logging what it said", async (_, answer) => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    fetched.mockReset().mockImplementation(answer);
    await expect(forgetOldAddresses(NOW)).resolves.toBeUndefined();
    expect(log).toHaveBeenCalledOnce();
    expect(String(log.mock.calls[0])).not.toContain("203.0.113.9");
  });
});
