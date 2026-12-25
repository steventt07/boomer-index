import { describe, expect, it } from "vitest";
import { checkHandle, checkRoast, cleanBody } from "@/lib/roast-rules";
import { SAMPLE_REPLIES, SAMPLE_ROASTS } from "@/lib/roasts-fixtures";
import { REPLY_MAX, ROAST_MAX, type FlairId, type RoastInput } from "@/lib/roasts";
import { sanitizeText } from "@/lib/safe-text";

const input = (body: string, more: Partial<RoastInput> = {}): RoastInput => ({
  domain: "oracle.com",
  flair: "hot-take",
  body,
  ...more,
});

const ALLOWED: readonly string[] = [
  // Ordinary shitposting, swearing included.
  "This app is absolute dogshit and I pay $40 a month for the privilege.",
  "What the fuck is this pricing page",
  "Their support bot is a bastard and so is its father, the FAQ.",
  "4% cooked is wild. My license audit letter arrived by horse.",
  "huge W",
  "ngmi",
  "lol",
  "97% cooked. Hammers were the last good hardware release and they know it.",
  "I <3 waiting 45 minutes to cancel",
  "uptime < 5 nines. Way less than five.",
  "<sigh> another rebrand",
  "me: cancel my plan. them: <3",
  "Cooked. Cooked. Utterly cooked.",
  "BUY THE DIP!!!!!!! (there is only dip)",
  "AAAAAAAAAAAA the new UI",
  // Violent-sounding business talk that is not a threat.
  "This update is going to kill me",
  "Google will kill this product in 18 months",
  "I'm gonna kill it at my job now that they're down",
  "I'll shoot you a calendar invite to discuss why it's broken",
  "Their servers go die every Tuesday",
  "Someone should kill this feature",
  "This company deserves to die",
  "I hope they die out like the fax machine",
  "Their burn rate could burn down a small forest",
  // Words that only look like slurs.
  "Niger has better uptime than this",
  "Flame retardant servers, still on fire",
  "Spic and span new logo, same broken app",
  "Found a chink in their armor: the whole armor",
  "My raccoon ships faster than this team",
  "Even my Maine Coon could find the bug",
  "Snigger all you want, the fax still works",
  "Cocktail party, Scunthorpe, assassin: all fine here",
  // Numbers that are not private.
  "They lost $1,000,000,000 and called it a learning",
  "A valuation of 3000000000 for a to-do list",
  "Outage history: 2019 2020 2021 2022 2023",
  "From 500-1000 layoffs to 100% AI in one memo",
  "Version 10.2.1 broke what version 10.2.0 broke",
  "CVE-2024-123456 is older than their intern",
  "Their SLA is 99.999 percent street cred",
  "500 Wall Street analysts can't explain this product",
  "1 star. 2 Google Drive folders of complaints.",
  "I have been on hold for 1-800 minutes",
  "Their 2026 Roadmap is a napkin",
  "5 Year Streetwise Plan, 3 Fast Lanes to nowhere",
  "+1 000 000 users lost",
  // Domains named in passing, and handles of companies.
  "booking.com and/or oracle.com, pick your poison",
  "node.js/react in 2015, still in 2026",
  "@oracle please, I have a family of licenses",
  "Open 24/7 except when you need them",
];

