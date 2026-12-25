// The Grill: things that really happened, plus one company a day to roast. Pure, no I/O.
import { AI_LABS, YC_COMPANIES } from "./cohorts";
import type { PublicFeedRow } from "./feeds";
import { FORTUNE_500 } from "./fortune500";
import type { biggestMovers } from "./history";
import type { RankPool } from "./ranking";
import type { Grill, GrillEvent, RoastCompany } from "./roasts";
import { sanitizeText } from "./safe-text";

const DAY_MS = 86_400_000;
const NEWS_DAYS = 30;
const MAX_NEWS = 6;
const MAX_MOVES = 4;
/** Headlines we write ourselves from an official record, so they are not quotes. */
const OUR_WORDS = new Set(["HIBP Verified", "SEC 8-K"]);

/** They have to work for any company and say nothing about it. */
export const PROMPTS: readonly string[] = [
  "Write their out of office reply.",
  "What would their hold music be?",
  "Describe their next big announcement in five words.",
  "Name their mascot. No dogs.",
  "Write their dating profile.",
  "If they were a kitchen appliance, which one?",
  "Cooked or cooking? Show your working.",
  "Write the first line of the movie about them.",
  "You get one question at their next all hands. Go.",
  "Explain what they do to a medieval farmer.",
  "Leave them a review from the year 2075.",
  "Write their fortune cookie.",
  "You are the CEO for one hour. What happens?",
  "Pick their walk-on song.",
  "Sum them up as a weather forecast.",
  "Give them a toast. Keep it under a minute.",
  "Name their group chat.",
  "Pitch their reality show in one sentence.",
  "Write their horoscope for today.",
  "Design their theme park. Start with the worst ride.",
  "Write their next job ad. Be brief.",
];

const FAMOUS: readonly string[] = [
  ...new Set([...AI_LABS, ...FORTUNE_500, ...YC_COMPANIES].map((company) => company.domain)),
];

type Companies = ReadonlyMap<string, RoastCompany>;
export type Mover = ReturnType<typeof biggestMovers>[number];

export const utcDay = (now: Date, daysAgo = 0) =>
  new Date(now.getTime() - daysAgo * DAY_MS).toISOString().slice(0, 10);

function shuffleKey(text: string): number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    hash = Math.imul(hash ^ text.charCodeAt(i), 0x01000193);
  }
  hash = Math.imul(hash ^ (hash >>> 16), 0x45d9f3b);
  return (hash ^ (hash >>> 16)) >>> 0;
}

/** Well-known scored companies in today's order. Only the date decides it, so everyone agrees. */
export function todayOrder(companies: Companies, now: Date): RoastCompany[] {
  const day = utcDay(now);
  return FAMOUS.flatMap((domain) => {
    const company = companies.get(domain);
    return company && company.score !== null
      ? [{ company, key: shuffleKey(`${day}:${domain}`) }]
      : [];
  })
    .sort((a, b) => a.key - b.key || a.company.domain.localeCompare(b.company.domain))
    .map(({ company }) => company);
}

/** Movers worth a pool lookup: this week only, and never a change of scoring method. */
export const movesThisWeek = (movers: readonly Mover[], now: Date): Mover[] =>
  movers.filter(
    (mover) => !mover.methodChange && mover.from >= utcDay(now, 8) && mover.to >= utcDay(now, 1),
  );

/**
 * Saved history holds raw scores, but the site shows each company's place among all companies.
 * `poolThen` is everyone's saved score on the day a move started, so both numbers are on that scale.
 */
function moveEvents(i: GrillInput): GrillEvent[] {
  return movesThisWeek(i.movers, i.now).flatMap((mover) => {
    const company = i.companies.get(mover.domain);
    const pool = i.poolThen.get(mover.from);
    const then = pool?.rankByDomain.get(mover.domain);
    if (!company || company.score === null || !pool || then === undefined) return [];
    // A list that grew or shrank a lot moves places on its own. That is not the company's doing.
    if (Math.abs(pool.size - i.rankedNow) > i.rankedNow * 0.1) return [];
    const change = company.score - then;
    if (change === 0 || Math.sign(change) !== Math.sign(mover.delta)) return [];
    return [
      {
        id: `move:${mover.domain}:${mover.to}`,
        kind: "score-moved" as const,
        company,
        text: `Went from ${then}% to ${company.score}% cooked this week`,
        quoted: false,
        sourceUrl: null,
        date: mover.to,
      },
    ];
  });
}

function newsEvents({ news, companies, now }: GrillInput): GrillEvent[] {
  return news.flatMap((row) => {
    const company = row.domain ? companies.get(row.domain) : undefined;
    const text = sanitizeText(row.headline);
    if (!company || !text || row.kind !== "hack") return [];
    if (row.date < utcDay(now, NEWS_DAYS) || row.date > utcDay(now)) return [];
    return [
      {
        id: `news:${company.domain}:${row.date}`,
        kind: "news" as const,
        company,
        text,
        quoted: !OUR_WORDS.has(row.sourceLabel ?? ""),
        sourceUrl: row.sourceUrl.startsWith("https://") ? row.sourceUrl : null,
        date: row.date,
      },
    ];
  });
}

export type GrillInput = {
  now: Date;
  companies: Companies;
  news: readonly PublicFeedRow[];
  movers: readonly Mover[];
  poolThen: ReadonlyMap<string, RankPool>;
  /** How many companies are ranked right now. */
  rankedNow: number;
  /** Already checked: scored, no recent hack, nothing under review. */
  today: RoastCompany | null;
};

export function buildGrill(i: GrillInput): Grill {
  const dayNumber = Math.floor(i.now.getTime() / DAY_MS);
  return {
    today: i.today && { company: i.today, prompt: PROMPTS[dayNumber % PROMPTS.length]! },
    events: [...moveEvents(i).slice(0, MAX_MOVES), ...newsEvents(i).slice(0, MAX_NEWS)].sort(
      (a, b) => b.date.localeCompare(a.date) || a.id.localeCompare(b.id),
    ),
  };
}
