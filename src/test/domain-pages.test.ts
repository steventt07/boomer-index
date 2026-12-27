import { describe, it, expect } from "vitest";
import { latestIncidents, sitemapCompanies } from "@/lib/domain-pages.server";

type Row = Record<string, string | number | null>;
function fixtures(raw: Row[]) {
  return {
    from: () => {
      let rows = raw.slice();
      const order: Array<[string, number]> = [];
      const query = {
        select: () => query,
        eq: () => query,
        is: () => query,
        not: () => query,
        gte: () => query,
        lte: () => query,
        gt: (key: string, x: string) => {
          rows = rows.filter((r) => String(r[key]) > x);
          return query;
        },
        in: (key: string, values: string[]) => {
          rows = rows.filter((r) => values.includes(String(r[key])));
          return query;
        },
        order: (key: string, opts?: { ascending: boolean }) => {
          order.push([key, opts?.ascending === false ? -1 : 1]);
          return query;
        },
        limit: async (n: number) => ({
          error: null,
          data: rows
            .sort((a, b) => {
              for (const [key, k] of order) {
                const d = String(a[key]).localeCompare(String(b[key]));
                if (d) return k * d;
              }
              return 0;
            })
            .slice(0, n),
        }),
      };
      return query;
    },
  } as unknown as Parameters<typeof sitemapCompanies>[0];
}
describe("bounded domain reads", () => {
  it.each([1200, 2100])(
    "includes all %i eligible sitemap records even at one timestamp",
    async (n) => {
      const input = Array.from({ length: n }, (_, i) => ({
        domain: "d" + String(i).padStart(5, "0") + ".test",
        scored_at: "2026-11-01",
      }));
      const result = await sitemapCompanies(fixtures([...input].reverse()));
      expect(result).toEqual(input);
    },
  );
  it.each([5, 20] as const)(
    "takes the same latest %i records with or without a noisy neighbour",
    async (n) => {
      const rows = (domain: string, count: number) =>
        Array.from({ length: count }, (_, i) => ({
          id: "src-" + i,
          domain,
          cve_id: null,
          published_on: i === 0 ? "2026-10-01" : "2026-10-02",
          headline: "entry " + i,
        }));
      const db = fixtures([...rows("a.test", 1110), ...rows("b.test", 3), ...rows("c.test", 29)]);
      const now = Date.parse("2026-12-12");
      const domains = ["a.test", "b.test", "c.test"];
      const all = await latestIncidents(db, domains, now, n);
      expect(all.length).toBe(n * 2 + 3);
      for (const domain of domains)
        expect(all.filter((r) => r.domain === domain)).toEqual(
          await latestIncidents(db, [domain], now, n),
        );
    },
  );
});