const BLOCKED: readonly [string, RegExp][] = [
  ["", /Type your roast/],
  ["   \u200b\u200b  ", /Type your roast/],
  ["<script>alert(1)</script>", /Type your roast/],
  ["!!!! ???? 100 %", /real word/],
  ["aaaa", /real word/],
  ["L", /real word/],
  ["check https://example.com now", /link box/],
  ["go to www.cheapstuff.example today", /link box/],
  ["free money at bit.ly/abc123", /link box/],
  ["their CEO is a nigger", /slur/],
  ["f4gg0ts built this", /slur/],
  ["what a r e t a r d move", /slur/],
  ["fully R3TARD3D pricing", /slur/],
  ["n i g g a please", /slur/],
  ["kys", /threat/],
  ["just kill yourself already", /threat/],
  ["I'm going to kill you", /threat/],
  ["we will murder their CEO", /threat/],
  ["someone should shoot the CEO, honestly someone should shoot him", /threat/],
  ["I'm gonna burn down their headquarters", /threat/],
  ["I hope you die", /threat/],
  ["their ceo deserves to die", /threat/],
  ["terrible app. go die", /threat/],
  ["email him at john.smith@oracle.com", /email address/],
  ["jane (at) example dot com has answers", /email address/],
  ["bob at gmail dot com knows", /email address/],
  ["his number is 555-123-4567", /phone number/],
  ["call (555) 123 4567 and complain", /phone number/],
  ["ring +44 20 7946 0958", /phone number/],
  ["text me on 867-5309", /phone number/],
  ["the CFO lives at 42 Maple Street", /street address/],
  ["meet at 1600 Pennsylvania Avenue", /street address/],
  ["he is at 123 main st right now", /street address/],
  ["send it to P.O. Box 991", /street address/],
  ["her SSN is 123-45-6789", /long number/],
  ["card 4111 1111 1111 1111 works great", /long number/],
  ["account 839201774512 was mine", /long number/],
  ["hahaaaaaaaaaaaaaaaaaaaa", /keyboard/],
  ["this is !!!!!!!!!!!!!!!!!!", /keyboard/],
  ["asdfghjkl".repeat(8), /one very long word/],
  ["buy buy buy buy buy buy buy buy buy", /first time/],
  ["no\nno way\nstop\nstop it\nwhy\nhow\nwho\nwhen\nwhat\nwhere\nbye", /line breaks/],
];

describe("checkRoast", () => {
  it.each(ALLOWED)("allows: %s", (body) => {
    expect(checkRoast(input(body))).toMatchObject({ ok: true });
  });

  it.each(BLOCKED)("stops: %s", (body, message) => {
    const result = checkRoast(input(body));
    expect(result).toMatchObject({ ok: false, message: expect.stringMatching(message) });
  });

  it("has well over 40 example posts", () => {
    expect(ALLOWED.length + BLOCKED.length).toBeGreaterThanOrEqual(40);
  });

  it("lets every sample roast through", () => {
    for (const r of [...SAMPLE_ROASTS, ...SAMPLE_REPLIES]) {
      const result = checkRoast(input(r.body, { flair: r.flair, link: r.link }));
      expect(result, r.body).toEqual({ ok: true, body: r.body, link: r.link });
    }
  });

  it("limits roasts and replies separately", () => {
    const words = (n: number) => "so cooked ".repeat(100).slice(0, n - 1) + "x";
    expect(checkRoast(input(words(ROAST_MAX))).ok).toBe(true);
    expect(checkRoast(input(words(ROAST_MAX + 1))).ok).toBe(false);
    expect(checkRoast(input(words(REPLY_MAX), { parentId: "p" })).ok).toBe(true);
    expect(checkRoast(input(words(REPLY_MAX + 1), { parentId: "p" }))).toMatchObject({
      ok: false,
      message: expect.stringContaining(String(REPLY_MAX)),
    });
    expect(checkRoast(input("no ".repeat(5000)))).toMatchObject({ ok: false });
  });

  it.each<[string, FlairId]>([
    ["https://openai.com/news/", "receipts"],
    ["https://www.theverge.com/2026/12/1/123456789/story?ref=a", "hot-take"],
    ["https://youtu.be/dQw4w9WgXcQ", "cope"],
    ["https://web.archive.org/web/2026/https://oracle.com/", "receipts"],
  ])("accepts the link %s", (link, flair) => {
    expect(checkRoast(input("Look at this", { flair, link }))).toEqual({
      ok: true,
      body: "Look at this",
      link,
    });
  });

  it.each<[string, RegExp]>([
    ["http://example.com", /https/],
    ["javascript:alert(1)", /https/],
    ["example.com", /https/],
    ["https://a.example.com https://b.example.com", /One link/],
    ["https://a.example.com,https://b.example.com", /One link/],
    ["https://bit.ly/abc", /Short links/],
    ["https://www.TinyURL.com/abc", /Short links/],
    ["https://t.co./abc", /Short links/],
    ["https://192.168.0.1/x", /number address/],
    ["https://2130706433/", /number address/],
    ["https://[::1]/", /number address/],
    ["https://localhost/x", /public website/],
    ["https://user:pw@example.com/", /username/],
    ["https://", /doesn’t work/],
    [`https://example.com/${"a".repeat(600)}`, /huge/],
    ["https://example.com/?u=bob%40gmail.com", /email address/],
  ])("refuses the link %s", (link, message) => {
    expect(checkRoast(input("Look at this", { flair: "receipts", link }))).toMatchObject({
      ok: false,
      message: expect.stringMatching(message),
    });
  });

  it("wants a link for Receipts only", () => {
    for (const link of [undefined, null, "", "   "]) {
      expect(checkRoast(input("Trust me", { flair: "receipts", link }))).toMatchObject({
        ok: false,
        message: expect.stringContaining("receipt"),
      });
      expect(checkRoast(input("Trust me", { flair: "trust-me-bro", link }))).toMatchObject({
        ok: true,
        link: null,
      });
    }
  });
});

