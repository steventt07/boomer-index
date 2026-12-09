import { Search } from "lucide-react";
import { useEffect, useState } from "react";
import { ThemeToggle } from "@/components/theme-toggle";

const NAV_LINKS = [
  { href: "#rankings", id: "rankings", label: "Rankings" },
  { href: "#index", id: "index", label: "Index" },
  { href: "#board", id: "board", label: "Board" },
  { href: "#feed", id: "feed", label: "Daily Hacks" },
  { href: "#methodology", id: "methodology", label: "How we score" },
] as const;

export function TopNav({
  onSearchFocus,
  onOpenPalette,
  hacksLast7d,
}: {
  onSearchFocus: () => void;
  onOpenPalette: () => void;
  hacksLast7d?: number | undefined;
}) {
  const [activeId, setActiveId] = useState<string | null>(null);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "/" || event.metaKey || event.ctrlKey || event.altKey) return;
      const target = event.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.tagName === "SELECT" ||
          target.isContentEditable)
      ) {
        return;
      }
      event.preventDefault();
      onSearchFocus();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onSearchFocus]);

  useEffect(() => {
    if (typeof IntersectionObserver === "undefined") return;
    const elements = NAV_LINKS.map((link) => document.getElementById(link.id)).filter(
      (el): el is HTMLElement => el !== null,
    );
    if (!elements.length) return;

    const visible = new Set<string>();
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) visible.add(entry.target.id);
          else visible.delete(entry.target.id);
        }
        const firstActive = NAV_LINKS.find((link) => visible.has(link.id));
        setActiveId(firstActive?.id ?? null);
      },
      { rootMargin: "-25% 0px -60% 0px", threshold: 0 },
    );
    for (const el of elements) observer.observe(el);
    return () => observer.disconnect();
  }, []);

  return (
    <header className="sticky top-0 z-40 border-b border-border/80 bg-background/85 backdrop-blur-md">
      <div className="mx-auto flex max-w-5xl items-center justify-between gap-3 px-4 py-2.5 sm:px-6">
        <a
          href="#top"
          className="inline-flex shrink-0 items-center gap-2 rounded-lg py-1 pr-2 font-display text-sm font-bold tracking-tight text-foreground transition hover:text-ember focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ember"
        >
          <img src="/favicon.svg" alt="" width={22} height={22} className="size-5.5 shrink-0" />
          <span>
            Boomer <span className="text-ember">Index</span>
          </span>
        </a>

        <nav aria-label="Page sections" className="hidden items-center gap-1 md:flex">
          {NAV_LINKS.map((link) => {
            const active = activeId === link.id;
            return (
              <a
                key={link.href}
                href={link.href}
                aria-current={active ? "location" : undefined}
                className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1.5 text-xs transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ember ${
                  active
                    ? "bg-muted font-semibold text-foreground"
                    : "font-medium text-muted-foreground hover:bg-muted hover:text-foreground"
                }`}
              >
                <span>{link.label}</span>
                {link.id === "feed" && typeof hacksLast7d === "number" && hacksLast7d > 0 && (
                  <span className="rounded-full bg-cooked/15 px-1.5 py-0.5 font-mono text-[10px] font-semibold leading-none text-cooked tabular-nums">
                    {hacksLast7d}
                  </span>
                )}
              </a>
            );
          })}
        </nav>

        <div className="flex shrink-0 items-center gap-2">
          <button
            type="button"
            onClick={onOpenPalette}
            className="inline-flex min-h-9 items-center gap-2 rounded-lg border border-border bg-card px-2.5 py-1.5 text-xs font-medium text-muted-foreground transition hover:border-foreground/30 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ember"
            aria-label="Open command search (Command+K)"
          >
            <Search className="size-3.5" aria-hidden="true" />
            <span>Search</span>
            <kbd className="hidden rounded border border-border bg-muted px-1.5 py-0.5 font-mono text-[10px] text-muted-foreground sm:inline-block">
              ⌘K
            </kbd>
          </button>
          <ThemeToggle />
        </div>
      </div>

      <nav
        aria-label="Mobile section navigation"
        className="flex items-center gap-1 overflow-x-auto border-t border-border/50 px-4 py-1.5 md:hidden"
      >
        {NAV_LINKS.map((link) => {
          const active = activeId === link.id;
          return (
            <a
              key={link.href}
              href={link.href}
              aria-current={active ? "location" : undefined}
              className={`inline-flex shrink-0 items-center gap-1 rounded-md px-2.5 py-1 text-xs transition ${
                active
                  ? "bg-muted font-semibold text-foreground"
                  : "font-medium text-muted-foreground hover:bg-muted hover:text-foreground"
              }`}
            >
              <span>{link.label}</span>
              {link.id === "feed" && typeof hacksLast7d === "number" && hacksLast7d > 0 && (
                <span className="rounded-full bg-cooked/15 px-1.5 py-0.5 font-mono text-[10px] font-semibold leading-none text-cooked tabular-nums">
                  {hacksLast7d}
                </span>
              )}
            </a>
          );
        })}
      </nav>
    </header>
  );
}
