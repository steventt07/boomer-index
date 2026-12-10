import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AI_LABS, YC_COMPANIES } from "@/lib/cohorts";
import { FORTUNE_500 } from "@/lib/fortune500";
import { BROKEN_LOGO_URLS, TINY_LOGO_URLS } from "@/lib/logos";
import { fillMissingLogos, readBrandLogos } from "@/lib/logos.server";
import { WORDMARK_LOGO_URLS } from "@/lib/wordmark-logos";

const mock = vi.hoisted(() => ({
  brandLogos: [] as Array<{ domain: string; logo: string | null; fetched_at?: string }>,
  lookups: [] as Array<{ domain: string; logo: string | null }>,
  feedItems: [] as Array<{ id: number; domain: string | null }>,
  inBatchSizes: [] as number[],
  pageRanges: [] as Array<{ table: string; from: number; to: number }>,
  brandUpserts: [] as Array<{ domain: string; logo: string | null; fetched_at?: string }>,
  lookupUpdates: [] as Array<{ domain: string; logo: string | null }>,
  fetchBrandLogo: vi.fn(
    async (
      domain: string,
      _options?: { excludeUrls?: ReadonlySet<string> | undefined },
    ): Promise<{ status: number; logo: string | null }> => ({
      status: 200,
      logo: `https://cdn.example/${domain}.png`,
    }),
  ),
}));

vi.mock("@/lib/boomer.server", () => ({
  fetchBrandLogo: mock.fetchBrandLogo,
}));

vi.mock("@/integrations/supabase/client.server", () => {
  class Query {
    filters: Array<(row: Record<string, unknown>) => boolean> = [];
    start = 0;
    end = Infinity;
    pendingUpdate: { logo: string | null } | null = null;
    constructor(readonly table: string) {}
    select() {
      return this;
    }
    in(column: string, values: string[]) {
      mock.inBatchSizes.push(values.length);
      this.filters.push((row) => values.includes(String(row[column])));
      return this;
    }
    not(column: string, _op: string, value: unknown) {
      this.filters.push((row) => row[column] !== value);
      return this;
    }
    order() {
      return this;
    }
    range(from: number, to: number) {
      this.start = from;
      this.end = to;
      mock.pageRanges.push({ table: this.table, from, to });
      return this;
    }
    upsert(rows: Array<{ domain: string; logo: string | null }>) {
      if (this.table === "brand_logos") mock.brandUpserts.push(...rows);
      return Promise.resolve({ error: null });
    }
    update(patch: { logo: string | null }) {
      this.pendingUpdate = patch;
      return this;
    }
    eq(column: string, value: string) {
      if (this.table === "lookups" && column === "domain" && this.pendingUpdate) {
        mock.lookupUpdates.push({ domain: value, logo: this.pendingUpdate.logo });
        this.pendingUpdate = null;
      }
      return Promise.resolve({ error: null });
    }
    then<T = unknown>(resolve: (value: { data: unknown[]; error: null }) => T) {
      const source =
        this.table === "brand_logos"
          ? mock.brandLogos
          : this.table === "lookups"
            ? mock.lookups
            : mock.feedItems;
      const filtered = source
        .filter((row) => this.filters.every((fn) => fn(row as Record<string, unknown>)))
        .slice(this.start, this.end === Infinity ? undefined : this.end + 1);
      return Promise.resolve({ data: filtered, error: null }).then(resolve);
    }
  }
  return {
    supabaseAdmin: {
      from: (table: string) => new Query(table),
    },
  };
});

