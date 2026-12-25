// The frame every roast page shares.
import { Link } from "@tanstack/react-router";
import type { ReactNode } from "react";
import { SiteFooter, SiteHeader } from "@/components/heat/parts";

/** An open roast page. Sign-in lives in the site header. */
export function RoastShell({ children }: { children: ReactNode }) {
  return (
    <div className="bi bi-rp-page">
      <SiteHeader />
      <main className="bi-rp">{children}</main>
      <SiteFooter />
    </div>
  );
}

/** A heading, a line of help and one way out. For pages with nothing on them. */
export function Dead({
  title,
  line,
  to = "/",
  back = "Go to the home page",
}: {
  title: string;
  line: string;
  to?: "/" | "/roasts";
  back?: string;
}) {
  return (
    <RoastShell>
      <h1 className="bi-rp-title bi-display">{title}</h1>
      <p className="bi-rp-lead">{line}</p>
      <p>
        <Link to={to} className="bi-textbutton">
          {back}
        </Link>
      </p>
    </RoastShell>
  );
}

export function NotOpen() {
  return <Dead title="Not open yet" line="Roasts are on the way. Come back soon." />;
}
