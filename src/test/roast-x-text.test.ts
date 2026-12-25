import { describe, expect, it } from "vitest";
import {
  costLine,
  grillPost,
  minGapMinutes,
  nextDue,
  postingDay,
  postsPerDay,
  roastPost,
  X_MAX,
  xLength,
} from "@/lib/roast-x-text";
import type { Roast } from "@/lib/roasts";
import { SAMPLE_COMPANIES, SAMPLE_ROASTS } from "@/lib/roasts-fixtures";

const base = SAMPLE_ROASTS[0]!;
const roast = (extra: Partial<Roast> = {}): Roast => ({ ...base, agent: null, ...extra });
const named = (name: string) => ({ ...SAMPLE_COMPANIES.oracle, name });
const textOf = (r: Roast) => {
  const post = roastPost(r);
  if (!post.ok) throw new Error(post.message);
  return post.text;
};

describe("xLength", () => {
  it.each([
    ["Hello, world! 👋", 16], // the example in X's documentation
    ["https://example.com/very/long/path", 23],
    ["see https://a.example and https://b.example", 4 + 23 + 5 + 23],
    ["👾", 2],
    ["🙋🏽", 2],
    ["👨‍👩‍👧‍👦", 2],
    ["🇺🇸", 2],
    ["1️⃣", 2],
    ["日本語", 6],
    ["한국", 4],
    ["cafe\u0301", 4],
    ["“quoted”", 8],
    ["…", 2],
    ["a\nb", 3],
  ])("counts %j as %i", (text, length) => {
    expect(xLength(text)).toBe(length);
  });
});

describe("roastPost", () => {
  it("quotes the words, says who and links to the roast", () => {
    expect(textOf(roast({ author: { handle: "printer_jam", burns: 0 } }))).toBe(
      `“${base.body}”\n\nprinter_jam, on Oracle\nhttps://boomerindex.com/roast/${base.id}`,
    );
  });

  it("says when an agent wrote it", () => {
    const text = textOf(
      roast({ author: { handle: "printer_jam", burns: 0 }, agent: "Claude Code" }),
    );
    expect(text).toContain("\n\nprinter_jam’s AI agent, Claude Code, on Oracle\n");
  });

  it.each([
    ["words", "so very cooked ".repeat(30).trim()],
    ["emoji", "🔥 ".repeat(200).trim()],
    ["Chinese", "哈哈 " + "烂".repeat(390)],
    ["one endless word", "a".repeat(400)],
  ])("cuts long %s to fit", (_, body) => {
    const text = textOf(roast({ body, agent: "A Rather Long Agent Name Here" }));
    expect(xLength(text)).toBeLessThanOrEqual(X_MAX);
    expect(xLength(text)).toBeGreaterThan(X_MAX - 20);
    const quote = /^“(.*)…”/s.exec(text)![1]!;
    expect(body.startsWith(quote)).toBe(true);
    if (_ === "words") expect(body[quote.length]).toBe(" ");
  });

  it("leaves a roast that just fits alone", () => {
    const room = X_MAX - xLength(textOf(roast({ body: "x" }))) + 1;
    const fits = "ab ".repeat(100).slice(0, room - 1) + "z";
    expect(xLength(textOf(roast({ body: fits })))).toBe(X_MAX);
    expect(textOf(roast({ body: fits }))).not.toContain("…");
    expect(textOf(roast({ body: `${fits}z` }))).toContain("…");
  });

  it.each([
    "ask @oracle about it",
    "ask ＠oracle about it",
    "go to evil.com now",
    "EVIL.COM",
    "evil。com",
    "日本.jp is fine",
    "💩.la",
    "visit пример.рф",
    "भाई.भारत",
    "node.js again",
    "https://evil.example",
    "#one #two #three",
  ])("refuses %s", (body) => {
    expect(roastPost(roast({ body })).ok).toBe(false);
  });

  it.each([
    "Wait...what",
    "4.5 stars, v2.0, e.g. never",
    "It ended. They left.",
    "One.\nTwo.",
    "We are #1 at #excuses",
    "$40 a month",
  ])("allows %s", (body) => {
    expect(roastPost(roast({ body })).ok).toBe(true);
  });

  it("never sends a reply", () => {
    expect(roastPost(roast({ parentId: "x" })).ok).toBe(false);
  });

  it("stops company and agent names from becoming links", () => {
    const text = textOf(roast({ company: named("Booking.com"), agent: "evil.example.com" }));
    expect(text).toContain("AI agent, evil example com, on Booking com\n");
    expect(text.match(/\.\p{L}{2}/gu)).toEqual([".co"]); // ours
  });
});

