// The instant checks on a roast and a handle. Pure, browser-safe, deterministic.
// Swearing is fine. These stop private information, slurs, threats, hidden links and spam.

import { AI_LABS, YC_COMPANIES } from "./cohorts";
import { FORTUNE_500 } from "./fortune500";
import { flairFor, HANDLE_RE, REPLY_MAX, ROAST_MAX, type RoastInput } from "./roasts";
import { sanitizeMultilineText, sanitizeRawPreview } from "./safe-text";

export type RuleResult =
  { ok: true; body: string; link: string | null } | { ok: false; message: string };
export type HandleResult = { ok: true; handle: string } | { ok: false; message: string };

const MAX_LINES = 10;
const MAX_WORD = 60;
const LINK_MAX = 500;
const UNCAPPED = Number.MAX_SAFE_INTEGER;

// Real markup is stripped. Any other "<" typed in a joke ("<sigh>", "a<b") gets a space after it,
// so it survives this pass and every later sanitizeText as plain text.
const REAL_TAG =
  /^<(?:!--|!\[CDATA\[|!DOCTYPE|\?xml|\/?(?:a|audio|b|base|body|br|button|div|em|embed|form|h[1-6]|head|html|i|iframe|img|input|li|link|math|meta|noscript|object|ol|p|pre|script|source|span|strong|style|svg|table|td|template|textarea|tr|u|ul|video)(?:\s*\/?>|[\s/]+[a-z-]+\s*=))/i;

// Letters and marks that show as nothing (Hangul fillers and such), so a post could look empty or hide
// a word. Not U+FE0F: it only makes the emoji before it colourful.
const UNSEEN = /(?!\ufe0f)\p{Default_Ignorable_Code_Point}|\u2800/gu;

/** The text as it will be saved: no markup or invisible characters, tidy spaces. Never cut short. */
export function cleanBody(text: string): string {
  const visible = sanitizeRawPreview(text.replace(UNSEEN, ""), UNCAPPED).replace(
    /<(?=[a-z/!?])/gi,
    (lt, at: number, all: string) => (REAL_TAG.test(all.slice(at)) ? lt : "< "),
  );
  // Stacked accents ("zalgo") spill over the roasts above and below.
  return sanitizeMultilineText(visible, UNCAPPED).replace(/(\p{M}{3})\p{M}+/gu, "$1");
}

// ---- Slurs and threats. Short on purpose: the moderation check reads the rest in context. ----

const SLURS: readonly RegExp[] = [
  /\bn+i+g{2,}(?:e+r+|a+)[sz]*\b/, // "niger" the country has one g
  /\bf+a+g+(?:o+t+|y+)?s*\b/,
  /\bre+t+a+r+d+(?:s|ed)?\b/,
  /\bk+i+k+e+s*\b/,
  /\bspics?\b(?!\s+(?:and|&|n)\s+span)/,
  /\bchinks?\b(?!\s+in\s+(?:\w+\s+)?armou?r)/,
  /\bgooks?\b/,
  /\bwetbacks?\b/,
  /(?<!maine )\bcoons?\b/,
  /\btrann(?:y|ies)\b/,
  /\b(?:towel|rag)heads?\b/,
  /\bbeaners?\b/,
  /\bpakis?\b/,
];

const THREATS: readonly RegExp[] = [
  /\bkys\b/,
  /\b(?:kill|unalive|hang|off)\s+(?:yourself|yourselves|urself|ur self)\b/,
  /\b(?:i|i'm|im|i am|i'll|i will|ima|imma|we|we're|we'll|we will)\s+(?:(?:gonna|going to|will|about to)\s+)?(?:kill|murder|shoot|stab|strangle|behead|rape)\s+(?:(?:you|u|him|her)\b(?!\s+(?:an?|some|my|that|the)\b)|(?:your|their|his)\s+(?:family|kids|children|ceo|staff|employees)\b|the\s+ceo\b|everyone\s+(?:at|in)\b)/,
  /\b(?:someone|somebody)\s+(?:should|needs to|has to|ought to)\s+(?:kill|shoot|stab|murder)\s+(?:him|her|them|(?:the|their)\s+ceo)\b/,
  /\b(?:bomb|shoot up|burn down|blow up)\s+(?:the|their|your|that)\s+(?:offices?|hq|headquarters|building|campus)\b/,
  /\b(?:you|he|she|(?:the|their) ceo)\s+(?:should|deserves? to|needs? to|must|ought to)\s+(?:die|be (?:shot|killed))\b/,
  /\b(?:hope|wish)\s+(?:you|he|she|(?:the|their) ceo)\s+(?:die|dies|died|gets? (?:shot|killed))\b/,
  /(?:^|[.!?,;\n]\s*)(?:just |please |pls )?go die\b/,
];

const LEET: Record<string, string> = {
  "0": "o",
  "1": "i",
  "3": "e",
  "4": "a",
  "5": "s",
  "7": "t",
  "@": "a",
  $: "s",
  "|": "i",
};

// Cyrillic, Greek and other letters that pass for ours, then the ones they pass for.
const TWINS = [
  "аеорсухіјѕԁһктмвнгӏԛԝпցոօսհ" + "αοειικνρτυης" + "ɑɡɪıɴɢʀʙʜʟʏ" + "ᴀᴄᴅᴇᴊᴋᴍᴏᴘᴛᴜᴠᴡᴢꜰꜱ",
  "aeopcyxijsdhktmbhrlqwngnouh" + "aoeiikvptuns" + "agiingrbhly" + "acdejkmoptuvwzfs",
].map((letters) => [...letters]) as [string[], string[]];
const TWIN = new Map(TWINS[0].map((letter, i) => [letter, TWINS[1][i]!]));
/** Boxed, circled and flag letters, which come in runs of A to Z. */
const BOXED = /[\u{1f150}-\u{1f169}\u{1f170}-\u{1f189}\u{1f1e6}-\u{1f1ff}]/gu;
const unbox = (box: string) => {
  const code = box.codePointAt(0)!;
  const start = [0x1f1e6, 0x1f170, 0x1f150].find((first) => code >= first)!;
  return String.fromCharCode(97 + code - start);
};
/** Only in words that mix alphabets, so real Russian or Greek is left alone. */
const untwin = (text: string) =>
  text
    .replace(BOXED, unbox)
    .replace(/[\p{L}\p{N}]+/gu, (word) =>
      /[a-z\u0250-\u02af\u1d00-\u1d7f]/.test(word)
        ? [...word].map((letter) => TWIN.get(letter) ?? letter).join("")
        : word,
    );

/** The text as written, and with simple letter swaps and s p a c e d letters undone. */
function readings(text: string): string[] {
  const plain = untwin(text.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase()).replace(
    /[’‘]/g,
    "'",
  );
  const swapped = plain.replace(/[a-z0-9@$|!]+/g, (word) =>
    /[a-z]/.test(word)
      ? word.replace(/(?<=[a-z0-9])!(?=[a-z0-9])/g, "i").replace(/[013457@$|]/g, (c) => LEET[c]!)
      : word,
  );
  const spaced = /(?<![a-z])(?:[a-z][ .\-_*]){2,}[a-z](?![a-z])/g;
  const join = (run: string) => run.replace(/[^a-z]/g, "");
  return [
    plain,
    swapped,
    swapped.replace(spaced, join),
    // "a r e t a r d": the first letter may be a word of its own.
    swapped.replace(spaced, (run) => `${run[0]} ${join(run.slice(1))}`),
  ];
}

const hits = (patterns: readonly RegExp[], texts: readonly string[]) =>
  patterns.some((p) => texts.some((t) => p.test(t)));

// ---- Private information ----

const EMAIL = /[\p{L}\p{N}._%+-]+@[\p{L}\p{N}-]+(?:\.[\p{L}\p{N}-]+)*\.\p{L}{2,}/u;
const SPELLED_EMAIL =
  /[[(]\s*at\s*[\])]\s*[a-z0-9-]+\s*(?:\.|[[(]?\s*dot\b)|\bat\s+(?:gmail|yahoo|hotmail|outlook|icloud|protonmail)\s*(?:\.|dot)\s*com\b/i;

const PHONES: readonly RegExp[] = [
  /(?<![\d.,])(?:\+?1[ .-]?)?(?:\(\d{3}\)\s?|\d{3}[ .-])\d{3}[ .-]\d{4}(?![\d,])/,
  /\b(?:call|text|phone|cell|whatsapp)\b[^.\n]{0,20}?(?<![\d-])\d{3}[ .-]\d{4}(?![\d-])/i,
];

/** "+44 20 7946 0958". Nine digits or more, so "+1 000 000 users" is still a joke. */
const hasForeignPhone = (text: string) =>
  (text.match(/\+\d[\d ().-]{7,}\d/g) ?? []).some((m) => m.replace(/\D/g, "").length >= 9);

// House number, one to three capitalised words, then a street word.
const STREETS: readonly RegExp[] = [
  /\b\d{1,5}\s+(?!Wall\s+[Ss]treet)(?:[A-Z0-9][A-Za-z0-9'.]*\s+){1,3}(?:[Ss]treet|St|[Aa]venue|Ave|[Rr]oad|Rd|[Bb]oulevard|Blvd|[Ll]ane|Ln|[Tt]errace|[Pp]arkway|Pkwy)\b/,
  /\b\d{3,5}\s+(?!Google\b)(?:[A-Z][A-Za-z'.]*\s+){1,3}(?:Drive|Dr|Court|Ct)\b/,
  /\b\d{2,5}\s+[a-z]+\s+(?:street|st|avenue|ave|blvd)\b(?!\s+(?:cred|smarts))/,
  /\bp\.?\s?o\.?\s+box\s+\d+/i,
];

const passesLuhn = (digits: string) =>
  [...digits].reverse().reduce((sum, d, i) => {
    const n = Number(d) * (i % 2 ? 2 : 1);
    return sum + (n > 9 ? n - 9 : n);
  }, 0) %
    10 ===
  0;

function hasIdNumber(text: string): boolean {
  if (/(?<![\d-])\d{3}-\d{2}-\d{4}(?![\d-])/.test(text)) return true; // social security shape
  // Card shape: four groups of four, or 15 digits, that add up like a card. A run of years is not.
  const cards = text.match(/\b(?:\d{4}[ -]){3}\d{1,7}\b|\b\d{4}[ -]\d{6}[ -]\d{5}\b/g) ?? [];
  if (cards.some((c) => !/^(?:(?:19|20)\d\d[ -]?)+$/.test(c) && passesLuhn(c.replace(/\D/g, "")))) {
    return true;
  }
  // Nine or more digits in a row, unless it is just a big round number.
  return (text.match(/\d{9,}/g) ?? []).some((n) => !/^[1-9]\d{0,3}0{6,}$/.test(n));
}

/** Wide letters, other digits and other dashes, written the plain way. */
const flatten = (text: string) =>
  text
    .normalize("NFKC")
    .replace(/[\u2010-\u2015\u2212]/g, "-")
    .replace(/[٠-٩۰-۹]/g, (digit) => String(digit.charCodeAt(0) % 16));

const privateInfo = (text: string): string | null => {
  if (EMAIL.test(text) || SPELLED_EMAIL.test(text)) {
    return "That looks like an email address. Take it out, we don’t post contact details.";
  }
  if (PHONES.some((p) => p.test(text)) || hasForeignPhone(text)) {
    return "That looks like a phone number. Take it out, nobody needs that call.";
  }
  if (STREETS.some((p) => p.test(text))) {
    return "That looks like a street address. Take it out, nobody needs a home visit.";
  }
  if (hasIdNumber(text)) {
    return "That long number looks private. Take it out or round it off.";
  }
  return null;
};

// ---- Links and spam ----

const LINK_IN_TEXT =
  /\bhttps?:\/\/|\bwww\.[a-z0-9-]+\.|\b[a-z0-9-]+\.(?:com|net|org|io|co|ly|gg|me|app|ai|xyz|ru|cn|info|biz|link|to|sh|dev|be|gl|gd|tk|top|click|at|gy)\/\S/i;

const SHORTENERS = (
  "adf.ly bit.ly bitly.com bl.ink buff.ly clck.ru cutt.ly cutt.us dlvr.it goo.gl is.gd lnkd.in " +
  "gg.gg ow.ly qr.ae rb.gy rebrand.ly s.id shorte.st shorturl.at soo.gd t.co t.ly tiny.cc tiny.one " +
  "tinyurl.com tr.ee trib.al urlz.fr v.gd x.gd"
).split(" ");
const isShortener = (host: string) =>
  SHORTENERS.some((short) => host === short || host.endsWith(`.${short}`));

/** Pages of well-known sites that send you straight on to somewhere else. */
const FORWARDS =
  /^(?:(?:[a-z]+\.)?google\.[a-z.]+\/(?:url|amp\/s\/)|lm?\.(?:facebook|instagram|messenger|threads)\.com\/|(?:[a-z]+\.)?youtube\.com\/redirect|out\.reddit\.com\/|(?:[a-z]+\.)?linkedin\.com\/redir|(?:[a-z]+\.)?bing\.com\/ck\/|duckduckgo\.com\/l\/|steamcommunity\.com\/linkfilter|t\.umblr\.com\/|(?:[a-z]+\.)?vk\.com\/away|href\.li\/)/i;

function checkLink(raw: string): { link: string } | { message: string } {
  if (/\s|https?:\/\/.*[,;|]https?:\/\//i.test(raw)) {
    return { message: "One link only. Pick your best receipt." };
  }
  if (!/^https:\/\//i.test(raw)) {
    return { message: "The link needs to start with https://" };
  }
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return { message: "That link doesn’t work. Copy the whole address and paste it again." };
  }
  const host = url.hostname.replace(/\.$/, "").replace(/^www\./, "");
  if (url.username || url.password) {
    return { message: "Take the username out of the link and paste the plain address." };
  }
  // URL turns every way of writing an IPv4 address into dotted numbers, and keeps IPv6 in [].
  if (host.startsWith("[") || /^[\d.]+$/.test(host)) {
    return { message: "Use a link with a website name, not a number address." };
  }
  if (!/\.[a-z][a-z0-9-]+$/.test(host)) {
    return { message: "That link doesn’t go to a public website. Paste the full address." };
  }
  if (isShortener(host)) {
    return { message: "Short links hide where they go. Paste the full address." };
  }
  if (FORWARDS.test(host + url.pathname)) {
    return { message: "That link sends people somewhere else. Paste the address it ends up at." };
  }
  if (url.href.length > LINK_MAX) {
    return { message: "That link is huge. Cut the tracking junk after the “?” and try again." };
  }
  return { link: url.href };
}

function spam(body: string): string | null {
  if (/(\P{Nd})\1{14,}/u.test(body)) {
    return "Your keyboard got stuck. Trim the repeated characters.";
  }
  // Chinese, Japanese and Thai don't put spaces between words.
  const unspaced = /[\p{sc=Han}\p{sc=Hiragana}\p{sc=Katakana}\p{sc=Thai}]/u;
  if (body.split(/\s+/).some((w) => [...w].length > MAX_WORD && !unspaced.test(w))) {
    return "That’s one very long word. Put some spaces in it.";
  }
  const words = body.toLowerCase().match(/[\p{L}\p{N}\p{M}'’]+/gu) ?? [];
  const counts = new Map<string, number>();
  for (const w of words) counts.set(w, (counts.get(w) ?? 0) + 1);
  if (words.length >= 8 && Math.max(...counts.values()) >= words.length * 0.8) {
    return "We got it the first time. Say something else too.";
  }
  if (body.split("\n").length > MAX_LINES) {
    return `That’s a lot of line breaks. Keep it to ${MAX_LINES} lines.`;
  }
  return null;
}

const hasWord = (body: string) =>
  (body.match(/\p{L}{2,}/gu) ?? []).some((w) => new Set(w.toLowerCase()).size > 1) ||
  /\p{sc=Han}/u.test(body);

const no = (message: string) => ({ ok: false as const, message });

/** `message` is shown to the visitor and says how to fix it. */
export function checkRoast(input: RoastInput): RuleResult {
  const max = input.parentId ? REPLY_MAX : ROAST_MAX;
  const tooLong = `Too long. Trim it to ${max} characters. The best burns are short.`;
  // Don't spend time cleaning a pasted novel.
  if (input.body.length > ROAST_MAX * 4) return no(tooLong);

  const body = cleanBody(input.body);
  if (!body) return no("Nothing here yet. Type your roast first.");
  if ([...body].length > max) return no(tooLong);
  if (!hasWord(body)) return no("That’s not a roast yet. Use at least one real word.");
  const flat = flatten(body);
  if (LINK_IN_TEXT.test(flat)) {
    return no("Links go in the link box, not in the text. Move it there.");
  }

  const rawLink = sanitizeRawPreview(input.link, UNCAPPED);
  let decodedLink = rawLink;
  try {
    decodedLink = decodeURIComponent(rawLink);
  } catch {
    // A stray "%" is fine: check the link as typed.
  }

  const texts = readings(body);
  if (hits(SLURS, [...texts, ...readings(decodedLink)])) {
    return no("That reads as a slur. Take it out and the rest of your roast can stay.");
  }
  if (hits(THREATS, texts)) {
    return no("That reads as a threat. Roast the product, not anyone’s safety.");
  }
  const leak = privateInfo(flat);
  if (leak) return no(leak);
  const junk = spam(body);
  if (junk) return no(junk);

  if (!rawLink) {
    return flairFor(input.flair).needsLink
      ? no("Receipts need a receipt. Add a link or pick another flair.")
      : { ok: true, body, link: null };
  }
  const checked = checkLink(rawLink);
  if (!("link" in checked)) return no(checked.message);
  if (EMAIL.test(decodedLink)) {
    return no("That link has an email address in it. Paste it without that part.");
  }
  return { ok: true, body, link: checked.link };
}

// ---- Handles ----

const RESERVED = new Set(
  (
    "admin administrator anonymous boomer boomerindex contact deleted everyone help here info mod " +
    "moderator mods null official removed roast roasts root security staff support system team " +
    "undefined"
  ).split(" "),
);
/** As a part of a name ("oracle_support") these claim to speak for someone. */
const CLAIMS = new Set(["admin", "mod", "moderator", "official", "staff", "support"]);

// Well-known names that are not on the site's company lists.
const MORE_COMPANIES =
  "contextdev disney facebook github google instagram jpmorgan lovable reddit stocktwits supabase tiktok twitter wallstreetbets youtube";

const squash = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, "");
let companies: Set<string> | null = null;
function companyNames(): Set<string> {
  companies ??= new Set(
    [...FORTUNE_500, ...AI_LABS, ...YC_COMPANIES]
      .flatMap((c) => [squash(c.company), squash(c.domain.split(".")[0]!)])
      .concat(MORE_COMPANIES.split(" "))
      .filter((n) => n.length >= 2),
  );
  return companies;
}

const PREFIX = /^(?:the|real|official|its|iam|im)/;
const SUFFIX = /(?:official|support|help|hq|inc|corp|team|careers|news|ceo|pr|app)$/;

/** "m0derator" and "0racle" read as "moderator" and "oracle". */
const lookalikes = (handle: string) => {
  const swapped = handle.replace(/[03457]/g, (digit) => LEET[digit]!);
  return [handle, swapped.replace(/1/g, "i"), swapped.replace(/1/g, "l")].flatMap((name) => [
    name,
    name.replace(/rn/g, "m").replace(/vv/g, "w"),
  ]);
};
const runsThePlace = (handle: string) => {
  const compact = squash(handle);
  return (
    RESERVED.has(compact.replace(/\d+$/, "")) ||
    handle.split("_").some((p) => CLAIMS.has(p.replace(/\d+$/, ""))) ||
    /boomerindex|moderator|official|^admin|admin$/.test(compact)
  );
};

/** "oracle", "the_real_oracle", "oracle_hq_2" pretend to be Oracle. "oracle_hater" does not. */
function isCompany(handle: string): boolean {
  let name = squash(handle).replace(/\d+$/, "");
  const known = companyNames();
  // Peel one claim at a time so "theranos" is checked before "ranos".
  const queue = [squash(handle), name];
  while (queue.length) {
    name = queue.pop()!;
    if (known.has(name)) return true;
    for (const next of [name.replace(PREFIX, ""), name.replace(SUFFIX, "")]) {
      if (next !== name && next) queue.push(next);
    }
  }
  return false;
}

export function checkHandle(raw: string): HandleResult {
  const handle = raw.trim().replace(/^@/, "").toLowerCase();
  if (!HANDLE_RE.test(handle)) {
    return no("Use 3 to 20 letters, numbers or underscores. No spaces.");
  }
  const parts = [...handle.split("_"), handle];
  const texts = parts.flatMap((p) => [...readings(p), ...readings(p.replace(/\d+$/, ""))]);
  // Slurs run together with other letters ("xx...xx"). "snigger" is fine.
  const joined = readings(handle)[1]!
    .replace(/_/g, "")
    .replace(/snigger/g, "");
  if (hits(SLURS, texts) || hits(THREATS, texts) || /nigg(?:er|a)|faggot/.test(joined)) {
    return no("Not that one. Pick a name without a slur or a threat.");
  }
  // Trailing digits stay digits: "mod3" is "mod" with a number, not "mode".
  const names = [handle, ...lookalikes(handle.replace(/_?\d+$/, ""))];
  if (names.some(runsThePlace)) {
    return no("That name sounds like it runs the place. Pick another.");
  }
  if (names.some(isCompany)) {
    return no(
      `That looks like a company’s name. Try something like ${squash(handle).slice(0, 13)}_hater.`,
    );
  }
  return { ok: true, handle };
}
