// Packs marks around a line so that none overlap. Pure: numbers in, numbers out.

export type PackInput = {
  /** Place along the line, in pixels. */
  at: readonly number[];
  /** Order to place marks in. Earlier marks get closer to the line. */
  order: readonly number[];
  radius: number;
  /** One mark drawn larger and placed first, so the rest make room for it. */
  big?: { index: number; radius: number } | undefined;
  /** "both": either side of the line. "one": stacked away from it, for the phone. */
  side: "both" | "one";
};

export type Packed = { off: Float64Array; reach: number };

export function pack({ at, order, radius, big, side }: PackInput): Packed {
  const off = new Float64Array(at.length);
  const widest = Math.max(radius, big?.radius ?? 0) + radius;
  const cells = new Map<number, number[]>();
  const rOf = (i: number) => (big && i === big.index ? big.radius : radius);
  let reach = 0;

  const place = (i: number) => {
    const x = at[i]!;
    const r = rOf(i);
    const cell = Math.floor(x / widest);
    const blocked: [number, number][] = [];
    for (let c = cell - 1; c <= cell + 1; c++) {
      for (const j of cells.get(c) ?? []) {
        const gap = r + rOf(j);
        const dx = at[j]! - x;
        if (Math.abs(dx) < gap) {
          const h = Math.sqrt(gap * gap - dx * dx);
          blocked.push([off[j]! - h, off[j]! + h]);
        }
      }
    }
    blocked.sort((a, b) => a[0] - b[0]);
    // Walk the blocked spans and keep the free edge nearest the line.
    const floor = side === "one" ? r : -Infinity;
    const home = side === "one" ? r : 0;
    let best = Infinity;
    let edge = -Infinity;
    const offer = (y: number) => {
      if (y >= floor && Math.abs(y - home) < Math.abs(best - home)) best = y;
    };
    for (const [from, to] of [...blocked, [Infinity, Infinity] as [number, number]]) {
      if (from >= edge) {
        if (home >= edge && home <= from) offer(home);
        if (Number.isFinite(edge)) offer(edge);
        if (Number.isFinite(from)) offer(from);
      }
      edge = Math.max(edge, to);
    }
    off[i] = best;
    reach = Math.max(reach, Math.abs(best) + r);
    const list = cells.get(cell);
    if (list) list.push(i);
    else cells.set(cell, [i]);
  };

  if (big) place(big.index);
  for (const i of order) if (!big || i !== big.index) place(i);
  return { off, reach };
}

/** The largest radius, up to `max`, whose swarm stays within `room` of the line. */
export function fitRadius(input: Omit<PackInput, "radius" | "big">, room: number, max: number) {
  let low = 2;
  let high = max;
  if (pack({ ...input, radius: high }).reach <= room) return high;
  while (high - low > 0.15) {
    const mid = (low + high) / 2;
    if (pack({ ...input, radius: mid }).reach <= room) low = mid;
    else high = mid;
  }
  return low;
}
