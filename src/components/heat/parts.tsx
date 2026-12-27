import { Link } from "@tanstack/react-router";
import { useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { CompanyLogo } from "@/components/company-logo";
import { RoasterContext } from "@/hooks/use-roaster";
import { heatVars } from "@/lib/heat";
import { CIRCLE_WIDEST } from "@/lib/logos";
import { X_HANDLE } from "@/lib/site";
import { setThemeMode } from "@/lib/theme";
import { AccountButton } from "./roasts/account";

/**
 * A company's own logo in a circle. The ring around it carries the heat, so a red logo on a fresh
 * company still reads as fresh. With no score there is no heat, only a thin plain ring.
 */
export function HeatLogo({
  src,
  domain,
  name,
  score,
  eager = false,
  className = "",
}: {
  src: string | null;
  domain?: string;
  name: string;
  score: number | null;
  eager?: boolean;
  className?: string;
}) {
  const ref = useRef<HTMLSpanElement>(null);
  // Browsers fetch "lazy" images from far away. Logos wait until they are really on screen.
  const [seen, setSeen] = useState(eager);
  useEffect(() => {
    if (seen || !ref.current) return;
    if (typeof IntersectionObserver === "undefined") {
      setSeen(true);
      return;
    }
    const watch = new IntersectionObserver(([entry]) => entry?.isIntersecting && setSeen(true));
    watch.observe(ref.current);
    return () => watch.disconnect();
  }, [seen]);
  return (
    <span
      ref={ref}
      aria-hidden="true"
      className={`bi-logo ${score === null ? "bi-logo-none" : ""} ${className}`}
      style={score === null ? undefined : heatVars(score)}
    >
      <CompanyLogo
        src={seen ? src : null}
        domain={seen ? domain : undefined}
        name={name}
        shape="circle"
        eager={eager}
        widest={CIRCLE_WIDEST}
      />
    </span>
  );
}

function toggleTheme() {
  setThemeMode(document.documentElement.classList.contains("dark") ? "light" : "dark");
}

// Everything the old page tabs led to, still one click away.
const MENU = [
  ["/", "All companies"],
  ["/#rankings", "Rankings by group"],
  ["/#feed", "Daily hacks"],
  ["/compare", "Compare two companies"],
  ["/#supply-chain", "Who gets hurt if one is hacked"],
  ["/#developers", "Tools for developers"],
  ["/docs#analysis", "API & MCP"],
  ["/#methodology", "How we score"],
  ["/#feedback-title", "Send feedback"],
] as const;

export function SiteHeader({ children }: { children?: ReactNode }) {
  const { enabled: roasts } = useContext(RoasterContext);
  return (
    <header className="bi-header">
      <Link to="/" className="bi-wordmark bi-display">
        <img src="/brand-gauge-light.png" alt="" width="36" height="36" className="bi-when-light" />
        <img
          src="/brand-gauge-dark.png"
          alt=""
          width="36"
          height="36"
          className="bi-when-dark"
          loading="lazy"
        />
        Boomer Index
      </Link>
      <nav aria-label="Site">
        <a href="/docs#analysis" className="bi-textbutton bi-wide-only">
          API &amp; MCP
        </a>
        <AccountButton />
        {roasts && (
          <a href="/roasts" className="bi-textbutton bi-wide-only">
            Roasts
          </a>
        )}
        {children}
        <details
          className="bi-menu"
          onClick={(event) => {
            if ((event.target as Element).closest("a")) event.currentTarget.open = false;
          }}
          onKeyDown={(event) => {
            if (event.key !== "Escape" || !event.currentTarget.open) return;
            event.currentTarget.open = false;
            event.currentTarget.querySelector("summary")?.focus();
          }}
          onBlur={(event) => {
            if (event.relatedTarget && !event.currentTarget.contains(event.relatedTarget)) {
              event.currentTarget.open = false;
            }
          }}
        >
          <summary className="bi-textbutton">Menu</summary>
          <ul>
            {roasts && (
              <li>
                <a href="/roasts">Roasts</a>
              </li>
            )}
            <li>
              <a href="/agents">Bring your AI agent</a>
            </li>
            {MENU.map(([href, label]) => (
              <li key={href}>
                <a href={href}>{label}</a>
              </li>
            ))}
          </ul>
        </details>
        <button type="button" className="bi-textbutton" onClick={toggleTheme}>
          <span className="bi-when-light">Dark</span>
          <span className="bi-when-dark">Light</span>
          <span className="sr-only"> mode</span>
        </button>
      </nav>
    </header>
  );
}

export function SiteFooter() {
  return (
    <footer className="bi-footer">
      <p>“Boomer” is about a company’s tech, never a person’s age.</p>
      <p>Public facts only. Not a security audit. We never scan or probe anyone.</p>
      <p className="bi-footer-links">
        {X_HANDLE && (
          <a href={`https://x.com/${X_HANDLE}`} className="bi-link" rel="me">
            Follow us on X
          </a>
        )}
        <a href="/terms" className="bi-link">
          Terms
        </a>
        <a href="/privacy" className="bi-link">
          Privacy
        </a>
      </p>
    </footer>
  );
}
