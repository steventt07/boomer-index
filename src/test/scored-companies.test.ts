import { CURRENT_METHOD_VERSION } from "@/lib/history";
import { describe, expect, it, vi } from "vitest";
import { cookedLevel } from "@/lib/levels";
import { methodChangedRecently } from "@/lib/leaderboard-history";
import { packCompany, unpackCompanies } from "@/lib/scored-companies";
import { fitRadius, pack } from "@/lib/swarm";

const pages: unknown[][] = [];
vi.mock("@/integrations/supabase/client.server", () => {
  const query: Record<string, unknown> = {};
  for (const step of ["select", "eq", "not", "order"]) query[step] = () => query;
  query["range"] = async (from: number) => ({ data: pages[from / 500] ?? [], error: null });
  return { supabaseAdmin: { from: () => query } };
});
vi.mock("@/lib/logos.server", () => ({
  readBrandLogos: async () => new Map([["b.example", "https://media.brand.dev/spare.png"]]),
}));

const wire = (count: number, score: (i: number) => number) =>
  Array.from({ length: count }, (_, i) =>
    packCompany({
      domain: `c${i}.example`,
      name: `Company ${i}`,
      logo: null,
      score: score(i),
      older: false,
      limited: false,
    }),
  );

describe("the company line data", () => {
  it("survives the trip to the browser", () => {
    const [company] = unpackCompanies([
      packCompany({
        domain: "acme.example",
        name: "STARLIGHT HOLDINGS CORP",
        logo: "https://media.brand.dev/x.png",
        score: 12,
        older: true,
        limited: false,
      }),
    ]);
    expect(company).toMatchObject({
      name: "Starlight Holdings Corp",
      logo: "https://media.brand.dev/x.png",
      score: 12,
      place: 12,
      older: true,
      limited: false,
    });
  });

  it("spreads ties a little, but never into another level or past the ends", () => {
    const list = unpackCompanies(wire(600, (i) => [0, 20, 21, 60, 64, 100][i % 6]!));
    for (const { place, score } of list) {
      expect(Math.abs(place - score)).toBeLessThan(3.21);
      expect(place).toBeGreaterThanOrEqual(0);
      expect(place).toBeLessThanOrEqual(100);
      const level = cookedLevel(score);
      expect(place).toBeGreaterThanOrEqual(level.min - 0.5);
      expect(place).toBeLessThanOrEqual(level.max + 0.5);
    }
    expect(list.map((c) => c.place)).toEqual([...list.map((c) => c.place)].sort((a, b) => a - b));
  });

  it("reads the same ranked scores as the leaderboard, with spare logos", async () => {
    const row = (domain: string, raw: number, method = CURRENT_METHOD_VERSION) => ({
      domain,
      name: domain,
      logo: domain === "b.example" ? null : "https://media.brand.dev/own.png",
      score: raw,
      incomplete: false,
      method_version: method,
      raw_score: String(raw),
      control_filing: null,
    });
    pages[0] = [
      row("a.example", 20),
      row("b.example", 40),
      row("c.example", 60),
      row("d.example", 33, "v9-ecosystem-signals"),
    ];
    const { readScoredCompanies } = await import("@/lib/scored-companies.server");
    const list = unpackCompanies(await readScoredCompanies());
    expect(Object.fromEntries(list.map((c) => [c.domain, [c.score, c.older]]))).toEqual({
      "a.example": [0, false],
      "b.example": [50, false],
      "c.example": [100, false],
      "d.example": [33, true],
    });
    expect(list.find((c) => c.domain === "b.example")!.logo).toMatch(/spare\.png$/);
    // The first import loads a lot of server code, which is slow while every other test file loads too.
  }, 20_000);
});

describe("the swarm", () => {
  it.each([
    { side: "both", length: 1200, room: 150 },
    { side: "one", length: 1370, room: 255 },
  ] as const)("never lets two dots overlap ($side)", ({ side, length, room }) => {
    const list = unpackCompanies(wire(691, (i) => (i * 37) % 101));
    const at = list.map((c) => (c.place / 100) * length);
    const order = list.map((c) => c.index);
    const radius = fitRadius({ at, order, side }, room, 9);
    const { off } = pack({ at, order, radius, side, big: { index: 300, radius: 20 } });
    for (let i = 0; i < at.length; i++) {
      for (let j = i + 1; j < at.length && at[j]! - at[i]! < 40; j++) {
        const need = i === 300 || j === 300 ? radius + 20 : radius * 2;
        const gap = Math.hypot(at[i]! - at[j]!, off[i]! - off[j]!);
        if (gap < need - 0.01) expect.fail(`${i} and ${j} overlap`);
      }
    }
  });
});

describe("biggest movers", () => {
  it("stay hidden until a month has passed since the method changed", () => {
    const changed = "2026-12-19T19:30:00Z";
    expect(methodChangedRecently(Date.parse("2026-12-25"), changed)).toBe(true);
    expect(methodChangedRecently(Date.parse("2027-02-01"), changed)).toBe(false);
  });
});

it("keeps fractional raw order when several current companies display the same percentile", () => {
  const companies = [
    ["a.example", 12],
    ["z.example", 10.666667],
  ] as const;
  const rows = companies.map(([domain, rawScore]) =>
    packCompany({
      domain,
      name: domain,
      logo: null,
      score: 0,
      limited: false,
      older: false,
      rawScore,
    }),
  );
  expect(unpackCompanies(rows).map((r) => r.domain)).toEqual(["z.example", "a.example"]);
});
