import { Search } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { ThemeToggle } from "@/components/theme-toggle";
import { Badge } from "@/components/ui/badge";

export type HomeWorkspace = "rankings" | "radar" | "supply-chain" | "developers";

type NavLink = {
  href: string;
  id: string;
  label: string;
  section?: HomeWorkspace;
};

const BASE_NAV_LINKS: readonly NavLink[] = [
  { href: "#rankings", id: "rankings", label: "Rankings", section: "rankings" },
  { href: "#feed", id: "feed", label: "Daily Hacks", section: "radar" },
  { href: "#supply-chain", id: "supply-chain", label: "Blast Radius", section: "supply-chain" },
  { href: "#developers", id: "developers", label: "API & Tools", section: "developers" },
  { href: "/compare", id: "page-compare", label: "Compare" },
  { href: "/docs", id: "page-docs", label: "Docs" },
];

function buildNavLinks(showDeepResearchNav: boolean): NavLink[] {
  if (!showDeepResearchNav) return [...BASE_NAV_LINKS];
  return [
    ...BASE_NAV_LINKS.slice(0, 4),
    { href: "#deep-research", id: "deep-research", label: "Deep Research" },
    ...BASE_NAV_LINKS.slice(4),
  ];
}

export function TopNav({
  onSearchFocus,
  onOpenPalette,
  hacksLast7d,
  showDeepResearchNav = false,
  activeSection,
  onSelectSection,
}: {
  onSearchFocus: () => void;
  onOpenPalette: () => void;
  hacksLast7d?: number | undefined;
  showDeepResearchNav?: boolean;
  activeSection?: HomeWorkspace;
  onSelectSection?: (section: HomeWorkspace) => void;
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
    if (activeSection !== undefined || typeof IntersectionObserver === "undefined") return;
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
  }, [activeSection, showDeepResearchNav]);

  const currentActiveId =
    activeSection !== undefined
      ? (navLinks.find((link) => link.section === activeSection)?.id ?? null)
      : activeId;

  useEffect(() => {
    if (!currentActiveId) return;
    const nav = mobileNavRef.current;
    const link = mobileLinkRefs.current[currentActiveId];
    if (!nav || !link || typeof nav.scrollTo !== "function") return;
    const reduced =
      typeof window.matchMedia === "function" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    nav.scrollTo({
      left: Math.max(0, link.offsetLeft - (nav.clientWidth - link.clientWidth) / 2),
      behavior: reduced ? "auto" : "smooth",
    });
  }, [currentActiveId]);

  return (
    <header className="paper-nav-bar sticky top-0 z-40 pt-[env(safe-area-inset-top)] backdrop-blur-xl">
      <div className="mx-auto max-w-5xl">
        <div className="flex h-14 items-center justify-between gap-2 px-3 sm:gap-3 sm:px-4">
          <a
            href="#top"
            className="inline-flex shrink-0 items-center gap-2 rounded-xs py-0.5 pr-1 font-display text-lg font-extrabold tracking-[-0.02em] text-foreground transition hover:text-ember focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ember sm:pr-2"
          >
            <img
              src="/favicon.svg"
              alt=""
              width={24}
              height={24}
              className="size-6 shrink-0 rounded-md"
            />
            <span>
              Boomer <span className="text-ember">Index</span>
            </span>
          </a>

          <nav aria-label="Page sections" className="hidden items-center gap-1 md:flex">
            {navLinks.map((link) => {
              const active = currentActiveId === link.id;
              return (
                <a
                  key={link.href}
                  href={link.href}
                  aria-current={active ? "location" : undefined}
                  onClick={
                    link.section && onSelectSection
                      ? (event) => {
                          event.preventDefault();
                          onSelectSection(link.section!);
                        }
                      : undefined
                  }
                  className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-xs transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ember ${
                    active
                      ? "bg-muted font-semibold text-foreground"
                      : "font-medium text-muted-foreground hover:bg-muted/60 hover:text-foreground"
                  }`}
                >
                  <span>{link.label}</span>
                  {link.id === "feed" && typeof hacksLast7d === "number" && hacksLast7d > 0 && (
                    <Badge
                      variant="destructive-light"
                      size="xs"
                      radius="full"
                      className="font-mono font-bold tabular-nums"
                    >
                      {hacksLast7d}
                    </Badge>
                  )}
                </a>
              );
            })}
          </nav>

          <div className="flex shrink-0 items-center gap-1.5 sm:gap-2">
            <button
              type="button"
              onClick={onOpenPalette}
              className="paper-btn inline-flex min-h-8 items-center gap-1.5 rounded-full px-3 py-1 text-xs font-medium text-foreground transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ember sm:gap-2 sm:px-3.5"
              aria-label="Open command search (Command+K)"
            >
              <Search className="size-3.5" aria-hidden="true" />
              <span>Search</span>
              <kbd className="hidden rounded-md border border-border bg-muted px-1.5 py-0.5 font-mono text-[10px] text-muted-foreground sm:inline-block">
                ⌘K
              </kbd>
            </button>
            <ThemeToggle />
          </div>
        </div>

        <nav
          ref={mobileNavRef}
          aria-label="Mobile section navigation"
          className="no-scrollbar flex snap-x snap-proximity items-center gap-1 overflow-x-auto overscroll-x-contain border-t border-border/80 px-3 py-1.5 md:hidden"
        >
          {navLinks.map((link) => {
            const active = currentActiveId === link.id;
            return (
              <a
                key={link.href}
                ref={(el) => {
                  mobileLinkRefs.current[link.id] = el;
                }}
                href={link.href}
                aria-current={active ? "location" : undefined}
                onClick={
                  link.section && onSelectSection
                    ? (event) => {
                        event.preventDefault();
                        onSelectSection(link.section!);
                      }
                    : undefined
                }
                className={`inline-flex min-h-8 shrink-0 snap-start items-center gap-1 rounded-full px-2.5 py-1 text-xs transition ${
                  active
                    ? "paper-btn font-semibold text-foreground"
                    : "font-medium text-muted-foreground hover:text-foreground"
                }`}
              >
                <span>{link.label}</span>
                {link.id === "feed" && typeof hacksLast7d === "number" && hacksLast7d > 0 && (
                  <Badge
                    variant="destructive-light"
                    size="xs"
                    radius="full"
                    className="font-mono font-bold tabular-nums"
                  >
                    {hacksLast7d}
                  </Badge>
                )}
              </a>
            );
          })}
        </nav>
      </div>
    </header>
  );
}
