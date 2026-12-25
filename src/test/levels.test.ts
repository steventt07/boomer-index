import { existsSync, statSync } from "node:fs";
import path from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { LevelArtwork } from "@/components/level-artwork";
import { COOKED_EXPLAINER, COOKED_LEVELS, cookedLevel, cookedPercent } from "@/lib/levels";

describe("cooked levels", () => {
  it("maps each band boundary to the right level", () => {
    expect(cookedLevel(0).name).toBe("Frontier");
    expect(cookedLevel(20).name).toBe("Frontier");
    expect(cookedLevel(21).name).toBe("Plugged In");
    expect(cookedLevel(40).name).toBe("Plugged In");
    expect(cookedLevel(41).name).toBe("On Hold");
    expect(cookedLevel(60).name).toBe("On Hold");
    expect(cookedLevel(61).name).toBe("Reply All");
    expect(cookedLevel(80).name).toBe("Reply All");
    expect(cookedLevel(81).name).toBe("Boomer");
    expect(cookedLevel(100).name).toBe("Boomer");
  });

  it("clamps out-of-range scores to the first and last level", () => {
    expect(cookedLevel(-5).name).toBe("Frontier");
    expect(cookedLevel(140).name).toBe("Boomer");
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
    expect(emojis).toEqual(["🚀", "🔌", "☎️", "📧", "📠"]);
    expect(new Set(emojis).size).toBe(COOKED_LEVELS.length);
    expect(cookedLevel(42).emoji).toBe("☎️");
  });

  it("pairs every level with light and dark artwork on disk", () => {
    expect(COOKED_LEVELS.map((l) => l.id)).toEqual([
      "fresh",
      "toasted",
      "medium",
      "well-done",
      "cooked",
    ]);

    const files = ["frontier", "plugged-in", "on-hold", "reply-all", "boomer"];
    for (const [i, level] of COOKED_LEVELS.entries()) {
      expect(level.artworkLight).toBe(`/levels/${files[i]}-light.png`);
      expect(level.artworkDark).toBe(`/levels/${files[i]}-dark.png`);
      expect(level.artworkAlt.trim().length).toBeGreaterThan(15);

      const lightFile = path.resolve(process.cwd(), "public", level.artworkLight.slice(1));
      const darkFile = path.resolve(process.cwd(), "public", level.artworkDark.slice(1));
      expect(existsSync(lightFile)).toBe(true);
      expect(existsSync(darkFile)).toBe(true);
      expect(statSync(lightFile).size).toBeGreaterThan(10_000);
      expect(statSync(darkFile).size).toBeGreaterThan(10_000);
    }
  });

  it("pairs each level with a cooking state that nobody could read as praise", () => {
    expect(COOKED_LEVELS.map((l) => l.state)).toEqual([
      "Fresh",
      "Warming up",
      "Simmering",
      "Burning",
      "Fully cooked",
    ]);
    for (const level of COOKED_LEVELS) expect(level.blurb.startsWith(`${level.state}.`)).toBe(true);
    expect(JSON.stringify(COOKED_LEVELS.map(({ id: _id, ...rest }) => rest))).not.toMatch(
      /well done/i,
    );
    expect(cookedPercent(38)).toBe("38% cooked");
    expect(COOKED_EXPLAINER).toMatch(/tech is falling behind/);
  });

  it("uses the simpler plug at 24 px and below, and the full art above that", () => {
    const plug = cookedLevel(30);
    const src = (size: "3xs" | "2xs" | "xs" | "lg") =>
      renderToStaticMarkup(createElement(LevelArtwork, { level: plug, size }));
    for (const size of ["3xs", "2xs"] as const) {
      expect(src(size)).toContain("/levels/plugged-in-small-light.png");
      expect(src(size)).toContain("/levels/plugged-in-small-dark.png");
    }
    for (const size of ["xs", "lg"] as const) expect(src(size)).not.toContain("small");
    for (const file of [plug.artworkSmallLight!, plug.artworkSmallDark!]) {
      expect(existsSync(path.resolve(process.cwd(), "public", file.slice(1)))).toBe(true);
    }
  });
});
