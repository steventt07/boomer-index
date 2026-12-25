import { createFileRoute, Link, notFound } from "@tanstack/react-router";
import { Fragment } from "react";
import { HEAT_LINKS } from "@/components/heat/head";
import { ROAST_LINKS } from "@/components/heat/roasts/head";
import { RoastFeed } from "@/components/heat/roasts/feed";
import { Dead, NotOpen, RoastShell } from "@/components/heat/roasts/page-shell";
import pagesCss from "@/components/heat/roasts/pages.css?url";
import { displayDate } from "@/lib/display-date";
import { profileHead } from "@/lib/roast-seo";
import { HANDLE_RE, rankFor, ROAST_DISCLAIMER, STANCE_EXPLAINER } from "@/lib/roasts";
import { getRoaster, getRoastFeed } from "@/lib/roasts.functions";

export const Route = createFileRoute("/u/$handle")({
  staticData: { sitemap: false },
  loader: async ({ params }) => {
    const handle = params.handle.toLowerCase();
    if (!HANDLE_RE.test(handle)) throw notFound();
    const [who, feed] = await Promise.all([
      getRoaster({ data: { handle } }),
      getRoastFeed({ data: { sort: "hot", handle } }),
    ]);
    if (!who.enabled || !feed.enabled) return { enabled: false as const };
    if (!who.roaster) throw notFound();
    return {
      enabled: true as const,
      roaster: who.roaster,
      initial: { roasts: feed.roasts, nextCursor: feed.nextCursor },
    };
  },
  head: ({ loaderData }) => {
    const head = profileHead(loaderData?.enabled ? loaderData.roaster : null);
    return {
      meta: head.meta,
      links: [...HEAT_LINKS, ...ROAST_LINKS, { rel: "stylesheet", href: pagesCss }, ...head.links],
    };
  },
  component: Profile,
  notFoundComponent: () => (
    <Dead
      title="Nobody by that name"
      line="No roaster uses this name."
      to="/roasts"
      back="See all roasts"
    />
  ),
});

function Profile() {
  const data = Route.useLoaderData();
  if (!data.enabled) return <NotOpen />;
  const { handle, burns, roasts, since } = data.roaster;
  return (
    <RoastShell>
      <div className="bi-rp-part">
        <div>
          <h1 className="bi-rp-name bi-display">
            @
            {handle.split(/(?<=_)/).map((part, i) => (
              <Fragment key={i}>
                {i > 0 && <wbr />}
                {part}
              </Fragment>
            ))}
          </h1>
          <dl className="bi-rp-stats">
            <div>
              <dt>Job title</dt>
              <dd>{rankFor(burns)}</dd>
            </div>
            <div>
              <dt>Burns</dt>
              <dd>{burns.toLocaleString("en-US")}</dd>
            </div>
            <div>
              <dt>Roasts</dt>
              <dd>{roasts.toLocaleString("en-US")}</dd>
            </div>
            <div>
              <dt>Here since</dt>
              <dd>
                <time dateTime={since}>{displayDate(since)}</time>
              </dd>
            </div>
          </dl>
          <p className="bi-rp-note">
            A burn means someone liked a roast. Job titles are a joke and unlock nothing.
          </p>
          <p className="bi-rp-note">{STANCE_EXPLAINER}</p>
          <p className="bi-rp-note">{ROAST_DISCLAIMER}</p>
          <p className="bi-rp-note">
            <Link to="/house-rules" className="bi-link bi-rp-tap">
              House rules
            </Link>
          </p>
        </div>
        <section className="bi-rp-body" aria-labelledby="their-roasts">
          <h2 id="their-roasts" className="bi-display bi-rp-sub">
            Their roasts
          </h2>
          <RoastFeed key={handle} handle={handle} initial={data.initial} />
        </section>
      </div>
    </RoastShell>
  );
}
