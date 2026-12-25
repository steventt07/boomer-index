// Boomer Index levels: pure, browser-safe. No network, no I/O.
// "Cooked" is the scale (0% = fresh, 100% = fully cooked). Frontier to Boomer are the levels on it.
// The ids are older than the names. Saved data and links use them, so they never change.
export type CookedLevelId = "fresh" | "toasted" | "medium" | "well-done" | "cooked";

export type CookedLevel = {
  id: CookedLevelId;
  name: string;
  short: string;
  /** The cooking state that goes with the level. */
  state: string;
  emoji: string;
  min: number;
  max: number;
  blurb: string;
  artworkLight: string;
  artworkDark: string;
  /** A simpler drawing for 24 px and below, where the full one is too busy. */
  artworkSmallLight?: string;
  artworkSmallDark?: string;
  artworkAlt: string;
};

// Ordered, contiguous, covering 0-100. Higher = more cooked.
export const COOKED_LEVELS: readonly CookedLevel[] = [
  {
    id: "fresh",
    name: "Frontier",
    short: "Frontier",
    state: "Fresh",
    emoji: "🚀",
    min: 0,
    max: 20,
    blurb: "Fresh. Public signals look boring, in a good way.",
    artworkLight: "/levels/frontier-light.png",
    artworkDark: "/levels/frontier-dark.png",
    artworkAlt: "3D icon of a clean green rocket with a round window, flying up",
  },
  {
    id: "toasted",
    name: "Plugged In",
    short: "Plugged In",
    state: "Warming up",
    emoji: "🔌",
    min: 21,
    max: 40,
    blurb: "Warming up. A few warm spots, nothing on fire.",
    artworkLight: "/levels/plugged-in-light.png",
    artworkDark: "/levels/plugged-in-dark.png",
    artworkSmallLight: "/levels/plugged-in-small-light.png",
    artworkSmallDark: "/levels/plugged-in-small-dark.png",
    artworkAlt: "3D icon of a lime green power plug meeting its socket with a warm glow",
  },
  {
    id: "medium",
    name: "On Hold",
    short: "On Hold",
    state: "Simmering",
    emoji: "☎️",
    min: 41,
    max: 60,
    blurb: "Simmering. Some real signals worth a look.",
    artworkLight: "/levels/on-hold-light.png",
    artworkDark: "/levels/on-hold-dark.png",
    artworkAlt: "3D icon of an amber desk phone off the hook with steam rising from it",
  },
  {
    id: "well-done",
    name: "Reply All",
    short: "Reply All",
    state: "Burning",
    emoji: "📧",
    min: 61,
    max: 80,
    blurb: "Burning. The public evidence is piling up.",
    artworkLight: "/levels/reply-all-light.png",
    artworkDark: "/levels/reply-all-dark.png",
    artworkAlt:
      "3D icon of an old orange computer overflowing with singed envelopes and dark smoke",
  },
  {
    id: "cooked",
    name: "Boomer",
    short: "Boomer",
    state: "Fully cooked",
    emoji: "📠",
    min: 81,
    max: 100,
    blurb: "Fully cooked. Every public signal points the same way.",
    artworkLight: "/levels/boomer-light.png",
    artworkDark: "/levels/boomer-dark.png",
    artworkAlt: "3D icon of a red fax machine on fire with its long curl of paper burning",
  },
];

/** Said once per page or card, for people who don't know the slang. */
export const COOKED_EXPLAINER = "Cooked means a company's tech is falling behind. 0% is best.";
export const BRAND_QUESTION = "How cooked are they?";
export const BRAND_PROMISE = "See which companies are ready for the AI age, and which are cooked.";

/** "38% cooked". The score is an index, so this is a reading on a scale, not a measured share. */
export const cookedPercent = (score: number) => `${score}% cooked`;

// 0 → green (hue 145), 100 → red (hue 27)
export const heat = (s: number) =>
  `oklch(0.62 0.2 ${145 - (118 * Math.max(0, Math.min(100, s))) / 100})`;

export function cookedLevel(score: number): CookedLevel {
  const s = Math.max(0, Math.min(100, score));
  return COOKED_LEVELS.find((l) => s <= l.max) ?? COOKED_LEVELS[COOKED_LEVELS.length - 1]!;
}
