import { CompanyLogo } from "@/components/company-logo";
import { useQuery } from "@tanstack/react-query";
import { createFileRoute, Link } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useRef, useState } from "react";
import { HEAT_LINKS } from "@/components/heat/head";
import { ROAST_LINKS } from "@/components/heat/roasts/head";
import { NotOpen, RoastShell } from "@/components/heat/roasts/page-shell";
import pagesCss from "@/components/heat/roasts/pages.css?url";
import { XDesk } from "@/components/heat/roasts/x-desk";
import { X_RETURN_SCRIPT } from "@/components/heat/roasts/x-return";
import { useRoaster } from "@/hooks/use-roaster";
import { displayCompanyName } from "@/lib/company-display";
import { displayDate } from "@/lib/display-date";
import { modHead } from "@/lib/roast-seo";
import { flairFor, REPORT_LABEL, REPORT_REASONS, STANCE_LABEL, type HeldRoast } from "@/lib/roasts";
import { decideRoast, getHeldRoasts, getRoastFeed } from "@/lib/roasts.functions";
import { sanitizeMultilineText, sanitizeText } from "@/lib/safe-text";

export const Route = createFileRoute("/mod")({
  staticData: { sitemap: false },
  loader: async () => ({ enabled: (await getRoastFeed({ data: { sort: "new" } })).enabled }),
  head: () => {
    const head = modHead();
    return {
      meta: head.meta,
      links: [...HEAT_LINKS, ...ROAST_LINKS, { rel: "stylesheet", href: pagesCss }, ...head.links],
      scripts: [{ children: X_RETURN_SCRIPT }],
    };
  },
  component: Moderation,
});

function Moderation() {
  const data = Route.useLoaderData();
  if (!data.enabled) return <NotOpen />;
  return (
    <RoastShell>
      <Gate />
    </RoastShell>
  );
}

/** Only for show: the server checks the moderator role again on every call. */
function Gate() {
  const { status, me } = useRoaster();
  if (status === "loading") return <p role="status">Loading…</p>;
  if (!me?.moderator) {
    return (
      <>
        <h1 className="bi-rp-title bi-display">Page not found</h1>
        <p>
          <Link to="/" className="bi-textbutton">
            Go to the home page
          </Link>
        </p>
      </>
    );
  }
  return (
    <>
      <Held />
      <XDesk />
    </>
  );
}

const https = (link: string | null) => (link?.startsWith("https://") ? link : null);

function Held() {
  const read = useServerFn(getHeldRoasts);
  const decide = useServerFn(decideRoast);
  const held = useQuery({
    queryKey: ["roasts-held"],
    queryFn: () => read(),
    retry: false,
    gcTime: 0,
  });
  const [busy, setBusy] = useState(false);
  const [said, setSaid] = useState("");
  const heading = useRef<HTMLHeadingElement>(null);

  const act = async (roast: HeldRoast, status: "live" | "removed", banAuthor = false) => {
    setBusy(true);
    setSaid("");
    try {
      const result = await decide({ data: { id: roast.id, status, banAuthor } });
      if (!result.ok) return setSaid(result.message);
      await held.refetch();
      setSaid(
        banAuthor
          ? `Taken down, and @${roast.author.handle} is banned.`
          : status === "live"
            ? "Put up."
            : "Taken down.",
      );
      // The button that was pressed is gone, so keep the keyboard somewhere sensible.
      heading.current?.focus();
    } catch {
      setSaid("That did not work. Try again.");
    } finally {
      setBusy(false);
    }
  };

  const list = held.data?.ok ? held.data.roasts : null;
  return (
    <>
      <h1 ref={heading} tabIndex={-1} className="bi-rp-title bi-display">
        Held roasts
      </h1>
      <p role="status">{said}</p>
      {held.isPending && <p>Loading…</p>}
      {held.isError && <p>We could not load the list. Reload the page to try again.</p>}
      {held.data && !held.data.ok && <p>{held.data.message}</p>}
      {list?.length === 0 && <p className="bi-rp-lead">Nothing is waiting.</p>}
      {list && list.length > 0 && (
        <ul className="bi-rp-held">
          {list.map((roast) => (
            <HeldItem key={roast.id} roast={roast} busy={busy} act={act} />
          ))}
        </ul>
      )}
    </>
  );
}

