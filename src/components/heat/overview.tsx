import { useEffect, useRef, type MouseEvent } from "react";
import type { ScoredCompany } from "@/lib/scored-companies";
import { SwarmView } from "./swarm-view";

/**
 * Phones only: every company, green to red, small enough to see at once. Tap a stretch to jump to
 * it on the big line below. Hidden from screen readers because the big line says the same.
 */
export function Overview({
  companies,
  pending,
  onPick,
}: {
  companies: readonly ScoredCompany[];
  pending: ReadonlySet<string>;
  onPick: (score: number) => void;
}) {
  const ref = useRef<HTMLCanvasElement>(null);

  const view = useRef<SwarmView | null>(null);
  const current = useRef(pending);
  useEffect(() => {
    current.current = pending;
    view.current?.setPending(pending);
  }, [pending]);

  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    const fit = () => {
      if (!canvas.clientWidth) return;
      if (!view.current) {
        view.current = new SwarmView(canvas, companies, true);
        view.current.setPending(current.current);
      }
      view.current.resize(canvas.clientWidth, canvas.clientHeight, 6, false);
    };
    const size = new ResizeObserver(fit);
    size.observe(canvas);
    const theme = new MutationObserver(() => view.current?.readTheme());
    theme.observe(document.documentElement, { attributeFilter: ["class"] });
    return () => {
      size.disconnect();
      theme.disconnect();
      view.current?.stop();
      view.current = null;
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
