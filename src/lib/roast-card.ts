// The 1200 x 630 share picture for one roast, as SVG. Pure, no I/O.
// All text here is untrusted: it is cleaned, limited to letters the font has, and escaped.
import { cardLogoSvg, type CardLogos } from "./card-logos";
import { displayCompanyName } from "./company-display";
import { heatAt, type Oklch } from "./heat";
import type { Roast } from "./roasts";
import { sanitizeMultilineText, sanitizeText } from "./safe-text";
import { escapeXml } from "./share-card";

const INK = "#131313";
const PAPER = "#f7f7f7";
const QUIET = "#5c5c5c";
const RULE = "#c9c9c9";
const LEFT = 72;
const WIDTH = 1200 - 2 * LEFT;
const BODY_TOP = 160;
const BODY_HEIGHT = 360;
const LINE = 1.25;
// The smallest sizes are only reached by ten short lines that also wrap.
const SIZES = [96, 84, 72, 64, 56, 50, 44, 40, 36, 32, 28, 24, 20];

/** Inter Bold advance widths for space to "~", in thousandths of the type size. */
const ASCII = [
  237, 338, 552, 649, 655, 1016, 672, 339, 377, 377, 559, 679, 334, 468, 334, 388, 674, 431, 630,
  646, 676, 622, 649, 582, 651, 649, 334, 343, 679, 679, 679, 560, 1016, 747, 662, 740, 722, 607,
  587, 750, 747, 281, 584, 719, 565, 932, 762, 771, 648, 777, 657, 655, 667, 732, 747, 1038, 738,
  731, 664, 377, 388, 377, 487, 476, 365, 581, 630, 588, 630, 596, 398, 632, 623, 271, 271, 580,
  271, 913, 623, 613, 630, 630, 407, 560, 366, 623, 600, 850, 580, 602, 573, 469, 372, 469, 679,
];
const PUNCTUATION: Record<string, number> = {
  "‘": 311,
  "’": 311,
  "“": 540,
  "”": 540,
  "–": 500,
  "—": 1000,
  "…": 1002,
};

/** Wide on purpose for anything not in the table, so a line can never run off the card. */
function charWidth(char: string): number {
  const base = char.normalize("NFD")[0]!;
  return ASCII[base.charCodeAt(0) - 32] ?? PUNCTUATION[char] ?? 1100;
}

export const measure = (text: string, size: number) =>
  (Array.from(text).reduce((sum, char) => sum + charWidth(char), 0) * size) / 1000;

// Latin, Greek, Cyrillic and common marks. Emoji and other scripts would come out as blanks.
const DRAWABLE =
  /[^\u0020-\u007e\u00a0-\u024f\u0370-\u03ff\u0400-\u04ff\u1e00-\u1fff\u2010-\u2027\u2030-\u205e\u20a0-\u20bf\u2100-\u2199]/gu;

const clean = (line: string) =>
  line.normalize("NFC").replace(/\s+/g, " ").replace(DRAWABLE, "").replace(/ {2,}/g, " ").trim();

const drawable = (text: string, max: number) => clean(sanitizeText(text, max));

/** Greedy wrapping. A word wider than the line is broken between letters. */
function wrapLine(text: string, size: number, width: number): string[] {
  const lines: string[] = [];
  let line = "";
  for (const word of text.split(" ")) {
    const joined = line ? `${line} ${word}` : word;
    if (measure(joined, size) <= width) {
      line = joined;
      continue;
    }
    if (line) lines.push(line);
    line = "";
    for (const char of word) {
      if (line && measure(line + char, size) > width) {
        lines.push(line);
        line = "";
      }
      line += char;
    }
  }
  if (line) lines.push(line);
  return lines;
}

/** Keeps the writer's own line breaks. A blank line stays a blank line. */
export function wrap(text: string, size: number, width = WIDTH): string[] {
  return text.split("\n").flatMap((own) => (own ? wrapLine(own, size, width) : [""]));
}

/** The biggest type at which the whole roast fits. Only absurd text is ever cut short. */
export function fitBody(text: string): { size: number; lines: string[] } {
  for (const size of SIZES) {
    const lines = wrap(text, size);
    if (lines.length * size * LINE <= BODY_HEIGHT) return { size, lines };
  }
  const size = SIZES.at(-1)!;
  const lines = wrap(text, size).slice(0, Math.floor(BODY_HEIGHT / (size * LINE)));
  let last = lines.at(-1)!;
  while (measure(`${last}…`, size) > WIDTH) last = last.slice(0, -1);
  lines[lines.length - 1] = `${last}…`;
  return { size, lines };
}

