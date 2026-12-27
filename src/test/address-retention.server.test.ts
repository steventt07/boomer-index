import { createClient } from "@supabase/supabase-js";
import { afterEach, describe, expect, it, vi } from "vitest";
import { forgetOldAddresses } from "@/lib/address-retention.server";

const fetched = vi.fn<typeof fetch>();
const db = createClient("http://db.test", "key", {
  auth: { persistSession: false },
  global: { fetch: fetched },
});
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
    fetched
      .mockReset()
      .mockResolvedValueOnce(Response.json(true))
      .mockImplementation(async () => new Response(null, { status: 204 }));
    await expect(forgetOldAddresses(db, NOW)).resolves.toBe("cleared");
    const old = "lt.2026-12-01T12:00:00.000Z";
    expect(requests()).toEqual([
      { what: "DELETE /rest/v1/lookup_log", where: { created_at: old }, body: null },
      {
        what: "PATCH /rest/v1/feedback",
        where: { created_at: old, ip: "not.is.null" },
        body: { ip: null },
      },
      {
        what: "POST /rest/v1/feed_state",
        where: {},
        body: {
          id: "address_cleanup",
          last_success_at: new Date(NOW).toISOString(),
          updated_at: new Date(NOW).toISOString(),
        },
      },
      {
        what: "POST /rest/v1/rpc/acquire_job_lease",
        where: {},
        body: { p_name: "address_cleanup", p_owner: expect.any(String), p_seconds: 86400 },
      },
    ]);
  });

  it("leaves the records alone while another worker holds the lease", async () => {
    fetched.mockReset().mockResolvedValueOnce(Response.json(false));
    await expect(forgetOldAddresses(db, NOW)).resolves.toBe("skipped");
    expect(fetched).toHaveBeenCalledOnce();
  });

  it.each([
    ["refuses", async () => Response.json({ message: "203.0.113.9" }, { status: 400 })],
    ["is unreachable", () => Promise.reject(new Error("203.0.113.9"))],
  ])("releases the lease when the database %s without logging the response", async (_, answer) => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    fetched.mockReset().mockResolvedValueOnce(Response.json(true)).mockImplementation(answer);
    await expect(forgetOldAddresses(db, NOW)).resolves.toBe("failed");
    expect(requests().map((r) => r.what)).toContain("POST /rest/v1/rpc/release_job_lease");
    expect(log).toHaveBeenCalledOnce();
    expect(String(log.mock.calls[0])).not.toContain("203.0.113.9");
  });
});