beforeEach(() => {
  mock.brandLogos = [];
  mock.lookups = [];
  mock.feedItems = [];
  mock.inBatchSizes = [];
  mock.pageRanges = [];
  mock.brandUpserts = [];
  mock.lookupUpdates = [];
  mock.fetchBrandLogo.mockClear();
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("logos.server", () => {
  it("deduplicates domains, filters broken URLs, and chunks readBrandLogos in batches <= 200", async () => {
    const broken = [...BROKEN_LOGO_URLS][0]!;
    const domains = Array.from({ length: 450 }, (_, i) => `company-${i}.example`);
    mock.brandLogos = [
      { domain: "company-0.example", logo: "https://cdn.example/0.png" },
      { domain: "company-1.example", logo: broken },
      { domain: "company-449.example", logo: "https://cdn.example/449.png" },
    ];
    const logos = await readBrandLogos([...domains, "company-0.example", "company-1.example"]);
    expect(mock.inBatchSizes).toEqual([200, 200, 50]);
    expect(logos.get("company-0.example")).toBe("https://cdn.example/0.png");
    expect(logos.has("company-1.example")).toBe(false);
    expect(logos.get("company-449.example")).toBe("https://cdn.example/449.png");
  });

  it("paginates brand_logos and lookups beyond 1000 rows before calling fetchBrandLogo", async () => {
    vi.stubEnv("CONTEXT_DEV_API_KEY", "test-key");
    const allCatalogDomains = [
      ...new Set([
        ...AI_LABS.map((c) => c.domain),
        ...YC_COMPANIES.map((c) => c.domain),
        ...FORTUNE_500.map((c) => c.domain),
      ]),
    ];
    mock.brandLogos = [
      ...Array.from({ length: 1005 }, (_, i) => ({ domain: `cached-${i}.example`, logo: null })),
      ...allCatalogDomains.map((domain) => ({
        domain,
        logo: `https://cdn.example/${domain}.png`,
      })),
    ];
    const filled = await fillMissingLogos(5);
    expect(filled).toBe(0);
    expect(mock.fetchBrandLogo).not.toHaveBeenCalled();
    expect(mock.pageRanges).toContainEqual({ table: "brand_logos", from: 1000, to: 1999 });
  });

  it("prioritizes repairing broken/tiny logos (excluding old bad URLs) and backfills missing AI Labs & YC domains", async () => {
    vi.stubEnv("CONTEXT_DEV_API_KEY", "test-key");
    const broken = [...BROKEN_LOGO_URLS][0]!;
    const tiny = [...TINY_LOGO_URLS][0]!;
    mock.lookups = [{ domain: "ibm.com", logo: broken }];
    mock.brandLogos = [{ domain: "aboutschwab.com", logo: tiny }];

    const filled = await fillMissingLogos(4);
    expect(filled).toBe(4);

    // First two calls repair ibm.com & aboutschwab.com with bad URL exclusions
    expect(mock.fetchBrandLogo).toHaveBeenNthCalledWith(1, "ibm.com", {
      excludeUrls: new Set([broken]),
    });
    expect(mock.fetchBrandLogo).toHaveBeenNthCalledWith(2, "aboutschwab.com", {
      excludeUrls: new Set([tiny]),
    });
    // Remaining budget starts backfilling AI Labs / YC domains
    expect(mock.fetchBrandLogo).toHaveBeenNthCalledWith(3, AI_LABS[0]!.domain);
    expect(mock.fetchBrandLogo).toHaveBeenNthCalledWith(4, AI_LABS[1]!.domain);
    // Lookup logo column is repaired in place without disturbing brand_logos cache
    expect(mock.lookupUpdates).toEqual([
      { domain: "ibm.com", logo: "https://cdn.example/ibm.com.png" },
    ]);
  });

  describe("one-time wordmark upgrades", () => {
    const [wordmarkA, wordmarkB] = [...WORDMARK_LOGO_URLS];
    const catalogWithLogos = () =>
      [
        ...new Set([
          ...AI_LABS.map((c) => c.domain),
          ...YC_COMPANIES.map((c) => c.domain),
          ...FORTUNE_500.map((c) => c.domain),
        ]),
      ].map((domain) => ({ domain, logo: `https://cdn.example/${domain}.png` }));

    it("refetches audited wordmarks without exclusions and replaces the lookup logo", async () => {
      vi.stubEnv("CONTEXT_DEV_API_KEY", "test-key");
      mock.lookups = [{ domain: "wordmark.example", logo: wordmarkA! }];
      mock.brandLogos = catalogWithLogos();

      await fillMissingLogos(5);

      expect(mock.fetchBrandLogo).toHaveBeenCalledTimes(1);
      expect(mock.fetchBrandLogo).toHaveBeenCalledWith("wordmark.example");
      expect(mock.lookupUpdates).toEqual([
        { domain: "wordmark.example", logo: "https://cdn.example/wordmark.example.png" },
      ]);
      expect(mock.brandUpserts[0]).toMatchObject({
        domain: "wordmark.example",
        logo: "https://cdn.example/wordmark.example.png",
      });
    });

    it("keeps the existing wordmark when no better logo is found", async () => {
      vi.stubEnv("CONTEXT_DEV_API_KEY", "test-key");
      mock.fetchBrandLogo.mockResolvedValueOnce({ status: 404, logo: null });
      mock.lookups = [{ domain: "wordmark.example", logo: wordmarkA! }];
      mock.brandLogos = catalogWithLogos();

      await fillMissingLogos(5);

      expect(mock.lookupUpdates).toEqual([]);
      expect(mock.brandUpserts[0]).toMatchObject({ domain: "wordmark.example", logo: wordmarkA });
    });

    it("skips domains already refetched since the audit", async () => {
      vi.stubEnv("CONTEXT_DEV_API_KEY", "test-key");
      mock.lookups = [{ domain: "done.example", logo: wordmarkA! }];
      mock.brandLogos = [
        ...catalogWithLogos(),
        { domain: "done.example", logo: wordmarkA!, fetched_at: "2026-12-11T00:00:00Z" },
        { domain: "stale.example", logo: wordmarkB!, fetched_at: "2026-11-01T00:00:00Z" },
      ];

      await fillMissingLogos(5);

      expect(mock.fetchBrandLogo).toHaveBeenCalledTimes(1);
      expect(mock.fetchBrandLogo).toHaveBeenCalledWith("stale.example");
    });
  });
});
