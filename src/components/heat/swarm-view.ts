// Draws the swarm on one canvas and moves it. No React and no page layout in here.
import { css, heatAt, levelFor } from "@/lib/heat";
import {
  CIRCLE_WIDEST,
  companyLogoUrl,
  isWordmarkAspect,
  localCompanyIcon,
  needsDarkLogoTile,
} from "@/lib/logos";
import type { ScoredCompany } from "@/lib/scored-companies";
import { fitRadius, pack } from "@/lib/swarm";
import { COLUMNS, TILE, tileByPath } from "@/lib/swarm-logos";
import sheetUrl from "./swarm-logos.webp";

export type Range = readonly [from: number, to: number];
export const WHOLE: Range = [0, 100];

const GAP = 0.5;
/** Fallback cells for companies added since the last icon sheet. */
const CELL = 72;
/** Limit individual loads if the shared sheet is unavailable. */
const LOADS = 6;
/** How much of the circle a logo may fill. Its corners stay inside the ring. */
const FILL = 0.94;
/** The glow is soft, so it is drawn at a quarter of the size and scaled up. */
const HAZE = 0.25;
/** Marks hotter than this give off a glow. */
const GLOWS_FROM = 58;

export const easeOut = (t: number) => 1 - (1 - t) ** 3;
const spring = (t: number) => 1 + 2.2 * (t - 1) ** 3 + 1.2 * (t - 1) ** 2;

type Spot = { x: number; y: number; r: number };

/** The small phone navigator and the full map share a single decoded image. */
let sheetRequest: Promise<HTMLImageElement | null> | undefined;
function loadSheet() {
  return (sheetRequest ??= new Promise<HTMLImageElement | null>((resolve) => {
    const image = new Image();
    image.decoding = "async";
    image.fetchPriority = "high";
    image.onload = () => {
      const valid =
        image.naturalWidth === COLUMNS * TILE &&
        image.naturalHeight === Math.ceil(tileByPath.size / COLUMNS) * TILE;
      resolve(valid ? image : null);
    };
    image.onerror = () => {
      sheetRequest = undefined;
      resolve(null);
    };
    image.src = sheetUrl;
  }));
}

export class SwarmView {
  vertical = false;
  range: Range = WHOLE;
  /** The company that was dropped in, drawn large. */
  big: number | null = null;
  /** The company being pointed at. */
  lit: number | null = null;
  /** Left out while its mark is still falling. */
  hidden: number | null = null;

  private ctx: CanvasRenderingContext2D | null;
  private tiles: (number | undefined)[];
  private sheet: HTMLImageElement | null = null;
  private atlas: HTMLCanvasElement | null = null;
  /** Which circles in the atlas are filled in: with initials first, then with the logo. */
  private state: ("none" | "initial" | "loading" | "done")[];
  private queue: number[] = [];
  private loading = 0;
  private stopped = false;
  private pending = new Set<number>();
  private count: number;
  private order: number[];
  private heats: Record<"light" | "dark", string[]>;
  private haze = document.createElement("canvas");
  private radii = new Map<string, number>();
  private width = 0;
  private height = 0;
  private pad = 40;
  private now: Float64Array;
  private next: Float64Array;
  private frame = 0;
  private ink = "#111";
  private paper = "#fff";
  private rule = "#ccc";
  private theme: "light" | "dark" = "light";
  private ready = false;
  private light: HTMLCanvasElement;

  constructor(
    private canvas: HTMLCanvasElement,
    private companies: readonly ScoredCompany[],
    private compact = false,
  ) {
    this.count = companies.length;
    this.now = new Float64Array(this.count * 3);
    this.next = new Float64Array(this.count * 3);
    this.state = companies.map(() => "none");
    this.tiles = companies.map((company) => tileByPath.get(localCompanyIcon(company.domain) ?? ""));
    // Seeds are as good as shuffled, so the swarm grows evenly instead of in streaks.
    this.order = companies
      .map((c) => c.index)
      .sort((a, b) => companies[a]!.seed - companies[b]!.seed);
    this.heats = {
      light: companies.map((c) => css(heatAt(c.score, "light"))),
      dark: companies.map((c) => css(heatAt(c.score, "dark"))),
    };
    this.ctx = canvas.getContext("2d");
    this.light = this.makeLight();
    this.readTheme();
    if (!this.tiles.some((tile) => tile !== undefined)) return;
    void loadSheet().then((image) => {
      if (this.stopped) return;
      if (image) this.sheet = image;
      else this.tiles.fill(undefined);
      if (this.ready) this.draw();
    });
  }

