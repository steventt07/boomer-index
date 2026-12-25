import { describe, expect, it } from "vitest";
import type { PublicFeedRow } from "@/lib/feeds";
import { computeRankPool } from "@/lib/ranking";
import { CURRENT_METHOD_VERSION } from "@/lib/history";
import {
  buildGrill,
  movesThisWeek,
  PROMPTS,
  todayOrder,
  type GrillInput,
  type Mover,
} from "@/lib/roast-grill";
import type { RoastCompany } from "@/lib/roasts";

const now = new Date("2026-12-25T12:00:00Z");
const company = (domain: string, score: number | null): RoastCompany => ({
  domain,
  name: domain,
  logo: null,
  score,
});
const map = (...list: RoastCompany[]) => new Map(list.map((c) => [c.domain, c]));

/** eleven.test sits in place `at` of eleven companies, so its rank is `at * 10`. */
const pool = (domain: string, at: number, size = 11) =>
  computeRankPool(
    Array.from({ length: size }, (_, i) => ({
      domain: i === at ? domain : `other${i}.test`,
      score: 30 + i,
      methodVersion: CURRENT_METHOD_VERSION,
    })),
  );
const mover = (extra: Partial<Mover> = {}): Mover => ({
  domain: "ibm.com",
  delta: 6,
  from: "2026-12-18",
  to: "2026-12-25",
  methodChange: false,
  ...extra,
});
const story = (extra: Partial<PublicFeedRow> = {}): PublicFeedRow => ({
  companyName: "IBM",
  domain: "ibm.com",
  logo: null,
  headline: "IBM says “no comment” on breach & more",
  cveId: null,
  date: "2026-12-20",
  sourceUrl: "https://news.test/a",
  moreCount: 0,
  score: 58,
  industry: null,
  kind: "hack",
  sourceLabel: "Public news",
  ...extra,
});
const input = (extra: Partial<GrillInput> = {}): GrillInput => ({
  now,
  companies: map(company("ibm.com", 60)),
  news: [],
  movers: [],
  poolThen: new Map([["2026-12-18", pool("ibm.com", 4)]]),
  rankedNow: 11,
  today: null,
  ...extra,
});
const texts = (extra: Partial<GrillInput>) => buildGrill(input(extra)).events.map((e) => e.text);

describe("score moves", () => {
  it("uses fixed words and the same scale as the score on the page", () => {
    expect(buildGrill(input({ movers: [mover()] })).events).toEqual([
      expect.objectContaining({
        kind: "score-moved",
        text: "Went from 40% to 60% cooked this week",
        quoted: false,
        sourceUrl: null,
        date: "2026-12-25",
      }),
    ]);
  });
  it("skips a change of method and anything older than this week", () => {
    expect(movesThisWeek([mover({ methodChange: true })], now)).toEqual([]);
    expect(movesThisWeek([mover({ from: "2026-12-10" })], now)).toEqual([]);
    expect(movesThisWeek([mover({ to: "2026-12-20" })], now)).toEqual([]);
    expect(texts({ movers: [mover({ methodChange: true })] })).toEqual([]);
  });
  it("skips moves the company did not make itself", () => {
    // Its own number got better while its place got worse.
    expect(texts({ movers: [mover({ delta: -6 })] })).toEqual([]);
    // The list doubled in size.
    expect(texts({ movers: [mover()], rankedNow: 22 })).toEqual([]);
    // Same place as before.
    expect(texts({ movers: [mover()], companies: map(company("ibm.com", 40)) })).toEqual([]);
  });
  it("skips companies with no place back then or no score now", () => {
    expect(texts({ movers: [mover()], poolThen: new Map() })).toEqual([]);
    expect(texts({ movers: [mover()], companies: map(company("ibm.com", null)) })).toEqual([]);
  });
});

describe("news", () => {
  it("quotes a headline word for word", () => {
    expect(buildGrill(input({ news: [story()] })).events).toEqual([
      expect.objectContaining({
        kind: "news",
        text: "IBM says “no comment” on breach & more",
        quoted: true,
        sourceUrl: "https://news.test/a",
      }),
    ]);
  });
  it("does not present our own wording of a filing as a quote", () => {
    const [event] = buildGrill(input({ news: [story({ sourceLabel: "SEC 8-K" })] })).events;
    expect(event?.quoted).toBe(false);
  });
  it("leaves out flaws, old stories, unknown companies and unsafe links", () => {
    expect(
      texts({
        news: [
          story({ kind: "cve" }),
          story({ date: "2026-11-01" }),
          story({ domain: "unknown.test" }),
          story({ domain: null }),
        ],
      }),
    ).toEqual([]);
    const [event] = buildGrill(input({ news: [story({ sourceUrl: "javascript:x" })] })).events;
    expect(event?.sourceUrl).toBeNull();
  });
  it("puts the newest first", () => {
    const events = buildGrill(input({ news: [story()], movers: [mover()] })).events;
    expect(events.map((e) => e.kind)).toEqual(["score-moved", "news"]);
  });
});

describe("today", () => {
  const known = map(
    company("openai.com", 1),
    company("walmart.com", 60),
    company("stripe.com", 10),
    company("apple.com", null),
    company("somebody-small.test", 99),
  );
  it("only offers well-known companies that have a score", () => {
    expect(
      todayOrder(known, now)
        .map((c) => c.domain)
        .sort(),
    ).toEqual(["openai.com", "stripe.com", "walmart.com"]);
  });
  it("is the same all day for everyone, and changes over the days", () => {
    const first = (iso: string) => todayOrder(known, new Date(iso))[0]?.domain;
    expect(first("2026-12-25T00:00:00Z")).toBe(first("2026-12-25T23:59:59Z"));
    const reversed = new Map([...known].reverse());
    expect(todayOrder(reversed, now)).toEqual(todayOrder(known, now));
    const month = Array.from({ length: 30 }, (_, i) =>
      first(new Date(+now + i * 864e5).toISOString()),
    );
    expect(new Set(month).size).toBe(3);
  });
  it("pairs the company with a prompt that changes at midnight UTC", () => {
    const prompt = (iso: string) =>
      buildGrill(input({ now: new Date(iso), today: company("ibm.com", 60) })).today?.prompt;
    expect(PROMPTS).toContain(prompt("2026-12-25T00:00:00Z"));
    expect(prompt("2026-12-25T00:00:00Z")).toBe(prompt("2026-12-25T23:59:59Z"));
    expect(prompt("2026-12-26T00:00:00Z")).not.toBe(prompt("2026-12-25T23:59:59Z"));
    expect(buildGrill(input()).today).toBeNull();
  });
  it("has about 20 different prompts in the house style", () => {
    expect(new Set(PROMPTS).size).toBe(PROMPTS.length);
    expect(PROMPTS.length).toBeGreaterThanOrEqual(20);
    expect(PROMPTS.join(" ")).not.toMatch(/[\u2013\u2014]|\p{Extended_Pictographic}/u);
  });
});
