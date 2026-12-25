import { createFileRoute, Link } from "@tanstack/react-router";
import { HEAT_LINKS } from "@/components/heat/head";
import { ROAST_LINKS } from "@/components/heat/roasts/head";
import { Composer } from "@/components/heat/roasts/composer";
import { RoastFeed } from "@/components/heat/roasts/feed";
import { GrillRail } from "@/components/heat/roasts/grill";
import { NotOpen, RoastShell } from "@/components/heat/roasts/page-shell";
import pagesCss from "@/components/heat/roasts/pages.css?url";
import { feedHead } from "@/lib/roast-seo";
import { ROAST_DISCLAIMER, STANCE_EXPLAINER } from "@/lib/roasts";
import { getRoastFeed } from "@/lib/roasts.functions";

export const Route = createFileRoute("/roasts")({
  staticData: { sitemap: true },
  loader: () => getRoastFeed({ data: { sort: "hot" } }),
  head: ({ loaderData }) => {
    const head = feedHead(Boolean(loaderData?.enabled));
    return {
      meta: head.meta,
      links: [...HEAT_LINKS, ...ROAST_LINKS, { rel: "stylesheet", href: pagesCss }, ...head.links],
    };
  },
  component: RoastsPage,
});

function RoastsPage() {
  const data = Route.useLoaderData();
  if (!data.enabled) return <NotOpen />;
  return (
    <RoastShell>
      <h1 className="bi-rp-title bi-display">Roasts</h1>
      <p className="bi-rp-lead">Say what you think about a company. {STANCE_EXPLAINER}</p>
      <p className="bi-rp-note">{ROAST_DISCLAIMER}</p>
      <p className="bi-rp-note">
        <Link to="/house-rules" className="bi-link bi-rp-tap">
          House rules
        </Link>
      </p>
      <a href="#something-to-roast" className="bi-link bi-rp-tap bi-rp-skip">
        Need something to roast?
      </a>
      <div className="bi-rp-cols">
        <div>
          <Composer />
          <section aria-label="All roasts">
            <RoastFeed initial={{ roasts: data.roasts, nextCursor: data.nextCursor }} />
          </section>
        </div>
        <aside id="something-to-roast" aria-label="Something to roast">
          <GrillRail />
        </aside>
      </div>
    </RoastShell>
  );
}
