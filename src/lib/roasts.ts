// Roasts: jokes and opinions visitors post about companies. Pure, browser-safe, no I/O.
// Roasts are never evidence. They must not reach scoring, reports, public score APIs or JSON-LD.

/** "Cooking" is doing great. "Cooked" is falling behind. The crowd's version of a stock call. */
export const STANCES = ["cooked", "cooking"] as const;
export type Stance = (typeof STANCES)[number];
export const STANCE_LABEL: Record<Stance, string> = { cooked: "Cooked", cooking: "Cooking" };
export const STANCE_EXPLAINER = "Cooking means doing great. Cooked means falling behind.";

export type FlairId = "hot-take" | "trust-me-bro" | "receipts" | "cope" | "eulogy";
export type Flair = { id: FlairId; label: string; hint: string; needsLink?: true };
export const FLAIRS: readonly Flair[] = [
  { id: "hot-take", label: "Hot take", hint: "Just an opinion. A loud one." },
  { id: "trust-me-bro", label: "Trust me bro", hint: "No source. Only vibes." },
  { id: "receipts", label: "Receipts", hint: "Comes with a link.", needsLink: true },
  { id: "cope", label: "Cope", hint: "Defending them anyway." },
  { id: "eulogy", label: "Eulogy", hint: "They had a good run." },
];
export const flairFor = (id: FlairId): Flair => FLAIRS.find((f) => f.id === id) ?? FLAIRS[0]!;

/** A person can leave each reaction once per roast. "Burn" is the one that ranks. */
export const REACTIONS = ["burn", "fax", "cap"] as const;
export type ReactionKind = (typeof REACTIONS)[number];
export const REACTION_LABEL: Record<ReactionKind, { label: string; hint: string }> = {
  burn: { label: "Burn", hint: "Good one" },
  fax: { label: "Straight fax", hint: "True" },
  cap: { label: "Cap", hint: "Not true" },
};
export type ReactionCounts = Record<ReactionKind, number>;

/** Job titles earned by burns received. Parody only: they unlock nothing. */
export const RANKS: readonly { title: string; burns: number }[] = [
  { title: "Unpaid Intern", burns: 0 },
  { title: "Reply Guy", burns: 10 },
  { title: "Middle Manager", burns: 50 },
  { title: "VP of Vibes", burns: 250 },
  { title: "Chief Roast Officer", burns: 1000 },
];
export const rankFor = (burns: number): string =>
  RANKS.reduce((title, rank) => (burns >= rank.burns ? rank.title : title), RANKS[0]!.title);

export const ROAST_MAX = 400;
export const REPLY_MAX = 240;
export const HANDLE_RE = /^[a-z0-9_]{3,20}$/;
/** Below this the crowd meter says "Too few votes yet" and shows no percentage. */
export const CROWD_MIN_VOTES = 5;
/** Distinct people reporting a roast before it hides itself for a moderator. */
export const REPORTS_TO_HIDE = 3;

/** An agent posts under its person's name and limits, and never more than this in a day. */
export const AGENT_POSTS_PER_DAY = 10;
export const AGENTS_PER_PERSON = 5;
export const AGENT_NAME_RE = /^[A-Za-z0-9][A-Za-z0-9 ._-]{1,29}$/;

export const ROAST_DISCLAIMER =
  "Jokes and opinions from visitors. We didn’t check them, and they never change the score.";

/** live: public. held: waiting for a moderator. removed: gone, by its author or a moderator. */
export type RoastStatus = "live" | "held" | "removed";

export type Roaster = { handle: string; burns: number };

export type RoastCompany = {
  domain: string;
  name: string;
  logo: string | null;
  score: number | null;
};

export type Roast = {
  id: string;
  parentId: string | null;
  author: Roaster;
  company: RoastCompany;
  /** The company's score when this was posted, so a call can age well or badly. */
  scoreThen: number | null;
  flair: FlairId;
  stance: Stance | null;
  body: string;
  link: string | null;
  reactions: ReactionCounts;
  replyCount: number;
  createdAt: string;
  /** Name of the AI agent that wrote it for its person, like "Claude Code". Null when they wrote it. */
  agent: string | null;
};

export type RoastSort = "hot" | "new";
export type RoastPage = { roasts: Roast[]; nextCursor: string | null };
export type Crowd = { domain: string; cooked: number; cooking: number };

/** Something that really happened, from data the site already has. Something to roast. */
export type GrillEvent = {
  id: string;
  kind: "score-moved" | "news";
  company: RoastCompany;
  /** Fixed wording from our own numbers, or a news headline quoted word for word. */
  text: string;
  quoted: boolean;
  sourceUrl: string | null;
  date: string;
};
export type Grill = {
  today: { company: RoastCompany; prompt: string } | null;
  events: GrillEvent[];
};

/** `enabled: false` means the tables are not there yet. The page then shows nothing at all. */
export type Gated<T> = ({ enabled: true } & T) | { enabled: false };

export type Me = { handle: string | null; burns: number; moderator: boolean; banned: boolean };
export type MyMarks = { reactions: Record<string, ReactionKind[]>; votes: Record<string, Stance> };

export type RoastInput = {
  domain: string;
  parentId?: string | null | undefined;
  flair: FlairId;
  stance?: Stance | null | undefined;
  body: string;
  link?: string | null | undefined;
};
export type Done<T = object> = ({ ok: true } & T) | { ok: false; message: string };

export const REPORT_REASONS = ["person", "hate", "private-info", "false-claim", "spam"] as const;
export type ReportReason = (typeof REPORT_REASONS)[number];
export const REPORT_LABEL: Record<ReportReason, string> = {
  person: "Attacks a person, not a company",
  hate: "Hate or threats",
  "private-info": "Shares private information",
  "false-claim": "States something false as a fact",
  spam: "Spam or an ad",
};
export type HeldRoast = Roast & { heldFor: string; reports: Partial<Record<ReportReason, number>> };
