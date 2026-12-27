import { CompanyLogo } from "@/components/company-logo";
// "Going out on X" on the moderator page. The server checks the role and every rule again.
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { displayCompanyName } from "@/lib/company-display";
import type { XDesk as Desk, XPost } from "@/lib/roast-x";
import {
  connectX,
  disconnectX,
  finishConnectX,
  getXDesk,
  queueForX,
  retryOnX,
  unqueueFromX,
} from "@/lib/roast-x.functions";
import { costLine, postingDay } from "@/lib/roast-x-text";
import { ROASTS_DEV } from "@/lib/roasts.auth";
import type { Done, Roast } from "@/lib/roasts";
import { sanitizeMultilineText, sanitizeText } from "@/lib/safe-text";
import { X_HANDLE } from "@/lib/site";
import { goToX, takeXReturn, type XReturn } from "./x-return";

/** The moderator's own time zone, named. This part only ever renders in the browser. */
const when = (iso: string) =>
  new Intl.DateTimeFormat("en-US", {
    weekday: "short",
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
    timeZoneName: "short",
  }).format(new Date(iso));

function nextLine(nextAt: string): string {
  return Date.parse(nextAt) <= Date.now()
    ? "The next one goes out within minutes."
    : `The next one goes out ${when(nextAt)}, or a few minutes after.`;
}

const connectedAs = (account: string | null) =>
  account ? `Connected as @${account}.` : "Connected. X did not tell us the account’s name.";

export function XDesk() {
  const read = useServerFn(getXDesk);
  const queue = useServerFn(queueForX);
  const unqueue = useServerFn(unqueueFromX);
  const retry = useServerFn(retryOnX);
  const connect = useServerFn(connectX);
  const finish = useServerFn(finishConnectX);
  const disconnect = useServerFn(disconnectX);
  const desk = useQuery({
    queryKey: ["roasts-x-desk"],
    queryFn: () => read(),
    retry: false,
    gcTime: 0,
  });
  const [busy, setBusy] = useState(false);
  const [said, setSaid] = useState("");
  const heading = useRef<HTMLHeadingElement>(null);

  const { refetch } = desk;
  const act = useCallback(
    async <T,>(
      run: () => Promise<Done<T>>,
      done: string | ((result: T) => string),
      meanwhile = "",
    ) => {
      setBusy(true);
      setSaid(meanwhile);
      try {
        const result = await run();
        await refetch();
        setSaid(!result.ok ? result.message : typeof done === "string" ? done : done(result));
        // The button that was pressed may be gone, so keep the keyboard somewhere sensible.
        heading.current?.focus();
      } catch {
        setSaid("That did not work. Try again.");
      } finally {
        setBusy(false);
      }
    },
    [refetch],
  );

  const goConnect = async () => {
    setBusy(true);
    setSaid("");
    try {
      const result = await connect();
      if (result.ok && result.url) return goToX(result.url);
      await refetch();
      setSaid(result.ok ? "Connected." : result.message);
      heading.current?.focus();
    } catch {
      setSaid("That did not work. Try again.");
    } finally {
      setBusy(false);
    }
  };

  // This part only shows once we know that a moderator is signed in, so the answer from X has been
  // waiting for exactly this.
  const finishReturn = useCallback(
    ({ state, code, error }: XReturn) => {
      if (!code) {
        return setSaid(
          error === "access_denied"
            ? "You said no on X, so nothing was connected."
            : "X could not connect the account. Try again.",
        );
      }
      void act(
        () => finish({ data: { state, code } }),
        ({ account }) => connectedAs(account),
        "Finishing the sign-in with X…",
      );
    },
    [act, finish],
  );
  useEffect(() => {
    const answer = takeXReturn();
    if (answer) finishReturn(answer);
  }, [finishReturn]);

  const data = desk.data?.ok ? desk.data.desk : null;
  const stuck = (post: XPost) =>
    post.status === "failed" || (post.status === "sending" && post.problem !== null);
  const sending = data?.connection === "on" || data?.connection === "keys";
  const waiting = data?.posts.filter((post) => post.status === "queued") ?? [];
  const problems = data?.posts.filter(stuck) ?? [];
  const out = data?.posts.filter((post) => post.status !== "queued" && !stuck(post)) ?? [];

  return (
    <section aria-labelledby="x-desk" className="mt-[72px]">
      <h2 ref={heading} id="x-desk" tabIndex={-1} className="bi-rp-name bi-display">
        Going out on X
      </h2>
      <p role="status" className="mt-2">
        {said}
      </p>
      {desk.isPending && <p>Loading…</p>}
      {desk.isError && <p>We could not load this part. Reload the page to try again.</p>}
      {desk.data && !desk.data.ok && <p>{desk.data.message}</p>}
      {data && (
        <Connection
          desk={data}
          busy={busy}
          connect={() => void goConnect()}
          disconnect={() =>
            act(
              () => disconnect(),
              ({ confirmed }) =>
                confirmed
                  ? "Disconnected. Nothing goes out any more."
                  : "Disconnected here, but X did not confirm it. On X, open Settings, then Connected apps, and remove this site.",
            )
          }
        />
      )}
      {data && (sending || waiting.length > 0) && (
        <Part title="Waiting" empty="Nothing is waiting. The site posts its own once a day.">
          {waiting.map((post) => (
            <Item key={post.id} post={post}>
              <div className="bi-rp-actions">
                <button
                  type="button"
                  className="bi-rp-button"
                  disabled={busy}
                  onClick={() => act(() => unqueue({ data: { id: post.id } }), "Taken back.")}
                >
                  Take it back
                </button>
              </div>
            </Item>
          ))}
        </Part>
      )}
      {data && sending && (
        <Part title="Good ones to send" empty="No new roasts to pick from right now.">
          {data.picks.map((roast) => (
            <Pick
              key={roast.id}
              roast={roast}
              busy={busy}
              send={() => act(() => queue({ data: { id: roast.id } }), "It is waiting its turn.")}
            />
          ))}
        </Part>
      )}
      {problems.length > 0 && (
        <Part title="Did not work">
          {problems.map((post) => (
            <Item key={post.id} post={post}>
              <p>
                <strong>What happened:</strong>{" "}
                {sanitizeText(post.problem, 300) || "X gave no reason."}
              </p>
              {canRetry(post) && (
                <div className="bi-rp-actions">
                  <button
                    type="button"
                    className="bi-rp-button"
                    disabled={busy}
                    onClick={() =>
                      act(() => retry({ data: { id: post.id } }), "It is back in line.")
                    }
                  >
                    Try again
                  </button>
                </div>
              )}
            </Item>
          ))}
        </Part>
      )}
      {out.length > 0 && (
        <Part title="Already out">
          {out.map((post) => (
            <Item key={post.id} post={post}>
              <Outcome post={post} />
            </Item>
          ))}
        </Part>
      )}
    </section>
  );
}

