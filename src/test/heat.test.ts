import { describe, expect, it } from "vitest";
import { cardLayout } from "@/components/heat/share-card";
import { HERO, heatAt, LEVELS, levelFor, numberWidthEm, RAMP, type Oklch } from "@/lib/heat";

function luminance([L, C, H]: Oklch): number {
  const a = C * Math.cos((H * Math.PI) / 180);
  const b = C * Math.sin((H * Math.PI) / 180);
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
  const clip = (n: number) => Math.max(0, Math.min(1, n));
  return (
    0.2126 * clip(4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s) +
    0.7152 * clip(-1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s) +
    0.0722 * clip(-0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s)
  );
}
const contrast = (a: Oklch, b: Oklch) => {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (hi + 0.05) / (lo + 0.05);
};

describe("page heat", () => {
  it("keeps text at AA on every stop of every level, in light and dark", () => {
    for (const [id, themes] of Object.entries(HERO)) {
      for (const [theme, { far, mid, near, ink }] of Object.entries(themes)) {
        for (const stop of [far, mid, near]) {
          expect(contrast(ink, stop), `${id} ${theme}`).toBeGreaterThanOrEqual(4.5);
        }
      }
    }
  });

  it("runs green to red with no blue, so one colour means one thing", () => {
    for (const stops of Object.values(RAMP)) {
      const hues = stops.map((stop) => stop[3]);
      expect(Math.max(...hues)).toBeLessThanOrEqual(160);
      expect([...hues].sort((a, b) => b - a)).toEqual(hues);
    }
    expect(heatAt(0, "light")[2]).toBe(160);
    expect(heatAt(100, "dark")[2]).toBe(26);
  });

  it("puts each shown score in the level that names it", () => {
    for (const level of LEVELS) {
      expect(levelFor(level.min)).toBe(level);
      expect(levelFor(level.max)).toBe(level);
    }
    expect(numberWidthEm(100)).toBeGreaterThan(numberWidthEm(99));
  });
});

describe("share card", () => {
  it("keeps everything apart at every score from 0 to 100", () => {
    for (let score = 0; score <= 100; score++) {
      const { boxes, side } = cardLayout(score);
      expect(side).toBeGreaterThan(380);
      const all = Object.entries(boxes);
      for (const [i, [nameA, a]] of all.entries()) {
        expect(a.left >= 0 && a.right <= 1200 && a.bottom <= 630, `${nameA} at ${score}`).toBe(
          true,
        );
        for (const [nameB, b] of all.slice(i + 1)) {
          const across = Math.max(a.left, b.left) - Math.min(a.right, b.right);
          const down = Math.max(a.top, b.top) - Math.min(a.bottom, b.bottom);
          expect(Math.max(across, down), `${nameA} and ${nameB} at ${score}`).toBeGreaterThan(8);
        }
      }
    }
  });
});
