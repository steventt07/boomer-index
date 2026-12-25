import { useEffect, useRef, type MouseEvent } from "react";
import { css, heatAt } from "@/lib/heat";
import type { ScoredCompany } from "@/lib/scored-companies";
import { fitRadius, pack } from "@/lib/swarm";

/**
 * Phones only: every company, green to red, small enough to see at once. Tap a stretch to jump to
 * it on the big line below. Hidden from screen readers because the big line says the same.
 */
export function Overview({
  companies,
  onPick,
}: {
  companies: readonly ScoredCompany[];
  onPick: (score: number) => void;
}) {
  const ref = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = ref.current;
    const ctx = canvas?.getContext("2d");
    if (!canvas || !ctx) return;
    const draw = () => {
      const width = canvas.clientWidth;
      const height = canvas.clientHeight;
      if (!width) return;
      const scale = Math.min(window.devicePixelRatio || 1, 3);
      canvas.width = width * scale;
      canvas.height = height * scale;
      ctx.scale(scale, scale);
      const at = companies.map((c) => 4 + (c.place / 100) * (width - 8));
      const input = { at, order: companies.map((c) => c.index), side: "both" } as const;
      const radius = fitRadius(input, height / 2, 4);
      const { off } = pack({ ...input, radius });
      const shade = document.documentElement.classList.contains("dark") ? "dark" : "light";
      for (let i = 0; i < companies.length; i++) {
        ctx.fillStyle = css(heatAt(companies[i]!.score, shade));
        ctx.beginPath();
        ctx.arc(at[i]!, height / 2 + off[i]!, radius * 0.92, 0, 7);
        ctx.fill();
      }
    };
    const size = new ResizeObserver(draw);
    size.observe(canvas);
    const theme = new MutationObserver(draw);
    theme.observe(document.documentElement, { attributeFilter: ["class"] });
    return () => {
      size.disconnect();
      theme.disconnect();
    };
  }, [companies]);

  const onClick = (event: MouseEvent) => {
    const box = event.currentTarget.getBoundingClientRect();
    onPick(Math.max(0, Math.min(100, ((event.clientX - box.left) / box.width) * 100)));
  };

  return (
    <div className="bi-overview" aria-hidden="true" onClick={onClick}>
      <canvas ref={ref} />
      <p>
        <span>0% fresh</span>
        <span>100% fully cooked</span>
      </p>
    </div>
  );
}
