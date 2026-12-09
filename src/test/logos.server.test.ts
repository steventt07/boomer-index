import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FORTUNE_500 } from "@/lib/fortune500";
import { fillMissingLogos, readBrandLogos } from "@/lib/logos.server";

const mock = vi.hoisted(() => ({
  brandLogos: [] as Array<{ domain: string; logo: string | null }>,
  lookups: [] as Array<{ domain: string; logo: string | null }>,
  feedItems: [] as Array<{ id: number; domain: string | null }>,
  inBatchSizes: [] as number[],
  pageRanges: [] as Array<{ table: string; from: number; to: number }>,
  fetchBrandLogo: vi.fn(async (domain: string) => ({
    status: 200,
    logo: `https://cdn.example/${domain}.png`,
  })),
}));

vi.mock("@/lib/boomer.server", () => ({
  fetchBrandLogo: mock.fetchBrandLogo,
}));

vi.mock("@/integrations/supabase/client.server", () => {
  class Query {
    filters: Array<(row: Record<string, unknown>) => boolean> = [];
    start = 0;
    end = Infinity;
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
    upsert() {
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
  mock.fetchBrandLogo.mockClear();
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("logos.server", () => {
  it("deduplicates domains and chunks readBrandLogos in batches <= 200", async () => {
    const domains = Array.from({ length: 450 }, (_, i) => `company-${i}.example`);
    mock.brandLogos = [
      { domain: "company-0.example", logo: "https://cdn.example/0.png" },
      { domain: "company-449.example", logo: "https://cdn.example/449.png" },
    ];
    const logos = await readBrandLogos([...domains, "company-0.example", "company-1.example"]);
    expect(mock.inBatchSizes).toEqual([200, 200, 50]);
    expect(logos.get("company-0.example")).toBe("https://cdn.example/0.png");
    expect(logos.get("company-449.example")).toBe("https://cdn.example/449.png");
  });

  it("paginates brand_logos and lookups beyond 1000 rows before calling fetchBrandLogo", async () => {
    vi.stubEnv("CONTEXT_DEV_API_KEY", "test-key");
    mock.brandLogos = [
      ...Array.from({ length: 1005 }, (_, i) => ({ domain: `cached-${i}.example`, logo: null })),
      ...FORTUNE_500.map((c) => ({
        domain: c.domain,
        logo: `https://cdn.example/${c.domain}.png`,
      })),
    ];
    const filled = await fillMissingLogos(5);
    expect(filled).toBe(0);
    expect(mock.fetchBrandLogo).not.toHaveBeenCalled();
    expect(mock.pageRanges).toContainEqual({ table: "brand_logos", from: 1000, to: 1999 });
  });
});
