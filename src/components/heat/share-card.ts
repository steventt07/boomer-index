// Draws the 1200 x 630 share card in the browser. No server and no paid service.
import { css, HERO, largeArt, levelFor, numberWidthEm } from "@/lib/heat";
import { localCompanyIcon, needsDarkLogoTile } from "@/lib/logos";

export const CARD = { width: 1200, height: 630 } as const;

const font = (weight: number, size: number) => `${weight} ${Math.round(size)}px Inter, sans-serif`;

type Box = { left: number; top: number; right: number; bottom: number };

/** Where everything sits. Pure, so tests can prove nothing touches at any score. */
export function cardLayout(score: number) {
  const width = numberWidthEm(score);
  const size = Math.min(320, 640 / width);
  const numberBase = 118 + size * 0.74;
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
      heading: box(52, 32, 616, 66),
      number: box(48, 118, size * width, size * 0.74),
      cooked: box(52, cookedBase - 74, 336, 76),
      art: box(CARD.width - 48 - side, 262 - side / 2, side, side),
      marker: box(at - 24, line - 23, 48, 48),
      footer: box(56, 582, 1088, 32),
    },
  };
}

const loadImage = (src: string) =>
  new Promise<HTMLImageElement | null>((resolve) => {
    const image = new Image();
    image.referrerPolicy = "no-referrer";
    image.onload = () => resolve(image);
    image.onerror = () => resolve(null);
    image.src = src;
  });

export async function drawShareCard(
  canvas: HTMLCanvasElement,
  { name, domain, score, label }: { name: string; domain: string; score: number; label: string },
) {
  const level = levelFor(score);
  const { size, side, numberBase, cookedBase, line, at, boxes } = cardLayout(score);
  const numberFont = font(700, size);
  // Keep the canvas exportable. Only draw allowlisted same-origin files.
  const icon = localCompanyIcon(domain);
  const [art, mark] = await Promise.all([
    loadImage(largeArt(level, "light")),
    icon ? loadImage(icon) : null,
    document.fonts.load(numberFont, "0%"),
    // Names with accents or other alphabets live in their own font file, so ask for those letters.
    document.fonts.load(font(600, 44), name),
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

  if (mark) {
    const { naturalWidth: w, naturalHeight: h } = mark;
    const scale = 52 / Math.max(w, h);
    ctx.fillStyle = needsDarkLogoTile(icon) ? "#26262b" : "#ffffff";
    ctx.beginPath();
    ctx.roundRect(boxes.heading.left, boxes.heading.top, 64, 64, 12);
    ctx.fill();
    ctx.drawImage(mark, 84 - (w * scale) / 2, 64 - (h * scale) / 2, w * scale, h * scale);
  }
  ctx.fillStyle = css(ink);
  ctx.textBaseline = "alphabetic";
  ctx.font = font(600, 44);
  const textLeft = mark ? 134 : 56;
  ctx.fillText(name, textLeft, 84, boxes.heading.right - textLeft);

  ctx.font = numberFont;
  ctx.letterSpacing = `${(-0.05 * size).toFixed(1)}px`;
  ctx.fillText(`${score}%`, 48, numberBase);
  ctx.letterSpacing = "-4px";
  ctx.font = font(700, 100);
  ctx.fillText("cooked", 52, cookedBase);

  // The line from the home page, with this company in its place.
  ctx.fillRect(0, line, CARD.width, 2);
  ctx.beginPath();
  ctx.arc(at, line + 1, 24, 0, 7);
  ctx.fillStyle = css(ink);
  ctx.fill();
  ctx.fillStyle = css(mid);
  ctx.letterSpacing = "0px";
  if (mark) {
    ctx.beginPath();
    ctx.arc(at, line + 1, 8, 0, Math.PI * 2);
    ctx.fill();
  } else {
    ctx.font = font(700, 26);
    ctx.textAlign = "center";
    ctx.fillText(Array.from(name.trim())[0]?.toUpperCase() || "?", at, line + 10);
    ctx.textAlign = "left";
  }

  ctx.fillStyle = css(ink);
  ctx.font = font(600, 28);
  ctx.fillText(label, 56, 608);
  ctx.textAlign = "right";
  ctx.font = font(700, 28);
  ctx.fillText("Boomer Index", 1144, 608);
  ctx.textAlign = "left";
}