  /** Marks companies with reports still being checked. */
  setPending(domains: ReadonlySet<string>) {
    this.pending = new Set(this.companies.filter((c) => domains.has(c.domain)).map((c) => c.index));
    if (this.ready) this.draw();
  }

  /** Clips to one circle of the atlas and paints its tile. */
  private cell(i: number, tile: string, paint: (ctx: CanvasRenderingContext2D) => void) {
    if (!this.atlas) {
      this.atlas = document.createElement("canvas");
      this.atlas.width = COLUMNS * CELL;
      this.atlas.height = Math.max(1, Math.ceil(this.count / COLUMNS)) * CELL;
    }
    const ctx = this.atlas.getContext("2d");
    if (!ctx) return;
    ctx.save();
    ctx.setTransform(
      1,
      0,
      0,
      1,
      ((i % COLUMNS) + 0.5) * CELL,
      (Math.floor(i / COLUMNS) + 0.5) * CELL,
    );
    ctx.beginPath();
    ctx.arc(0, 0, CELL / 2, 0, 7);
    ctx.clip();
    ctx.fillStyle = tile;
    ctx.fillRect(-CELL / 2, -CELL / 2, CELL, CELL);
    paint(ctx);
    ctx.restore();
  }

  private initial(i: number) {
    this.cell(i, "#ffffff", (ctx) => {
      ctx.fillStyle = "#3a3a3a";
      ctx.font = `700 ${CELL * 0.5}px Inter, sans-serif`;
      ctx.textAlign = "center";
      ctx.fillText(this.companies[i]!.name.slice(0, 1).toUpperCase(), 0, CELL * 0.18);
    });
  }

  /** Keep an initial if neither the saved logo nor its local fallback loads. */
  private want(i: number) {
    if (this.state[i] !== "none") return;
    this.initial(i);
    const url = companyLogoUrl(this.companies[i]!.logo, this.companies[i]!.domain);
    if (!url) {
      this.state[i] = "done";
      return;
    }
    this.state[i] = "initial";
    this.queue.push(i);
    this.load();
  }

  private load() {
    while (!this.stopped && this.loading < LOADS && this.queue.length) {
      const i = this.queue.shift()!;
      // Zoomed away before its turn. Ask again next time it is seen.
      if (!this.sees(i)) {
        this.state[i] = "none";
        continue;
      }
      this.state[i] = "loading";
      this.loading++;
      const company = this.companies[i]!;
      const saved = companyLogoUrl(company.logo, company.domain)!;
      let url = localCompanyIcon(company.domain) ?? saved;
      const image = new Image();
      image.referrerPolicy = "no-referrer";
      image.decoding = "async";
      const next = (state: "none" | "done" = "done") => {
        this.state[i] = state;
        this.loading--;
        if (this.stopped) return;
        this.load();
        this.redrawSoon();
      };
      const retry = () => {
        if (this.stopped || url === saved) return next();
        if (!this.sees(i)) return next("none");
        url = saved;
        image.src = saved;
      };
      image.onerror = retry;
      image.onload = () => {
        const { naturalWidth: w, naturalHeight: h } = image;
        if (!w || !h || isWordmarkAspect(w, h, CIRCLE_WIDEST)) return retry();
        this.cell(i, needsDarkLogoTile(url) ? "#26262b" : "#ffffff", (ctx) => {
          const scale = (CELL * FILL) / Math.hypot(w, h);
          ctx.drawImage(image, (-w * scale) / 2, (-h * scale) / 2, w * scale, h * scale);
        });
        next();
      };
      image.src = url;
    }
  }

