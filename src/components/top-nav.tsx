import { BookOpen, Check, ChevronDown, Code2, Network, Search, Sparkles } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { ThemeToggle } from "@/components/theme-toggle";
import { Badge } from "@/components/ui/badge";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";

export type HomeWorkspace = "rankings" | "radar" | "supply-chain" | "developers";

type PrimaryLink = {
  href: string;
  id: string;
  label: string;
  section?: HomeWorkspace;
};

const PRIMARY_LINKS: readonly PrimaryLink[] = [
  { href: "#rankings", id: "rankings", label: "Rankings", section: "rankings" },
  { href: "#feed", id: "feed", label: "Daily Hacks", section: "radar" },
  { href: "/compare", id: "page-compare", label: "Compare" },
];

const OBSERVER_SECTION_IDS = [
  "rankings",
  "feed",
  "supply-chain",
  "developers",
  "deep-research",
] as const;

const SECTION_TO_ID: Record<HomeWorkspace, string> = {
  rankings: "rankings",
  radar: "feed",
  "supply-chain": "supply-chain",
  developers: "developers",
};

function navItemClass(active: boolean, mobile: boolean): string {
  if (mobile) {
    const state = active
      ? "paper-btn font-semibold text-foreground"
      : "font-medium text-muted-foreground hover:text-foreground";
    return `inline-flex min-h-8 shrink-0 snap-start items-center gap-1 rounded-full px-2.5 py-1 text-xs transition ${state}`;
  }
  const state = active
    ? "bg-muted font-semibold text-foreground"
    : "font-medium text-muted-foreground hover:bg-muted/60 hover:text-foreground";
  return `inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-xs transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ember ${state}`;
}

