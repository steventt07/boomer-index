import { skipToken, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { useRef, useState, useSyncExternalStore } from "react";
import { useRoaster, type RoasterIntent } from "@/hooks/use-roaster";
import {
  flairFor,
  rankFor,
  REACTION_LABEL,
  REACTIONS,
  REPORT_LABEL,
  REPORT_REASONS,
  STANCE_LABEL,
  type ReactionCounts,
  type ReactionKind,
  type Roast,
} from "@/lib/roasts";
import { deleteRoast, reactToRoast, reportRoast } from "@/lib/roasts.functions";
import { sanitizeText } from "@/lib/safe-text";
import { SITE_URL } from "@/lib/site";
import { hostLabel } from "@/lib/url-host";
import { HeatLogo } from "../parts";
import { count, openComposer, safeLink, useTimeAgo } from "./feed-data";

const FAILED = "That didn’t go through. Try again.";
const NONE: ReactionKind[] = [];

/** Short ones are set like headlines. A line break takes up room, so it counts as some letters. */
const sizeFor = (body: string) => {
  const room = body.length + 25 * (body.split("\n").length - 1);
  return room <= 90 ? "short" : room <= 200 ? "medium" : "long";
};

type Touched = { mine: ReactionKind[]; reactions: ReactionCounts };

/**
 * Reactions show at once and go back if the server says no. What you touched is kept in the query
 * cache, so it is still right after switching feeds or opening the roast's own page.
 */
function useReactions(roast: Roast, mine: ReactionKind[], onFail: (message: string) => void) {
  const client = useQueryClient();
  const key = ["roasts", "touched", roast.id];
  const { data } = useQuery<Touched>({ queryKey: key, queryFn: skipToken, gcTime: Infinity });
  const now = data ?? { mine, reactions: roast.reactions };

  const set = (kind: ReactionKind, on: boolean) =>
    client.setQueryData<Touched>(key, (old = { mine, reactions: roast.reactions }) =>
      old.mine.includes(kind) === on
        ? old
        : {
            mine: on ? [...old.mine, kind] : old.mine.filter((k) => k !== kind),
            reactions: {
              ...old.reactions,
              [kind]: Math.max(0, old.reactions[kind] + (on ? 1 : -1)),
            },
          },
    );

  const toggle = async (kind: ReactionKind) => {
    const on = !(client.getQueryData<Touched>(key) ?? now).mine.includes(kind);
    set(kind, on);
    try {
      const result = await reactToRoast({ data: { id: roast.id, kind, on } });
      if (result.ok) {
        client.setQueryData<Touched>(
          key,
          (old) =>
            old && { ...old, reactions: { ...old.reactions, [kind]: result.reactions[kind] } },
        );
        return;
      }
      set(kind, !on);
      onFail(result.message);
    } catch {
      set(kind, !on);
      onFail(FAILED);
    }
  };
  return { ...now, toggle };
}

/** A word in the row of actions that opens a few choices: things to do, or a place to go. */
function ActMenu({
  label,
  ask,
  items,
}: {
  label: string;
  ask: string;
  items: [label: string, act: (() => void) | string][];
}) {
  const menu = useRef<HTMLDetailsElement>(null);
  const close = () => {
    if (!menu.current) return;
    menu.current.open = false;
    menu.current.querySelector("summary")?.focus();
  };
  return (
    <details
      ref={menu}
      className="bi-menu bi-roast-more"
      onKeyDown={(event) => {
        if (event.key === "Escape" && menu.current?.open) close();
      }}
      onBlur={(event) => {
        if (event.relatedTarget && !event.currentTarget.contains(event.relatedTarget)) {
          event.currentTarget.open = false;
        }
      }}
    >
      <summary className="bi-roast-act">{label}</summary>
      <div className="bi-roast-menu">
        <p>{ask}</p>
        <ul>
          {items.map(([name, act]) => (
            <li key={name}>
              {typeof act === "string" ? (
                <a href={act} target="_blank" rel="noopener noreferrer" onClick={close}>
                  {name}
                  <span className="sr-only"> (opens in a new tab)</span>
                </a>
              ) : (
                <button
                  type="button"
                  onClick={() => {
                    close();
                    act();
                  }}
                >
                  {name}
                </button>
              )}
            </li>
          ))}
        </ul>
      </div>
    </details>
  );
}

/** Opens X with the roast quoted and signed. It is cut at a word to fit, and the link has the rest. */
function xLink(body: string, signed: string, url: string) {
  const end = `” ${signed}`;
  // 280 letters, less 24 for the link and the space before it, and one for the opening quote.
  const room = 280 - 25 - end.length;
  const letters = [...body];
  const words =
    letters.length <= room
      ? body
      : `${letters
          .slice(0, room - 1)
          .join("")
          .replace(/\s+\S*$/, "")}…`;
  return `https://x.com/intent/post?${new URLSearchParams({ text: `“${words}${end}`, url })}`;
}

const never = () => () => {};
/** False on the server and on first paint, so the two agree. */
const useCanShare = () =>
  useSyncExternalStore(
    never,
    () => "share" in navigator,
    () => false,
  );

/** One roast, set like a letter to the editor: who it is to, what it says, who signed it. */
export function RoastCard({
  roast,
  mine = NONE,
  linkCompany = true,
  full = false,
}: {
  roast: Roast;
  mine?: ReactionKind[];
  /** False on a company's own page, where every letter is to the same place. */
  linkCompany?: boolean;
  full?: boolean;
}) {
  const client = useQueryClient();
  const { me, withRoaster } = useRoaster();
  const [said, setSaid] = useState("");
  // Kept in the cache too, so it stays gone in every feed that still lists it.
  const goneKey = ["roasts", "gone", roast.id];
  const { data: gone } = useQuery<boolean>({
    queryKey: goneKey,
    queryFn: skipToken,
    gcTime: Infinity,
  });
  const deleted = useRef(false);
  const { reactions, mine: marks, toggle } = useReactions(roast, mine, setSaid);
  const when = useTimeAgo(roast.createdAt);

  const { company, author, stance, scoreThen } = roast;
  const reply = roast.parentId !== null;
  const name = sanitizeText(company.name, 80) || company.domain;
  // Cleaned by the server when it was saved. Shown as text, line breaks and all.
  const { body } = roast;
  const link = safeLink(roast.link);
  const moved = scoreThen !== null && company.score !== null && scoreThen !== company.score;
  // An agent writes for its person, and it always says so.
  const agent = roast.agent === null ? "" : `’s AI agent, ${sanitizeText(roast.agent, 30)}`;
  const signed = `${author.handle}${agent}`;
  const canShare = useCanShare();
  const page = { to: "/roast/$id", params: { id: roast.parentId ?? roast.id } } as const;

  const send = (
    work: () => Promise<{ ok: true } | { ok: false; message: string }>,
    done: () => void,
    intent?: RoasterIntent,
  ) =>
    withRoaster(() => {
      setSaid("");
      work().then(
        (result) => (result.ok ? done() : setSaid(result.message)),
        () => setSaid(FAILED),
      );
    }, intent);

  const path = `/roast/${page.params.id}`;
  const copy = async () => {
    const url = `${location.origin}${path}`;
    try {
      await navigator.clipboard.writeText(url);
      setSaid("Link copied.");
    } catch {
      setSaid(url);
    }
  };
  const shareElsewhere = () => {
    // Closing the share sheet counts as an error. It isn't one.
    navigator.share({ url: `${location.origin}${path}`, text: body }).catch(() => {});
  };

  if (gone) {
    return (
      <p
        // The Delete button went with the roast, so keep the keyboard here.
        ref={(line) => {
          if (deleted.current) line?.focus();
          deleted.current = false;
        }}
        tabIndex={-1}
        className="bi-roast-gone"
        role="status"
      >
        Deleted. We never saw it.
      </p>
    );
  }

  return (
    <article
      className="bi-roast"
      data-full={full ? "" : undefined}
      data-to={linkCompany && !reply && !full ? "" : undefined}
      data-reply={reply ? "" : undefined}
      data-size={sizeFor(body)}
      aria-label={`Roast of ${name} by ${signed}`}
    >
      {!reply && (linkCompany || stance) && (
        <p className="bi-roast-to">
          {linkCompany && (
            <Link to="/c/$domain" params={{ domain: company.domain }}>
              <HeatLogo
                src={company.logo}
                domain={company.domain}
                name={name}
                score={company.score}
              />
              <span>To {name}</span>
            </Link>
          )}
          {stance && (
            <span className="bi-call" data-call={stance}>
              <span className="sr-only">Their call: </span>
              {STANCE_LABEL[stance]}
            </span>
          )}
        </p>
      )}
      <p className="bi-roast-body" dir="auto">
        {full || reply ? body : <Link {...page}>{body}</Link>}
      </p>
      {link && (
        <p className="bi-roast-link">
          Receipt:{" "}
          <a href={link} target="_blank" rel="ugc nofollow noopener noreferrer" className="bi-link">
            {hostLabel(link)}
            <span className="sr-only"> (opens in a new tab)</span>
          </a>
        </p>
      )}
      <p className="bi-roast-by">
        {reply ? "" : `${flairFor(roast.flair).label} by `}
        <Link to="/u/$handle" params={{ handle: author.handle }}>
          {author.handle}
        </Link>
        {agent || `, ${rankFor(author.burns)}`}, <time dateTime={roast.createdAt}>{when}</time>
        {moved && (
          <span className="bi-roast-moved">
            Posted at {scoreThen}% cooked, now {company.score}%.
          </span>
        )}
      </p>
      <div className="bi-roast-acts">
        <div role="group" aria-label="Reactions">
          {REACTIONS.map((kind) => (
            <button
              key={kind}
              type="button"
              className="bi-roast-act bi-react"
              aria-pressed={marks.includes(kind)}
              title={REACTION_LABEL[kind].hint}
              onClick={() => {
                setSaid("");
                withRoaster(() => void toggle(kind), {
                  kind: "react",
                  id: roast.id,
                  reaction: kind,
                  on: true,
                });
              }}
            >
              <span>
                {REACTION_LABEL[kind].label} <b>{count(reactions[kind])}</b>
              </span>
            </button>
          ))}
        </div>
        <div>
          {!reply &&
            (full ? (
              <button
                type="button"
                className="bi-roast-act"
                onClick={() => openComposer({ parentId: roast.id })}
              >
                Reply
              </button>
            ) : (
              <Link {...page} hash="reply" className="bi-roast-act">
                Reply{roast.replyCount > 0 && ` ${count(roast.replyCount)}`}
              </Link>
            ))}
          <ActMenu
            label="Share"
            ask="Pass it on"
            items={[
              ["Copy link", () => void copy()],
              ["Post on X", xLink(body, `${signed}, on ${name}`, `${SITE_URL}${path}`)],
              ...(canShare ? [["Another app", shareElsewhere] as [string, () => void]] : []),
            ]}
          />
          {me?.handle === author.handle ? (
            <ActMenu
              label="Delete"
              ask="Gone for good. Sure?"
              items={[
                [
                  "Yes, delete it",
                  () =>
                    send(
                      () => deleteRoast({ data: { id: roast.id } }),
                      () => {
                        deleted.current = true;
                        client.setQueryData(goneKey, true);
                      },
                    ),
                ],
                ["No, I stand by it", () => {}],
              ]}
            />
          ) : (
            <ActMenu
              label="Report"
              ask="What is wrong with it?"
              items={REPORT_REASONS.map((reason) => [
                REPORT_LABEL[reason],
                () =>
                  send(
                    () => reportRoast({ data: { id: roast.id, reason } }),
                    () => setSaid("Reported. Thank you for your service."),
                    { kind: "report", id: roast.id, reason },
                  ),
              ])}
            />
          )}
        </div>
      </div>
      <p className="bi-roast-said" role="status">
        {said}
      </p>
    </article>
  );
}