  private soon = 0;
  private redrawSoon() {
    if (this.soon) return;
    this.soon = window.setTimeout(() => {
      this.soon = 0;
      if (!this.stopped) this.draw();
    }, 60);
  }

  /** Companies in the current range, including the full vertical strip on phones. */
  private sees(i: number) {
    return i === this.lit || i === this.big || this.shows(i);
  }

  readTheme() {
    const style = getComputedStyle(this.canvas);
    this.theme = document.documentElement.classList.contains("dark") ? "dark" : "light";
    this.ink = style.getPropertyValue("--ink").trim() || this.ink;
    this.paper = style.getPropertyValue("--paper").trim() || this.paper;
    this.rule = style.getPropertyValue("--rule").trim() || this.rule;
    if (this.ready) this.draw();
  }

  resize(width: number, height: number, pad: number, vertical: boolean) {
    const scale = Math.min(window.devicePixelRatio || 1, this.compact ? 3 : 2);
    this.width = width;
    this.height = height;
    this.pad = pad;
    this.vertical = vertical;
    this.canvas.width = Math.round(width * scale);
    this.canvas.height = Math.round(height * scale);
    this.arrange();
    this.settle();
  }

  /** Pixels along the line for a score. */
  along(score: number) {
    const [from, to] = this.range;
    const length = this.vertical ? this.height : this.width;
    return this.pad + ((score - from) / (to - from)) * (length - 2 * this.pad);
  }

  scoreAt(pixel: number) {
    const [from, to] = this.range;
    const length = this.vertical ? this.height : this.width;
    return from + ((pixel - this.pad) / (length - 2 * this.pad)) * (to - from);
  }

  shows(index: number) {
    const { place } = this.companies[index]!;
    return place >= this.range[0] && place <= this.range[1];
  }

  /** Works out where every mark should end up. */
  private arrange() {
    const side = this.vertical ? "one" : "both";
    const order = this.order.filter((i) => this.shows(i));
    const at = this.companies.map((c) => this.along(c.place));
    const zoomed = this.range !== WHOLE;
    // Keep the whole phone strip clear of the level names and example logos.
    const room = this.vertical
      ? Math.min(this.width * 0.68, this.width - (zoomed ? 0 : 150))
      : this.height / 2 - 4;
    const key = [this.range, this.width, this.height, side].join();
    const max = this.compact ? 6 : zoomed ? 26 : 13;
    const radius = this.radii.get(key) ?? fitRadius({ at, order, side }, room, max);
    this.radii.set(key, radius);
    const bigRadius = Math.max(20, radius * 1.5);
    const big =
      this.big !== null && this.shows(this.big)
        ? { index: this.big, radius: bigRadius }
        : undefined;
    const { off } = pack({ at, order, radius, big, side });
    // Marks outside the zoomed stretch wait well past the edge, never piled up on it.
    const beyond = this.pad + 40;
    for (let i = 0; i < this.count; i++) {
      if (!this.shows(i)) at[i]! += this.companies[i]!.place < this.range[0] ? -beyond : beyond;
    }
    for (let i = 0; i < this.count; i++) {
      const shown = this.shows(i);
      const across = shown ? off[i]! : 0;
      this.next[i * 3] = this.vertical ? this.width - 10 - across : at[i]!;
      this.next[i * 3 + 1] = this.vertical ? at[i]! : this.height / 2 + across;
      this.next[i * 3 + 2] = (big?.index === i ? bigRadius : radius) - (this.compact ? 0.2 : GAP);
    }
  }

  /** Works out where the big mark will rest, without moving anything yet. */
  aim(): Spot {
    this.arrange();
    return this.spot(this.big ?? 0);
  }

  /** Puts one mark straight in its place. */
  put(index: number) {
    for (let j = index * 3; j < index * 3 + 3; j++) this.now[j] = this.next[j]!;
  }

  get wide() {
    return this.width;
  }

