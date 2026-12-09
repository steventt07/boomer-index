// Cooked levels: pure, browser-safe. No network, no I/O.
export type CookedLevelId = "fresh" | "toasted" | "medium" | "well-done" | "cooked";

export type CookedLevel = {
  id: CookedLevelId;
  name: string;
  short: string;
  emoji: string;
  min: number;
  max: number;
  blurb: string;
  artworkLight: string;
  artworkDark: string;
  artworkAlt: string;
};

// Ordered, contiguous, covering 0-100. Higher = more cooked.
export const COOKED_LEVELS: readonly CookedLevel[] = [
  {
    id: "fresh",
    name: "Fresh",
    short: "Fresh",
    emoji: "🥬",
    min: 0,
    max: 20,
    blurb: "Public signals look boring — in a good way.",
    artworkLight: "/levels/fresh-light.png",
    artworkDark: "/levels/fresh-dark.png",
    artworkAlt:
      "Editorial engraving of a modern server blade module, intact padlock, botanical leaf, and cool green pressure gauge",
  },
  {
    id: "toasted",
    name: "Lightly toasted",
    short: "Toasted",
    emoji: "🍞",
    min: 21,
    max: 40,
    blurb: "A few warm spots, nothing on fire.",
    artworkLight: "/levels/toasted-light.png",
    artworkDark: "/levels/toasted-dark.png",
    artworkAlt:
      "Editorial engraving of an early-2000s CRT workstation with a small golden-ochre dial gauge creeping upward and light steam wisps",
  },
  {
    id: "medium",
    name: "Medium",
    short: "Medium",
    emoji: "🍲",
    min: 41,
    max: 60,
    blurb: "Some real signals worth a look.",
    artworkLight: "/levels/medium-light.png",
    artworkDark: "/levels/medium-dark.png",
    artworkAlt:
      "Editorial engraving of a 1990s enterprise tower PC and dial-up modem piping steam to a terracotta-orange pressure gauge",
  },
  {
    id: "well-done",
    name: "Well done",
    short: "Well done",
    emoji: "🥩",
    min: 61,
    max: 80,
    blurb: "The public evidence is piling up.",
    artworkLight: "/levels/well-done-light.png",
    artworkDark: "/levels/well-done-dark.png",
    artworkAlt:
      "Editorial engraving of a vintage reel-to-reel tape mainframe with smoking cracked vents, sparks, rotary handset, and high burnt-rust pressure gauge",
  },
  {
    id: "cooked",
    name: "Fully cooked",
    short: "Cooked",
    emoji: "🔥",
    min: 81,
    max: 100,
    blurb: "Every public signal points the same way.",
    artworkLight: "/levels/cooked-light.png",
    artworkDark: "/levels/cooked-dark.png",
    artworkAlt:
      "Editorial engraving of a punch-card mainframe engulfed in flames with a cracked crimson gauge pegged past maximum and a popped steam valve",
  },
];

// 0 → green (hue 145), 100 → red (hue 27)
export const heat = (s: number) =>
  `oklch(0.62 0.2 ${145 - (118 * Math.max(0, Math.min(100, s))) / 100})`;

export function cookedLevel(score: number): CookedLevel {
  const s = Math.max(0, Math.min(100, score));
  return COOKED_LEVELS.find((l) => s <= l.max) ?? COOKED_LEVELS[COOKED_LEVELS.length - 1]!;
}
