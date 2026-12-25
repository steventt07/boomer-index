import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { backfillIndustries } from "@/lib/industry-backfill.server";

const db = vi.hoisted(() => {
  const state = {
    rows: [] as Array<{ domain: string; industry: string | null; industry_raw: string | null }>,
    acquired: true,
    writeError: false,
  };
  const query = {
    eq: () => query,
    maybeSingle: async () => ({ data: null, error: null }),
    upsert: async () => ({ error: null }),
    select: vi.fn(() => query),
    is: vi.fn(() => query),
    order: vi.fn(() => query),
    limit: vi.fn(async (_limit: number) => ({ data: state.rows.slice(0, _limit), error: null })),
  };
  const rpc = vi.fn(async (name: string, _args: unknown) => ({
    data: name === "acquire_job_lease" ? state.acquired : true,
    error: name === "set_lookup_industry" && state.writeError ? { message: "write failed" } : null,
  }));
  return { state, query, rpc, from: vi.fn(() => query) };
});
vi.mock("@/integrations/supabase/client.server", () => ({ supabaseAdmin: db }));

beforeEach(() => {
  vi.stubEnv("CONTEXT_DEV_API_KEY", "unit-test-only");
  db.state.rows = [{ domain: "linear.app", industry: null, industry_raw: null }];
  db.state.acquired = true;
  db.state.writeError = false;
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.clearAllMocks();
});

const writes = () => db.rpc.mock.calls.filter(([name]) => name === "set_lookup_industry");
const respond = (brand: unknown, status = 200) =>
  new Response(JSON.stringify({ brand }), { status });

describe("industry backfill", () => {
  it("checks oldest scored rows with default 25 limit and stores normalized/raw industry atomically", async () => {
    const fetchMock = vi.fn(async () =>
      respond({ industries: { eic: [{ industry: "Finance", subindustry: "Banking" }] } }),
    );
    vi.stubGlobal("fetch", fetchMock);
    expect(await backfillIndustries()).toEqual({
      checked: 1,
      categorized: 1,
      uncategorized: 0,
      failed: 0,
    });
    expect(db.query.is).toHaveBeenCalledWith("industry_checked_at", null);
    expect(db.query.order).toHaveBeenCalledWith("scored_at", {
      ascending: true,
      nullsFirst: false,
    });
    expect(db.query.limit).toHaveBeenCalledWith(25);
    expect(writes()).toEqual([
      [
        "set_lookup_industry",
        expect.objectContaining({
          p_domain: "linear.app",
          p_industry: "Finance",
          p_raw: '[{"industry":"Finance","subindustry":"Banking"}]',
          p_checked_only: false,
          p_checked_at: expect.any(String),
        }),
      ],
    ]);
    expect(fetchMock).toHaveBeenCalledWith(
      "https://api.context.dev/v1/brand/retrieve",
      expect.objectContaining({
        body: JSON.stringify({ type: "by_domain", domain: "linear.app", maxSpeed: true }),
      }),
    );
  });

  it.each([{}, { industries: null }, { industries: { eic: [] } }])(
    "marks empty industries checked and Uncategorized: %j",
    async (brand) => {
      vi.stubGlobal(
        "fetch",
        vi.fn(async () => respond(brand)),
      );
      expect(await backfillIndustries()).toEqual({
        checked: 1,
        categorized: 0,
        uncategorized: 1,
        failed: 0,
      });
      expect(writes()[0]?.[1]).toEqual(
        expect.objectContaining({ p_checked_at: expect.any(String) }),
      );
      expect(writes()[0]?.[1]).not.toHaveProperty("p_industry");
    },
  );

  it.each([500, 201])("leaves non-200 status %s unchecked for retry", async (status) => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => respond(null, status)),
    );
    expect(await backfillIndustries()).toEqual({
      checked: 0,
      categorized: 0,
      uncategorized: 0,
      failed: 1,
    });
    expect(writes()).toHaveLength(0);
  });

  it("uses a 15-second timeout and leaves timed-out rows unchecked", async () => {
    const timeout = vi.spyOn(AbortSignal, "timeout");
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        throw new DOMException("Timeout", "TimeoutError");
      }),
    );
    expect((await backfillIndustries()).failed).toBe(1);
    expect(timeout).toHaveBeenCalledWith(15_000);
    expect(writes()).toHaveLength(0);
    timeout.mockRestore();
  });

  it.each([402, 429])(
    "stops new requests after %s, with at most three already in flight",
    async (status) => {
      db.state.rows = Array.from({ length: 8 }, (_, i) => ({
        domain: `company${i}.com`,
        industry: null,
        industry_raw: null,
      }));
      const fetchMock = vi.fn(async () => respond(null, status));
      vi.stubGlobal("fetch", fetchMock);
      expect(await backfillIndustries()).toEqual({
        checked: 0,
        categorized: 0,
        uncategorized: 0,
        failed: 3,
      });
      expect(fetchMock).toHaveBeenCalledTimes(3);
      expect(writes()).toHaveLength(0);
    },
  );

  it("skips provider calls for existing raw data and sets only the check date", async () => {
    db.state.rows = [{ domain: "linear.app", industry: "Tech/Software", industry_raw: "[]" }];
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    expect((await backfillIndustries()).checked).toBe(1);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(writes()[0]?.[1]).toEqual(expect.objectContaining({ p_checked_only: true }));
  });

  it("limits parallel calls to three and processes no more than 25 rows", async () => {
    db.state.rows = Array.from({ length: 30 }, (_, i) => ({
      domain: `company${i}.com`,
      industry: null,
      industry_raw: null,
    }));
    let active = 0;
    let peak = 0;
    const fetchMock = vi.fn(async () => {
      active += 1;
      peak = Math.max(peak, active);
      await new Promise((resolve) => setTimeout(resolve, 1));
      active -= 1;
      return respond({ industries: { eic: [{ industry: "Technology" }] } });
    });
    vi.stubGlobal("fetch", fetchMock);
    expect((await backfillIndustries(100)).checked).toBe(25);
    expect(peak).toBe(3);
    expect(fetchMock).toHaveBeenCalledTimes(25);
  });

  it("does no work when the lease is held, key is missing, or limit is zero", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    db.state.acquired = false;
    expect((await backfillIndustries()).checked).toBe(0);
    expect(db.query.select).not.toHaveBeenCalled();
    vi.stubEnv("CONTEXT_DEV_API_KEY", "");
    await backfillIndustries();
    await backfillIndustries(0);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("counts failed writes as retryable and always releases the lease", async () => {
    db.state.writeError = true;
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => respond({})),
    );
    expect((await backfillIndustries()).failed).toBe(1);
    expect(db.rpc).toHaveBeenLastCalledWith(
      "release_job_lease",
      expect.objectContaining({ p_name: "industry-backfill" }),
    );
  });
});
