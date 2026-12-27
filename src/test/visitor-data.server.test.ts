import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { addressToken, forgetOldAddresses } from "@/lib/address-retention.server";
import { checkBotToken, saveFeedback } from "@/lib/feedback.server";
import { contextRequest, runLookup } from "@/lib/boomer.server";
import { withPaidWindow, canStartPaidBatch } from "@/lib/provider-pause.server";

const state = vi.hoisted(() => ({
  failure: "",
  writes: [] as unknown[],
  claims: 0,
  release: 0,
  paused: false,
}));
const sensitive = "192.0.2.10 hidden@example.test A confidential idea.";
vi.mock("@/integrations/supabase/client.server", () => ({
  supabaseAdmin: {
    rpc: async (name: string) => {
      if (name === "release_job_lease") state.release++;
      else state.claims++;
      return { data: true, error: state.failure === "lease" ? sensitive : null };
    },
    from: (table: string) => {
      const chain = {
        eq: () => chain,
        gte: () => chain,
        select: () => chain,
        update: () => chain,
        delete: () => chain,
        lt: () => chain,
        not: () => chain,
        insert: async (row: unknown) => {
          state.writes.push(row);
          return { error: state.failure === "insert" ? sensitive : null };
        },
        upsert: async (row: unknown) => {
          if (table === "auto_score_daily") state.paused = true;
          state.writes.push(row);
          return { error: state.failure === "upsert" ? sensitive : null };
        },
        maybeSingle: async () => ({
          data: table === "auto_score_daily" && state.paused ? { stopped_at: "today" } : null,
          error: state.failure === table ? sensitive : null,
        }),
        then: (done: (v: unknown) => unknown) =>
          done({
            data: [],
            count: state.failure === "count" ? null : 0,
            error: state.failure === table ? sensitive : null,
          }),
      };
      return chain;
    },
  },
}));
import { supabaseAdmin as db } from "@/integrations/supabase/client.server";
const address = "192.0.2.10";
const request = (key?: string) =>
  new Request("https://site.test/api/public/feedback", {
    headers: key ? { Authorization: "Bearer " + key } : {},
  });
beforeEach(() => {
  Object.assign(state, { failure: "", writes: [], claims: 0, release: 0, paused: false });
  vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "fictional service test key");
  vi.stubEnv("CONTEXT_DEV_API_KEY", "fixture only");
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});
describe("visitor data", () => {
  it("separates purposes, rotates with the service key and never falls back to raw addresses", () => {
    const token = addressToken(address, "lookup");
    expect(token).toMatch(/^v1:[a-f0-9]{64}$/);
    expect(token).not.toContain(address);
    expect(addressToken(" " + address, "lookup")).toBe(token);
    expect(addressToken(address, "feedback")).not.toBe(token);
    vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "different service key");
    expect(addressToken(address, "lookup")).not.toBe(token);
    vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", undefined);
    expect(() => addressToken(address, "lookup")).toThrow(/unavailable/);
  });
  it.each(["count", "insert", "feedback"])(
    "redacts a %s failure and never stores unprotected identifiers",
    async (stage) => {
      state.failure = stage;
      expect((await saveFeedback("A confidential idea.", "hidden@example.test", address)).ok).toBe(
        false,
      );
      expect(state.writes.length).toBe(stage === "insert" ? 1 : 0);
      expect(JSON.stringify(state.writes)).not.toContain(address);
      const logs = JSON.stringify(vi.mocked(console.error).mock.calls);
      expect(logs).not.toMatch(/192\.0|hidden|confidential|v1:|fictional/);
    },
  );
  it("disallows reads without the configured bot credential", async () => {
    vi.stubEnv("FEEDBACK_BOT_TOKEN", undefined);
    expect((await checkBotToken(request()))?.status).toBe(503);
    vi.stubEnv("FEEDBACK_BOT_TOKEN", "test-bot");
    expect((await checkBotToken(request("wrong")))?.status).toBe(401);
    expect((await checkBotToken(request()))?.status).toBe(401);
    expect(await checkBotToken(request("test-bot"))).toBeNull();
  });
  it.each(["lookup_log", "feedback", "upsert"])(
    "releases the cleanup lease on %s errors for a safe retry",
    async (stage) => {
      state.failure = stage;
      expect(await forgetOldAddresses(db)).toBe("failed");
      expect(state.release).toBe(1);
      expect(JSON.stringify(vi.mocked(console.error).mock.calls)).not.toContain(sensitive);
      state.failure = "";
      expect(await forgetOldAddresses(db)).toBe("cleared");
      expect(state.release).toBe(1);
    },
  );
  it("coalesces a name or URL normalized to the same domain", async () => {
    const network = vi.fn(async () => new Response(null, { status: 429 }));
    vi.stubGlobal("fetch", network);
    const [one, two] = await Promise.all([
      runLookup("https://www.vendor.test/docs", address),
      runLookup("Vendor.Test", "192.0.2.99"),
    ]);
    expect(one).toEqual(two);
    expect(network).toHaveBeenCalledOnce();
    expect(state.writes).toEqual([{ ip: addressToken(address, "lookup") }]);
    expect(state.release).toBe(2);
  });
  it.each(["lease", "lookup_aliases", "lookup_log", "count", "insert"])(
    "stops a visitor at a failed %s without buying research",
    async (stage) => {
      state.failure = stage;
      const network = vi.fn();
      vi.stubGlobal("fetch", network);
      const result = await runLookup("vendor.test", address);
      expect(result).toMatchObject({ ok: false, code: "storage_unavailable" });
      expect(network).not.toHaveBeenCalled();
    },
  );
});
describe("scheduled provider boundary", () => {
  const url = "https://api.context.dev/v1/brand/retrieve";
  it.each([402, 429])(
    "stops after %i for the rest of the run and subsequent batches",
    async (status) => {
      const network = vi.fn(async () => new Response(null, { status }));
      vi.stubGlobal("fetch", network);
      const deadline = Date.now() + 60_000;
      await withPaidWindow(db, deadline, "drain", async () => {
        expect(await canStartPaidBatch(db, deadline, 1000)).toBe(true);
        expect((await contextRequest(url, {})).status).toBe(status);
        expect((await contextRequest(url, {})).status).toBe(429);
        expect(await canStartPaidBatch(db, deadline, 1000)).toBe(false);
      });
      expect(await canStartPaidBatch(db, deadline, 1000)).toBe(false);
      expect(network).toHaveBeenCalledOnce();
      expect(state.writes).toHaveLength(1);
    },
  );
  it("refuses scheduled work after the deadline or when pause accounting is unavailable", async () => {
    const network = vi.fn();
    vi.stubGlobal("fetch", network);
    const past = Date.now() - 1;
    await withPaidWindow(db, past, "ingest", async () => {
      expect(await canStartPaidBatch(db, past, 1000)).toBe(false);
      await expect(contextRequest(url, {})).rejects.toThrow(/closed/);
    });
    state.failure = "auto_score_daily";
    expect(await canStartPaidBatch(db, Date.now() + 60_000, 1000)).toBe(false);
    expect(network).not.toHaveBeenCalled();
  });
});