function HeldItem({
  roast,
  busy,
  act,
}: {
  roast: HeldRoast;
  busy: boolean;
  act: (roast: HeldRoast, status: "live" | "removed", banAuthor?: boolean) => void;
}) {
  const [confirming, setConfirming] = useState(false);
  const ban = useRef<HTMLButtonElement>(null);
  const company = displayCompanyName(sanitizeText(roast.company.name, 80)) || roast.company.domain;
  const { handle } = roast.author;
  const link = https(roast.link);
  const reports = REPORT_REASONS.filter((reason) => roast.reports[reason]);

  return (
    <li>
      <p className="bi-rp-meta">
        <Link to="/u/$handle" params={{ handle }} className="bi-link bi-rp-tap">
          @{handle}
        </Link>{" "}
        on{" "}
        <Link
          to="/c/$domain"
          params={{ domain: roast.company.domain }}
          className="bi-link bi-rp-tap gap-1.5"
        >
          <CompanyLogo
            src={roast.company.logo}
            domain={roast.company.domain}
            name={company}
            size="xs"
          />
          {company}
        </Link>
        {", "}
        <time dateTime={roast.createdAt}>{displayDate(roast.createdAt)}</time>
        {`. ${flairFor(roast.flair).label}`}
        {roast.stance && `, ${STANCE_LABEL[roast.stance].toLowerCase()}`}
        {roast.parentId && ". A reply"}
      </p>
      <p className="bi-rp-said">{sanitizeMultilineText(roast.body, 400)}</p>
      {link && (
        <p>
          <a
            href={link}
            rel="ugc nofollow noopener noreferrer"
            target="_blank"
            className="bi-link bi-rp-tap"
          >
            {sanitizeText(link, 200)}
            <span className="sr-only"> (opens in a new tab)</span>
          </a>
        </p>
      )}
      <p>
        <strong>Why it was held:</strong> {sanitizeText(roast.heldFor, 300) || "No reason saved."}
      </p>
      {reports.length > 0 && (
        <ul className="bi-rp-meta">
          {reports.map((reason) => (
            <li key={reason}>
              {REPORT_LABEL[reason]}: {roast.reports[reason]} reported
            </li>
          ))}
        </ul>
      )}
      <div className="bi-rp-actions">
        <button
          type="button"
          className="bi-rp-button"
          data-solid=""
          disabled={busy}
          onClick={() => act(roast, "live")}
        >
          Put it up
        </button>
        <button
          type="button"
          className="bi-rp-button"
          disabled={busy}
          onClick={() => act(roast, "removed")}
        >
          Take it down
        </button>
        <button
          ref={ban}
          type="button"
          className="bi-textbutton"
          aria-expanded={confirming}
          disabled={busy}
          onClick={() => setConfirming(true)}
        >
          Take down and ban
        </button>
      </div>
      {confirming && (
        <div className="bi-rp-confirm" role="group" aria-label={`Ban @${handle}`}>
          <p>Take this down and ban @{handle}? They will not be able to post again.</p>
          <div className="bi-rp-actions">
            <button
              type="button"
              className="bi-rp-button"
              data-solid=""
              disabled={busy}
              onClick={() => act(roast, "removed", true)}
            >
              Yes, ban them
            </button>
            {/* The safe answer gets the focus. */}
            <button
              type="button"
              className="bi-rp-button"
              autoFocus
              onClick={() => {
                setConfirming(false);
                ban.current?.focus();
              }}
            >
              Cancel
            </button>
          </div>
        </div>
      )}
    </li>
  );
}
