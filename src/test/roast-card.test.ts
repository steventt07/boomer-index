import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  buildGenericRoastCardSvg,
  buildRoastCardSvg,
  fitBody,
  measure,
  oklchHex,
} from "@/lib/roast-card";
import type { Roast } from "@/lib/roasts";
import { SAMPLE_ROASTS } from "@/lib/roasts-fixtures";
import { Route } from "@/routes/api/public/og-roast.{$id}[.]png";

const readRoast = vi.hoisted(() => vi.fn());
vi.mock("@tanstack/react-router", () => ({ createFileRoute: () => (config: unknown) => config }));
vi.mock("@/lib/roasts.server", () => ({ readRoast }));

type Handler = (arg: { params: { id: string } }) => Promise<Response>;
const { GET, HEAD } = (
  Route as unknown as { server: { handlers: { GET: Handler; HEAD: Handler } } }
).server.handlers;

const base = SAMPLE_ROASTS[0]!;
const say = (body: string, more: Partial<Roast> = {}): Roast => ({ ...base, body, ...more });
const LONG = "They shipped a fax machine with a subscription and called it the cloud. "
  .repeat(6)
  .slice(0, 400);

describe("roast share card", () => {
  it.each([
    ["20 characters", "Oracle: still faxing", 96],
    ["400 characters", LONG, 36],
    ["400 wide letters", "W".repeat(400), 24],
  ])("fits %s", (_, body, atLeast) => {
    const { size, lines } = fitBody(body);
    expect(size).toBeGreaterThanOrEqual(atLeast);
    expect(lines.length * size * 1.25).toBeLessThanOrEqual(360);
    for (const line of lines) expect(measure(line, size)).toBeLessThanOrEqual(1056);
  });

  it("keeps every word of a normal roast, and cuts only absurd ones", () => {
    expect(fitBody(LONG).lines.join(" ")).toBe(LONG.trim());
    expect(fitBody("W".repeat(2000)).lines.at(-1)).toMatch(/…$/);
  });

  it("keeps the writer's line breaks, each on its own line", () => {
    const svg = buildRoastCardSvg(say("First line\nSecond line\n\nFourth line"));
    const at = (words: string) => Number(svg.match(new RegExp(`y="(\\d+)"[^>]*>${words}<`))![1]);
    expect(at("Second line")).toBeGreaterThan(at("First line"));
    // The blank line leaves twice the gap.
    expect(at("Fourth line") - at("Second line")).toBeCloseTo(
      2 * (at("Second line") - at("First line")),
      -1,
    );
  });

  it.each([
    ["ten short lines", Array.from({ length: 10 }, (_, i) => `Line ${i + 1}`).join("\n")],
    ["ten lines at full length", `${"Short one\n".repeat(9)}${"long words here ".repeat(20)}`],
  ])("fits %s without cutting any", (_, body) => {
    const trimmed = body.trim().slice(0, 400).trim();
    const { size, lines } = fitBody(trimmed);
    expect(lines.length * size * 1.25).toBeLessThanOrEqual(360);
    expect(lines.join(" ").replace(/\s+/g, " ")).toBe(trimmed.replace(/\s+/g, " "));
  });

  it("names the company, score, roaster and that it is a joke", () => {
    const svg = buildRoastCardSvg(base);
    for (const words of ["Oracle", "4%", "cooked", "@fax_machine_fan", "Boomer Index"]) {
      expect(svg).toContain(words);
    }
    expect(svg).toContain("A visitor’s joke, not a finding");
  });

  it("says when an agent wrote it, and always fits beside our name", () => {
    const agent = "W".repeat(30);
    const svg = buildRoastCardSvg({
      ...SAMPLE_ROASTS[0]!,
      author: { handle: "w".repeat(20), burns: 0 },
      agent,
    });
    const [, size, signed] = /y="574"[^>]*font-size="(\d+)"[^>]*>([^<]+)</.exec(svg)!;
    expect(signed).toBe(`@${"w".repeat(20)}’s AI agent, ${agent}`);
    expect(measure(signed!, Number(size))).toBeLessThan(800);
    expect(svg).not.toContain("A visitor’s joke");
  });
  it("escapes and cleans everything visitors and companies can write", () => {
    const svg = buildRoastCardSvg(
      say(`<script>x</script> "&" 5 < 6 \u202e\u0007 🔥`, {
        company: { ...base.company, name: `A&B "<Co>"` },
      }),
    );
    expect(svg).not.toContain("<script");
    expect(svg).not.toContain("<Co>");
    expect(svg).toContain("&quot;&amp;&quot; 5 &lt; 6");
    expect(svg).toContain("A&amp;B");
    for (const gone of ["\u202e", "\u0007", "🔥"]) expect(svg).not.toContain(gone);
  });

  it("says to open it when the font cannot draw it", () => {
    expect(buildRoastCardSvg(say("これは冗談ですよ、本当に"))).toContain("Open this roast");
  });

  it("copes with no score", () => {
    const svg = buildRoastCardSvg(say("hm", { company: { ...base.company, score: null } }));
    expect(svg).toContain("No score yet");
  });

  it("uses the site's heat colours", () => {
    expect(oklchHex([0, 0, 0])).toBe("#000000");
    expect(oklchHex([1, 0, 0])).toBe("#ffffff");
    expect(oklchHex([0.62796, 0.25768, 29.23])).toBe("#ff0000");
  });
});

describe("/api/public/og-roast/$id.png", () => {
  beforeEach(() => {
    readRoast.mockReset();
  });

  const size = async (response: Response) => {
    const view = new DataView(await response.arrayBuffer());
    return [view.getUint32(16), view.getUint32(20)];
  };

  it("draws a 1200 x 630 picture that caches briefly", async () => {
    readRoast.mockResolvedValue({ enabled: true, roast: base, replies: [] });
    const response = await GET({ params: { id: base.id } });
    expect(response.headers.get("content-type")).toBe("image/png");
    expect(response.headers.get("cache-control")).toBe("public, max-age=300, s-maxage=600");
    expect(await size(response)).toEqual([1200, 630]);
    expect((await HEAD({ params: { id: base.id } })).body).toBeNull();
  });

  it("gives the generic card for held, removed, missing, closed and junk", async () => {
    const generic = (await (await GET({ params: { id: "junk" } })).arrayBuffer()).byteLength;
    expect(readRoast).not.toHaveBeenCalled();
    for (const answer of [{ enabled: true, roast: null, replies: [] }, { enabled: false }]) {
      readRoast.mockResolvedValue(answer);
      const response = await GET({ params: { id: base.id } });
      expect((await response.arrayBuffer()).byteLength).toBe(generic);
    }
    expect(buildGenericRoastCardSvg()).not.toContain("cooked");
  });

  it("does not cache the generic card when the read failed", async () => {
    readRoast.mockRejectedValue(new Error("down"));
    const response = await GET({ params: { id: base.id } });
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
  });
});