function PrimaryNavLink({
  link,
  active,
  hacksLast7d,
  mobile,
  onSelectSection,
  linkRef,
}: {
  link: PrimaryLink;
  active: boolean;
  hacksLast7d?: number | undefined;
  mobile: boolean;
  onSelectSection?: ((section: HomeWorkspace) => void) | undefined;
  linkRef?: ((el: HTMLAnchorElement | null) => void) | undefined;
}) {
  const showCount = link.id === "feed" && typeof hacksLast7d === "number" && hacksLast7d > 0;
  return (
    <a
      ref={linkRef}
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
      className={navItemClass(active, mobile)}
    >
      <span>{link.label}</span>
      {showCount && (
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
}

function ToolsMenu({
  activeId,
  showDeepResearchNav,
  mobile,
  onSelectSection,
}: {
  activeId: string | null;
  showDeepResearchNav: boolean;
  mobile: boolean;
  onSelectSection?: ((section: HomeWorkspace) => void) | undefined;
}) {
  const toolsActive = activeId === "supply-chain" || activeId === "developers";
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button type="button" className={navItemClass(toolsActive, mobile)}>
          <span>Tools</span>
          <ChevronDown className="size-3.5 opacity-70" aria-hidden="true" />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-52 rounded-xl">
        {onSelectSection ? (
          <DropdownMenuItem onSelect={() => onSelectSection("supply-chain")}>
            <Network className="mr-2 size-3.5" aria-hidden="true" />
            <span>Blast Radius</span>
            {activeId === "supply-chain" && (
              <Check className="ml-auto size-3.5 text-ember" aria-hidden="true" />
            )}
          </DropdownMenuItem>
        ) : (
          <DropdownMenuItem asChild>
            <a href="#supply-chain">
              <Network className="mr-2 size-3.5" aria-hidden="true" />
              <span>Blast Radius</span>
            </a>
          </DropdownMenuItem>
        )}
        {onSelectSection ? (
          <DropdownMenuItem onSelect={() => onSelectSection("developers")}>
            <Code2 className="mr-2 size-3.5" aria-hidden="true" />
            <span>API &amp; Stack Audit</span>
            {activeId === "developers" && (
              <Check className="ml-auto size-3.5 text-ember" aria-hidden="true" />
            )}
          </DropdownMenuItem>
        ) : (
          <DropdownMenuItem asChild>
            <a href="#developers">
              <Code2 className="mr-2 size-3.5" aria-hidden="true" />
              <span>API &amp; Stack Audit</span>
            </a>
          </DropdownMenuItem>
        )}
        {showDeepResearchNav && (
          <DropdownMenuItem asChild>
            <a href="#deep-research">
              <Sparkles className="mr-2 size-3.5" aria-hidden="true" />
              <span>Deep Research</span>
            </a>
          </DropdownMenuItem>
        )}
        <DropdownMenuSeparator />
        <DropdownMenuItem asChild>
          <a href="/docs">
            <BookOpen className="mr-2 size-3.5" aria-hidden="true" />
            <span>API Docs</span>
          </a>
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

export function TopNav({
  onSearchFocus,
  onOpenPalette,
  hacksLast7d,
  showDeepResearchNav = false,
  activeSection,
  onSelectSection,
  embedded = false,
}: {
  onSearchFocus: () => void;
  onOpenPalette: () => void;
  hacksLast7d?: number | undefined;
  showDeepResearchNav?: boolean;
  activeSection?: HomeWorkspace;
  onSelectSection?: (section: HomeWorkspace) => void;
  /** Inside a page that already has the site header: only the section links and quick search. */
  embedded?: boolean;
}) {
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
    const ids = showDeepResearchNav
      ? OBSERVER_SECTION_IDS
      : OBSERVER_SECTION_IDS.filter((id) => id !== "deep-research");
    const elements = ids
      .map((id) => document.getElementById(id))
      .filter((el): el is HTMLElement => el !== null);
    if (!elements.length) return;

    const visible = new Set<string>();
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) visible.add(entry.target.id);
          else visible.delete(entry.target.id);
        }
        setActiveId(ids.find((id) => visible.has(id)) ?? null);
      },
      { rootMargin: "-25% 0px -60% 0px", threshold: 0 },
    );
    for (const el of elements) observer.observe(el);
    return () => observer.disconnect();
  }, [activeSection, showDeepResearchNav]);

  const currentActiveId = activeSection !== undefined ? SECTION_TO_ID[activeSection] : activeId;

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
          {!embedded && (
            <a
              href="#top"
              className="inline-flex shrink-0 items-center gap-2 rounded-xs py-0.5 pr-1 font-display text-base font-extrabold tracking-[-0.02em] text-foreground transition hover:text-ember focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ember sm:pr-2"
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
          )}

          <nav aria-label="Page sections" className="hidden items-center gap-1 md:flex">
            {PRIMARY_LINKS.map((link) => (
              <PrimaryNavLink
                key={link.href}
                link={link}
                active={currentActiveId === link.id}
                hacksLast7d={hacksLast7d}
                mobile={false}
                onSelectSection={onSelectSection}
              />
            ))}
            <ToolsMenu
              activeId={currentActiveId}
              showDeepResearchNav={showDeepResearchNav}
              mobile={false}
              onSelectSection={onSelectSection}
            />
          </nav>

          <div className="flex shrink-0 items-center gap-1.5">
            <button
              type="button"
              onClick={onOpenPalette}
              className="inline-flex h-8 items-center gap-1.5 rounded-full border border-border/80 bg-muted/50 px-2.5 text-xs text-muted-foreground transition hover:border-foreground/25 hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ember"
              aria-label="Open command search (⌘K or Ctrl+K)"
              aria-keyshortcuts="Meta+K Control+K"
            >
              <Search className="size-3.5" aria-hidden="true" />
              <kbd className="hidden font-mono text-[10px] sm:inline">⌘K</kbd>
            </button>
            {!embedded && <ThemeToggle />}
          </div>
        </div>

        <nav
          ref={mobileNavRef}
          aria-label="Mobile section navigation"
          className="no-scrollbar flex snap-x snap-proximity items-center gap-1 overflow-x-auto overscroll-x-contain border-t border-border/80 px-3 py-1.5 md:hidden"
        >
          {PRIMARY_LINKS.map((link) => (
            <PrimaryNavLink
              key={link.href}
              link={link}
              active={currentActiveId === link.id}
              hacksLast7d={hacksLast7d}
              mobile
              onSelectSection={onSelectSection}
              linkRef={(el) => {
                mobileLinkRefs.current[link.id] = el;
              }}
            />
          ))}
          <ToolsMenu
            activeId={currentActiveId}
            showDeepResearchNav={showDeepResearchNav}
            mobile
            onSelectSection={onSelectSection}
          />
        </nav>
      </div>
    </header>
  );
}
