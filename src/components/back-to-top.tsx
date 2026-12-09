import { ArrowUp } from "lucide-react";
import { useEffect, useState } from "react";

export function BackToTop({
  bottomDockVisible = false,
}: {
  bottomDockVisible?: boolean | undefined;
} = {}) {
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    const onScroll = () => {
      setVisible(window.scrollY > 600);
    };
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);

  if (!visible) return null;

  const scrollTop = () => {
    const reduced =
      typeof window.matchMedia === "function" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    window.scrollTo({ top: 0, behavior: reduced ? "auto" : "smooth" });
  };

  return (
    <button
      type="button"
      onClick={scrollTop}
      aria-label="Back to top"
      className={`fixed right-4 z-20 inline-flex min-h-10 items-center gap-1.5 rounded-full border border-border bg-card/95 px-3.5 py-2 text-xs font-medium text-foreground shadow-md backdrop-blur-xs transition hover:border-foreground/30 hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ember md:bottom-5 ${
        bottomDockVisible
          ? "bottom-[calc(4.75rem+env(safe-area-inset-bottom))]"
          : "bottom-[calc(1rem+env(safe-area-inset-bottom))]"
      }`}
    >
      <ArrowUp className="size-3.5" aria-hidden="true" />
      <span>Top</span>
    </button>
  );
}
