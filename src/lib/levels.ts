// Cooked levels: pure, browser-safe. No network, no I/O.
export type CookedLevel = {
  name: string;
  short: string;
  emoji: string;
  min: number;
  max: number;
  blurb: string;
};

// Ordered, contiguous, covering 0-100. Higher = more cooked.
export const COOKED_LEVELS: readonly CookedLevel[] = [
  { name: "Fresh", short: "Fresh", emoji: "🥬", min: 0, max: 20, blurb: "Public signals look boring — in a good way." },
  { name: "Lightly toasted", short: "Toasted", emoji: "🍞", min: 21, max: 40, blurb: "A few warm spots, nothing on fire." },
  { name: "Medium", short: "Medium", emoji: "🍲", min: 41, max: 60, blurb: "Some real signals worth a look." },
  { name: "Well done", short: "Well done", emoji: "🥩", min: 61, max: 80, blurb: "The public evidence is piling up." },
  { name: "Fully cooked", short: "Cooked", emoji: "🔥", min: 81, max: 100, blurb: "Every public signal points the same way." },
];

// 0 → green (hue 145), 100 → red (hue 27)
export const heat = (s: number) => `oklch(0.62 0.2 ${145 - (118 * Math.max(0, Math.min(100, s))) / 100})`;

export function cookedLevel(score: number): CookedLevel {
  const s = Math.max(0, Math.min(100, score));
  return COOKED_LEVELS.find((l) => s <= l.max) ?? COOKED_LEVELS[COOKED_LEVELS.length - 1]!;
}
