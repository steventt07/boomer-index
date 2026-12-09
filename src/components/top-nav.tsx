import { Search } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { ThemeToggle } from "@/components/theme-toggle";

type NavLink = {
  href: string;
  id: string;
  label: string;
};

const BASE_NAV_LINKS: readonly NavLink[] = [
  { href: "#rankings", id: "rankings", label: "Rankings" },
  { href: "#index", id: "index", label: "Index" },
  { href: "#board", id: "board", label: "Board" },
  { href: "#feed", id: "feed", label: "Daily Hacks" },
  { href: "#supply-chain", id: "supply-chain", label: "Blast Radius" },
  { href: "#developers", id: "developers", label: "API & Tools" },
  { href: "#methodology", id: "methodology", label: "How we score" },
  { href: "/compare", id: "page-compare", label: "Compare" },
  { href: "/docs", id: "page-docs", label: "Docs" },
];

function buildNavLinks(showDeepResearchNav: boolean): NavLink[] {
  if (!showDeepResearchNav) return [...BASE_NAV_LINKS];
  return [
    ...BASE_NAV_LINKS.slice(0, 6),
    { href: "#deep-research", id: "deep-research", label: "Deep Research" },
    ...BASE_NAV_LINKS.slice(6),
  ];
}

export function TopNav({
  onSearchFocus,
  onOpenPalette,
  hacksLast7d,
  showDeepResearchNav = false,
}: {
  onSearchFocus: () => void;
  onOpenPalette: () => void;
  hacksLast7d?: number | undefined;
  showDeepResearchNav?: boolean;
}) {
  const navLinks = buildNavLinks(showDeepResearchNav);
  const [activeId, setActiveId] = useState<string | null>(null);
  const mobileNavRef = useRef<HTMLElement>(null);
  const mobileLinkRefs = useRef<Record<string, HTMLAnchorElement | null>>({});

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
    const activeList = buildNavLinks(showDeepResearchNav).filter((link) =>
      link.href.startsWith("#"),
    );
    const elements = activeList
      .map((link) => document.getElementById(link.id))
      .filter((el): el is HTMLElement => el !== null);
    if (!elements.length) return;

    const visible = new Set<string>();
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) visible.add(entry.target.id);
          else visible.delete(entry.target.id);
        }
        const firstActive = activeList.find((link) => visible.has(link.id));
        setActiveId(firstActive?.id ?? null);
      },
      { rootMargin: "-25% 0px -60% 0px", threshold: 0 },
    );
    for (const el of elements) observer.observe(el);
    return () => observer.disconnect();
  }, [showDeepResearchNav]);

  useEffect(() => {
    if (!activeId) return;
    const nav = mobileNavRef.current;
    const link = mobileLinkRefs.current[activeId];
    if (!nav || !link || typeof nav.scrollTo !== "function") return;
    const reduced =
      typeof window.matchMedia === "function" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    nav.scrollTo({
      left: Math.max(0, link.offsetLeft - (nav.clientWidth - link.clientWidth) / 2),
      behavior: reduced ? "auto" : "smooth",
    });
  }, [activeId]);

  return (
    <header className="sticky top-0 z-40 px-2.5 pt-[calc(0.55rem+env(safe-area-inset-top))] pb-1 sm:px-4">
      <div className="jog-nav-pill mx-auto max-w-5xl rounded-2xl backdrop-blur-md">
        <div className="flex items-center justify-between gap-2 px-3 py-2 sm:gap-3 sm:px-4 sm:py-2">
          <a
            href="#top"
            className="inline-flex shrink-0 items-center gap-2 rounded-lg py-0.5 pr-1 font-display text-base font-medium tracking-tight text-foreground transition hover:text-ember focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ember sm:pr-2"
          >
            <img src="/favicon.svg" alt="" width={20} height={20} className="size-5 shrink-0" />
            <span>
              Boomer <span className="text-ember">Index</span>
            </span>
          </a>

          <nav aria-label="Page sections" className="hidden items-center gap-0.5 md:flex">
            {navLinks.map((link) => {
              const active = activeId === link.id;
              return (
                <a
                  key={link.href}
                  href={link.href}
                  aria-current={active ? "location" : undefined}
                  className={`inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ember ${
                    active
                      ? "bg-secondary/90 font-semibold text-foreground"
                      : "font-medium text-muted-foreground hover:bg-secondary/60 hover:text-foreground"
                  }`}
                >
                  <span>{link.label}</span>
                  {link.id === "feed" && typeof hacksLast7d === "number" && hacksLast7d > 0 && (
                    <span className="rounded-full bg-cooked/12 px-1.5 py-0.5 font-mono text-[10px] font-semibold leading-none text-cooked tabular-nums">
                      {hacksLast7d}
                    </span>
                  )}
                </a>
              );
            })}
          </nav>

          <div className="flex shrink-0 items-center gap-1.5 sm:gap-2">
            <button
              type="button"
              onClick={onOpenPalette}
              className="inline-flex min-h-8 items-center gap-1.5 rounded-full border border-border bg-card/90 px-2.5 py-1 text-xs font-medium text-muted-foreground shadow-xs transition hover:border-foreground/30 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ember sm:gap-2 sm:px-3"
              aria-label="Open command search (Command+K)"
            >
              <Search className="size-3.5" aria-hidden="true" />
              <span>Search</span>
              <kbd className="hidden rounded border border-border bg-secondary px-1.5 py-0.5 font-mono text-[10px] text-muted-foreground sm:inline-block">
                ⌘K
              </kbd>
            </button>
            <ThemeToggle />
          </div>
        </div>

        <nav
          ref={mobileNavRef}
          aria-label="Mobile section navigation"
          className="no-scrollbar flex snap-x snap-proximity items-center gap-1 overflow-x-auto overscroll-x-contain border-t border-border/60 px-3 py-1.5 md:hidden"
        >
          {navLinks.map((link) => {
            const active = activeId === link.id;
            return (
              <a
                key={link.href}
                ref={(el) => {
                  mobileLinkRefs.current[link.id] = el;
                }}
                href={link.href}
                aria-current={active ? "location" : undefined}
                className={`inline-flex min-h-8 shrink-0 snap-start items-center gap-1 rounded-lg px-2.5 py-1 text-xs transition ${
                  active
                    ? "bg-secondary/90 font-semibold text-foreground"
                    : "font-medium text-muted-foreground hover:bg-secondary/60 hover:text-foreground"
                }`}
              >
                <span>{link.label}</span>
                {link.id === "feed" && typeof hacksLast7d === "number" && hacksLast7d > 0 && (
                  <span className="rounded-full bg-cooked/12 px-1.5 py-0.5 font-mono text-[10px] font-semibold leading-none text-cooked tabular-nums">
                    {hacksLast7d}
                  </span>
                )}
              </a>
            );
          })}
        </nav>
      </div>
    </header>
  );
}
