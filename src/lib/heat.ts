// "Cooked" as something you can see: colours, page heat and type that swells. Pure, browser-safe.
import { COOKED_LEVELS, cookedLevel, type CookedLevel, type CookedLevelId } from "./levels";

export type Level = CookedLevel;
export const LEVELS = COOKED_LEVELS;
export const levelFor = (score: number): Level => cookedLevel(Math.round(score));

/** The 1200 px drawing for the big picture on company pages. */
export const largeArt = (level: Level, theme: "light" | "dark") =>
  (theme === "light" ? level.artworkLight : level.artworkDark).replace(/\.png$/, "-1200.webp");

export type Oklch = readonly [lightness: number, chroma: number, hue: number];
type Stop = readonly [score: number, ...Oklch];

// The colours of the level art: green, lime, amber, orange, red. No other hue is ever used,
// so one colour never means two things. The middle of each level is that level's true colour.
export const RAMP: Record<"light" | "dark", readonly Stop[]> = {
  light: [
    [0, 0.62, 0.15, 160],
    [14, 0.65, 0.16, 156],
    [30, 0.71, 0.185, 126],
    [50, 0.75, 0.165, 77],
    [70, 0.67, 0.2, 47],
    [90, 0.57, 0.225, 27],
    [100, 0.49, 0.2, 26],
  ],
  dark: [
    [0, 0.74, 0.17, 160],
    [14, 0.75, 0.175, 156],
    [30, 0.82, 0.2, 126],
    [50, 0.82, 0.165, 80],
    [70, 0.72, 0.195, 48],
    [90, 0.63, 0.235, 27],
    [100, 0.62, 0.25, 26],
  ],
};

export function heatAt(score: number, theme: "light" | "dark"): Oklch {
  const s = Math.max(0, Math.min(100, score));
  const stops = RAMP[theme];
  const i = Math.max(
    1,
    stops.findIndex((stop) => s <= stop[0]),
  );
  const a = stops[i - 1]!;
  const b = stops[i]!;
  const t = (s - a[0]) / (b[0] - a[0]);
  const mix = (k: 1 | 2 | 3) => a[k] + (b[k] - a[k]) * t;
  return [mix(1), mix(2), mix(3)];
}

export const css = ([l, c, h]: Oklch) => `oklch(${l.toFixed(3)} ${c.toFixed(3)} ${h.toFixed(1)})`;

/** Both themes at once, picked by CSS, so the server never has to know the theme. */
export const heatVars = (score: number) =>
  ({
    "--heat-l": css(heatAt(score, "light")),
    "--heat-d": css(heatAt(score, "dark")),
  }) as React.CSSProperties;

/**
 * Heat makes type swell: narrow and light when cool, wide and black when cooked. The CSS turns
 * `--s` into width and weight, and starts small type sturdier so cool words stay easy to read.
 */
export const swell = (score: number) =>
  ({ "--s": (Math.max(0, Math.min(100, score)) / 100).toFixed(3) }) as React.CSSProperties;

/** Width of "84%" in em at a score, measured from the font. Lets CSS fit it with no script. */
export const numberWidthEm = (score: number) =>
  Math.round(score) < 10
    ? 0.52 + 0.0165 * score
    : Math.round(score) < 100
      ? 0.75 + 0.0232 * score
      : 4.05;

type Hero = { far: Oklch; mid: Oklch; near: Oklch; ink: Oklch };

/**
 * Page heat per level. `near` is the light around the art, `far` the edge of the page. Cool levels
 * are bright, like a clear morning. The light goes as it cooks. Ink clears AA on every stop.
 */
export const HERO: Record<CookedLevelId, Record<"light" | "dark", Hero>> = {
  fresh: {
    light: {
      far: [0.8, 0.165, 158],
      mid: [0.875, 0.14, 160],
      near: [0.97, 0.045, 165],
      ink: [0.23, 0.06, 165],
    },
    dark: {
      far: [0.17, 0.035, 165],
      mid: [0.33, 0.082, 162],
      near: [0.54, 0.125, 160],
      ink: [0.98, 0.02, 160],
    },
  },
  toasted: {
    light: {
      far: [0.84, 0.195, 124],
      mid: [0.9, 0.165, 121],
      near: [0.97, 0.07, 115],
      ink: [0.24, 0.06, 130],
    },
    dark: {
      far: [0.17, 0.03, 128],
      mid: [0.34, 0.085, 126],
      near: [0.54, 0.135, 125],
      ink: [0.98, 0.02, 120],
    },
  },
  medium: {
    light: {
      far: [0.82, 0.168, 78],
      mid: [0.87, 0.15, 84],
      near: [0.965, 0.06, 92],
      ink: [0.24, 0.055, 65],
    },
    dark: {
      far: [0.17, 0.028, 75],
      mid: [0.37, 0.085, 70],
      near: [0.56, 0.122, 72],
      ink: [0.98, 0.02, 85],
    },
  },
  "well-done": {
    light: {
      far: [0.68, 0.2, 43],
      mid: [0.75, 0.175, 52],
      near: [0.9, 0.09, 70],
      ink: [0.18, 0.05, 40],
    },
    dark: {
      far: [0.17, 0.03, 45],
      mid: [0.38, 0.125, 40],
      near: [0.565, 0.18, 41],
      ink: [0.98, 0.018, 70],
    },
  },
  cooked: {
    light: {
      far: [0.36, 0.135, 24],
      mid: [0.45, 0.175, 27],
      near: [0.565, 0.2, 35],
      ink: [0.985, 0.014, 70],
    },
    dark: {
      far: [0.16, 0.035, 25],
      mid: [0.3, 0.115, 27],
      near: [0.53, 0.2, 33],
      ink: [0.98, 0.016, 70],
    },
  },
};

export function heroVars(id: CookedLevelId): React.CSSProperties {
  const vars: Record<string, string> = {};
  for (const theme of ["light", "dark"] as const) {
    for (const [name, value] of Object.entries(HERO[id][theme])) {
      vars[`--${name}-${theme[0]}`] = css(value);
    }
  }
  return vars as React.CSSProperties;
}
