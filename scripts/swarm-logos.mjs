// Run with Node 22.18+ and the project's Playwright Chromium. All input is local.
import { readFileSync, writeFileSync } from "node:fs";
import { chromium } from "playwright";
import { COLUMNS, TILE, tileByPath } from "../src/lib/swarm-logos.ts";

const images = [...tileByPath.keys()].map((path) => {
  const type = path.endsWith(".jpg") ? "jpeg" : "png";
  return `data:image/${type};base64,${readFileSync("public" + path).toString("base64")}`;
});

const browser = await chromium.launch();
try {
  const page = await browser.newPage({ offline: true });
  const data = await page.evaluate(
    async ({ images, cols, size }) => {
      const canvas = globalThis.document.createElement("canvas");
      canvas.width = cols * size;
      canvas.height = Math.ceil(images.length / cols) * size;
      const ctx = canvas.getContext("2d");
      ctx.imageSmoothingQuality = "high";
      const half = size / 2;
      for (const [i, src] of images.entries()) {
        const icon = new globalThis.Image();
        icon.src = src;
        await icon.decode();
        const scale = (size * 0.87) / Math.max(icon.width, icon.height);
        const w = icon.width * scale;
        const h = icon.height * scale;
        ctx.save();
        ctx.translate((i % cols) * size + half, Math.floor(i / cols) * size + half);
        ctx.beginPath();
        ctx.arc(0, 0, half, 0, 2 * Math.PI);
        ctx.clip();
        ctx.fillStyle = "#fff";
        ctx.fillRect(-half, -half, size, size);
        ctx.drawImage(icon, -w / 2, -h / 2, w, h);
        ctx.restore();
      }
      return canvas.toDataURL("image/webp", 0.86);
    },
    { images, cols: COLUMNS, size: TILE },
  );
  if (!data.startsWith("data:image/webp;base64,")) throw Error("Could not encode WebP");
  const sheet = Buffer.from(data.split(",")[1], "base64");
  writeFileSync("src/components/heat/swarm-logos.webp", sheet);
  console.log(`Packed ${images.length} local logos into ${sheet.length} bytes`);
} finally {
  await browser.close();
}