describe("cleanBody", () => {
  it.each([
    ["  so   cooked \t now ", "so cooked now"],
    ["line one\r\n\r\n\r\n\r\nline two", "line one\n\nline two"],
    ["co\u200boked\u202e", "cooked"],
    ["<b>bold</b> claim", "bold claim"],
    ['<img src=x onerror="alert(1)">hello', "hello"],
    ["<svg/onload=alert(1)>hello", "hello"],
    ["<scr\u200bipt>x</script>hello", "hello"],
    ["<!-- hidden -->visible", "visible"],
    ["<sigh> fine", "< sigh> fine"],
    ["latency<budget and the rest survives", "latency< budget and the rest survives"],
    ["</s> just kidding", "< /s> just kidding"],
    ["a <- b, 1 < 2, <3", "a <- b, 1 < 2, <3"],
  ])("cleans %j", (raw, clean) => {
    expect(cleanBody(raw)).toBe(clean);
  });

  it("stays the same when cleaned or rendered again", () => {
    const body = cleanBody("<sigh> a<b </end> <?why <!no 1<2");
    expect(cleanBody(body)).toBe(body);
    expect(sanitizeText(body)).toBe(body);
  });

  it("trims stacked accents", () => {
    expect([...cleanBody("a" + "\u0301".repeat(20))].length).toBeLessThanOrEqual(5);
  });
});

describe("checkHandle", () => {
  it.each([
    "fax_machine_fan",
    "reply_all_steve",
    "vc_adjacent",
    "printer_jam",
    "intern_no_7",
    "oracle_hater",
    "badminton_bro",
    "modern_problems",
    "apple_pie",
    "theo_42",
    "raccoon",
    "helpdesk_refugee",
    "x_404",
  ])("allows %s", (handle) => {
    expect(checkHandle(handle)).toEqual({ ok: true, handle });
  });

  it("tidies case, spaces and a leading @", () => {
    expect(checkHandle("  @Printer_Jam ")).toEqual({ ok: true, handle: "printer_jam" });
  });

  it.each<[string, RegExp]>([
    ["ab", /3 to 20/],
    ["a".repeat(21), /3 to 20/],
    ["has space", /3 to 20/],
    ["dash-ed", /3 to 20/],
    ["admin", /runs the place/],
    ["mod", /runs the place/],
    ["mod_42", /runs the place/],
    ["admin1", /runs the place/],
    ["boomer_index", /runs the place/],
    ["BoomerIndexHQ", /runs the place/],
    ["support", /runs the place/],
    ["oracle_support", /runs the place/],
    ["the_official_guy", /runs the place/],
    ["oracle", /company/],
    ["Oracle42", /company/],
    ["the_real_oracle", /company/],
    ["ibm_hq", /company/],
    ["openai_team", /company/],
    ["cursor_ceo", /company/],
    ["google", /company/],
    ["comcast_inc", /company/],
    ["n1gg3r_42", /slur/],
    ["xxfaggotxx", /slur/],
    ["total_retard", /slur/],
    ["kys_now", /slur or a threat/],
  ])("refuses %s", (handle, message) => {
    expect(checkHandle(handle)).toMatchObject({
      ok: false,
      message: expect.stringMatching(message),
    });
  });
});

