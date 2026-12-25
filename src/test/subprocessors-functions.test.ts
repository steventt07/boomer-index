import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { clearAllServerCachesForTest } from "@/lib/server-cache";
import { getSubprocessors } from "@/lib/subprocessors.functions";

const mocks = vi.hoisted(() => ({ read: vi.fn() }));
vi.mock("@tanstack/react-start", () => ({
  createServerFn: () => ({
    validator: (validate: (input: unknown) => unknown) => ({
      handler:
        (handler: (input: { data: unknown }) => unknown) => async (input: { data: unknown }) =>
          handler({ data: validate(input.data) }),
    }),
  }),
}));
vi.mock("@/lib/subprocessors.server", () => ({
  readSubprocessors: mocks.read,
  pendingSubprocessors: () => ({
    status: "pending",
    sourceUrl: null,
    fetchedAt: null,
    summary: null,
    usedByCount: 0,
    vendors: [],
  }),
}));
const pending = {
  status: "pending",
  sourceUrl: null,
  fetchedAt: null,
  summary: null,
  usedByCount: 0,
  vendors: [],
};
beforeEach(() => {
  clearAllServerCachesForTest();
  mocks.read.mockResolvedValue(pending);
  vi.stubGlobal(
    "fetch",
    vi.fn(() => {
      throw new Error("No paid calls in public reads");
    }),
  );
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

describe("public sub-processor function", () => {
  it("uses the existing strict domain validation and normalizes case/whitespace", async () => {
    expect(await getSubprocessors({ data: { domain: "  Client.EXAMPLE  " } })).toEqual(pending);
    expect(mocks.read).toHaveBeenCalledWith("client.example");
    expect(fetch).not.toHaveBeenCalled();
  });
  it.each(["localhost", "https://client.example", "client..example", "client.example/path"])(
    "rejects invalid domain %s before reading",
    async (domain) => {
      await expect(getSubprocessors({ data: { domain } })).rejects.toThrow();
      expect(mocks.read).not.toHaveBeenCalled();
      expect(fetch).not.toHaveBeenCalled();
    },
  );
  it("returns only a neutral pending response when a database read fails", async () => {
    mocks.read.mockRejectedValue(new Error("PRIVATE_KEY_AND_ERROR"));
    const response = await getSubprocessors({ data: { domain: "client.example" } });
    expect(response).toEqual(pending);
    expect(JSON.stringify(response)).not.toContain("PRIVATE_KEY_AND_ERROR");
    expect(fetch).not.toHaveBeenCalled();
  });
});
