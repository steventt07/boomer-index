import { createFileRoute } from "@tanstack/react-router";
import { HEAT_LINKS } from "@/components/heat/head";
import { LegalText } from "@/components/heat/legal";
import { ROAST_LINKS } from "@/components/heat/roasts/head";
import pagesCss from "@/components/heat/roasts/pages.css?url";
import { PRIVACY } from "@/lib/legal";
import { legalHead } from "@/lib/roast-seo";
import { getRoastFeed } from "@/lib/roasts.functions";

export const Route = createFileRoute("/privacy")({
  staticData: { sitemap: true },
  // Counts before roasts open too, so a failed check must not hide it.
  loader: () =>
    getRoastFeed({ data: { sort: "new" } }).then(
      ({ enabled }) => ({ enabled }),
      () => ({ enabled: false }),
    ),
  head: () => {
    const head = legalHead(PRIVACY);
    return {
      meta: head.meta,
      links: [...HEAT_LINKS, ...ROAST_LINKS, { rel: "stylesheet", href: pagesCss }, ...head.links],
    };
  },
  component: PrivacyPage,
});

function PrivacyPage() {
  return <LegalText page={PRIVACY} open={Route.useLoaderData().enabled} />;
}