  /** Where a mark is going, ignoring any motion in progress. */
  spot(index: number): Spot {
    return {
      x: this.next[index * 3]!,
      y: this.next[index * 3 + 1]!,
      r: this.next[index * 3 + 2]!,
    };
  }

  private settle() {
    cancelAnimationFrame(this.frame);
    this.now.set(this.next);
    this.ready = true;
    this.draw();
  }

  /** Moves marks to their new places. `from` sends the push outwards from one point. */
  move(ms: number, options: { from?: Spot; springy?: boolean } = {}) {
    this.arrange();
    if (ms <= 0) return this.settle();
    cancelAnimationFrame(this.frame);
    const start = this.now.slice();
    const { from, springy } = options;
    const wait = new Float64Array(this.count);
    if (from) {
      for (let i = 0; i < this.count; i++) {
        const away = Math.hypot(start[i * 3]! - from.x, start[i * 3 + 1]! - from.y);
        wait[i] = Math.min(0.35, away / 700);
      }
    }
    const ease = springy ? spring : easeOut;
    const begun = performance.now();
    const step = (time: number) => {
      const t = Math.min(1, Math.max(0, (time - begun) / ms));
      for (let i = 0; i < this.count; i++) {
        const w = wait[i]!;
        const k = ease(Math.min(1, Math.max(0, (t - w) / (1 - w))));
        for (let j = i * 3; j < i * 3 + 3; j++) {
          this.now[j] = start[j]! + (this.next[j]! - start[j]!) * k;
        }
      }
      this.draw();
      if (t < 1) this.frame = requestAnimationFrame(step);
    };
    this.frame = requestAnimationFrame(step);
  }

  /** First view: marks open out from the line into the swarm. */
  unfold(ms: number) {
    for (let i = 0; i < this.count; i++) {
      this.now[i * 3] = this.vertical ? this.width - 10 : this.next[i * 3]!;
      this.now[i * 3 + 1] = this.vertical ? this.next[i * 3 + 1]! : this.height / 2;
      this.now[i * 3 + 2] = this.next[i * 3 + 2]! * 0.4;
    }
    this.ready = true;
    this.move(ms);
  }

  nearest(x: number, y: number, slack: number): number | null {
    let best: number | null = null;
    let least = Infinity;
    for (let i = 0; i < this.count; i++) {
      if (!this.shows(i)) continue;
      const { x: mx, y: my, r } = this.spot(i);
      const gap = Math.hypot(mx - x, my - y) - r;
      if (gap < least) {
        least = gap;
        best = i;
      }
    }
    return least <= slack ? best : null;
  }

  /** A soft light behind the hot dots, stronger the hotter they are. */
  private glow() {
    const { haze } = this;
    const width = Math.ceil(this.width * HAZE);
    const height = Math.ceil(this.height * HAZE);
    if (haze.width !== width || haze.height !== height) {
      haze.width = width;
      haze.height = height;
    }
    const soft = haze.getContext("2d");
    if (!soft) return;
    const dark = this.theme === "dark";
    soft.clearRect(0, 0, width, height);
    soft.globalCompositeOperation = dark ? "lighter" : "source-over";
    for (let i = 0; i < this.count; i++) {
      const heat = (this.companies[i]!.score - GLOWS_FROM) / (100 - GLOWS_FROM);
      if (heat <= 0) continue;
      const x = this.now[i * 3]!;
      const y = this.now[i * 3 + 1]!;
      const r = 26 + 30 * heat;
      if (x < -r || y < -r || x > this.width + r || y > this.height + r) continue;
      soft.globalAlpha = (dark ? 0.2 : 0.085) * (0.25 + 0.75 * heat);
      soft.drawImage(this.light, (x - r) * HAZE, (y - r) * HAZE, 2 * r * HAZE, 2 * r * HAZE);
    }
    this.ctx!.drawImage(haze, 0, 0, this.width, this.height);
  }

