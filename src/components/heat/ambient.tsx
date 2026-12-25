import { useEffect, useRef } from "react";
import type { CookedLevelId } from "@/lib/levels";

type Mix = { puffs: number; puff: string; puffAlpha: number; embers: number };

// Frontier gets a clean trail behind the rocket. Heat adds steam, then smoke, then embers.
const MIXES: Record<CookedLevelId | "line", Mix> = {
  fresh: { puffs: 0, puff: "0 0 0", puffAlpha: 0, embers: 16 },
  toasted: { puffs: 4, puff: "190 176 150", puffAlpha: 0.2, embers: 0 },
  medium: { puffs: 9, puff: "255 250 240", puffAlpha: 0.34, embers: 0 },
  "well-done": { puffs: 8, puff: "88 60 48", puffAlpha: 0.16, embers: 10 },
  cooked: { puffs: 0, puff: "0 0 0", puffAlpha: 0, embers: 30 },
  line: { puffs: 0, puff: "0 0 0", puffAlpha: 0, embers: 14 },
};

/** Small, fast, repeatable random numbers from 0 to 1. */
function randomFrom(seed: number) {
  let a = seed | 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function puffSprite(rgb: string) {
  const sprite = document.createElement("canvas");
  sprite.width = sprite.height = 64;
  const ctx = sprite.getContext("2d");
  if (!ctx) return sprite;
  const fade = ctx.createRadialGradient(32, 32, 0, 32, 32, 32);
  fade.addColorStop(0, `rgb(${rgb} / 1)`);
  fade.addColorStop(0.5, `rgb(${rgb} / 0.35)`);
  fade.addColorStop(1, `rgb(${rgb} / 0)`);
  ctx.fillStyle = fade;
  ctx.fillRect(0, 0, 64, 64);
  return sprite;
}

/** Subtle steam, smoke or embers. Stops off screen, in hidden tabs and with reduced motion. */
export function Ambient({ kind, className }: { kind: keyof typeof MIXES; className: string }) {
  const ref = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = ref.current;
    const ctx = canvas?.getContext("2d");
    if (!canvas || !ctx || typeof IntersectionObserver === "undefined") return;
    const still = window.matchMedia("(prefers-reduced-motion: reduce)");
    const mix = MIXES[kind];
    const random = randomFrom(kind.length * 97);
    const sprite = puffSprite(mix.puff);
    const bits = Array.from({ length: mix.puffs + mix.embers }, (_, i) => ({
      ember: i >= mix.puffs,
      x: random(),
      sway: random() * 6.28,
      life: i >= mix.puffs ? 2.2 + random() * 2.6 : 4.5 + random() * 3,
      age: random(),
      size: random(),
    }));
    let frame = 0;
    let last = 0;
    let seen = false;
    let width = 0;
    let height = 0;

    const draw = (time: number) => {
      const passed = Math.min(0.05, (time - last) / 1000);
      last = time;
      ctx.clearRect(0, 0, width, height);
      for (const bit of bits) {
        bit.age += passed / bit.life;
        if (bit.age >= 1) {
          bit.age = 0;
          bit.x = random();
        }
        const t = bit.age;
        const fade = Math.sin(Math.PI * t);
        const drift = Math.sin(bit.sway + t * 5) * (bit.ember ? 0.05 : 0.04);
        // The rocket points up and right, so its trail runs down and left.
        const trail = kind === "fresh";
        const x =
          (trail ? 0.27 - 0.27 * t + 0.1 * (bit.x - 0.5) * (1 + t) : 0.2 + 0.6 * bit.x + drift) *
          width;
        const y =
          (trail
            ? 0.87 + 0.13 * t + 0.1 * (0.5 - bit.x) * (1 + t)
            : bit.ember
              ? 0.85 - 0.85 * t
              : 0.5 - 0.26 * t) * height;
        if (bit.ember) {
          ctx.globalAlpha = fade * (0.6 + 0.4 * Math.sin(time / 90 + bit.sway * 9));
          ctx.fillStyle = trail
            ? bit.size > 0.5
              ? "#0f9d68"
              : "#46e6a8"
            : bit.size > 0.6
              ? "#ffd27a"
              : "#ff7a2e";
          ctx.beginPath();
          ctx.arc(x, y, 0.9 + bit.size * 1.7, 0, 7);
          ctx.fill();
        } else {
          const r = Math.min(width, height) * (0.08 + 0.15 * t);
          ctx.globalAlpha = fade * mix.puffAlpha;
          ctx.drawImage(sprite, x - r, y - r, r * 2, r * 2);
        }
      }
      ctx.globalAlpha = 1;
      frame = requestAnimationFrame(draw);
    };
    const update = () => {
      cancelAnimationFrame(frame);
      if (seen && !still.matches && document.visibilityState === "visible") {
        last = performance.now();
        frame = requestAnimationFrame(draw);
      } else if (still.matches) ctx.clearRect(0, 0, width, height);
    };
    const size = new ResizeObserver(() => {
      // Everything drawn here is soft or tiny, so it never needs more than 1.5x.
      const scale = Math.min(window.devicePixelRatio || 1, 1.5);
      width = canvas.clientWidth;
      height = canvas.clientHeight;
      canvas.width = width * scale;
      canvas.height = height * scale;
      ctx.setTransform(scale, 0, 0, scale, 0, 0);
    });
    const watch = new IntersectionObserver(([entry]) => {
      seen = entry?.isIntersecting ?? false;
      update();
    });
    size.observe(canvas);
    watch.observe(canvas);
    still.addEventListener("change", update);
    document.addEventListener("visibilitychange", update);
    return () => {
      cancelAnimationFrame(frame);
      size.disconnect();
      watch.disconnect();
      still.removeEventListener("change", update);
      document.removeEventListener("visibilitychange", update);
    };
  }, [kind]);

  return <canvas ref={ref} aria-hidden="true" className={className} />;
}