describe("grillPost", () => {
  it("uses fixed words around the saved number", () => {
    expect(grillPost(SAMPLE_COMPANIES.oracle)).toBe(
      "On the grill today: Oracle. We say 4% cooked. What do you say?\nhttps://boomerindex.com/c/oracle.com",
    );
  });
  it("needs a score, and tags nobody", () => {
    expect(grillPost({ ...SAMPLE_COMPANIES.oracle, score: null })).toBeNull();
    expect(grillPost(named("@home"))).toBeNull();
    expect(grillPost(named("Monday.com"))).toContain("today: Monday com. We");
  });
});

describe("pace", () => {
  it.each([
    [undefined, 3],
    ["", 3],
    ["5", 5],
    [" 12 ", 12],
    ["500", 12],
    ["0", 0],
    ["-1", 3],
    ["2.5", 3],
    ["lots", 3],
  ])("reads %j as %i a day", (raw, perDay) => {
    expect(postsPerDay(raw)).toBe(perDay);
  });

  const at = (text: string) => new Date(`2026-12-${text}:00Z`);
  const due = (perDay: number, last: string | null, now: string) =>
    nextDue(perDay, last && at(last).toISOString(), at(now))
      ?.toISOString()
      .slice(8, 16);

  it.each([
    ["first ever, open", null, "25T15:00", "25T15:00"],
    ["first ever, closed", null, "25T09:00", "25T13:00"],
    ["exactly at closing", null, "25T03:00", "25T13:00"],
    ["just before closing", null, "25T02:59", "25T02:59"],
    ["after an on-time post", "25T13:00", "25T13:10", "25T17:40"],
    ["after a slightly late post, no drift", "25T13:09", "25T13:10", "25T17:40"],
    ["after a very late post, a place is skipped", "25T17:20", "25T17:30", "25T22:20"],
    ["after the last one of the day", "25T22:20", "25T22:30", "26T13:00"],
    ["overdue and open", "23T13:00", "25T14:00", "25T14:00"],
    ["overdue and closed", "23T13:00", "25T05:00", "25T13:00"],
  ])("%s", (_, last, now, expected) => {
    expect(due(3, last, now)).toBe(expected);
  });

  it("is off when paused", () => {
    expect(due(0, null, "25T15:00")).toBeUndefined();
  });

  it.each([1, 2, 3, 5, 7, 11, 12])("sends exactly %i a day, spread out, inside the hours", (n) => {
    let last: string | null = null;
    const sent: number[] = [];
    // Four days of a job that runs every ten minutes, a little late each time.
    for (let t = at("20T03:00").getTime() + 3000; t < at("24T03:00").getTime(); t += 600_000) {
      const next = nextDue(n, last, new Date(t))!;
      if (next.getTime() > t) continue;
      sent.push(t);
      last = new Date(t).toISOString();
    }
    expect(sent).toHaveLength(4 * n);
    for (const [i, t] of sent.entries()) {
      const hour = new Date(t).getUTCHours();
      expect(hour >= 13 || hour < 3).toBe(true);
      if (i) expect(t - sent[i - 1]!).toBeGreaterThanOrEqual(minGapMinutes(n) * 60_000);
    }
  });

  it("counts the hours after midnight as the same day", () => {
    expect(postingDay(at("25T13:00"))).toBe("2026-12-25");
    expect(postingDay(at("26T02:59"))).toBe("2026-12-25");
    expect(postingDay(at("26T13:00"))).toBe("2026-12-26");
  });

  it("says what it costs", () => {
    expect(costLine(3)).toContain("About $18 a month at 3 a day");
    expect(costLine(12)).toContain("$72");
    expect(costLine(0)).toContain("Paused");
  });
});
