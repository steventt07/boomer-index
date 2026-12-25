// The words and the pace of the site's X account. Pure, no I/O.
import { displayCompanyName } from "./company-display";
import { X_POSTS_PER_DAY, X_POSTS_PER_DAY_MAX } from "./roast-x";
import type { Done, Roast, RoastCompany } from "./roasts";
import { sanitizeMultilineText, sanitizeText } from "./safe-text";
import { SITE_URL } from "./site";
import { canonicalCompanyPath } from "./trust-policy";

// ---------- Length, the way X counts it (twitter-text, config v3) ----------

export const X_MAX = 280;
const LINK_LENGTH = 23;
/** Characters that count as one. Everything else counts as two. */
const SINGLE = [
  [0, 4351],
  [8192, 8205],
  [8208, 8223],
  [8242, 8247],
] as const;
const EMOJI = /\p{Extended_Pictographic}|\p{Regional_Indicator}|\u20e3/u;

const letters = (text: string) =>
  Array.from(new Intl.Segmenter("en", { granularity: "grapheme" }).segment(text), (s) => s.segment);

/** One emoji counts as two, however many code points it is made of. */
const weigh = (letter: string) =>
  EMOJI.test(letter)
    ? 2
    : [...letter].reduce((sum, char) => {
        const code = char.codePointAt(0)!;
        return sum + (SINGLE.some(([from, to]) => code >= from && code <= to) ? 1 : 2);
      }, 0);

export function xLength(text: string): number {
  const links = text.match(/https?:\/\/\S+/g)?.length ?? 0;
  const words = text.normalize("NFC").replace(/https?:\/\/\S+/g, "");
  return links * LINK_LENGTH + letters(words).reduce((sum, letter) => sum + weigh(letter), 0);
}

/** Cuts at a word. Text without spaces, like Chinese, is cut at a character. */
function cut(text: string, max: number): string {
  const all = text.normalize("NFC");
  if (xLength(all) <= max) return all;
  let kept = "";
  let room = max - weigh("…");
  let rest = "";
  for (const letter of letters(all)) {
    room -= weigh(letter);
    if (room < 0) {
      rest = letter;
      break;
    }
    kept += letter;
  }
  const midWord = !/\s/.test(rest) && /\s\S{0,60}$/.test(kept);
  return `${(midWord ? kept.replace(/\S+$/, "") : kept).replace(/[\s,;:.]+$/, "")}…`;
}

// ---------- Text X would do something with ----------

/**
 * A dot between a word and two or more letters is how X finds a link without "https://". This does
 * not check the ending against a list, because new ones keep coming: better to refuse "node.js"
 * than to send out a stranger's link.
 */
const LINKABLE = /:\/\/|[^\s\p{P}][.。．｡](?=[\p{L}\p{M}]{2})/u;
const MENTION = /[@＠]/;
const HASHTAG = /(?<![\p{L}\p{N}&])[#＃][\p{L}\p{N}_]*\p{L}/gu;

/** For names we print ourselves: "Booking.com" becomes "Booking com". */
const unlink = (name: string) =>
  name.replace(/:\/\//g, " ").replace(/([^\s\p{P}])[.。．｡](?=[\p{L}\p{M}]{2})/gu, "$1 ");

const companyName = (company: RoastCompany) =>
  unlink(displayCompanyName(sanitizeText(company.name, 60)) || company.domain);

const no = (message: string) => ({ ok: false, message }) as const;

/** The post for a roast, or why it can't go out. */
export function roastPost(roast: Roast): Done<{ text: string }> {
  if (roast.parentId) return no("Replies stay on the site. Pick a roast.");
  const body = sanitizeMultilineText(roast.body);
  const agent = roast.agent && unlink(sanitizeText(roast.agent, 30));
  const company = companyName(roast.company);
  if (!body) return no("There are no words in that one.");
  if (MENTION.test(`${body}${company}${agent ?? ""}`)) {
    return no("That one has an @ in it, and we never tag anyone on X.");
  }
  if (LINKABLE.test(body)) {
    return no("X could turn part of that one into a link, and only our own link may go out.");
  }
  if ((body.match(HASHTAG)?.length ?? 0) > 2) {
    return no("That one has too many hashtags. X treats that as spam.");
  }
  const { handle } = roast.author;
  const who = agent ? `${handle}’s AI agent, ${agent},` : `${handle},`;
  const after = `\n\n${who} on ${company}\n${SITE_URL}/roast/${roast.id}`;
  return { ok: true, text: `“${cut(body, X_MAX - xLength(`“”${after}`))}”${after}` };
}

/** The site's own daily post. Fixed wording around one saved number. */
export function grillPost(company: RoastCompany): string | null {
  const name = companyName(company);
  if (company.score === null || MENTION.test(name)) return null;
  return `On the grill today: ${name}. We say ${company.score}% cooked. What do you say?\n${SITE_URL}${canonicalCompanyPath(company.domain)}`;
}

// ---------- Pace ----------

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
/** Daytime in the US: 13:00 to 03:00 UTC. */
const OPENS = 13 * 60 * MINUTE;
const OPEN_FOR = 14 * 60 * MINUTE;

/** Zero is a pause. Anything that isn't a whole number means the usual pace. */
export function postsPerDay(raw: string | undefined): number {
  const value = raw?.trim() ?? "";
  return /^\d+$/.test(value) ? Math.min(Number(value), X_POSTS_PER_DAY_MAX) : X_POSTS_PER_DAY;
}

/** The latest opening time at or before this moment. */
const opening = (at: number) => Math.floor((at - OPENS) / DAY) * DAY + OPENS;

/** The day a post belongs to. It runs from one opening to the next, so not from midnight. */
export const postingDay = (at: Date) => new Date(opening(at.getTime())).toISOString().slice(0, 10);

/** No two posts are ever closer than this, even when one went out late. */
export const minGapMinutes = (perDay: number) => Math.floor(OPEN_FOR / MINUTE / perDay / 2);

/**
 * When the next post is due. A moment that is not in the future means now. The day has `perDay` even
 * places, each used once, so a late run never pushes the others back. Null when paused.
 */
export function nextDue(perDay: number, lastSentAt: string | null, now: Date): Date | null {
  if (perDay < 1) return null;
  const at = now.getTime();
  const gap = OPEN_FOR / perDay;
  const last = lastSentAt === null ? NaN : Date.parse(lastSentAt);
  let due = at;
  if (Number.isFinite(last)) {
    const earliest = last + minGapMinutes(perDay) * MINUTE;
    const start = opening(earliest);
    const place = Math.ceil((earliest - start) / gap);
    due = place < perDay ? start + place * gap : start + DAY;
  }
  // Overdue is due now, unless we are closed.
  due = Math.max(due, at);
  const start = opening(due);
  return new Date(due - start < OPEN_FOR ? due : start + DAY);
}

// ---------- Money ----------

const CENTS_PER_POST = 20;

export const costLine = (perDay: number): string =>
  perDay < 1
    ? "Paused. Nothing goes out, so it costs nothing."
    : `About $${Math.round((perDay * 30 * CENTS_PER_POST) / 100)} a month at ${perDay} a day. X charges 20 cents for each post with a link.`;
