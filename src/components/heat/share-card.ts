// Draws the 1200 x 630 share card in the browser. No server and no paid service.
import { css, HERO, largeArt, levelFor, numberWidthEm } from "@/lib/heat";

export const CARD = { width: 1200, height: 630 } as const;

// Canvas only takes named widths, so pick the nearest one to the page's exact width.
const WIDTHS = [
  [62.5, "extra-condensed"],
  [75, "condensed"],
  [87.5, "semi-condensed"],
  [100, "normal"],
  [112.5, "semi-expanded"],
  [125, "expanded"],
  [150, "extra-expanded"],
] as const;

function display(score: number, size: number) {
  const want = 58 + 0.87 * score;
  const [, width] = WIDTHS.reduce((a, b) =>
    Math.abs(b[0] - want) < Math.abs(a[0] - want) ? b : a,
  );
  return `${Math.round(300 + 6 * score)} ${width} ${Math.round(size)}px Anybody, sans-serif`;
}
const body = (weight: number, size: number) => `${weight} ${size}px "Hanken Grotesk", sans-serif`;

type Box = { left: number; top: number; right: number; bottom: number };

/** Where everything sits. Pure, so tests can prove nothing touches at any score. */
export function cardLayout(score: number) {
  const width = numberWidthEm(score);
  const size = Math.min(320, 640 / width);
  const numberBase = 118 + size * 0.71;
  const cookedBase = numberBase + 98;
  const side = Math.min(470, CARD.width - 48 - 48 - size * width - 24);
  const line = 532;
  const at = 56 + (score / 100) * 1088;
  const box = (left: number, top: number, w: number, h: number): Box => ({
    left,
    top,
    right: left + w,
    bottom: top + h,
  });
  return {
    size,
    side,
    numberBase,
    cookedBase,
    line,
    at,
    boxes: {
      number: box(48, 118, size * width, size * 0.71),
      cooked: box(52, cookedBase - 78, (1.42 + 0.0475 * score) * 100, 80),
      art: box(CARD.width - 48 - side, 262 - side / 2, side, side),
      marker: box(at - 24, line - 23, 48, 48),
      footer: box(56, 582, 1088, 32),
    },
  };
}

const loadImage = (src: string) =>
  new Promise<HTMLImageElement | null>((resolve) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => resolve(null);
    image.src = src;
  });

export async function drawShareCard(
  canvas: HTMLCanvasElement,
  { name, score, label }: { name: string; score: number; label: string },
) {
  const level = levelFor(score);
  const { size, side, numberBase, cookedBase, line, at, boxes } = cardLayout(score);
  const numberFont = display(score, size);
  const [art] = await Promise.all([
    loadImage(largeArt(level, "light")),
    document.fonts.load(numberFont, "0%"),
    document.fonts.load(body(600, 40), "a"),
  ]);
  canvas.width = CARD.width;
  canvas.height = CARD.height;
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  const { far, mid, near, ink } = HERO[level.id].light;

  const heat = ctx.createRadialGradient(925, 330, 0, 925, 330, 980);
  heat.addColorStop(0, css(near));
  heat.addColorStop(0.45, css(mid));
  heat.addColorStop(1, css(far));
  ctx.fillStyle = heat;
  ctx.fillRect(0, 0, CARD.width, CARD.height);

  if (art) ctx.drawImage(art, boxes.art.left, boxes.art.top, side, side);

  ctx.fillStyle = css(ink);
  ctx.textBaseline = "alphabetic";
  ctx.font = body(600, 44);
  ctx.fillText(name, 56, 84, 640);

  ctx.font = numberFont;
  ctx.letterSpacing = `${(-0.00035 * score * size).toFixed(1)}px`;
  ctx.fillText(`${score}%`, 48, numberBase);
  ctx.letterSpacing = "-2px";
  ctx.font = display(score, 100);
  ctx.fillText("cooked", 52, cookedBase);

  // The line from the home page, with this company in its place.
  ctx.fillRect(0, line, CARD.width, 2);
  ctx.beginPath();
  ctx.arc(at, line + 1, 24, 0, 7);
  ctx.fillStyle = css(ink);
  ctx.fill();
  // Logo hosts do not allow reuse in a saved picture, so the marker carries the initial.
  ctx.fillStyle = css(mid);
  ctx.font = `700 26px Anybody, sans-serif`;
  ctx.textAlign = "center";
  ctx.fillText(name.slice(0, 1).toUpperCase(), at, line + 10);
  ctx.textAlign = "left";

  ctx.fillStyle = css(ink);
  ctx.letterSpacing = "0px";
  ctx.font = body(600, 28);
  ctx.fillText(label, 56, 608);
  ctx.textAlign = "right";
  ctx.font = display(80, 28);
  ctx.fillText("Boomer Index", 1144, 608);
  ctx.textAlign = "left";
}
