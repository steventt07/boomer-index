import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Route } from "@/routes/api/public/feedback";

const mock = vi.hoisted(() => ({
  auth: vi.fn(async (_req: Request): Promise<Response | null> => null),
  items: [] as Array<Record<string, unknown>>,
  updatedRow: null as Record<string, unknown> | null,
  fromCalls: 0,
}));

vi.mock("@tanstack/react-router", () => ({
  createFileRoute: () => (config: unknown) => config,
}));

vi.mock("@/lib/feedback.server", () => ({
  checkBotToken: mock.auth,
}));

vi.mock("@/integrations/supabase/client.server", () => ({
  supabaseAdmin: {
    from: () => {
      mock.fromCalls += 1;
      const chain = {
        select: () => chain,
        order: () => chain,
        limit: () => chain,
        eq: () => chain,
        update: () => chain,
        maybeSingle: async () => ({ data: mock.updatedRow, error: null }),
        then: (resolve: (value: { data: unknown[]; error: null }) => unknown) =>
          Promise.resolve({ data: mock.items, error: null }).then(resolve),
      };
      return chain;
    },
  },
}));

const handlers = (
  Route as unknown as {
    server: {
      handlers: {
        GET: (arg: { request: Request }) => Promise<Response>;
        PATCH: (arg: { request: Request }) => Promise<Response>;
      };
    };
  }
).server.handlers;

beforeEach(() => {
  mock.auth.mockResolvedValue(null);
  mock.items = [{ id: "11111111-1111-4111-8111-111111111111", status: "new", message: "hello" }];
  mock.updatedRow = null;
  mock.fromCalls = 0;
});

afterEach(() => {
  vi.clearAllMocks();
});

describe("/api/public/feedback", () => {
  it("rejects invalid status query param with 400 and accepts valid statuses", async () => {
    const bad = await handlers.GET({
      request: new Request("http://localhost/api/public/feedback?status=bogus"),
    });
    expect(bad.status).toBe(400);
    expect(mock.fromCalls).toBe(0);

    const good = await handlers.GET({
      request: new Request("http://localhost/api/public/feedback?status=all"),
    });
    expect(good.status).toBe(200);
    expect(await good.json()).toEqual({ ok: true, items: mock.items });
  });

  it("returns 404 when PATCH finds no matching feedback id and 200 when updated", async () => {
    const id = "11111111-1111-4111-8111-111111111111";
    const missing = await handlers.PATCH({
      request: new Request("http://localhost/api/public/feedback", {
        method: "PATCH",
        body: JSON.stringify({ id, status: "done" }),
      }),
    });
    expect(missing.status).toBe(404);

    mock.updatedRow = { id };
    const found = await handlers.PATCH({
      request: new Request("http://localhost/api/public/feedback", {
        method: "PATCH",
        body: JSON.stringify({ id, status: "done", bot_note: "Fixed" }),
      }),
    });
    expect(found.status).toBe(200);
    expect(await found.json()).toEqual({ ok: true });
  });
});