  private makeLight() {
    const light = document.createElement("canvas");
    light.width = light.height = 64;
    const ctx = light.getContext("2d");
    if (!ctx) return light;
    const fade = ctx.createRadialGradient(32, 32, 0, 32, 32, 32);
    for (let i = 0; i <= 8; i++) {
      const t = i / 8;
      fade.addColorStop(t, `rgb(255 100 24 / ${(1 - t) ** 2.2})`);
    }
    ctx.fillStyle = fade;
    ctx.fillRect(0, 0, 64, 64);
    return light;
  }

  /** The ring shows the score. Gaps mark a pending review without covering the logo. */
  private mark(i: number, size = this.now[i * 3 + 2]!, outline = false) {
    const ctx = this.ctx!;
    const x = this.now[i * 3]!;
    const y = this.now[i * 3 + 1]!;
    if (size <= 0 || x < -size || y < -size || x > this.width + size || y > this.height + size)
      return;
    if (outline) {
      ctx.fillStyle = this.ink;
      ctx.beginPath();
      ctx.arc(x, y, size + 4, 0, 7);
      ctx.fill();
      ctx.fillStyle = this.paper;
      ctx.beginPath();
      ctx.arc(x, y, size + 2, 0, 7);
      ctx.fill();
    }
    const rim = this.compact ? size * 0.22 : Math.min(size * 0.4, Math.max(1.35, size * 0.16));
    const inner = size - rim;
    const pending = this.pending.has(i);
    const radius = size - rim / 2;
    ctx.strokeStyle = this.heats[this.theme][i]!;
    ctx.lineWidth = rim;
    if (pending) {
      const segment = (Math.PI * 2 * radius) / 6;
      ctx.setLineDash([segment * 0.57, segment * 0.43]);
    }
    ctx.beginPath();
    ctx.arc(x, y, radius, 0, 2 * Math.PI);
    ctx.stroke();
    if (pending) ctx.setLineDash([]);

    const tile = this.tiles[i];
    if (tile === undefined && this.state[i] === "none" && this.sees(i)) this.want(i);
    const source = tile === undefined ? this.atlas : this.sheet;
    if (!source) {
      // Retain the score distribution on a slow first load.
      ctx.fillStyle = ctx.strokeStyle;
      ctx.fill();
      return;
    }
    const index = tile ?? i;
    const cell = tile === undefined ? CELL : TILE;
    ctx.drawImage(
      source,
      (index % COLUMNS) * cell,
      Math.floor(index / COLUMNS) * cell,
      cell,
      cell,
      x - inner,
      y - inner,
      inner * 2,
      inner * 2,
    );
  }

  draw() {
    const ctx = this.ctx;
    if (!ctx || !this.width) return;
    const scale = this.canvas.width / this.width;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
    ctx.setTransform(scale, 0, 0, scale, 0, 0);
    if (!this.compact) {
      ctx.fillStyle = this.rule;
      if (this.vertical) ctx.fillRect(this.width - 10, 0, 1, this.height);
      else ctx.fillRect(0, this.height / 2, this.width, 1);
      this.glow();
    }
    for (let i = 0; i < this.count; i++) {
      if (i !== this.hidden && i !== this.big && i !== this.lit) this.mark(i);
    }
    const { big, lit } = this;
    if (big !== null && big !== this.hidden) this.mark(big, this.now[big * 3 + 2]! - 4, true);
    if (lit !== null && lit !== big && lit !== this.hidden) {
      this.mark(lit, Math.max(17, this.now[lit * 3 + 2]!), true);
    }
  }

  stop() {
    this.stopped = true;
    cancelAnimationFrame(this.frame);
    window.clearTimeout(this.soon);
  }
}

/** Spoken line for a company. The level name is left out until its reports are checked. */
export const describe = (c: ScoredCompany, total: number, pending: boolean | null) =>
  `${c.name}, ${c.score}% cooked, ${
    pending
      ? "still checking some reports"
      : pending === false
        ? c.limited
          ? "Limited evidence"
          : levelFor(c.score).name
        : "Review unavailable"
  }.${c.rank === null ? "" : ` Rank ${c.rank}.`} Company ${c.index + 1} of ${total}.`.replace(
    ", .",
    ".",
  );