describe("tricks with letters and links", () => {
  const says = (body: string, link?: string) => {
    const result = checkRoast(input(body, link ? { link } : {}));
    return result.ok ? "ok" : result.message;
  };
  it("does not post letters that show as nothing", () => {
    expect(says("\u3164\u115f\u1160\uffa0\u3164\u115f\u2800")).toMatch(/Nothing here/);
    expect(cleanBody("A\u1160 fax\u3164 machine ❤️")).toBe("A fax machine ❤️");
  });
  it.each([
    ["Cyrillic", "you n\u0456gg\u0435r"],
    ["Greek", "what a f\u0430gg\u03bft"],
    ["small capitals", "\u0274\u026a\u0262\u0262\u1d07\u0280 word"],
    ["boxes", "word \u{1f17d}\u{1f178}\u{1f176}\u{1f176}\u{1f174}\u{1f181}"],
    ["an unseen letter inside", "ni\u1160gger"],
    ["a threat", "k\u0456ll yours\u0435lf"],
  ])("sees through %s", (_, body) => {
    expect(says(body)).toMatch(/slur|threat/);
  });
  it("leaves real words in other alphabets alone", () => {
    for (const body of ["Раки и факс, как всегда", "Το φαξ τους δουλεύει ακόμα", "Fax 🇺🇸 🇵🇦 🆗"]) {
      expect(says(body)).toBe("ok");
    }
  });
  it.each([
    ["write bob\uff20acme\uff0ecom now", /email/],
    ["call \uff15\uff15\uff15-\uff11\uff12\uff13-\uff14\uff15\uff16\uff17 now", /phone/],
    ["call 555\u2011123\u20134567 now", /phone/],
    ["call ٥٥٥-١٢٣-٤٥٦٧ now", /phone/],
    ["see evil\uff0ecom\uff0fx now", /link box/],
  ])("finds private details and links in odd letters: %s", (body, message) => {
    expect(says(body)).toMatch(message);
  });
  it.each([
    ["https://go.bit.ly/x", /Short links/],
    ["https://x.gd/abc", /Short links/],
    ["https://www.google.com/url?q=https://evil.test", /somewhere else/],
    ["https://google.co.uk/amp/s/evil.test", /somewhere else/],
    ["https://l.facebook.com/l.php?u=https://evil.test", /somewhere else/],
    ["https://www.youtube.com/redirect?q=https://evil.test", /somewhere else/],
  ])("refuses a link that hides where it goes: %s", (link, message) => {
    expect(says("Look at this", link)).toMatch(message);
  });
  it.each([
    "https://www.google.com/search?q=fax",
    "https://www.youtube.com/watch?v=abc",
    "https://www.linkedin.com/posts/fax",
    "https://notbit.ly.example.com/x",
  ])("still takes %s", (link) => {
    expect(says("Look at this", link)).toBe("ok");
  });
  it("shows a look-alike address for what it is", () => {
    expect(checkRoast(input("Look", { link: "https://\u0430pple.com/" }))).toMatchObject({
      link: "https://xn--pple-43d.com/",
    });
  });
  it.each([
    "m0derator",
    "adm1n",
    "0fficial_news",
    "b00merindex",
    "boomer_1ndex",
    "supp0rt_desk",
    "0racle",
    "orac1e",
    "micr0soft",
    "rnicrosoft",
    "amaz0n_hq",
  ])("refuses the look-alike name %s", (handle) => {
    expect(checkHandle(handle).ok).toBe(false);
  });
  it.each([
    "l33t_faxer",
    "corner_office",
    "n3rd",
    "4ever_on_hold",
    "burn_notice",
    "1337",
    "modern_fax",
  ])("still takes the name %s", (handle) => {
    expect(checkHandle(handle).ok).toBe(true);
  });
});
