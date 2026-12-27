import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { afterEach, expect, it, vi } from "vitest";
import { localCompanyIcon } from "@/lib/logos";
import { unpackCompanies } from "@/lib/scored-companies";
import { COLUMNS, TILE, tileByPath } from "@/lib/swarm-logos";

it("keeps the packed logos in sync with the reviewed files and tile order", () => {
  // A new file can shift hundreds of tiles. Repack and inspect before updating this snapshot.
  const sheet = readFileSync("src/components/heat/swarm-logos.webp");
  expect(sheet.toString("ascii", 8, 12)).toBe("WEBP");
  expect(sheet.length).toBeLessThan(350_000);
  const hash = createHash("sha256").update(JSON.stringify([TILE, COLUMNS]));
  for (const path of tileByPath.keys()) hash.update(path).update(readFileSync("public" + path));
  expect(hash.update(sheet).digest("hex")).toMatchInlineSnapshot(
    `"2e3aa4960efe943de20dabdffad95789bb0a923cfad37396ba902e7e00266e04"`,
  );
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const companies = unpackCompanies([
  ["mistral.ai", "Mistral", null, 4, 0],
  ["3m.com", "3M", null, 53, 0],
  ["cisco.com", "Cisco", null, 6, 0],
]);

async function scene() {
  vi.resetModules();
  const { SwarmView, WHOLE } = await import("@/components/heat/swarm-view");
  const images: HTMLImageElement[] = [];
  vi.stubGlobal(
    "Image",
    class {
      constructor() {
        const image = document.createElement("img");
        Object.defineProperties(image, {
          naturalWidth: { value: COLUMNS * TILE },
          naturalHeight: { value: Math.ceil(tileByPath.size / COLUMNS) * TILE },
        });
        images.push(image);
        return image;
      }
    },
  );
  const ctx = {
    clearRect: vi.fn(),
    setTransform: vi.fn(),
    fillRect: vi.fn(),
    drawImage: vi.fn(),
    fillText: vi.fn(),
    save: vi.fn(),
    restore: vi.fn(),
    beginPath: vi.fn(),
    arc: vi.fn(),
    clip: vi.fn(),
    fill: vi.fn(),
    stroke: vi.fn(),
    setLineDash: vi.fn(),
    createRadialGradient: () => ({ addColorStop: vi.fn() }),
  };
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(
    ctx as unknown as CanvasRenderingContext2D,
  );
  const map = (compact = false) =>
    new SwarmView(document.createElement("canvas"), companies, compact);
  const slots = () =>
    ctx.drawImage.mock.calls
      .filter(([image]) => image === images[0])
      .map(([, x, y]) => (x + y * COLUMNS) / TILE);
  return { images, ctx, map, slots, WHOLE };
}

it("shows every logo before zoom, after zooming out and in the phone navigator from one request", async () => {
  const { images, ctx, map, slots, WHOLE } = await scene();
  const full = map(),
    mini = map(true);
  full.setPending(new Set(["mistral.ai"]));
  full.resize(960, 360, 32, false);
  mini.resize(360, 160, 6, false);
  expect(images).toHaveLength(1);
  ctx.setLineDash.mockClear();
  images[0]!.dispatchEvent(new Event("load"));
  await Promise.resolve();
  const expected = companies.map((c) => tileByPath.get(localCompanyIcon(c.domain)!));
  expect(slots()).toEqual([...expected, ...expected]);
  expect(ctx.setLineDash).toHaveBeenCalledWith([expect.any(Number), expect.any(Number)]);
  expect(ctx.setLineDash).toHaveBeenLastCalledWith([]);
  ctx.drawImage.mockClear();
  full.range = [0, 20];
  full.move(0);
  expect(slots()).toEqual(expected.slice(0, 2));
  ctx.drawImage.mockClear();
  full.range = WHOLE;
  full.resize(375, 1400, 16, true);
  expect(slots()).toEqual(expected);
  expect(images).toHaveLength(1);
  full.stop();
  mini.stop();
});

it("uses per-company icons and initials when the sheet fails, skipping an unmounted view", async () => {
  const { images, ctx, map } = await scene();
  const full = map(),
    mini = map(true);
  full.resize(980, 380, 40, false);
  mini.resize(350, 200, 6, false);
  mini.stop();
  images[0]!.dispatchEvent(new Event("error"));
  await Promise.resolve();
  expect(images.slice(1).map((img) => img.getAttribute("src"))).toEqual(
    companies.map((c) => localCompanyIcon(c.domain)),
  );
  expect(ctx.fillText).toHaveBeenCalledTimes(companies.length);
  full.stop();
});
