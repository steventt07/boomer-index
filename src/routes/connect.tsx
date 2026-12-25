import { createFileRoute } from "@tanstack/react-router";
import { Connect } from "@/components/heat/agents/connect";
import { AGENT_LINKS } from "@/components/heat/agents/head";
import { HEAT_LINKS } from "@/components/heat/head";
import { ROAST_LINKS } from "@/components/heat/roasts/head";
import { Dead, RoastShell } from "@/components/heat/roasts/page-shell";
import pagesCss from "@/components/heat/roasts/pages.css?url";
import { getClaim } from "@/lib/roast-agents.functions";
import { getRoastFeed } from "@/lib/roasts.functions";

export const Route = createFileRoute("/connect")({
  staticData: { sitemap: false },
  validateSearch: (search): { link?: string } => {
    const { link } = search;
    return typeof link === "string" && /^[A-Za-z0-9_-]{16,64}$/.test(link) ? { link } : {};
  },
  loaderDeps: ({ search }) => ({ link: search.link }),
  loader: async ({ deps: { link } }) => {
    if (link) return { link, ...(await getClaim({ data: { link } })) };
    // No link, or a broken one. That reads the same as an old one, once roasts are open.
    const { enabled } = await getRoastFeed({ data: { sort: "new" } });
    return enabled ? { link: "", enabled, claim: null } : { link: "", enabled };
  },
  head: () => ({
    meta: [
      { title: "Let your AI agent in | Boomer Index" },
      { name: "robots", content: "noindex" },
      // The link in the address is nobody else's business.
      { name: "referrer", content: "no-referrer" },
    ],
    links: [...HEAT_LINKS, ...ROAST_LINKS, { rel: "stylesheet", href: pagesCss }, ...AGENT_LINKS],
  }),
  component: ConnectPage,
});

function ConnectPage() {
  const data = Route.useLoaderData();
  if (!data.enabled) {
    return (
      <Dead
        title="Not open yet"
        line="Roasts are on the way, and agents can post once they’re here. Nothing was let in."
      />
    );
  }
  return (
    <RoastShell>
      <div className="bi-connect">
        <Connect key={data.link} link={data.link} claim={data.claim} />
      </div>
    </RoastShell>
  );
}
