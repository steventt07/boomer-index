import { afterEach, describe, expect, it, vi } from "vitest";

const catalogPayload = (cveID = "CVE-2026-0001") => ({
  vulnerabilities: [
    {
      cveID,
      vendorProject: "Example",
      product: "Widget",
      vulnerabilityName: "Test vuln",
      dateAdded: "2026-12-01",
    },
  ],
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.resetModules();
});

describe("cisa.server loadCisaCatalog", () => {
  it("returns null when uncached and fetch fails", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response("err", { status: 503 })),
    );
    const { loadCisaCatalog } = await import("@/lib/cisa.server");
    expect(await loadCisaCatalog()).toBeNull();
  });

  it("falls back to stale cached catalog within 24h when refresh fails", async () => {
    vi.useFakeTimers();
    const start = Date.UTC(2026, 11, 5, 0, 0, 0);
    vi.setSystemTime(start);

    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(JSON.stringify(catalogPayload("CVE-2026-1111")), { status: 200 }),
      )
      .mockResolvedValueOnce(new Response("down", { status: 502 }))
      .mockResolvedValueOnce(new Response("down", { status: 502 }));
    vi.stubGlobal("fetch", fetchMock);

    const { loadCisaCatalog } = await import("@/lib/cisa.server");
    const first = await loadCisaCatalog();
    expect(first?.map((i) => i.cveID)).toEqual(["CVE-2026-1111"]);

    // 7h later (> 6h cache, < 24h stale fallback)
    vi.setSystemTime(start + 7 * 3_600_000);
    const stale = await loadCisaCatalog();
    expect(stale).toEqual(first);

    // 25h later (> 24h stale fallback)
    vi.setSystemTime(start + 25 * 3_600_000);
    expect(await loadCisaCatalog()).toBeNull();
  });
});
