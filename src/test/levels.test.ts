import { describe, expect, it } from "vitest";
import { COOKED_LEVELS, cookedLevel } from "@/lib/levels";

describe("cooked levels", () => {
  it("maps each band boundary to the right level", () => {
    expect(cookedLevel(0).name).toBe("Fresh");
    expect(cookedLevel(20).name).toBe("Fresh");
    expect(cookedLevel(21).name).toBe("Lightly toasted");
    expect(cookedLevel(40).name).toBe("Lightly toasted");
    expect(cookedLevel(41).name).toBe("Medium");
    expect(cookedLevel(60).name).toBe("Medium");
    expect(cookedLevel(61).name).toBe("Well done");
    expect(cookedLevel(80).name).toBe("Well done");
    expect(cookedLevel(81).name).toBe("Fully cooked");
    expect(cookedLevel(100).name).toBe("Fully cooked");
  });

  it("clamps out-of-range scores to the first and last level", () => {
    expect(cookedLevel(-5).name).toBe("Fresh");
    expect(cookedLevel(140).name).toBe("Fully cooked");
  });

  it("covers 0-100 with no gaps or overlaps", () => {
    expect(COOKED_LEVELS[0]!.min).toBe(0);
    expect(COOKED_LEVELS[COOKED_LEVELS.length - 1]!.max).toBe(100);
    for (let i = 1; i < COOKED_LEVELS.length; i++) {
      expect(COOKED_LEVELS[i]!.min).toBe(COOKED_LEVELS[i - 1]!.max + 1);
    }
    for (const s of [0, 7, 25, 55, 72, 99]) {
      expect(cookedLevel(s).min <= s && s <= cookedLevel(s).max).toBe(true);
    }
  });

  it("gives every level its own emoji", () => {
    const emojis = COOKED_LEVELS.map((l) => l.emoji);
    expect(emojis).toEqual(["🥬", "🍞", "🍲", "🥩", "🔥"]);
    expect(new Set(emojis).size).toBe(COOKED_LEVELS.length);
    expect(cookedLevel(42).emoji).toBe("🍲");
  });
});