/** resvg has no oklch(), so the site's heat colour is turned into sRGB here. */
export function oklchHex([L, C, h]: Oklch): string {
  const a = C * Math.cos((h * Math.PI) / 180);
  const b = C * Math.sin((h * Math.PI) / 180);
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
  return `#${[
    4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
  ]
    .map((linear) => {
      const v = Math.max(0, Math.min(1, linear));
      const srgb = v <= 0.0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - 0.055;
      return Math.round(srgb * 255)
        .toString(16)
        .padStart(2, "0");
    })
    .join("")}`;
}

function text(
  x: number,
  y: number,
  size: number,
  value: string,
  { fill = INK, weight = 700, anchor = "start" } = {},
) {
  return `<text x="${x}" y="${y}" font-family="Inter" font-size="${size}" font-weight="${weight}" fill="${fill}" text-anchor="${anchor}">${escapeXml(value)}</text>`;
}

const svg = (body: string) =>
  `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="630" viewBox="0 0 1200 630"><rect width="1200" height="630" fill="${PAPER}"/>${body}</svg>`;

export function buildRoastCardSvg(roast: Roast, logos?: CardLogos): string {
  const name =
    displayCompanyName(drawable(roast.company.name, 80)) || drawable(roast.company.domain, 80);
  const { score } = roast.company;
  const heat = score === null ? RULE : oklchHex(heatAt(score, "light"));

  const percent = score === null ? "" : `${Math.round(score)}%`;
  const scoreWidth =
    score === null ? measure("No score yet", 32) : measure(percent, 64) + measure(" cooked", 32);
  const nameRoom = WIDTH - 88 - scoreWidth - 40;
  let shownName = name;
  while (shownName && measure(shownName, 40) > nameRoom) shownName = shownName.slice(0, -1);
  if (shownName !== name) shownName = `${shownName.slice(0, -1).trim()}…`;

  // If most of it can't be drawn, say so rather than show a joke with holes in it.
  // Not sanitizeText: it would join the writer's lines into one.
  const body = sanitizeMultilineText(roast.body, 400);
  const whole = body.replace(/\s/g, "");
  const kept = body.split("\n").map(clean).join("\n").trim();
  const readable = kept.replace(/\s/g, "").length * 2 >= whole.length && kept !== "";
  const { size, lines } = fitBody(readable ? kept : "Open this roast on Boomer Index to read it.");
  // An agent's words never look as if its person typed them.
  const agent = roast.agent ? `’s AI agent, ${drawable(roast.agent, 30)}` : "";
  const signed = `@${drawable(roast.author.handle, 20)}${agent}`;
  const signedSize = Math.min(30, Math.floor((WIDTH - 280) / measure(signed, 1)));
  const step = size * LINE;
  const first = BODY_TOP + (BODY_HEIGHT - lines.length * step) / 2 + size;

  return svg(
    [
      `<rect width="1200" height="20" fill="${heat}"/>`,
      `<circle cx="${LEFT + 34}" cy="96" r="31" fill="#ffffff" stroke="${heat}" stroke-width="7"/>`,
      cardLogoSvg(logos, roast.company.domain, LEFT + 13, 75, 42) ||
        text(LEFT + 34, 108, 32, Array.from(name)[0]?.toUpperCase() ?? "", { anchor: "middle" }),
      text(LEFT + 88, 110, 40, shownName),
      score === null
        ? text(1200 - LEFT, 108, 32, "No score yet", { fill: QUIET, anchor: "end" })
        : `<text x="${1200 - LEFT}" y="118" font-family="Inter" font-weight="700" fill="${INK}" text-anchor="end"><tspan font-size="64">${escapeXml(percent)}</tspan><tspan font-size="32"> cooked</tspan></text>`,
      ...lines.map((line, i) => (line ? text(LEFT, Math.round(first + i * step), size, line) : "")),
      `<rect x="${LEFT}" y="532" width="${WIDTH}" height="2" fill="${RULE}"/>`,
      text(LEFT, 574, signedSize, signed),
      text(LEFT, 606, 24, agent ? "A joke, not a finding" : "A visitor’s joke, not a finding", {
        fill: QUIET,
        weight: 400,
      }),
      text(1200 - LEFT, 592, 36, "Boomer Index", { anchor: "end" }),
    ].join(""),
  );
}

/** For roasts that are held, removed or missing. It says nothing about any company. */
export function buildGenericRoastCardSvg(): string {
  return svg(
    [
      text(LEFT, 118, 36, "Boomer Index"),
      text(LEFT, 340, 140, "Roasts"),
      text(LEFT, 430, 40, "Jokes and opinions about companies.", { weight: 400 }),
      `<rect x="${LEFT}" y="532" width="${WIDTH}" height="2" fill="${RULE}"/>`,
      text(LEFT, 592, 28, "Written by visitors. Not findings.", { fill: QUIET, weight: 400 }),
    ].join(""),
  );
}
