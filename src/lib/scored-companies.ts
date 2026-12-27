import { compareRankedScores, placesByScore } from "./ranking";
// The home page line: every scored company, kept small on the wire. Pure and browser-safe.
import { displayCompanyName } from "./company-display";
import { cookedLevel } from "./levels";
import { sanitizeText } from "./safe-text";

const BRAND_HOST = "https://media.brand.dev/";

export function unpackLogo(logo: string | null): string | null {
  return logo?.startsWith("~") ? BRAND_HOST + logo.slice(1) : logo;
}

/** Scored with an older method, so its number was never ranked. */
export const FLAG_OLDER = 1;
/** Supported by an issuer's own documented controls. */
export const FLAG_LIMITED = 2;

/** [domain, name, logo, score, flags, raw score for tie ordering]. The common logo host is cut to "~" to save bytes. */
export type ScoredCompanyWire = readonly [string, string, string | null, number, number, number?];

export type ScoredCompany = {
  /** Unique array index for map navigation, even when several companies share a rank. */
  index: number;
  rank: number | null;
  domain: string;
  name: string;
  logo: string | null;
  score: number;
  /** Where the dot sits. Ties are spread a little inside their own score so they stay readable. */
  place: number;
  older: boolean;
  limited: boolean;
  /** A repeatable shuffle key. */
  seed: number;
};

export type ReportFlags = { pending: string[]; thin: string[]; unknown?: string[] };

export function packCompany(row: {
  domain: string;
  name: string | null;
  logo: string | null;
  score: number;
  older: boolean;
  limited: boolean;
  rawScore?: number | null;
}): ScoredCompanyWire {
  const logo = row.logo?.startsWith(BRAND_HOST)
    ? `~${row.logo.slice(BRAND_HOST.length)}`
    : row.logo;
  return [
    row.domain,
    row.name?.trim() || row.domain,
    logo,
    row.score,
    (row.older ? FLAG_OLDER : 0) | (row.limited ? FLAG_LIMITED : 0),
    ...(row.rawScore == null ? ([] as const) : ([row.rawScore] as const)),
  ];
}

const seedOf = (text: string) => {
  let seed = 7;
  for (let i = 0; i < text.length; i++) seed = (Math.imul(seed, 31) + text.charCodeAt(i)) | 0;
  // One more mix, so names that end alike do not land side by side.
  seed = Math.imul(seed ^ (seed >>> 15), 0x2c1b3c6d);
  return seed ^ (seed >>> 12);
};

export function unpackCompanies(rows: readonly ScoredCompanyWire[]): ScoredCompany[] {
  const list = rows
    .filter((row) => Number.isFinite(row[3]))
    .map(([domain, name, logo, score, flags, rawScore]) => ({
      rawScore: rawScore ?? null,
      domain,
      name: displayCompanyName(sanitizeText(name, 80)) || domain,
      logo: unpackLogo(logo),
      score,
      older: (flags & FLAG_OLDER) !== 0,
      limited: (flags & FLAG_LIMITED) !== 0,
      seed: seedOf(domain),
    }))
    .sort((a, b) => compareRankedScores(a, b) || a.name.localeCompare(b.name, "en"));

  // Scores are whole numbers and dozens can tie. The score is a rank, so a tie really does cover a
  // stretch of the line. Spread it over that stretch, never past half way to the next score and never
  // into another level.
  const scores = [...new Set(list.map((row) => row.score))];
  const ranks = placesByScore(list.map((row) => (row.older ? null : row.score)));
  const at = new Map(scores.map((score, i) => [score, i]));
  const tied = new Map<number, number>();
  for (const { score } of list) tied.set(score, (tied.get(score) ?? 0) + 1);
  const seen = new Map<number, number>();
  return list.map((row, index) => {
    const i = at.get(row.score)!;
    const many = tied.get(row.score)!;
    const nth = seen.get(row.score) ?? 0;
    seen.set(row.score, nth + 1);
    const wide = Math.min(3.2, (many / list.length) * 50);
    const level = cookedLevel(row.score);
    const left = Math.min(
      wide,
      i > 0 ? (row.score - scores[i - 1]!) / 2 : row.score,
      row.score - Math.max(0, level.min - 0.5),
    );
    const right = Math.min(
      wide,
      i < scores.length - 1 ? (scores[i + 1]! - row.score) / 2 : 100 - row.score,
      Math.min(100, level.max + 0.5) - row.score,
    );
    const t = many > 1 ? nth / (many - 1) : 0.5;
    const place = many > 1 ? row.score - left + t * (left + right) : row.score;
    const rank = row.older ? null : (ranks.get(row.score)?.rank ?? null);
    return { ...row, index, rank, place: Math.round(place * 100) / 100 };
  });
}