/** Never one that X did not answer: it may be up already. The site's own post is for one day only. */
const canRetry = (post: XPost) =>
  post.status === "failed" &&
  (post.roastId !== null || postingDay(new Date(post.createdAt)) === postingDay(new Date()));

function Connection({
  desk: { connection, account, perDay, nextAt },
  busy,
  connect,
  disconnect,
}: {
  desk: Desk;
  busy: boolean;
  connect: () => void;
  disconnect: () => void;
}) {
  const [confirming, setConfirming] = useState(false);
  const opener = useRef<HTMLButtonElement>(null);
  if (connection === "no-secrets") {
    return (
      <p className="bi-rp-lead mt-4">
        Not connected. X_CLIENT_ID and X_CLIENT_SECRET are missing from Lovable’s Secrets, so
        nothing goes out.
      </p>
    );
  }
  if (connection === "off" || connection === "again") {
    return (
      <div className="mt-4 space-y-2">
        <p className="bi-rp-lead">
          {connection === "off"
            ? "Not connected, so nothing goes out."
            : `X signed us out${account ? ` of @${account}` : ""}, so nothing goes out.`}
        </p>
        <p>First sign in to X as the site’s account, in this browser. Then press the button.</p>
        <div className="bi-rp-actions">
          <button
            type="button"
            className="bi-rp-button"
            data-solid=""
            disabled={busy}
            onClick={connect}
          >
            {connection === "off" ? "Connect X" : "Connect X again"}
          </button>
        </div>
      </div>
    );
  }
  return (
    <div className="mt-4 space-y-2">
      {connection === "keys" ? (
        <p className="bi-rp-lead">
          X does not accept X_CLIENT_ID and X_CLIENT_SECRET, so nothing goes out. Check them in
          Lovable’s Secrets, then publish.
        </p>
      ) : (
        <p className="bi-rp-lead">{costLine(perDay)}</p>
      )}
      {nextAt && <p>{nextLine(nextAt)}</p>}
      {ROASTS_DEV && <p>This is a dev server. It only pretends, and never calls X.</p>}
      <p>
        {connectedAs(account)}{" "}
        <button
          ref={opener}
          type="button"
          className="bi-textbutton"
          aria-expanded={confirming}
          disabled={busy}
          onClick={() => setConfirming(true)}
        >
          Disconnect
        </button>
      </p>
      {confirming && (
        <div className="bi-rp-confirm" role="group" aria-label="Disconnect X">
          <p>Disconnect X? Nothing goes out, and nothing is taken down, until you connect again.</p>
          <div className="bi-rp-actions">
            <button
              type="button"
              className="bi-rp-button"
              data-solid=""
              disabled={busy}
              onClick={() => {
                setConfirming(false);
                disconnect();
              }}
            >
              Yes, disconnect
            </button>
            {/* The safe answer gets the focus. */}
            <button
              type="button"
              className="bi-rp-button"
              autoFocus
              onClick={() => {
                setConfirming(false);
                opener.current?.focus();
              }}
            >
              Cancel
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

function Part({
  title,
  empty,
  children,
}: {
  title: string;
  empty?: string;
  children: ReactNode[];
}) {
  return (
    <div className="mt-10">
      <h3 className="bi-rp-sub text-[1.625rem] font-bold">{title}</h3>
      {children.length > 0 ? (
        <ul className="bi-rp-held">{children}</ul>
      ) : (
        <p className="mt-2">{empty}</p>
      )}
    </div>
  );
}

function Item({ post, children }: { post: XPost; children: ReactNode }) {
  return (
    <li>
      {post.text && (
        <p className="bi-rp-meta">{post.roastId ? "A roast" : "The site’s own post"}</p>
      )}
      <p className="bi-rp-said">
        {/* Its words are gone from our side too. */}
        {sanitizeMultilineText(post.text, 1000) || "A roast that was deleted"}
      </p>
      {children}
    </li>
  );
}

function Outcome({ post }: { post: XPost }) {
  if (post.status === "sending") return <p className="bi-rp-meta">On its way to X.</p>;
  if (post.status === "gone") {
    return <p className="bi-rp-meta">{post.xId ? "Taken down from X." : "Never sent."}</p>;
  }
  // A dev server makes up ids that are not numbers.
  const onX = post.xId && /^\d+$/.test(post.xId) ? post.xId : null;
  return (
    <p className="bi-rp-meta">
      {post.sentAt && <time dateTime={post.sentAt}>{when(post.sentAt)}</time>}{" "}
      {onX ? (
        <a
          href={`https://x.com/${X_HANDLE ?? "i"}/status/${onX}`}
          rel="noopener noreferrer"
          target="_blank"
          className="bi-link bi-rp-tap"
        >
          See it on X<span className="sr-only"> (opens in a new tab)</span>
        </a>
      ) : (
        "Pretended. It is not on X."
      )}
    </p>
  );
}

function Pick({ roast, busy, send }: { roast: Roast; busy: boolean; send: () => void }) {
  const company = displayCompanyName(sanitizeText(roast.company.name, 80)) || roast.company.domain;
  const { burn } = roast.reactions;
  return (
    <li>
      <p className="bi-rp-meta">
        <Link to="/roast/$id" params={{ id: roast.id }} className="bi-link bi-rp-tap gap-1.5">
          <CompanyLogo
            src={roast.company.logo}
            domain={roast.company.domain}
            name={company}
            size="xs"
          />
          <span>
            @{roast.author.handle} on {company}
          </span>
        </Link>
        {`, ${burn} ${burn === 1 ? "burn" : "burns"}`}
        {roast.agent && `. Written by their AI agent, ${sanitizeText(roast.agent, 30)}`}
      </p>
      <p className="bi-rp-said">{sanitizeMultilineText(roast.body, 400)}</p>
      <div className="bi-rp-actions">
        <button type="button" className="bi-rp-button" data-solid="" disabled={busy} onClick={send}>
          Queue for X
        </button>
      </div>
    </li>
  );
}
